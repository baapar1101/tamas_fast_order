import assert from 'node:assert/strict';
import test from 'node:test';
import { buildSitemapXml, productPath, shopFilterPath, SITEMAP_URL_LIMIT, STATIC_SITEMAP_PATHS } from '../src/services/seo.js';

test('the sitemap lists absolute, escaped and de-duplicated URLs with lastmod', () => {
  const xml = buildSitemapXml('https://tamasmarket.com/', [
    ...STATIC_SITEMAP_PATHS,
    { path: shopFilterPath('cat', 'Cases & Covers'), lastmod: new Date('2026-12-01T10:00:00.000Z'), changefreq: 'daily', priority: 0.8 },
    { path: shopFilterPath('brand', 'Anker') },
    { path: productPath('12/34') },
    { path: productPath('12/34') },
  ]);
  assert.match(xml, /^<\?xml version="1.0" encoding="UTF-8"\?>\n<urlset xmlns="http:\/\/www.sitemaps.org\/schemas\/sitemap\/0.9">/);
  assert.ok(xml.includes('<loc>https://tamasmarket.com/</loc>'));
  assert.ok(xml.includes('<loc>https://tamasmarket.com/shop?cat=Cases+%26+Covers</loc><lastmod>2026-12-01T10:00:00.000Z</lastmod><changefreq>daily</changefreq><priority>0.8</priority>'));
  assert.ok(xml.includes('<loc>https://tamasmarket.com/shop?brand=Anker</loc>'));
  assert.equal(xml.split('<loc>https://tamasmarket.com/p/12%2F34</loc>').length, 2);
  assert.ok(!/&(?!amp;|lt;|gt;|quot;|apos;)/.test(xml), 'every ampersand is escaped');
  assert.ok(xml.trimEnd().endsWith('</urlset>'));
});

test('Persian category names are percent-encoded and the URL limit is enforced', () => {
  assert.equal(shopFilterPath('cat', 'قاب گوشی'), `/shop?cat=${encodeURIComponent('قاب').replace(/%20/g, '+')}+${encodeURIComponent('گوشی')}`);
  const many = Array.from({ length: SITEMAP_URL_LIMIT + 5 }, (_, i) => ({ path: productPath(String(i)) }));
  const xml = buildSitemapXml('https://tamasmarket.com', many);
  assert.equal(xml.split('<url>').length - 1, SITEMAP_URL_LIMIT);
});
