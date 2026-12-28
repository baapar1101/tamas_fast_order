/**
 * The shop's sitemap for search engines (served at /sitemap.xml through the
 * web container's nginx). It lists the public landing pages, every category
 * and brand that has sellable products, and one URL per live product group.
 * Variants share their group's page, so only the group's root is listed.
 */
import { and, count, eq, gt, isNull, max, or, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { db } from '../db/client.js';
import { brands, categories, products } from '../db/schema.js';
import { catalogCache } from '../lib/cache.js';
import { shopSiteUrl } from '../lib/sites.js';

export interface SitemapEntry {
  /** A site path such as `/p/123` or `/shop?cat=Cases`. */
  path: string;
  lastmod?: Date | null;
  changefreq?: 'daily' | 'weekly' | 'monthly';
  priority?: number;
}

/** One sitemap file may hold at most 50,000 URLs. */
export const SITEMAP_URL_LIMIT = 50_000;

/** Landing pages that are always public. Campaign pages come and go, so they are left out. */
export const STATIC_SITEMAP_PATHS: readonly SitemapEntry[] = [
  { path: '/', changefreq: 'daily', priority: 1 },
  { path: '/shop', changefreq: 'daily', priority: 0.9 },
  { path: '/prices', changefreq: 'daily', priority: 0.6 },
  { path: '/club', changefreq: 'weekly', priority: 0.6 },
  { path: '/terms', changefreq: 'monthly', priority: 0.2 },
];

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export function shopFilterPath(param: 'cat' | 'brand', value: string): string {
  return `/shop?${new URLSearchParams({ [param]: value }).toString()}`;
}

export function productPath(productId: string): string {
  return `/p/${encodeURIComponent(productId)}`;
}

export function buildSitemapXml(baseUrl: string, entries: readonly SitemapEntry[]): string {
  const base = baseUrl.replace(/\/+$/, '');
  const seen = new Set<string>();
  const urls: string[] = [];
  for (const entry of entries) {
    if (urls.length >= SITEMAP_URL_LIMIT) break;
    const loc = `${base}${entry.path.startsWith('/') ? entry.path : `/${entry.path}`}`;
    if (seen.has(loc)) continue;
    seen.add(loc);
    const parts = [`<loc>${escapeXml(loc)}</loc>`];
    if (entry.lastmod && !Number.isNaN(entry.lastmod.getTime())) parts.push(`<lastmod>${entry.lastmod.toISOString()}</lastmod>`);
    if (entry.changefreq) parts.push(`<changefreq>${entry.changefreq}</changefreq>`);
    if (entry.priority != null) parts.push(`<priority>${entry.priority.toFixed(1)}</priority>`);
    urls.push(`  <url>${parts.join('')}</url>`);
  }
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    ...urls,
    '</urlset>',
    '',
  ].join('\n');
}

const liveProduct = () => and(isNull(products.deletedAt), eq(products.status, 'active'));
const inStock = () => or(gt(products.stock, 0), gt(products.kermanStock, 0), gt(products.tehranStock, 0));
const parentProduct = alias(products, 'parent_product');

async function sitemapEntries(): Promise<SitemapEntry[]> {
  // A product is its group's page unless it is a variant whose root is still live.
  const groupRoots = await db
    .select({ productId: products.productId, updatedAt: products.updatedAt })
    .from(products)
    .where(and(
      liveProduct(),
      or(
        isNull(products.parentProductId),
        eq(products.parentProductId, ''),
        sql`not exists (
          select 1 from ${products} as ${parentProduct}
          where ${parentProduct.productId} = ${products.parentProductId}
            and ${parentProduct.deletedAt} is null
            and ${parentProduct.status} = 'active'
        )`,
      ),
    ))
    .orderBy(sql`${products.updatedAt} desc`)
    .limit(SITEMAP_URL_LIMIT);

  const sellable = and(liveProduct(), gt(products.price, 0), inStock());
  const [categoryRows, brandRows] = await Promise.all([
    db
      .select({ name: categories.name, n: count(products.id), lastmod: max(products.updatedAt) })
      .from(categories)
      .innerJoin(products, eq(products.categoryId, categories.id))
      .where(and(isNull(categories.deletedAt), sellable))
      .groupBy(categories.id, categories.name, categories.sortOrder)
      .orderBy(categories.sortOrder),
    db
      .select({ name: brands.name, n: count(products.id), lastmod: max(products.updatedAt) })
      .from(brands)
      .innerJoin(products, eq(products.brandId, brands.id))
      .where(and(isNull(brands.deletedAt), sellable))
      .groupBy(brands.id, brands.name, brands.sortOrder)
      .orderBy(brands.sortOrder),
  ]);

  const latest = groupRoots[0]?.updatedAt ?? null;
  return [
    ...STATIC_SITEMAP_PATHS.map((entry) => (entry.changefreq === 'daily' ? { ...entry, lastmod: latest } : entry)),
    ...categoryRows.filter((row) => row.name && Number(row.n) > 0).map<SitemapEntry>((row) => ({
      path: shopFilterPath('cat', row.name), lastmod: row.lastmod, changefreq: 'daily', priority: 0.8,
    })),
    ...brandRows.filter((row) => row.name && Number(row.n) > 0).map<SitemapEntry>((row) => ({
      path: shopFilterPath('brand', row.name), lastmod: row.lastmod, changefreq: 'weekly', priority: 0.7,
    })),
    ...groupRoots.map<SitemapEntry>((row) => ({
      path: productPath(row.productId), lastmod: row.updatedAt, changefreq: 'weekly', priority: 0.6,
    })),
  ];
}

export async function shopSitemapXml(): Promise<string> {
  return catalogCache.wrap('sitemap.xml', async () => buildSitemapXml(shopSiteUrl(), await sitemapEntries())) as Promise<string>;
}
