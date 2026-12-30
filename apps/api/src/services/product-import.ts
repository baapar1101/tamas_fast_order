import { and, eq, isNull, sql } from 'drizzle-orm';
import type { ZodIssue } from 'zod';
import {
  PRODUCT_IMPORT_FIELD_MAP,
  PRODUCT_IMPORT_TRACKING_SITES,
  formatProductTitle,
  normalizeImportValues,
  productWriteSchema,
  productPatchSchema,
  type ProductImportMode,
  type ProductImportFieldKey,
  type ProductImportRowResult,
} from '@tamas/shared';
import { db, type Db } from '../db/client.js';
import { brands, categories, products, trackingSites } from '../db/schema.js';
import { env } from '../env.js';
import { localizeOwnImageUrl } from '../lib/product-image-url.js';
import { buildSearchText, invalidateCatalog } from './catalog.js';
import { badRequest } from '../lib/errors.js';
import { enqueueCrmProductSync } from './crm-product-sync.js';
import { extractExternalProductId, prepareContent } from './product-content-import.js';
import { logAction } from './audit.js';
import { basketCategoryFor, findTaxonomyId, insertProductRecord, resolveTaxonomy } from './product-create.js';
import { duplicateProductMessage, loadDuplicateCandidates, matchProductDuplicate } from './product-duplicates.js';
import { resolveImportedTrackingLinks, saveImportedTrackingLinks } from './product-tracking-import.js';

const FIELD_NAMES: Record<string, string> = {
  ...Object.fromEntries([...PRODUCT_IMPORT_FIELD_MAP.values()].map((field) => [field.key, field.label])),
};

/** A Persian, column-named reason for the first thing wrong with a row. */
export function describeImportIssue(issue: ZodIssue): string {
  const key = String(issue.path[0] ?? '');
  const column = FIELD_NAMES[key] ? `ستون «${FIELD_NAMES[key]}»` : 'ردیف';
  // Messages written in Persian by the schema itself are already user-facing.
  if (/[؀-ۿ]/.test(issue.message)) return `${column}: ${issue.message}`;
  switch (issue.code) {
    // `input` is present because the row is parsed with `reportInput: true`.
    case 'invalid_type':
      return issue.input === undefined ? `${column} خالی است.` : `${column}: مقدار باید ${issue.expected === 'number' ? 'عدد' : 'متن'} باشد.`;
    case 'too_small':
      return issue.origin === 'string' ? `${column} خالی است.` : `${column}: مقدار کمتر از حد مجاز است.`;
    case 'too_big':
      return issue.origin === 'array' ? `${column}: تعداد موارد بیش از حد مجاز است.` : `${column}: مقدار بیشتر از حد مجاز است.`;
    case 'invalid_value':
      return `${column}: مقدار «${String(issue.input)}» قابل قبول نیست.`;
    default:
      return `${column}: مقدار نامعتبر است.`;
  }
}

function rawText(values: Record<string, unknown>, key: ProductImportFieldKey): string {
  const value = values[key];
  return value == null ? '' : String(value).trim();
}

export interface ImportRowInput {
  rowNumber: number;
  values: Record<string, unknown>;
}

/**
 * Creates products or updates their catalogue details. Each row is validated independently.
 */
