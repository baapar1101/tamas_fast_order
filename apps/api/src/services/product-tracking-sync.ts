import { and, asc, eq, isNull, lte, or, sum } from 'drizzle-orm';
import { db } from '../db/client.js';
import { inventoryReservations, productTrackingLinks, products, trackingSites } from '../db/schema.js';
import { badRequest, conflict, notFound } from '../lib/errors.js';
import { invalidateCatalog } from './catalog.js';
import { fetchTargetSiteSnapshot } from './target-tracking.js';
import { isPhoneCategory } from './product-create.js';
import { applyMobileSupplierPrices, supplierVariantKey } from './mobile-supplier-prices.js';

export interface TrackedSiteReading {
  inStock: boolean;
  quantity: number;
  /** Toman. */
  price: number | null;
  error: string | null;
}

/**
 * Units the Tehran warehouse can sell from the tracked sites. A phone is
 * priced from the cheapest offer, so only units bought at that price count:
 * the cheapest in-stock site's quantity (the largest one when several sites
 * share that price). Other products keep their own price, so any site's stock
 * counts and the largest wins.
 */
export function trackedSiteSupply(readings: TrackedSiteReading[], phone: boolean): number {
  const available = readings.filter((reading) => !reading.error && reading.inStock && reading.quantity > 0);
  if (available.length === 0) return 0;
  const priced = available.filter((reading) => reading.price != null && reading.price > 0);
  if (phone && priced.length > 0) {
    const cheapest = Math.min(...priced.map((reading) => reading.price!));
    return Math.max(...priced.filter((reading) => reading.price === cheapest).map((reading) => reading.quantity));
  }
  return Math.max(...available.map((reading) => reading.quantity));
}

/** Reads every active tracking site of a product, then updates its Tehran stock and (for phones) its price. */
export async function syncTrackedProduct(productDbId: number) {
  const [product] = await db.select().from(products).where(and(eq(products.id, productDbId), isNull(products.deletedAt))).limit(1);
  if (!product) throw notFound('محصول پیدا نشد.');
  const phone = await isPhoneCategory(product.categoryId) ? product : undefined;

  const links = await db
    .select({ link: productTrackingLinks, site: trackingSites })
    .from(productTrackingLinks)
    .innerJoin(trackingSites, eq(trackingSites.id, productTrackingLinks.siteId))
    .where(and(eq(productTrackingLinks.productDbId, productDbId), eq(trackingSites.isActive, true)))
    .orderBy(asc(trackingSites.name));
  if (links.length === 0) throw badRequest('برای این محصول لینک رهگیری فعالی ثبت نشده است.');

  const now = new Date();
  const observations = await Promise.all(links.map(async (row) => ({
    ...row, snapshot: await fetchTargetSiteSnapshot(row.link.url, phone),
  })));
  const { results, tehranStock } = await db.transaction(async (tx) => {
    const [current] = await tx.select().from(products).where(and(eq(products.id, productDbId), isNull(products.deletedAt))).for('update');
    if (!current) throw notFound('محصول پیدا نشد.');
    if (phone && (phone.categoryId !== current.categoryId || supplierVariantKey(phone) !== supplierVariantKey(current))) {
      throw conflict('مشخصات واریانت تغییر کرده است. دوباره بررسی کنید.');
    }
    const results = [];
    for (const { site, link, snapshot } of observations) {
      const unit = snapshot.priceUnit ?? site.priceUnit;
      const price = snapshot.price == null ? null : unit === 'rial' ? Math.round(snapshot.price / 10) : snapshot.price;
      const [saved] = await tx.update(productTrackingLinks).set({
        lastPrice: price, inStock: snapshot.inStock, quantity: snapshot.quantity,
        statusText: snapshot.statusText, lastError: snapshot.error,
        verifiedVariantKey: phone && !snapshot.error ? supplierVariantKey(phone) : null,
        checkedAt: now, updatedAt: now,
      }).where(and(eq(productTrackingLinks.id, link.id), eq(productTrackingLinks.url, link.url),
        or(isNull(productTrackingLinks.checkedAt), lte(productTrackingLinks.checkedAt, now))))
        .returning({ id: productTrackingLinks.id });
      if (saved) results.push({ siteId: site.id, siteName: site.name, ...snapshot, price });
    }
    const successful = results.filter((result) => !result.error);
    const verifiedStock = trackedSiteSupply(successful, Boolean(phone));
    if (successful.length === 0 || (phone && verifiedStock === 0 && successful.length !== links.length)) {
      return { results, tehranStock: current.tehranStock };
    }
    const [reserved] = phone && verifiedStock > 0 ? await tx.select({ quantity: sum(inventoryReservations.quantity) })
      .from(inventoryReservations).where(and(eq(inventoryReservations.productId, productDbId),
        eq(inventoryReservations.warehouse, 'tehran'), eq(inventoryReservations.status, 'reserved'))) : [];
    const tehranStock = Math.max(0, verifiedStock - Number(reserved?.quantity ?? 0));
    await tx.update(products).set({ tehranStock, stock: current.kermanStock + tehranStock, updatedAt: new Date() })
      .where(eq(products.id, productDbId));
    return { results, tehranStock };
  });
  if (results.length) invalidateCatalog();
  if (phone && results.some((result) => !result.error)) await applyMobileSupplierPrices({ ids: [productDbId] });
  return { productId: product.productId, title: product.title, tehranStock, results };
}

let running = false;
export const isTrackingSyncRunning = () => running;

/** Every product with an active tracking link, one after another. */
export async function syncAllTrackedProducts(options: { pauseMs?: number } = {}) {
  if (running) return null;
  running = true;
  try {
    const productRows = await db
      .selectDistinct({ id: productTrackingLinks.productDbId })
      .from(productTrackingLinks)
      .innerJoin(products, eq(products.id, productTrackingLinks.productDbId))
      .innerJoin(trackingSites, eq(trackingSites.id, productTrackingLinks.siteId))
      .where(and(isNull(products.deletedAt), eq(trackingSites.isActive, true)));
    const results = [];
    const errors: Array<{ id: number; error: string }> = [];
    for (const [index, row] of productRows.entries()) {
      // A short pause between products keeps the tracked sites from seeing a burst.
      if (index > 0 && options.pauseMs) await new Promise((resolve) => setTimeout(resolve, options.pauseMs));
      try {
        results.push(await syncTrackedProduct(row.id));
      } catch (error) {
        errors.push({ id: row.id, error: error instanceof Error ? error.message : 'خطای نامشخص' });
      }
    }
    // Phones priced only from suppliers' Telegram lists get their Tehran stock here too.
    await applyMobileSupplierPrices({});
    return { total: productRows.length, results, errors };
  } finally {
    running = false;
  }
}
