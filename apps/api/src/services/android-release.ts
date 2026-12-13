import crypto from 'node:crypto';
import type { StorageAdapter } from './storage/index.js';

/**
 * Android APK releases for the website's download link. The file is larger
 * than the proxies' request limit, so the admin panel sends it in chunks that
 * wait in private storage until the last one arrives; the joined file must
 * match the SHA-256 the uploader computed before it is published.
 */
export const APK_CHUNK_BYTES = 4 * 1024 * 1024;
export const APK_MAX_BYTES = 200 * 1024 * 1024;
export const APK_MAX_CHUNKS = Math.ceil(APK_MAX_BYTES / APK_CHUNK_BYTES);
export const APK_CONTENT_TYPE = 'application/vnd.android.package-archive';

const VERSION = /^\d{1,3}\.\d{1,3}\.\d{1,3}$/;

export class AndroidReleaseError extends Error {}

type Store = Pick<StorageAdapter, 'put' | 'get' | 'delete' | 'publicUrl'>;

function assertVersion(version: string): void {
  if (!VERSION.test(version)) throw new AndroidReleaseError('نسخه باید به شکل 1.2.3 باشد.');
}

function assertTotal(total: number): void {
  if (!Number.isInteger(total) || total < 1 || total > APK_MAX_CHUNKS) throw new AndroidReleaseError('تعداد قطعه‌ها معتبر نیست.');
}

export const apkKey = (version: string) => `downloads/tamas-market-${version}.apk`;
const partKey = (version: string, index: number) => `private/android-release/${version}/${index}`;

export async function storeApkChunk(store: Store, version: string, index: number, total: number, chunk: Buffer): Promise<void> {
  assertVersion(version);
  assertTotal(total);
  if (!Number.isInteger(index) || index < 0 || index >= total) throw new AndroidReleaseError('شمارهٔ قطعه معتبر نیست.');
  if (chunk.length === 0 || chunk.length > APK_CHUNK_BYTES) throw new AndroidReleaseError('اندازهٔ قطعه معتبر نیست.');
  if (index < total - 1 && chunk.length !== APK_CHUNK_BYTES) throw new AndroidReleaseError('فقط قطعهٔ آخر می‌تواند کوچک‌تر باشد.');
  await store.put(partKey(version, index), chunk, 'application/octet-stream');
}

async function readAll(store: Store, key: string): Promise<Buffer | null> {
  const object = await store.get(key);
  if (!object) return null;
  const parts: Buffer[] = [];
  for await (const piece of object.stream) parts.push(Buffer.isBuffer(piece) ? piece : Buffer.from(piece));
  return Buffer.concat(parts);
}

/** A signed APK is a ZIP whose entries include AndroidManifest.xml. */
export function looksLikeApk(file: Buffer): boolean {
  return file.length > 4
    && file[0] === 0x50 && file[1] === 0x4b && file[2] === 0x03 && file[3] === 0x04
    && file.includes('AndroidManifest.xml');
}

export async function finishApk(store: Store, version: string, total: number, sha256: string) {
  assertVersion(version);
  assertTotal(total);
  const expected = sha256.trim().toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(expected)) throw new AndroidReleaseError('SHA-256 معتبر نیست.');

  const parts: Buffer[] = [];
  for (let index = 0; index < total; index++) {
    const part = await readAll(store, partKey(version, index));
    if (!part) throw new AndroidReleaseError(`قطعهٔ ${index + 1} دریافت نشده است.`);
    parts.push(part);
  }
  const file = Buffer.concat(parts);
  const actual = crypto.createHash('sha256').update(file).digest('hex');
  try {
    if (actual !== expected) throw new AndroidReleaseError('فایل کامل نرسید: SHA-256 یکسان نیست.');
    if (file.length > APK_MAX_BYTES || !looksLikeApk(file)) throw new AndroidReleaseError('فایل APK اندروید معتبر نیست.');
    const key = apkKey(version);
    await store.put(key, file, APK_CONTENT_TYPE);
    return { key, url: store.publicUrl(key), bytes: file.length, sha256: actual };
  } finally {
    await Promise.all(parts.map((_, index) => store.delete(partKey(version, index)).catch(() => undefined)));
  }
}
