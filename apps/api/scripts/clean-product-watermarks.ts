import { asc, and, eq, isNull, or, sql } from 'drizzle-orm';
import { closeDb, db } from '../src/db/client.js';
import { products } from '../src/db/schema.js';
import { env } from '../src/env.js';
import { localizeOwnImageUrl, normalizeStoredImageUrl } from '../src/lib/product-image-url.js';
import { checkProductWatermarkWorker, removeProductWatermark } from '../src/services/product-watermark.js';
import { safeStorageKey, storage } from '../src/services/storage/index.js';
import { processUpload } from '../src/services/uploads.js';

type Source = { key: string } | { url: string };
class MissingPhoto extends Error {}
const publicBase = env.STORAGE_PUBLIC_URL.replace(/\/$/, '');
const site = new URL(env.PUBLIC_SITE_URL);
const photoExtension = /\.(?:avif|gif|jpe?g|png|webp)$/i;
const digikalaHosts = new Set(['dkstatics-public.digikala.com', 'dkstatics-public-2.digikala.com']);

function getSource(reference: string): Source | null {
  const normalized = normalizeStoredImageUrl(localizeOwnImageUrl(reference, site.href, publicBase), publicBase);
  const path = normalized.split(/[?#]/, 1)[0] ?? '';
  if (path.startsWith(`${publicBase}/product/`)) {
    const key = safeStorageKey(path.slice(publicBase.length + 1));
    return key && photoExtension.test(key) ? { key } : null;
  }
  const url = URL.parse(reference, site.href);
  if (!url || url.protocol !== 'https:' || url.username || url.password) return null;
  if (url.origin === site.origin && url.pathname.startsWith('/assets/') && photoExtension.test(url.pathname)) {
    return { url: `${site.origin}${url.pathname}` };
  }
  if (digikalaHosts.has(url.hostname) && !url.port && photoExtension.test(url.pathname)) {
    return { url: `${url.origin}${url.pathname}${url.search}` };
  }
  return null;
}

async function readPhoto(source: Source): Promise<Buffer> {
  let stream: AsyncIterable<Uint8Array>;
  if ('key' in source) {
    const object = await storage.get(source.key);
    if (!object) throw new MissingPhoto();
    if (object.size > env.UPLOAD_MAX_BYTES) {
      object.stream.destroy();
      throw new Error('too-large');
    }
    stream = object.stream;
  } else {
    const response = await fetch(source.url, { redirect: 'error', signal: AbortSignal.timeout(12_000) });
    if (!response.ok || !response.body || !response.headers.get('content-type')?.startsWith('image/')) {
      await response.body?.cancel();
      if (response.status === 404) throw new MissingPhoto();
      throw new Error('bad-response');
    }
    stream = response.body;
  }
  const parts: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of stream) {
    size += chunk.byteLength;
    if (size > env.UPLOAD_MAX_BYTES) throw new Error('too-large');
    parts.push(chunk);
  }
  return Buffer.concat(parts, size);
}

async function replaceReferences(references: Set<string>, replacement: string): Promise<string[]> {
  return db.transaction(async (tx) => {
    const changed = new Set<string>();
    for (const reference of references) {
      const rows = await tx.update(products).set({
        imageUrl: sql`CASE WHEN ${products.imageUrl} = ${reference} THEN ${replacement} ELSE ${products.imageUrl} END`,
        gallery: sql`CASE WHEN ${products.gallery} ? ${reference} THEN (
          SELECT jsonb_agg(CASE WHEN item = to_jsonb(${reference}::text)
            THEN to_jsonb(${replacement}::text) ELSE item END ORDER BY position)
          FROM jsonb_array_elements(${products.gallery}) WITH ORDINALITY AS g(item, position)
        ) ELSE ${products.gallery} END`,
        updatedAt: new Date(),
      }).where(and(
        isNull(products.deletedAt),
        or(eq(products.imageUrl, reference), sql`${products.gallery} ? ${reference}`),
      )).returning({ productId: products.productId });
      for (const row of rows) changed.add(row.productId);
    }
    return [...changed];
  });
}

async function main() {
  const args = process.argv.slice(2);
  const apply = args[0] === '--apply';
  const limit = args[0] === '--limit' ? Number(args[1]) : undefined;
  if (args.length && !(apply && args.length === 1) &&
      !(args.length === 2 && limit && Number.isSafeInteger(limit) && limit > 0)) {
    throw new Error('Usage: clean-product-watermarks.js [--apply | --limit COUNT]');
  }

  await checkProductWatermarkWorker();
  const rows = await db.select({ imageUrl: products.imageUrl, gallery: products.gallery })
    .from(products).where(isNull(products.deletedAt)).orderBy(asc(products.id));
  const urls = new Set(rows.flatMap(({ imageUrl, gallery }) => [imageUrl, ...gallery]).filter((value): value is string => Boolean(value)));
  const sources = new Map<string, { source: Source; references: Set<string> }>();
  let unsupported = 0;
  for (const reference of urls) {
    const source = getSource(reference);
    if (!source) {
      unsupported++;
      continue;
    }
    const id = 'key' in source ? source.key : source.url;
    const existing = sources.get(id);
    if (existing) existing.references.add(reference);
    else sources.set(id, { source, references: new Set([reference]) });
  }
  const queue = Array.from(sources.values()).slice(0, limit ?? sources.size);
  const counts = { apply, products: rows.length, total: sources.size, unsupported, queued: queue.length,
    scanned: 0, matched: 0, replaced: 0, unlinked: 0, missing: 0, failed: 0 };
  const changedProducts = new Set<string>();
  console.log('WATERMARK_START', JSON.stringify(counts));
  let cursor = 0;
  async function scan() {
    while (cursor < queue.length) {
      const entry = queue[cursor++]!;
      let stage = 'read';
      try {
        const input = await readPhoto(entry.source);
        stage = 'detect';
        const cleaned = await removeProductWatermark(input);
        if (cleaned) {
          counts.matched++;
          if (apply) {
            stage = 'verify';
            if (await removeProductWatermark(cleaned)) throw new Error('logo still matches');
            stage = 'store';
            const upload = await processUpload({
              kind: 'product', buffer: cleaned, mimeType: 'image/png', uploadedBy: null,
              filename: 'product-photo-cleaned.png', watermarkAlreadyRemoved: true,
            });
            stage = 'link';
            const touched = await replaceReferences(entry.references, upload.url);
            if (touched.length) counts.replaced++;
            else counts.unlinked++;
            for (const id of touched) changedProducts.add(id);
            console.log('WATERMARK_REPLACEMENT', JSON.stringify({ after: upload.url, products: touched }));
          }
        }
      } catch (error) {
        if (error instanceof MissingPhoto) counts.missing++;
        else {
          counts.failed++;
          if (counts.failed <= 12) console.log('WATERMARK_SKIP', JSON.stringify({
            stage, source: 'key' in entry.source ? entry.source.key : new URL(entry.source.url).hostname,
          }));
        }
      }
      counts.scanned++;
      if (counts.scanned % 100 === 0) console.log('WATERMARK_PROGRESS', JSON.stringify(counts));
    }
  }
  await Promise.all([scan(), scan()]);
  console.log('WATERMARK_DONE', JSON.stringify({ ...counts, changedProducts: changedProducts.size }));
  if (counts.failed) process.exitCode = 1;
}

try {
  await main();
} catch {
  console.error('WATERMARK_ERROR The job could not finish');
  process.exitCode = 1;
} finally {
  await closeDb();
}
