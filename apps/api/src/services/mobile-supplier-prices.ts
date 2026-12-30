import { and, asc, desc, eq, gt, inArray, isNull, or, sql, sum } from 'drizzle-orm';
import { BLACK_FRIDAY_RIBBON } from '@tamas/shared';
import { db, type Db } from '../db/client.js';
import { categories, inventoryReservations, products, productTrackingLinks, supplierPriceChanges, supplierPriceItems, supplierPriceLists, suppliers, trackingSites } from '../db/schema.js';
import { env } from '../env.js';
import { catalogCache } from '../lib/cache.js';
import { enqueueCrmProductSync } from './crm-product-sync.js';
import { sameSupplierColor, sameSupplierPhone } from './supplier-matching.js';
import { mobileSupplierSellPrice, normaliseText, printedMobileCost, safeMobileReprice } from './supplier-pricing.js';

type Phone = { id: number; title: string; color: string | null; colorEn: string | null };
/** quantity: units the source has; null for a Telegram list, which says only in stock or not. */
type Offer = { cost: number; price: number; supplier: string; itemId: number | null; quantity: number | null };

/** What the sources said about a phone, apart from its offers. */
export interface SupplySources {
  /** A supplier's latest list names this exact variant (in stock or not). */
  listed: boolean;
  /** A tracking site read this exact variant without an error (in stock or not). */
  tracked: boolean;
}

/**
 * Units the Tehran warehouse sells for a phone: the units of the source its
 * price comes from (the cheapest offer). A Telegram list gives no quantity, so
 * it counts as `listStock` units. With no offer, a definite out-of-stock answer
 * from a list or a tracking site means 0; otherwise null leaves the stock alone
 * (a site that could not be read is not proof the phone is gone).
 */
export function tehranSupply(offer: Pick<Offer, 'quantity'> | undefined, sources: SupplySources, listStock: number): number | null {
  if (offer) return offer.quantity ?? listStock;
  return sources.listed || sources.tracked ? 0 : null;
}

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
      inStock: productTrackingLinks.inStock, quantity: productTrackingLinks.quantity,
    }).from(productTrackingLinks)
      .innerJoin(trackingSites, eq(trackingSites.id, productTrackingLinks.siteId))
      .where(and(inArray(productTrackingLinks.productDbId, ids), eq(trackingSites.isActive, true),
        eq(productTrackingLinks.drivesPrice, true), isNull(productTrackingLinks.lastError))),
  ]);
  return { lists, tracking };
}

export async function bestMobileSupplierOffers(phones: Phone[], database: Pick<Db, 'select' | 'selectDistinctOn'> = db): Promise<Map<number, Offer>> {
  return (await mobileSupplierState(phones, database)).offers;
}

/** The cheapest in-stock offer of every phone, and which sources answered for it. */
export async function mobileSupplierState(phones: Phone[], database: Pick<Db, 'select' | 'selectDistinctOn'> = db) {
  const best = new Map<number, Offer>();
  const sources = new Map<number, SupplySources>();
  const byId = new Map(phones.map((phone) => [phone.id, phone]));
  const { lists, tracking } = await matchedSupplierOffers([...byId.keys()], database);
  const source = (id: number) => {
    const current = sources.get(id) ?? { listed: false, tracked: false };
    sources.set(id, current);
    return current;
  };

  const compare = (id: number, cost: number | null, supplier: string, itemId: number | null, quantity: number | null) => {
    if (cost == null || !Number.isSafeInteger(cost) || cost <= 0) return;
    const price = mobileSupplierSellPrice(cost);
    const previous = best.get(id);
    if (!previous || price < previous.price || (price === previous.price && cost < previous.cost)) {
      best.set(id, { cost, price, supplier, itemId, quantity });
    }
  };
  for (const row of lists) {
    const phone = row.id == null ? undefined : byId.get(row.id);
    if (!phone || !sameSupplierColor(row.color, phone) || !sameSupplierPhone(row.title, phone.title)) continue;
    source(phone.id).listed = true;
    if (row.priced && row.inStock) compare(phone.id, printedMobileCost(row.priceText, row), row.supplier, row.itemId, null);
  }
  for (const row of tracking) {
    const phone = byId.get(row.id);
    if (!phone || row.variantKey !== supplierVariantKey(phone)) continue;
    source(phone.id).tracked = true;
    if (row.inStock && row.quantity > 0) compare(phone.id, row.cost, row.supplier, null, row.quantity);
  }
  return { offers: best, sources };
}

export async function applyMobileSupplierPrices(options: { ids?: number[]; actorId?: number | null; preview?: boolean }) {
  if (options.ids?.length === 0) return { eligible: 0, changed: [], skipped: [], stocked: [] };
  const result = await db.transaction(async (tx) => {
    const query = tx.select({ product: products }).from(products)
      .innerJoin(categories, eq(categories.id, products.categoryId))
      .where(and(eq(products.status, 'active'), isNull(products.deletedAt), eq(products.type, 'physical'),
        or(eq(categories.name, 'Mobile phones'), eq(categories.faName, 'گوشی موبایل')),
        options.ids ? inArray(products.id, options.ids) : undefined))
      .orderBy(asc(products.id));
    const rows = options.preview ? await query : await query.for('update', { of: products });
    const phones = rows.map(({ product }) => product).filter((product) => product.ribbon !== BLACK_FRIDAY_RIBBON);
    const { offers, sources } = await mobileSupplierState(phones, tx);
    const changed = [];
    const skipped = [];
    const stocked = [];
    // Tracking sites and suppliers' Telegram channels stock the Tehran warehouse.
    const reserved = options.preview || phones.length === 0 ? [] : await tx
      .select({ id: inventoryReservations.productId, quantity: sum(inventoryReservations.quantity) })
      .from(inventoryReservations)
      .where(and(inArray(inventoryReservations.productId, phones.map((phone) => phone.id)),
        eq(inventoryReservations.warehouse, 'tehran'), eq(inventoryReservations.status, 'reserved')))
      .groupBy(inventoryReservations.productId);
    const reservedById = new Map(reserved.map((row) => [row.id, Number(row.quantity ?? 0)]));
    for (const product of phones) {
      const offer = offers.get(product.id);
      const supply = tehranSupply(offer, sources.get(product.id) ?? { listed: false, tracked: false }, env.SUPPLIER_LIST_TEHRAN_STOCK);
      if (!options.preview && supply != null) {
        const tehranStock = Math.max(0, supply - (reservedById.get(product.id) ?? 0));
        if (tehranStock !== product.tehranStock) {
          await tx.update(products).set({ tehranStock, stock: product.kermanStock + tehranStock, updatedAt: new Date() })
            .where(eq(products.id, product.id));
          stocked.push({ productId: product.productId, oldTehranStock: product.tehranStock, tehranStock });
        }
      }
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
    return { eligible: offers.size, changed, skipped, stocked };
  });
  if (result.skipped.length) {
    console.warn(`[Suppliers] ${result.skipped.length} implausible mobile price(s) not applied:`,
      result.skipped.map((row) => `${row.productId} ${row.oldPrice}→${row.price}`).join(', '));
  }
  if (!options.preview && result.stocked.length) catalogCache.clear();
  if (!options.preview && result.changed.length) {
    catalogCache.clear();
    for (const row of result.changed) await enqueueCrmProductSync(row.productId, 'update', { source: 'supplier-price' }).catch(() => undefined);
  }
  return result;
}
