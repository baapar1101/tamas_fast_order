import { and, eq, inArray, isNull } from 'drizzle-orm';
import { isPhoneProduct, type LoyaltyGroup } from '@tamas/shared';
import { db } from '../../db/client.js';
import { categories, products } from '../../db/schema.js';
import { getPaymentTermsConfig } from '../payment-terms.js';

/** Which products count as phones: their category, or a bundle with a phone in it. */
export interface LoyaltyGroupMap {
  mobileCategoryIds: ReadonlySet<number>;
  /** The same categories by name (unique), which is what a catalogue item carries. */
  mobileCategoryNames: ReadonlySet<string>;
  mobileBundleIds: ReadonlySet<string>;
}

type GroupedProduct = { productId: string; categoryId: number | null };

/** Null for a product without a category: nobody can tell which group it belongs to. */
export function loyaltyGroupOf(product: GroupedProduct, map: LoyaltyGroupMap): LoyaltyGroup | null {
  if (product.categoryId == null) return null;
  return map.mobileCategoryIds.has(product.categoryId) || map.mobileBundleIds.has(product.productId) ? 'mobile' : 'accessory';
}

/** The same for a catalogue item. */
export function loyaltyGroupOfItem(product: { productId: string; categoryName: string | null }, map: LoyaltyGroupMap): LoyaltyGroup | null {
  if (!product.categoryName) return null;
  return map.mobileCategoryNames.has(product.categoryName) || map.mobileBundleIds.has(product.productId) ? 'mobile' : 'accessory';
}

const TTL_MS = 60_000;
let cached: { at: number; value: Promise<LoyaltyGroupMap> } | null = null;

async function load(): Promise<LoyaltyGroupMap> {
  const [terms, categoryRows, bundles] = await Promise.all([
    getPaymentTermsConfig(),
    db.select({ id: categories.id, name: categories.name, faName: categories.faName }).from(categories),
    db.select({ productId: products.productId, bundleItems: products.bundleItems }).from(products)
      .where(and(eq(products.type, 'bundle'), isNull(products.deletedAt))),
  ]);
  const mobileCategoryIds = new Set([
    ...terms.mobileCategoryIds,
    ...categoryRows.filter((row) => isPhoneProduct({ categoryName: row.name, categoryFaName: row.faName })).map((row) => row.id),
  ]);
  const partIds = [...new Set(bundles.flatMap((bundle) => (bundle.bundleItems ?? []).map((item) => item.productId)))];
  const phones = partIds.length && mobileCategoryIds.size
    ? await db.select({ productId: products.productId }).from(products)
      .where(and(inArray(products.productId, partIds), inArray(products.categoryId, [...mobileCategoryIds])))
    : [];
  const phoneIds = new Set(phones.map((row) => row.productId));
  return {
    mobileCategoryIds,
    mobileCategoryNames: new Set(categoryRows.filter((row) => mobileCategoryIds.has(row.id)).map((row) => row.name)),
    mobileBundleIds: new Set(bundles
      .filter((bundle) => (bundle.bundleItems ?? []).some((item) => phoneIds.has(item.productId)))
      .map((bundle) => bundle.productId)),
  };
}

export function loyaltyGroups(): Promise<LoyaltyGroupMap> {
  if (!cached || Date.now() - cached.at > TTL_MS) {
    const value = load();
    cached = { at: Date.now(), value };
    value.catch(() => { cached = null; });
  }
  return cached.value;
}

export function invalidateLoyaltyGroups(): void {
  cached = null;
}
