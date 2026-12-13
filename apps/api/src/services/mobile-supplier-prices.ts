import { and, asc, desc, eq, gt, inArray, isNull, or, sql } from 'drizzle-orm';
import { BLACK_FRIDAY_RIBBON } from '@tamas/shared';
import { db, type Db } from '../db/client.js';
import { categories, products, productTrackingLinks, supplierPriceChanges, supplierPriceItems, supplierPriceLists, suppliers, trackingSites } from '../db/schema.js';
import { catalogCache } from '../lib/cache.js';
import { enqueueCrmProductSync } from './crm-product-sync.js';
import { sameSupplierColor, sameSupplierPhone } from './supplier-matching.js';
import { mobileSupplierSellPrice, normaliseText, printedMobileCost, safeMobileReprice } from './supplier-pricing.js';

type Phone = { id: number; title: string; color: string | null; colorEn: string | null };
type Offer = { cost: number; price: number; supplier: string; itemId: number | null };

export function supplierVariantKey(product: Omit<Phone, 'id'>): string {
  return JSON.stringify([product.title, product.color, product.colorEn].map((value) => normaliseText(value ?? '')));
}

export async function matchedSupplierOffers(ids: number[], database: Pick<Db, 'select' | 'selectDistinctOn'> = db) {
  if (!ids.length) return { lists: [], tracking: [] };
  const [lists, tracking] = await Promise.all([
    database.selectDistinctOn([supplierPriceItems.productDbId, supplierPriceItems.supplierId], {
      id: supplierPriceItems.productDbId, itemId: supplierPriceItems.id, title: supplierPriceItems.title,
      color: supplierPriceItems.color, priced: sql<boolean>`${supplierPriceItems.price} is not null`,
      priceText: supplierPriceItems.priceText, inStock: supplierPriceItems.inStock, supplier: suppliers.name,
      priceUnit: suppliers.priceUnit, priceMultiplier: suppliers.priceMultiplier,
    }).from(supplierPriceItems)
      .innerJoin(suppliers, eq(suppliers.id, supplierPriceItems.supplierId))
      .innerJoin(supplierPriceLists, eq(supplierPriceLists.id, supplierPriceItems.listId))
      .where(and(inArray(supplierPriceItems.productDbId, ids), eq(suppliers.isActive, true), eq(supplierPriceLists.status, 'ready')))
      .orderBy(asc(supplierPriceItems.productDbId), asc(supplierPriceItems.supplierId),
        desc(sql`coalesce(${supplierPriceLists.postedAt}, ${supplierPriceLists.createdAt})`), desc(supplierPriceItems.id)),
    database.select({ id: productTrackingLinks.productDbId, cost: productTrackingLinks.lastPrice,
      variantKey: productTrackingLinks.verifiedVariantKey, supplier: trackingSites.name,
    }).from(productTrackingLinks)
      .innerJoin(trackingSites, eq(trackingSites.id, productTrackingLinks.siteId))
      .where(and(inArray(productTrackingLinks.productDbId, ids), eq(trackingSites.isActive, true),
        eq(productTrackingLinks.inStock, true), gt(productTrackingLinks.quantity, 0), isNull(productTrackingLinks.lastError))),
  ]);
  return { lists, tracking };
}

export async function bestMobileSupplierOffers(phones: Phone[], database: Pick<Db, 'select' | 'selectDistinctOn'> = db): Promise<Map<number, Offer>> {
  const best = new Map<number, Offer>();
  const byId = new Map(phones.map((phone) => [phone.id, phone]));
  const { lists, tracking } = await matchedSupplierOffers([...byId.keys()], database);

  const compare = (id: number, cost: number | null, supplier: string, itemId: number | null) => {
    if (cost == null || !Number.isSafeInteger(cost) || cost <= 0) return;
    const price = mobileSupplierSellPrice(cost);
    const previous = best.get(id);
    if (!previous || price < previous.price || (price === previous.price && cost < previous.cost)) {
      best.set(id, { cost, price, supplier, itemId });
    }
  };
  for (const row of lists) {
    const phone = row.id == null ? undefined : byId.get(row.id);
    if (phone && row.priced && row.inStock && sameSupplierColor(row.color, phone) && sameSupplierPhone(row.title, phone.title)) {
      compare(phone.id, printedMobileCost(row.priceText, row), row.supplier, row.itemId);
    }
  }
  for (const row of tracking) {
    const phone = byId.get(row.id);
    if (phone && row.variantKey === supplierVariantKey(phone)) compare(phone.id, row.cost, row.supplier, null);
  }
  return best;
}

export async function applyMobileSupplierPrices(options: { ids?: number[]; actorId?: number | null; preview?: boolean }) {
  if (options.ids?.length === 0) return { eligible: 0, changed: [], skipped: [] };
  const result = await db.transaction(async (tx) => {
    const query = tx.select({ product: products }).from(products)
      .innerJoin(categories, eq(categories.id, products.categoryId))
      .where(and(eq(products.status, 'active'), isNull(products.deletedAt), eq(products.type, 'physical'),
        or(eq(categories.name, 'Mobile phones'), eq(categories.faName, 'گوشی موبایل')),
        options.ids ? inArray(products.id, options.ids) : undefined))
      .orderBy(asc(products.id));
    const rows = options.preview ? await query : await query.for('update', { of: products });
    const phones = rows.map(({ product }) => product).filter((product) => product.ribbon !== BLACK_FRIDAY_RIBBON);
    const offers = await bestMobileSupplierOffers(phones, tx);
    const changed = [];
    const skipped = [];
    for (const product of phones) {
      const offer = offers.get(product.id);
      if (!offer || (product.price === offer.price && product.costPrice === offer.cost)) continue;
      if (!safeMobileReprice(product.price, offer.price)) {
        // A unit or reading mistake must not reach the shop; the admin checks it by hand.
        skipped.push({ productId: product.productId, oldPrice: product.price, ...offer });
        continue;
      }
      changed.push({ productId: product.productId, oldPrice: product.price, ...offer });
      if (options.preview) continue;
      const clearOld = product.oldPrice !== null && product.oldPrice <= offer.price;
      await tx.update(products).set({
        price: offer.price, costPrice: offer.cost, updatedAt: new Date(),
        ...(clearOld ? { oldPrice: null, discount: 0 } : {}),
      }).where(eq(products.id, product.id));
      await tx.insert(supplierPriceChanges).values({
        itemId: offer.itemId, productDbId: product.id, cost: offer.cost,
        oldPrice: product.price, newPrice: offer.price, appliedBy: options.actorId ?? null,
      });
    }
    return { eligible: offers.size, changed, skipped };
  });
  if (result.skipped.length) {
    console.warn(`[Suppliers] ${result.skipped.length} implausible mobile price(s) not applied:`,
      result.skipped.map((row) => `${row.productId} ${row.oldPrice}→${row.price}`).join(', '));
  }
  if (!options.preview && result.changed.length) {
    catalogCache.clear();
    for (const row of result.changed) await enqueueCrmProductSync(row.productId, 'update', { source: 'supplier-price' }).catch(() => undefined);
  }
  return result;
}
