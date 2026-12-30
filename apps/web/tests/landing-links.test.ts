import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DEFAULT_LANDING_CONFIG, newLandingSection } from '@tamas/shared';
import { featuredQuery, featuredShopHref, hasCatalogParams, shopHref } from '../src/storefront/landing/shopLinks.ts';

test('home links with catalog filters belong to the catalog', () => {
  assert.equal(hasCatalogParams('?brand=Apple'), true);
  assert.equal(hasCatalogParams('?tab=cart'), true);
  assert.equal(hasCatalogParams('?utm_source=sms'), false);
  assert.equal(hasCatalogParams(''), false);
});

test('old banner links are sent to the catalog', () => {
  assert.equal(shopHref('/?brand=Apple'), '/shop?brand=Apple');
  assert.equal(shopHref('/#cart'), '/shop#cart');
  assert.equal(shopHref('/p/1040012345'), '/p/1040012345');
  assert.equal(shopHref('https://example.com/x'), 'https://example.com/x');
});

test('featured sections query and link the same products', () => {
  const section = newLandingSection('featured', 'f');
  if (section.type !== 'featured') throw new Error('type');
  assert.equal(featuredQuery(section).promotion, true);
  assert.equal(featuredShopHref(section), '/shop?promo=1');
  const byBrand = { ...section, source: 'brand' as const, value: 'Samsung' };
  assert.deepEqual(featuredQuery(byBrand).brands, ['Samsung']);
  assert.equal(featuredShopHref(byBrand), '/shop?brand=Samsung');
  const chargers = { ...byBrand, value: 'Samsung,Apple,Xiaomi', category: 'Adapter,Cable' };
  assert.deepEqual(featuredQuery(chargers).brands, ['Samsung', 'Apple', 'Xiaomi']);
  assert.equal(featuredQuery(chargers).category, 'Adapter,Cable');
  assert.equal(featuredShopHref(chargers), '/shop?cat=Adapter%2CCable&brand=Samsung%2CApple%2CXiaomi');
  const newest = { ...section, source: 'newest' as const };
  assert.equal(featuredShopHref(newest), '/shop?sort=newest');
});

test('home product sections link to the same category, brands and sales order they display', () => {
  const sections = DEFAULT_LANDING_CONFIG.sections.filter((section) => section.type === 'featured');
  assert.deepEqual(sections.map(featuredShopHref), [
    '/shop?cat=Mobile+phones&brand=Samsung',
    '/shop?cat=Mobile+phones&brand=Xiaomi',
    '/shop?sort=best_selling',
  ]);
  assert.deepEqual(sections.map((section) => {
    const { category, brands, sort } = featuredQuery(section);
    return { category, brands, sort };
  }), [
    { category: 'Mobile phones', brands: ['Samsung'], sort: 'featured' },
    { category: 'Mobile phones', brands: ['Xiaomi'], sort: 'featured' },
    { category: undefined, brands: undefined, sort: 'best_selling' },
  ]);
});
