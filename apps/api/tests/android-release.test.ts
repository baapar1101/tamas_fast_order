import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { Readable } from 'node:stream';
import {
  APK_CHUNK_BYTES,
  APK_CONTENT_TYPE,
  AndroidReleaseError,
  finishApk,
  storeApkChunk,
} from '../src/services/android-release.js';

function memoryStore() {
  const files = new Map<string, { body: Buffer; type: string }>();
  return {
    files,
    async put(key: string, body: Buffer, type: string) {
      files.set(key, { body: Buffer.from(body), type });
      return { size: body.length, checksum: '' };
    },
    async get(key: string) {
      const file = files.get(key);
      return file ? { stream: Readable.from([file.body]), size: file.body.length, contentType: file.type } : null;
    },
    async delete(key: string) {
      files.delete(key);
    },
    publicUrl: (key: string) => `/uploads/${key}`,
  };
}

function fakeApk(bytes: number): Buffer {
  const file = crypto.randomBytes(bytes);
  file.write('PK\u0003\u0004', 0, 'latin1');
  file.write('AndroidManifest.xml', 100, 'latin1');
  return file;
}

async function upload(store: ReturnType<typeof memoryStore>, version: string, file: Buffer) {
  const total = Math.ceil(file.length / APK_CHUNK_BYTES);
  for (let index = 0; index < total; index++) {
    await storeApkChunk(store, version, index, total, file.subarray(index * APK_CHUNK_BYTES, (index + 1) * APK_CHUNK_BYTES));
  }
  return total;
}

test('a chunked APK is joined, checked and published under downloads/', async () => {
  const store = memoryStore();
  const file = fakeApk(APK_CHUNK_BYTES * 2 + 12345);
  const total = await upload(store, '1.1.1', file);
  assert.equal(total, 3);
  const sha256 = crypto.createHash('sha256').update(file).digest('hex');

  const result = await finishApk(store, '1.1.1', total, sha256);
  assert.deepEqual(result, { key: 'downloads/tamas-market-1.1.1.apk', url: '/uploads/downloads/tamas-market-1.1.1.apk', bytes: file.length, sha256 });
  const published = store.files.get('downloads/tamas-market-1.1.1.apk');
  assert.ok(published?.body.equals(file));
  assert.equal(published?.type, APK_CONTENT_TYPE);
  // The temporary chunks are gone and were never under a public key.
  assert.deepEqual([...store.files.keys()], ['downloads/tamas-market-1.1.1.apk']);
});

test('a wrong checksum, a missing chunk or a non-APK file is refused and nothing is published', async () => {
  const file = fakeApk(APK_CHUNK_BYTES + 10);
  const sha256 = crypto.createHash('sha256').update(file).digest('hex');

  const wrong = memoryStore();
  const total = await upload(wrong, '1.1.1', file);
  await assert.rejects(finishApk(wrong, '1.1.1', total, '0'.repeat(64)), AndroidReleaseError);
  assert.equal(wrong.files.size, 0);

  const missing = memoryStore();
  await storeApkChunk(missing, '1.1.1', 0, 2, file.subarray(0, APK_CHUNK_BYTES));
  await assert.rejects(finishApk(missing, '1.1.1', 2, sha256), /قطعهٔ ۲|قطعهٔ 2/);

  const notApk = memoryStore();
  const text = Buffer.from('hello');
  await storeApkChunk(notApk, '1.1.1', 0, 1, text);
  await assert.rejects(finishApk(notApk, '1.1.1', 1, crypto.createHash('sha256').update(text).digest('hex')), /APK/);
  assert.equal(notApk.files.has('downloads/tamas-market-1.1.1.apk'), false);
});

test('chunk and version input is validated', async () => {
  const store = memoryStore();
  await assert.rejects(storeApkChunk(store, '../x', 0, 1, Buffer.from('a')), AndroidReleaseError);
  await assert.rejects(storeApkChunk(store, '1.1.1', 1, 1, Buffer.from('a')), AndroidReleaseError);
  await assert.rejects(storeApkChunk(store, '1.1.1', 0, 2, Buffer.from('short')), AndroidReleaseError);
  await assert.rejects(storeApkChunk(store, '1.1.1', 0, 1, Buffer.alloc(APK_CHUNK_BYTES + 1)), AndroidReleaseError);
  assert.equal(store.files.size, 0);
});