export async function importProductRows(
  rows: ImportRowInput[],
  options: { mode: ProductImportMode; createMissingTaxonomy: boolean; actorId: number },
): Promise<ProductImportRowResult[]> {
  const candidates = options.mode === 'create' ? await loadDuplicateCandidates() : [];
  const categoryIds = new Map<string, number | null>();
  const brandIds = new Map<string, number | null>();
  const results: ProductImportRowResult[] = [];
  let trackingSiteRows: Promise<Array<typeof trackingSites.$inferSelect>> | undefined;

  const taxonomyId = async (kind: 'category' | 'brand', name: string): Promise<number | null> => {
    const cache = kind === 'category' ? categoryIds : brandIds;
    const table = kind === 'category' ? categories : brands;
    if (!cache.has(name)) cache.set(name, await findTaxonomyId(table, name, { liveOnly: true }));
    let id = cache.get(name) ?? null;
    if (id == null && options.createMissingTaxonomy) {
      id = await resolveTaxonomy(table, name);
      cache.set(name, id);
    }
    return id;
  };

  for (const row of rows) {
    const values = Object.fromEntries(
      Object.entries(row.values).filter(([key]) => PRODUCT_IMPORT_FIELD_MAP.has(key as ProductImportFieldKey)),
    ) as Partial<Record<ProductImportFieldKey, unknown>>;
    const base = { rowNumber: row.rowNumber, productId: rawText(values, 'productId'), title: rawText(values, 'title') };

    try {
      const normalized = normalizeImportValues(values);
      const hasTrackingLinks = PRODUCT_IMPORT_TRACKING_SITES.some(({ key }) => normalized[key] !== undefined);
      if (options.mode === 'update') {
        const links = hasTrackingLinks
          ? resolveImportedTrackingLinks(normalized, await (trackingSiteRows ??= db.select().from(trackingSites).execute()))
          : [];
        const updated = await updateProductDetails(normalized, taxonomyId, options.actorId, links);
        results.push({ ...base, ...updated, status: 'updated', message: links.length ? 'لینک‌های رهگیری کالا ذخیره شد.' : 'مشخصات کالا ویرایش شد.' });
        continue;
      }
      if (hasTrackingLinks) throw badRequest('ستون‌های رهگیری را در حالت «ویرایش کالای موجود» وارد کنید.');

      const parsed = productWriteSchema.safeParse(normalized, { reportInput: true });
      if (!parsed.success) {
        results.push({ ...base, status: 'error', message: describeImportIssue(parsed.error.issues[0]!) });
        continue;
      }
      const body = parsed.data;
      body.title = formatProductTitle(body.title);
      const result = { ...base, productId: body.productId, title: body.title };

      const duplicate = matchProductDuplicate(candidates, body, undefined, { codesOnly: true });
      if (duplicate) {
        results.push({
          ...result,
          status: 'duplicate',
          message: `${duplicateProductMessage(duplicate)} برای تغییر عکس، گالری یا عنوان از حالت «ویرایش کالای موجود» استفاده کنید.`,
        });
        continue;
      }

      let categoryId: number | null = null;
      if (body.categoryName?.trim()) {
        categoryId = await taxonomyId('category', body.categoryName.trim());
        if (categoryId == null) {
          results.push({ ...result, status: 'error', message: `دسته‌بندی «${body.categoryName}» در سایت وجود ندارد؛ نام دقیق را از برگهٔ «دسته‌بندی‌ها» فایل نمونه بردارید.` });
          continue;
        }
      } else {
        categoryId = await basketCategoryFor(body.type);
      }

      let brandId: number | null = null;
      if (body.brandName?.trim()) {
        brandId = await taxonomyId('brand', body.brandName.trim());
        if (brandId == null) {
          results.push({ ...result, status: 'error', message: `برند «${body.brandName}» در سایت وجود ندارد؛ نام دقیق را از برگهٔ «برندها» فایل نمونه بردارید.` });
          continue;
        }
      }

      Object.assign(body, await importImages(body, options.actorId));
      const created = await insertProductRecord(body, { categoryId, brandId });
      candidates.push({
        id: created.id,
        productId: created.productId,
        parentProductId: created.parentProductId,
        categoryId: created.categoryId,
        brandId: created.brandId,
        sku: created.sku,
        title: created.title,
        model: created.model,
        color: created.color,
        colorEn: created.colorEn,
        type: created.type,
        digikalaLink: created.digikalaLink,
      });
      results.push({ ...result, id: created.id, status: 'created', message: 'کالا ساخته شد.' });
    } catch (error) {
      results.push({ ...base, status: 'error', message: error instanceof Error ? error.message : 'ثبت این ردیف ناموفق بود.' });
    }
  }

  const created = results.filter((result) => result.status === 'created');
  const updated = results.filter((result) => result.status === 'updated');
  if (created.length || updated.length) invalidateCatalog();
  await logAction(options.actorId, 'import', 'product', null, {
    rows: rows.length,
    created: created.length,
    updated: updated.length,
    duplicate: results.filter((result) => result.status === 'duplicate').length,
    error: results.filter((result) => result.status === 'error').length,
    productIds: [...created, ...updated].map((result) => result.productId).slice(0, 200),
  });
  return results;
}

function normalizeImageUrl(url: string): string {
  if (!/^\/(?![/\\])/.test(url)) {
    let parsed = URL.canParse(url) ? new URL(url) : null;
    if (parsed && ['www.google.com', 'google.com', 'images.google.com'].includes(parsed.hostname)) {
      if (parsed.pathname === '/imgres') {
        url = parsed.searchParams.get('imgurl') ?? '';
        parsed = URL.canParse(url) ? new URL(url) : null;
      } else if (['/search', '/url'].includes(parsed.pathname)) {
        parsed = null;
      }
    }
    if (!parsed || !['https:', 'http:'].includes(parsed.protocol) || parsed.username || parsed.password) {
      throw badRequest('آدرس مستقیم تصویر یا لینک فایل‌های سایت را وارد کنید.');
    }
  }
  return localizeOwnImageUrl(url, env.PUBLIC_SITE_URL, env.STORAGE_PUBLIC_URL);
}

