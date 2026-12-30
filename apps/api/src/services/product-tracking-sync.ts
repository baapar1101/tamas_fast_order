import { and, asc, eq, inArray, isNull, lte, ne, or, sum } from 'drizzle-orm';
import { BLACK_FRIDAY_RIBBON } from '@tamas/shared';
import { db } from '../db/client.js';
import { inventoryReservations, productTrackingLinks, products, trackingSites } from '../db/schema.js';
import { badRequest, notFound } from '../lib/errors.js';
import { invalidateCatalog } from './catalog.js';
import { fetchTargetSiteSnapshot } from './target-tracking.js';
import { isPhoneCategory } from './product-create.js';
import { applyMobileSupplierPrices } from './mobile-supplier-prices.js';
import { syncCatalogSites, trackedPhones, type SiteReport } from './tracking/sync.js';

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

/** One product's reading, as the admin panel shows it after a check. */
export interface TrackedProductResult {
  productId: string;
  title: string;
  tehranStock: number;
  results: Array<{ siteId: number; siteName: string; inStock: boolean; quantity: number; price: number | null; error: string | null }>;
}

/** Catalogues read this recently are not asked for again when one product is checked. */
const FRESH_CATALOG_MS = 2 * 60_000;

/** Checks one product now: a phone through the sites' catalogues, anything else through its own page. */
export async function syncTrackedProduct(productDbId: number): Promise<TrackedProductResult> {
  const [product] = await db.select().from(products).where(and(eq(products.id, productDbId), isNull(products.deletedAt))).limit(1);
  if (!product) throw notFound('محصول پیدا نشد.');
  if (!await isPhoneCategory(product.categoryId)) return syncProductPages(product);

  await syncCatalogSites({ maxAgeMs: FRESH_CATALOG_MS });
  await stockUnpricedPhones([productDbId]);
  await applyMobileSupplierPrices({ ids: [productDbId] });
  const links = await db.select({ link: productTrackingLinks, siteName: trackingSites.name }).from(productTrackingLinks)
    .innerJoin(trackingSites, eq(trackingSites.id, productTrackingLinks.siteId))
    .where(and(eq(productTrackingLinks.productDbId, productDbId), eq(trackingSites.isActive, true)))
    .orderBy(asc(trackingSites.name));
  if (!links.length) throw badRequest('این کالا در سایت‌های رهگیری پیدا نشد.');
  const [current] = await db.select({ tehranStock: products.tehranStock }).from(products).where(eq(products.id, productDbId));
  return {
    productId: product.productId, title: product.title, tehranStock: current?.tehranStock ?? product.tehranStock,
    results: links.map(({ link, siteName }) => ({
      siteId: link.siteId, siteName, inStock: link.inStock ?? false, quantity: link.quantity, price: link.lastPrice, error: link.lastError,
    })),
  };
}

/** Reads every tracked page of a product that is not a phone, then updates its Tehran stock. */
async function syncProductPages(product: typeof products.$inferSelect): Promise<TrackedProductResult> {
  const links = await db
    .select({ link: productTrackingLinks, site: trackingSites })
    .from(productTrackingLinks)
    .innerJoin(trackingSites, eq(trackingSites.id, productTrackingLinks.siteId))
    .where(and(eq(productTrackingLinks.productDbId, product.id), eq(trackingSites.isActive, true)))
    .orderBy(asc(trackingSites.name));
  if (links.length === 0) throw badRequest('برای این محصول لینک رهگیری فعالی ثبت نشده است.');

  const now = new Date();
  const observations = await Promise.all(links.map(async (row) => ({ ...row, snapshot: await fetchTargetSiteSnapshot(row.link.url) })));
  const { results, tehranStock } = await db.transaction(async (tx) => {
    const [current] = await tx.select().from(products).where(and(eq(products.id, product.id), isNull(products.deletedAt))).for('update');
    if (!current) throw notFound('محصول پیدا نشد.');
    const results = [];
    for (const { site, link, snapshot } of observations) {
      const price = snapshot.price == null ? null : site.priceUnit === 'rial' ? Math.round(snapshot.price / 10) : snapshot.price;
      const [saved] = await tx.update(productTrackingLinks).set({
        lastPrice: price, inStock: snapshot.inStock, quantity: snapshot.quantity,
        statusText: snapshot.statusText, lastError: snapshot.error, verifiedVariantKey: null,
        checkedAt: now, updatedAt: now,
      }).where(and(eq(productTrackingLinks.id, link.id), eq(productTrackingLinks.url, link.url),
        or(isNull(productTrackingLinks.checkedAt), lte(productTrackingLinks.checkedAt, now))))
        .returning({ id: productTrackingLinks.id });
      if (saved && link.drivesPrice) results.push({ siteId: site.id, siteName: site.name, inStock: snapshot.inStock, quantity: snapshot.quantity, price, error: snapshot.error });
    }
    const successful = results.filter((result) => !result.error);
    if (successful.length === 0) return { results, tehranStock: current.tehranStock };
    const tehranStock = trackedSiteSupply(successful, false);
    await tx.update(products).set({ tehranStock, stock: current.kermanStock + tehranStock, updatedAt: new Date() })
      .where(eq(products.id, product.id));
    return { results, tehranStock };
  });
  if (results.length) invalidateCatalog();
  return { productId: product.productId, title: product.title, tehranStock, results };
}

