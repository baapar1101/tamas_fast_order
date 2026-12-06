import assert from 'node:assert/strict';
import { test } from 'node:test';
import { changesProductIdentity, matchProductDuplicate, type DuplicateCandidate } from '../src/services/product-duplicates.js';

const existing = {
  productId: '02010104529',
  sku: '02010104529',
  title: 'کاور مگ سیف Redmi Note 15 Pro',
  model: null,
  color: 'میکس',
  colorEn: null,
  type: 'simple',
  digikalaLink: null,
};

test('a price-only edit does not re-run the duplicate check', () => {
  assert.equal(changesProductIdentity(existing, {}), false);
  assert.equal(changesProductIdentity(existing, { title: existing.title, sku: existing.sku }), false);
  assert.equal(changesProductIdentity(existing, { model: null }), false);
  assert.equal(changesProductIdentity({ ...existing, parentProductId: null }, { parentProductId: '', model: '', colorEn: '' }), false);
});

test('changing a code, title, colour or source link re-runs it', () => {
  assert.equal(changesProductIdentity(existing, { sku: '02010104530' }), true);
  assert.equal(changesProductIdentity(existing, { title: 'کاور دیگر' }), true);
  assert.equal(changesProductIdentity(existing, { color: 'مشکی' }), true);
  assert.equal(changesProductIdentity(existing, { digikalaLink: 'https://www.digikala.com/product/dkp-1/' }), true);
  assert.equal(changesProductIdentity(existing, { parentProductId: '01010113066' }), true);
});

const poco: DuplicateCandidate = {
  id: 1,
  productId: '01010113066',
  parentProductId: null,
  categoryId: 2,
  brandId: 3,
  sku: '01010113066',
  title: 'Poco C71 64/3 GB Global',
  model: 'POCO C71 64/3 GB Global',
  type: 'physical',
  color: 'مشکی',
  colorEn: 'Black',
  digikalaLink: 'https://www.digikala.com/product/dkp-123456/',
};
const gold: DuplicateCandidate = {
  ...poco, id: 2, parentProductId: poco.productId, productId: '01010113149', sku: '01010113149', color: 'طلایی', colorEn: 'Gold',
};
const blue = {
  ...gold, id: 3, productId: '01010113067', sku: '01010113067', color: 'آبی', colorEn: 'Blue',
  digikalaLink: `${poco.digikalaLink}?vendor=2`,
};

test('different colours of the same phone can share their source page', () => {
  const options = { phoneVariants: true };
  assert.equal(matchProductDuplicate([poco, gold], blue, undefined, options), null);
  assert.equal(matchProductDuplicate([gold, blue], poco, undefined, options), null);
  assert.equal(matchProductDuplicate([poco, gold, blue], blue, blue.id, options), null);
  assert.equal(matchProductDuplicate([poco, gold], { ...blue, color: 'طلایی' }, undefined, options)?.reason, 'identity');
  assert.equal(matchProductDuplicate([gold], { ...blue, color: null, colorEn: 'Gold' }, undefined, options)?.reason, 'identity');
  assert.equal(matchProductDuplicate([poco, gold], { ...blue, sku: gold.sku }, undefined, options)?.reason, 'sku');
  assert.equal(matchProductDuplicate([poco, gold], { ...blue, productId: gold.productId }, undefined, options)?.reason, 'productId');
});

test('a shared source is still a conflict for unrelated products and unspecified colours', () => {
  const options = { phoneVariants: true };
  assert.equal(matchProductDuplicate([gold], { ...blue, parentProductId: null, title: 'Poco C71 128/4 GB Global' }, undefined, options)?.reason, 'source');
  assert.equal(matchProductDuplicate([gold], { ...blue, brandId: 5 }, undefined, options)?.reason, 'source');
  assert.equal(matchProductDuplicate([gold], { ...blue, color: null, colorEn: null }, undefined, options)?.reason, 'source');
  assert.equal(matchProductDuplicate([gold], blue)?.reason, 'source');
});
