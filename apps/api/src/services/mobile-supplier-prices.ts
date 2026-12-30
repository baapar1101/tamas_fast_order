import { and, asc, desc, eq, gt, inArray, isNotNull, isNull, or, sql, sum } from 'drizzle-orm';
import { BLACK_FRIDAY_RIBBON } from '@tamas/shared';
import { db, type Db } from '../db/client.js';
import { categories, inventoryReservations, products, productTrackingLinks, supplierPriceChanges, supplierPriceItems, supplierPriceLists, suppliers, trackingSites } from '../db/schema.js';
import { env } from '../env.js';
import { catalogCache } from '../lib/cache.js';
import { enqueueCrmProductSync } from './crm-product-sync.js';
import { rowPricesPhone } from './supplier-phone-match.js';
import { mobileSupplierSellPrice, normaliseText, printedMobileCost, safeMobileReprice } from './supplier-pricing.js';

type Phone = { id: number; title: string; color: string | null; colorEn: string | null };
/** quantity: units the source has; null for a Telegram list, which says only in stock or not. */
type Offer = { cost: number; price: number; supplier: string; itemId: number | null; quantity: number | null };

/** What the sources said about a phone, apart from its offers. */
export interface SupplySources {
  /** A supplier's recent list names this exact variant (in stock or not). */
  listed: boolean;
  /** A tracking site read this exact variant without an error (in stock or not). */
  tracked: boolean;
  /** Only a list that is too old to trust names it. */
  expired?: boolean;
  /** A tracking site that sets its price could not be read. */
  unread?: boolean;
}

/** From this time on a list still sets prices and stock. */
export function listsUsableSince(now = new Date()): Date {
  return new Date(now.getTime() - env.SUPPLIER_LIST_MAX_AGE_HOURS * 3_600_000);
}
/** An older list only tells which phones it used to stock; after this many days even that is forgotten. */
const LIST_MEMORY_DAYS = 30;

/**
 * Units the Tehran warehouse sells for a phone: the units of the source its
 * price comes from (the cheapest offer). A Telegram list gives no quantity, so
 * it counts as `listStock` units. With no offer, a definite out-of-stock answer
 * from a list or a tracking site means 0, and so does a list that has expired:
 * nobody has confirmed those units since. Otherwise null leaves the stock alone
 * (a site that could not be read is not proof the phone is gone).
 */
export function tehranSupply(offer: Pick<Offer, 'quantity'> | undefined, sources: SupplySources, listStock: number): number | null {
  if (offer) return offer.quantity ?? listStock;
  return sources.listed || sources.tracked || (sources.expired && !sources.unread) ? 0 : null;
}

export function supplierVariantKey(product: Omit<Phone, 'id'>): string {
  return JSON.stringify([product.title, product.color, product.colorEn].map((value) => normaliseText(value ?? '')));
}

export async function matchedSupplierOffers(ids: number[], database: Pick<Db, 'select' | 'selectDistinctOn'> = db) {
  if (!ids.length) return { lists: [], expired: [], tracking: [], unread: [] };
  const since = listsUsableSince();
  const [named, links] = await Promise.all([
    // The supplier's newest list that names the phone; when it repeats a row, the cheapest one in stock.
    database.selectDistinctOn([supplierPriceItems.productDbId, supplierPriceItems.supplierId], {
      id: supplierPriceItems.productDbId, itemId: supplierPriceItems.id, section: supplierPriceItems.section, title: supplierPriceItems.title,
      approved: supplierPriceItems.approved, postedAt: supplierPriceLists.postedAt,
      color: supplierPriceItems.color, priced: sql<boolean>`${supplierPriceItems.price} is not null`,
      priceText: supplierPriceItems.priceText, inStock: supplierPriceItems.inStock, supplier: suppliers.name,
      priceUnit: suppliers.priceUnit, priceMultiplier: suppliers.priceMultiplier,
    }).from(supplierPriceItems)
      .innerJoin(suppliers, eq(suppliers.id, supplierPriceItems.supplierId))
      .innerJoin(supplierPriceLists, eq(supplierPriceLists.id, supplierPriceItems.listId))
      .where(and(inArray(supplierPriceItems.productDbId, ids), eq(suppliers.isActive, true), isNotNull(supplierPriceLists.extractedAt),
        gt(supplierPriceLists.postedAt, new Date(Date.now() - LIST_MEMORY_DAYS * 86_400_000))))
      .orderBy(asc(supplierPriceItems.productDbId), asc(supplierPriceItems.supplierId),
        desc(supplierPriceLists.postedAt), desc(supplierPriceLists.id), desc(supplierPriceItems.inStock),
        sql`${supplierPriceItems.price} asc nulls last`, desc(supplierPriceItems.id)),
    database.select({ id: productTrackingLinks.productDbId, cost: productTrackingLinks.lastPrice, error: productTrackingLinks.lastError,
      variantKey: productTrackingLinks.verifiedVariantKey, supplier: trackingSites.name,
      inStock: productTrackingLinks.inStock, quantity: productTrackingLinks.quantity,
    }).from(productTrackingLinks)
      .innerJoin(trackingSites, eq(trackingSites.id, productTrackingLinks.siteId))
      .where(and(inArray(productTrackingLinks.productDbId, ids), eq(trackingSites.isActive, true),
        eq(productTrackingLinks.drivesPrice, true))),
  ]);
  return {
    lists: named.filter((row) => row.postedAt >= since),
    expired: named.filter((row) => row.postedAt < since),
    tracking: links.filter((row) => row.error === null),
    unread: links.filter((row) => row.error !== null),
  };
}

export async function bestMobileSupplierOffers(phones: Phone[], database: Pick<Db, 'select' | 'selectDistinctOn'> = db): Promise<Map<number, Offer>> {
  return (await mobileSupplierState(phones, database)).offers;
}

/** The cheapest in-stock offer of every phone, and which sources answered for it. */
export async function mobileSupplierState(phones: Phone[], database: Pick<Db, 'select' | 'selectDistinctOn'> = db) {
  const best = new Map<number, Offer>();
  const sources = new Map<number, SupplySources>();
  const byId = new Map(phones.map((phone) => [phone.id, phone]));
  const { lists, expired, tracking, unread } = await matchedSupplierOffers([...byId.keys()], database);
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
    if (!phone || !rowPricesPhone(row, phone)) continue;
    source(phone.id).listed = true;
    if (row.priced && row.inStock) compare(phone.id, printedMobileCost(row.priceText, row), row.supplier, row.itemId, null);
  }
  for (const row of expired) {
    const phone = row.id == null ? undefined : byId.get(row.id);
    if (phone && rowPricesPhone(row, phone)) source(phone.id).expired = true;
  }
  for (const row of unread) if (byId.has(row.id)) source(row.id).unread = true;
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