/**
 * Tehran stock of the phones the supplier pricing leaves alone (inactive ones
 * and the Black Friday offers, whose price is set by hand).
 */
async function stockUnpricedPhones(ids?: number[]): Promise<void> {
  const rows = await db.select({ product: products, link: productTrackingLinks }).from(productTrackingLinks)
    .innerJoin(products, eq(products.id, productTrackingLinks.productDbId))
    .innerJoin(trackingSites, eq(trackingSites.id, productTrackingLinks.siteId))
    .where(and(isNull(products.deletedAt), eq(trackingSites.isActive, true), eq(productTrackingLinks.drivesPrice, true),
      or(ne(products.status, 'active'), eq(products.ribbon, BLACK_FRIDAY_RIBBON)),
      ids ? inArray(products.id, ids) : undefined));
  const phones = new Set((await trackedPhones()).map(({ id }) => id));
  const readings = new Map<number, TrackedSiteReading[]>();
  for (const { product, link } of rows) {
    if (!phones.has(product.id)) continue;
    readings.set(product.id, [...(readings.get(product.id) ?? []),
      { inStock: link.inStock ?? false, quantity: link.quantity, price: link.lastPrice, error: link.checkedAt ? link.lastError : 'unread' }]);
  }
  let changed = false;
  for (const [id, sites] of readings) {
    const supply = trackedSiteSupply(sites, true);
    // A site that could not be read is not proof the phone is gone.
    if (supply === 0 && sites.some((site) => site.error)) continue;
    await db.transaction(async (tx) => {
      const [current] = await tx.select().from(products).where(eq(products.id, id)).for('update');
      if (!current) return;
      const [reserved] = await tx.select({ quantity: sum(inventoryReservations.quantity) }).from(inventoryReservations)
        .where(and(eq(inventoryReservations.productId, id), eq(inventoryReservations.warehouse, 'tehran'), eq(inventoryReservations.status, 'reserved')));
      const tehranStock = Math.max(0, supply - Number(reserved?.quantity ?? 0));
      if (tehranStock === current.tehranStock) return;
      await tx.update(products).set({ tehranStock, stock: current.kermanStock + tehranStock, updatedAt: new Date() }).where(eq(products.id, id));
      changed = true;
    });
  }
  if (changed) invalidateCatalog();
}

export interface TrackingSyncReport {
  sites: SiteReport[];
  /** Products read through their own page (everything but phones). */
  pages: number;
  errors: Array<{ id: number; error: string }>;
}

let running = false;
export const isTrackingSyncRunning = () => running;

/** The sites' phone catalogues first, then every other product with an active tracking link, one after another. */
export async function syncAllTrackedProducts(options: { pauseMs?: number } = {}): Promise<TrackingSyncReport | null> {
  if (running) return null;
  running = true;
  try {
    const sites = await syncCatalogSites();
    const phones = new Set((await trackedPhones()).map(({ id }) => id));
    const productRows = (await db
      .selectDistinct({ id: productTrackingLinks.productDbId })
      .from(productTrackingLinks)
      .innerJoin(products, eq(products.id, productTrackingLinks.productDbId))
      .innerJoin(trackingSites, eq(trackingSites.id, productTrackingLinks.siteId))
      .where(and(isNull(products.deletedAt), eq(trackingSites.isActive, true)))).filter(({ id }) => !phones.has(id));
    let pages = 0;
    const errors: TrackingSyncReport['errors'] = [];
    for (const [index, row] of productRows.entries()) {
      // A short pause between products keeps the tracked sites from seeing a burst.
      if (index > 0 && options.pauseMs) await new Promise((resolve) => setTimeout(resolve, options.pauseMs));
      try {
        await syncTrackedProduct(row.id);
        pages += 1;
      } catch (error) {
        errors.push({ id: row.id, error: error instanceof Error ? error.message : 'خطای نامشخص' });
      }
    }
    await stockUnpricedPhones();
    // Phones priced only from suppliers' Telegram lists get their Tehran stock here too.
    await applyMobileSupplierPrices({});
    return { sites, pages, errors };
  } finally {
    running = false;
  }
}
