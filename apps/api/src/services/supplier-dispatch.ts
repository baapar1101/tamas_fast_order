import { isPhoneProduct, type ProductDTO } from '@tamas/shared';
import { and, asc, desc, eq, gt, gte, inArray, isNotNull, isNull, ne, notExists } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { db } from '../db/client.js';
import { products, productTrackingLinks, supplierPriceItems, supplierPriceLists, suppliers, trackingSites } from '../db/schema.js';
import { listsUsableSince } from './mobile-supplier-prices.js';
import { englishColour } from './supplier-matching.js';
import { normaliseText } from './supplier-pricing.js';

const otherLink = alias(productTrackingLinks, 'other_tracking_link');
const otherProduct = alias(products, 'other_tracking_product');
const basicEnglishColors = /^(black|white|gray|grey|silver|blue|navy|green|red|pink|purple|yellow|gold|orange|cream|brown)$/;

function dispatchColorKey(color: string): string {
  const value = normaliseText(color);
  return basicEnglishColors.test(value) ? englishColour(value) : value;
}

export async function markSupplierDispatch(variants: ProductDTO[]): Promise<void> {
  const candidates = variants.filter((variant) => variant.status === 'active' && variant.priced
    && (variant.stock > 0 || variant.kermanStock > 0 || variant.tehranStock > 0)
    && isPhoneProduct(variant) && (variant.color?.trim() || variant.colorEn?.trim()));
  if (candidates.length === 0) return;

  const productIds = [...new Set(candidates.map((variant) => variant.id))];
  const tehranIds = [...new Set(candidates.filter((variant) => variant.tehranStock > 0).map((variant) => variant.id))];
  const [tracked, listed] = await Promise.all([
    tehranIds.length === 0 ? [] : db.selectDistinct({ id: productTrackingLinks.productDbId })
      .from(productTrackingLinks)
      .innerJoin(trackingSites, eq(trackingSites.id, productTrackingLinks.siteId))
      .where(and(
        inArray(productTrackingLinks.productDbId, tehranIds),
        eq(trackingSites.isActive, true),
        eq(productTrackingLinks.drivesPrice, true),
        eq(productTrackingLinks.inStock, true),
        gt(productTrackingLinks.quantity, 0),
        isNotNull(productTrackingLinks.checkedAt),
        isNull(productTrackingLinks.lastError),
        // The tracker reports page-level availability. A URL used for multiple variants does not resolve a colour.
        notExists(db.select({ id: otherLink.id }).from(otherLink)
          .innerJoin(otherProduct, eq(otherProduct.id, otherLink.productDbId))
          .where(and(eq(otherLink.url, productTrackingLinks.url), eq(otherLink.drivesPrice, true), ne(otherLink.productDbId, productTrackingLinks.productDbId), isNull(otherProduct.deletedAt)))),
      )),
    db.selectDistinctOn([supplierPriceItems.productDbId, supplierPriceItems.supplierId], {
      id: supplierPriceItems.productDbId, color: supplierPriceItems.color, inStock: supplierPriceItems.inStock, approved: supplierPriceItems.approved,
    }).from(supplierPriceItems)
      .innerJoin(suppliers, eq(suppliers.id, supplierPriceItems.supplierId))
      .innerJoin(supplierPriceLists, eq(supplierPriceLists.id, supplierPriceItems.listId))
      .where(and(inArray(supplierPriceItems.productDbId, productIds), eq(suppliers.isActive, true), isNotNull(supplierPriceLists.extractedAt),
        gte(supplierPriceLists.postedAt, listsUsableSince())))
      .orderBy(asc(supplierPriceItems.productDbId), asc(supplierPriceItems.supplierId),
        desc(supplierPriceLists.postedAt), desc(supplierPriceLists.id), desc(supplierPriceItems.inStock), desc(supplierPriceItems.id)),
  ]);

  const confirmedIds = new Set(tracked.map(({ id }) => id));
  const listedColors = new Map<number, Set<string>>();
  for (const row of listed) {
    if (row.id == null || !row.inStock) continue;
    if (row.approved) { confirmedIds.add(row.id); continue; }
    if (!row.color.trim()) continue;
    const colors = listedColors.get(row.id) ?? new Set<string>();
    colors.add(dispatchColorKey(row.color));
    listedColors.set(row.id, colors);
  }
  for (const variant of candidates) {
    const colors = listedColors.get(variant.id);
    if (confirmedIds.has(variant.id) || [variant.color, variant.colorEn].some((color) => color && colors?.has(dispatchColorKey(color)))) {
      variant.oneBusinessDayDispatch = true;
    }
  }
}
