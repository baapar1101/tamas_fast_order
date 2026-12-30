import { randomUUID } from 'node:crypto';
import sharp from 'sharp';
import { eq, or, sql, type SQL } from 'drizzle-orm';
import type { UploadDTO, UploadKind } from '@tamas/shared';
import { db } from '../db/client.js';
import { products, uploads } from '../db/schema.js';
import { env } from '../env.js';
import { badRequest } from '../lib/errors.js';
import { invalidateCatalog } from './catalog.js';
import { enqueueCrmProductSync } from './crm-product-sync.js';
import { storage } from './storage/index.js';
import { isPdfDocument } from '../lib/upload-document.js';
import { privateFileUrl, type PrivateFileScope } from '../lib/private-files.js';
import { putPrivateFile } from './private-storage.js';
import { removeProductWatermark } from './product-watermark.js';

const IMAGE_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/avif']);
const DOC_TYPES = new Set(['application/pdf']);

/** Longest edge, per kind. Product shots stay big enough to zoom on hover. */
const MAX_EDGE: Record<UploadKind, number> = {
  product: 1400,
  brand: 512,
  category: 512,
  slide: 2000,
  certificate: 2400,
  other: 1600,
};

const THUMB_EDGE = 320;

export function toUploadDTO(row: typeof uploads.$inferSelect): UploadDTO {
  return {
    id: row.id,
    kind: row.kind,
    url: row.privateScope ? privateFileUrl(row.id) : storage.publicUrl(row.storageKey),
    thumbUrl: row.thumbKey ? (row.privateScope ? privateFileUrl(row.id, true) : storage.publicUrl(row.thumbKey)) : null,
    originalName: row.originalName,
    mimeType: row.mimeType,
    size: row.size,
    width: row.width,
    height: row.height,
    createdAt: row.createdAt.toISOString(),
  };
}

interface ProcessInput {
  buffer: Buffer;
  filename: string;
  mimeType: string;
  kind: UploadKind;
  uploadedBy: number | null;
  privateScope?: PrivateFileScope;
  watermarkAlreadyRemoved?: boolean;
}

/**
 * Images are re-encoded to WebP and given a thumbnail; anything else (a shop
 * licence PDF, say) is stored untouched. Re-encoding is what keeps the
 * storefront fast — the legacy catalogue linked full-size JPEGs straight from
 * the sheet.
 */
