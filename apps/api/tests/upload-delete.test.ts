import assert from 'node:assert/strict';
import test from 'node:test';
import { PgDialect } from 'drizzle-orm/pg-core';
import { productsUsingPhoto } from '../src/services/uploads.js';

test('a deleted photo is looked for in the main picture and in the gallery', () => {
  const url = '/uploads/product/2026-12/a.webp';
  const { sql, params } = new PgDialect().sqlToQuery(productsUsingPhoto(url));
  assert.equal(sql, '("products"."image_url" = $1 or "products"."gallery" ? $2)');
  assert.deepEqual(params, [url, url]);
});