async function importImages(
  row: { imageUrl?: string | null; gallery?: string[]; digikalaLink?: string | null },
  actorId: number,
): Promise<{ imageUrl?: string; gallery?: string[] }> {
  const main = row.imageUrl ? normalizeImageUrl(row.imageUrl) : undefined;
  const gallery = row.gallery?.length ? [...new Set(row.gallery.map(normalizeImageUrl))] : undefined;
  if (row.digikalaLink) extractExternalProductId(row.digikalaLink);
  if (main) return { imageUrl: main, ...(gallery ? { gallery: gallery.filter((url) => url !== main) } : {}) };
  if (gallery?.length) return { imageUrl: gallery[0]!, gallery: gallery.slice(1) };
  if (!row.digikalaLink) return {};
  const images = await prepareContent(row.digikalaLink, actorId);
  if (!images.imageUrl) throw badRequest('در صفحهٔ دیجی‌کالا تصویری پیدا نشد.');
  return { imageUrl: images.imageUrl, gallery: images.gallery };
}

async function updateProductDetails(
  values: Record<string, unknown>,
  taxonomyId: (kind: 'category' | 'brand', name: string) => Promise<number | null>,
  actorId: number,
  links: ReturnType<typeof resolveImportedTrackingLinks>,
) {
  const parsed = productPatchSchema.safeParse(values, { reportInput: true });
  if (!parsed.success) throw badRequest(describeImportIssue(parsed.error.issues[0]!));
  const { productId, sku, categoryName, brandName, ...patch } = parsed.data;
  if (!productId) throw badRequest('کد فعلی محصول را وارد کنید.');
  const hasDetails = Object.keys(patch).length > 0 || Boolean(categoryName || brandName);
  if (!hasDetails && !links.length) throw badRequest('حداقل یک مشخصه برای ویرایش وارد کنید.');

  const filter = and(eq(products.productId, productId), isNull(products.deletedAt));
  const [existing] = await db.select().from(products).where(filter).limit(1);
  if (!existing) throw badRequest('محصولی با این کد پیدا نشد.');
  if (sku && sku !== existing.sku) throw badRequest('SKU این ردیف با SKU فعلی کالا یکی نیست.');

  if (patch.title) patch.title = formatProductTitle(patch.title);
  const categoryId = categoryName ? await taxonomyId('category', categoryName) : existing.categoryId;
  if (categoryName && categoryId == null) throw badRequest(`دسته‌بندی «${categoryName}» پیدا نشد.`);
  const brandId = brandName ? await taxonomyId('brand', brandName) : existing.brandId;
  if (brandName && brandId == null) throw badRequest(`برند «${brandName}» پیدا نشد.`);
  const brandLabel = brandId ? (await db.select({ name: brands.name }).from(brands).where(eq(brands.id, brandId)))[0]?.name : null;
  const images = await importImages(patch, actorId);
  const next = { ...existing, ...patch };
  const save = async (tx: Pick<Db, 'select' | 'insert' | 'update' | 'delete'>) => {
    const [updated] = await tx.update(products).set({
      ...patch,
      ...images,
      ...(categoryName ? { categoryId } : {}),
      ...(brandName ? { brandId } : {}),
      ...(hasDetails ? { searchText: buildSearchText([next.title, next.subTitle, next.model, brandLabel, next.color, next.colorEn, next.sku, productId]) } : {}),
      updatedAt: new Date(),
    }).where(and(filter, eq(products.id, existing.id), sql`date_trunc('milliseconds', ${products.updatedAt}) = ${existing.updatedAt.toISOString()}::timestamptz`))
      .returning({ id: products.id, productId: products.productId, title: products.title, targetSiteUrl: products.targetSiteUrl });
    if (!updated) throw badRequest('کالا هم‌زمان تغییر کرده است. این ردیف را دوباره وارد کنید.');
    if (links.length) await saveImportedTrackingLinks(tx, updated, links);
    return updated;
  };
  const { id, title } = links.length ? await db.transaction(save) : await save(db);
  await enqueueCrmProductSync(productId, 'update');
  return { id, title, productId };
}
