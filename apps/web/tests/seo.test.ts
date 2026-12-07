import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  absoluteUrl, breadcrumbJsonLd, isPrivatePath, metaDescription, productBreadcrumbs, productJsonLd, shopCanonicalPath,
} from '../src/lib/seo.js';

const product = {
  productId: 'A100',
  title: 'شارژر انکر ۲۰ وات',
  sku: 'ANK-20',
  description: '<p>شارژر  سریع</p>',
  imageUrl: '/uploads/a.webp',
  gallery: ['/uploads/a.webp', 'https://cdn.example/b.webp'],
  brandName: 'Anker', brandFaName: 'انکر',
  categoryName: 'Chargers', categoryFaName: 'شارژر',
};

test('admin, account, cart/checkout and payment pages are private; shop pages are not', () => {
  for (const path of ['/admin', '/admin/products', '/account', '/account/wallet', '/checkout', '/payment/result', '/pay-connect', '/pay-return', '/wallet', '/credit', '/orders']) {
    assert.equal(isPrivatePath(path), true, path);
  }
  for (const path of ['/', '/shop', '/p/A100', '/prices', '/terms', '/flash-sale', '/accountant']) {
    assert.equal(isPrivatePath(path), false, path);
  }
});

test('shop listings canonicalise to one category or brand URL; searches are not indexed', () => {
  assert.equal(shopCanonicalPath(new URLSearchParams('cat=Chargers&sort=price&view=list&tab=home')), '/shop?cat=Chargers');
  assert.equal(shopCanonicalPath(new URLSearchParams('brand=Anker&promo=1')), '/shop?brand=Anker');
  assert.equal(shopCanonicalPath(new URLSearchParams('brand=Anker,Baseus')), '/shop');
  assert.equal(shopCanonicalPath(new URLSearchParams('q=کابل')), null);
  assert.equal(shopCanonicalPath(new URLSearchParams('')), '/shop');
});

test('product structured data never carries a price or offer', () => {
  const data = productJsonLd(product, '/p/A100');
  assert.equal(data['@type'], 'Product');
  assert.equal(data.url, 'https://tamasmarket.com/p/A100');
  assert.deepEqual(data.image, ['https://tamasmarket.com/uploads/a.webp', 'https://cdn.example/b.webp']);
  assert.deepEqual(data.brand, { '@type': 'Brand', name: 'انکر' });
  assert.equal(data.description, 'شارژر سریع');
  const text = JSON.stringify(data);
  assert.ok(!/offers|price|Offer/i.test(text), text);
});

test('breadcrumbs go home → category → product with absolute URLs', () => {
  const crumbs = breadcrumbJsonLd(productBreadcrumbs(product, '/p/A100')) as { itemListElement: Array<{ position: number; item: string }> };
  assert.deepEqual(crumbs.itemListElement.map((c) => [c.position, c.item]), [
    [1, 'https://tamasmarket.com/'],
    [2, 'https://tamasmarket.com/shop?cat=Chargers'],
    [3, 'https://tamasmarket.com/p/A100'],
  ]);
  assert.equal(absoluteUrl('https://x.test/a'), 'https://x.test/a');
});

test('meta descriptions are plain text and at most ~160 characters', () => {
  assert.ok(metaDescription('ا '.repeat(200)).length <= 161);
  assert.equal(metaDescription('', 'fallback'), 'fallback');
});

test('robots.txt points at the sitemap nginx serves and keeps the catalogue API crawlable', () => {
  const robots = readFileSync(new URL('../public/robots.txt', import.meta.url), 'utf8');
  const nginx = readFileSync(new URL('../../../docker/nginx.conf.template', import.meta.url), 'utf8');
  assert.match(robots, /^Sitemap: https:\/\/tamasmarket\.com\/sitemap\.xml$/m);
  for (const path of ['/admin', '/account', '/checkout']) assert.match(robots, new RegExp(`^Disallow: ${path}$`, 'm'));
  assert.ok(!/^Disallow: \/api\/?$/m.test(robots), 'the storefront renders from /api/catalog');
  assert.ok(nginx.includes('location = /robots.txt'));
  assert.ok(nginx.includes('location = /sitemap.xml'));
  assert.ok(nginx.includes('/api/seo/sitemap.xml'));
});
