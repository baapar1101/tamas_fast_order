import { isNull } from 'drizzle-orm';
import { db, type Db } from '../db/client.js';
import { products } from '../db/schema.js';
import {
  normalizeProductIdentity,
  productIdentityKey,
  productSourceId,
  type ProductIdentityInput,
} from './product-identity.js';

export type ProductDuplicateReason = 'productId' | 'sku' | 'source' | 'identity';

export interface ProductDuplicate {
  id: number;
  productId: string;
  title: string;
  reason: ProductDuplicateReason;
}

export type DuplicateCandidate = Pick<typeof products.$inferSelect,
  'id' | 'productId' | 'parentProductId' | 'categoryId' | 'brandId' | 'sku' | 'title' | 'model' | 'color' | 'colorEn' | 'type' | 'digikalaLink'>;

/** Every live product, in the shape the duplicate check needs (load once for bulk work). */
export async function loadDuplicateCandidates(executor: Pick<Db, 'select'> = db): Promise<DuplicateCandidate[]> {
  return executor
    .select({
      id: products.id,
      productId: products.productId,
      parentProductId: products.parentProductId,
      categoryId: products.categoryId,
      brandId: products.brandId,
      sku: products.sku,
      title: products.title,
      model: products.model,
      color: products.color,
      colorEn: products.colorEn,
      type: products.type,
      digikalaLink: products.digikalaLink,
    })
    .from(products)
    .where(isNull(products.deletedAt));
}

export interface DuplicateMatchOptions {
  /**
   * Imports identify products by their accounting code (SKU / product code)
   * alone: a product renamed on the site, or two products sharing a name,
   * must not be matched by title, model or colour.
   */
  codesOnly?: boolean;
  /** The caller has confirmed the incoming product belongs to the phone category. */
  phoneVariants?: boolean;
}

const colorKeys = (row: ProductIdentityInput) => [row.color, row.colorEn].map(normalizeProductIdentity).filter(Boolean);

/** Finds a logical duplicate among `rows` without confusing different colour/model variants. */
export function matchProductDuplicate(
  rows: DuplicateCandidate[],
  input: ProductIdentityInput,
  excludeId?: number,
  options: DuplicateMatchOptions = {},
): ProductDuplicate | null {
  const productId = normalizeProductIdentity(input.productId);
  const sku = normalizeProductIdentity(input.sku);
  const sourceId = productSourceId(input.digikalaLink);
  const key = productIdentityKey(input);
  const familyId = input.parentProductId || input.productId;
  const colors = colorKeys(input);

  for (const row of rows) {
    if (row.id === excludeId) continue;
    if (productId && normalizeProductIdentity(row.productId) === productId) {
      return { id: row.id, productId: row.productId, title: row.title, reason: 'productId' };
    }
    if (sku && normalizeProductIdentity(row.sku) === sku) {
      return { id: row.id, productId: row.productId, title: row.title, reason: 'sku' };
    }
    if (options.codesOnly) continue;
    const samePhone = options.phoneVariants && input.categoryId === row.categoryId && input.brandId === row.brandId
      && row.type === 'physical' && Boolean(familyId) && (row.parentProductId || row.productId) === familyId;
    if (samePhone && colorKeys(row).some((color) => colors.includes(color))) {
      return { id: row.id, productId: row.productId, title: row.title, reason: 'identity' };
    }
    if (sourceId && productSourceId(row.digikalaLink) === sourceId && !(samePhone && colors.length)) {
      return { id: row.id, productId: row.productId, title: row.title, reason: 'source' };
    }
    if (key && productIdentityKey(row) === key) {
      return { id: row.id, productId: row.productId, title: row.title, reason: 'identity' };
    }
  }
  return null;
}

const IDENTITY_FIELDS = ['productId', 'parentProductId', 'categoryId', 'brandId', 'sku', 'title', 'model', 'color', 'colorEn', 'type', 'digikalaLink'] as const;

/**
 * Whether an edit touches what makes a product unique. A price or stock edit
 * must still save on a product that already collides with another one.
 */
export function changesProductIdentity(existing: ProductIdentityInput, patch: ProductIdentityInput): boolean {
  const value = (input: string | number | null | undefined) => input === '' ? null : input ?? null;
  return IDENTITY_FIELDS.some((field) => patch[field] !== undefined && value(patch[field]) !== value(existing[field]));
}

/** Finds a live logical duplicate without confusing different colour/model variants. */
export async function findProductDuplicate(
  input: ProductIdentityInput,
  excludeId?: number,
  options: DuplicateMatchOptions = {},
): Promise<ProductDuplicate | null> {
  return matchProductDuplicate(await loadDuplicateCandidates(), input, excludeId, options);
}

export function duplicateProductMessage(duplicate: ProductDuplicate): string {
  const reason = duplicate.reason === 'productId'
    ? 'کد کالا'
    : duplicate.reason === 'sku'
      ? 'SKU'
      : duplicate.reason === 'source'
        ? 'لینک منبع'
        : 'عنوان، مدل و رنگ';
  return `کالای تکراری است: «${duplicate.title}» با کد ${duplicate.productId} قبلاً ثبت شده (تطابق ${reason}).`;
}