export async function processUpload(input: ProcessInput): Promise<UploadDTO> {
  const { buffer, filename, mimeType, kind, uploadedBy } = input;
  const privateScope = input.privateScope ?? (kind === 'certificate' ? 'credit' : null);
  const put = (key: string, content: Buffer, type: string) => privateScope ? putPrivateFile(key, content) : storage.put(key, content, type);

  if (buffer.byteLength > env.UPLOAD_MAX_BYTES) {
    throw badRequest(`حجم فایل بیشتر از حد مجاز است (حداکثر ${Math.floor(env.UPLOAD_MAX_BYTES / 1024 / 1024)} مگابایت).`);
  }
  if (!IMAGE_TYPES.has(mimeType) && !DOC_TYPES.has(mimeType)) {
    throw badRequest('فقط تصویر (JPG, PNG, WebP, GIF, AVIF) یا PDF قابل آپلود است.');
  }

  const id = randomUUID();
  const folder = `${kind}/${new Date().toISOString().slice(0, 7)}`;

  if (DOC_TYPES.has(mimeType)) {
    if (!isPdfDocument(buffer)) throw badRequest('ساختار فایل PDF معتبر نیست.');
    // Never trust a user-controlled extension on a document served publicly.
    const key = `${folder}/${id}.pdf`;
    const stored = await put(key, buffer, mimeType);
    const [row] = await db
      .insert(uploads)
      .values({
        kind,
        storageKey: key,
        originalName: filename.slice(0, 400),
        mimeType,
        size: stored.size,
        checksum: stored.checksum,
        uploadedBy,
        privateScope,
        privateOwnerId: privateScope ? uploadedBy : null,
      })
      .returning();
    if (!row) throw new Error('upload insert failed');
    return toUploadDTO(row);
  }

  // Animated GIFs lose their animation through the WebP pipeline unless we ask
  // for every frame, so pass `animated` through for them.
  const animated = mimeType === 'image/gif';
  let image = buffer;
  if (kind === 'product' && !privateScope && !animated && !input.watermarkAlreadyRemoved) {
    image = (await removeProductWatermark(buffer).catch(() => {
      // Preserve the existing upload flow if processing is unavailable.
      console.warn('Automatic product watermark processing failed');
      return null;
    })) ?? buffer;
  }
  const pipeline = sharp(image, { animated, failOn: 'none' }).rotate();
  const meta = await pipeline.metadata();

  const main = await pipeline
    .clone()
    .resize({
      width: MAX_EDGE[kind],
      height: MAX_EDGE[kind],
      fit: 'inside',
      withoutEnlargement: true,
    })
    .webp({ quality: 82, effort: 4 })
    .toBuffer();

  const thumb = await sharp(image, { failOn: 'none' })
    .rotate()
    .resize({ width: THUMB_EDGE, height: THUMB_EDGE, fit: 'inside', withoutEnlargement: true })
    .webp({ quality: 72, effort: 4 })
    .toBuffer();

  const key = `${folder}/${id}.webp`;
  const thumbKey = `${folder}/${id}_thumb.webp`;
  const stored = await put(key, main, 'image/webp');
  await put(thumbKey, thumb, 'image/webp');

  const [row] = await db
    .insert(uploads)
    .values({
      kind,
      storageKey: key,
      thumbKey,
      originalName: filename.slice(0, 400),
      mimeType: 'image/webp',
      size: stored.size,
      width: meta.width ?? null,
      height: meta.height ?? null,
      checksum: stored.checksum,
      uploadedBy,
      privateScope,
      privateOwnerId: privateScope ? uploadedBy : null,
    })
    .returning();
  if (!row) throw new Error('upload insert failed');
  return toUploadDTO(row);
}

/** Products that show a photo as their main picture or in their gallery. */
export function productsUsingPhoto(url: string): SQL {
  return or(eq(products.imageUrl, url), sql`${products.gallery} ? ${url}`)!;
}

/**
 * Deletes a file of the media library. Products that showed it lose the link
 * too, so shoppers never see an empty picture frame. Null when it is not there.
 */
export async function deleteUpload(id: number): Promise<{ unlinkedProducts: number } | null> {
  const [row] = await db.select().from(uploads).where(eq(uploads.id, id)).limit(1);
  if (!row) return null;
  if (row.privateScope) throw badRequest('مدارک خصوصی از کتابخانهٔ رسانه حذف نمی‌شوند.');
  const url = storage.publicUrl(row.storageKey);

  const unlinked = await db.transaction(async (tx) => {
    const touched = await tx.update(products).set({
      imageUrl: sql`nullif(${products.imageUrl}, ${url})`,
      gallery: sql`${products.gallery} - ${url}::text`,
      updatedAt: new Date(),
    }).where(productsUsingPhoto(url)).returning({ productId: products.productId, deletedAt: products.deletedAt });
    await tx.delete(uploads).where(eq(uploads.id, id));
    return touched.filter((product) => !product.deletedAt);
  });
  await storage.delete(row.storageKey).catch(() => {});
  if (row.thumbKey) await storage.delete(row.thumbKey).catch(() => {});

  if (unlinked.length) {
    invalidateCatalog();
    for (const { productId } of unlinked) {
      await enqueueCrmProductSync(productId, 'update', { source: 'photo-delete' }).catch(() => undefined);
    }
  }
  return { unlinkedProducts: unlinked.length };
}
