/**
 * Search-engine tags for the storefront (a client-rendered SPA; Google renders
 * the JavaScript). Pages call `useSeo` for their title, description,
 * canonical URL, Open Graph tags and JSON-LD; `privateRobots` keeps the admin,
 * account, cart/checkout and payment pages out of the index.
 *
 * Prices are for approved partners only, so product structured data never
 * carries a price or an offer.
 */
import { useEffect } from 'react';

export const SHOP_ORIGIN = 'https://tamasmarket.com';
export const SHOP_NAME = 'تماس مارکت';
export const DEFAULT_DESCRIPTION = 'تماس مارکت، مرجع تخصصی فروش عمدهٔ لوازم جانبی موبایل و کالای دیجیتال برای همکاران و فروشگاه‌ها.';
const DEFAULT_IMAGE = `${SHOP_ORIGIN}/icons/pwa-512.png`;

const PRIVATE_PREFIXES = [
  '/admin', '/account', '/checkout', '/payment', '/pay-connect', '/pay-return',
  '/orders', '/profile', '/wallet', '/credit',
];

/** Pages that must never appear in search results. */
export function isPrivatePath(pathname: string): boolean {
  return PRIVATE_PREFIXES.some((prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`));
}

export function absoluteUrl(path: string, origin = SHOP_ORIGIN): string {
  if (/^https?:\/\//i.test(path)) return path;
  return `${origin}${path.startsWith('/') ? path : `/${path}`}`;
}

/**
 * The one URL each shop listing is indexed under: a category or a single brand
 * (as in the sitemap); sort, view, tab and promo filters fold into it.
 * Search results are not indexed at all (null).
 */
export function shopCanonicalPath(params: URLSearchParams): string | null {
  if ((params.get('q') ?? '').trim()) return null;
  const cat = params.get('cat');
  if (cat) return `/shop?${new URLSearchParams({ cat }).toString()}`;
  const brand = params.get('brand');
  if (brand && !brand.includes(',')) return `/shop?${new URLSearchParams({ brand }).toString()}`;
  return '/shop';
}

/** Plain text for a meta description: no tags, collapsed spaces, at most ~160 characters. */
export function metaDescription(text: string | null | undefined, fallback = DEFAULT_DESCRIPTION): string {
  const plain = (text ?? '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
  if (!plain) return fallback;
  if (plain.length <= 160) return plain;
  const cut = plain.slice(0, 157);
  const lastSpace = cut.lastIndexOf(' ');
  return `${(lastSpace > 100 ? cut.slice(0, lastSpace) : cut).trim()}…`;
}

export interface SeoProduct {
  productId: string;
  title: string;
  sku?: string | null;
  model?: string | null;
  description?: string | null;
  subTitle?: string | null;
  imageUrl?: string | null;
  gallery?: readonly string[] | null;
  brandName?: string | null;
  brandFaName?: string | null;
  categoryName?: string | null;
  categoryFaName?: string | null;
  colorFa?: string | null;
}

export function productDescription(product: SeoProduct): string {
  const brand = product.brandFaName || product.brandName;
  const fallback = `خرید عمدهٔ ${product.title}${brand ? ` (${brand})` : ''} از ${SHOP_NAME}؛ قیمت همکاری پس از ورود به حساب همکار.`;
  return metaDescription(product.description || product.subTitle, fallback);
}

function productImages(product: SeoProduct): string[] {
  const list = [product.imageUrl, ...(product.gallery ?? [])]
    .filter((url): url is string => typeof url === 'string' && url.trim() !== '')
    .map((url) => absoluteUrl(url));
  return [...new Set(list)].slice(0, 6);
}

export function productImage(product: SeoProduct): string | null {
  return productImages(product)[0] ?? null;
}

export function breadcrumbJsonLd(items: ReadonlyArray<{ name: string; path: string }>): Record<string, unknown> {
  return {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: items.map((item, index) => ({
      '@type': 'ListItem',
      position: index + 1,
      name: item.name,
      item: absoluteUrl(item.path),
    })),
  };
}

/** Product structured data without any price or offer (prices are for partners only). */
export function productJsonLd(product: SeoProduct, canonicalPath: string): Record<string, unknown> {
  const brand = product.brandFaName || product.brandName;
  const data: Record<string, unknown> = {
    '@context': 'https://schema.org',
    '@type': 'Product',
    name: product.title,
    url: absoluteUrl(canonicalPath),
    productID: product.productId,
    description: productDescription(product),
  };
  const images = productImages(product);
  if (images.length) data.image = images;
  if (product.sku) data.sku = product.sku;
  if (product.model) data.model = product.model;
  if (brand) data.brand = { '@type': 'Brand', name: brand };
  const category = product.categoryFaName || product.categoryName;
  if (category) data.category = category;
  if (product.colorFa) data.color = product.colorFa;
  return data;
}

export function productBreadcrumbs(product: SeoProduct, canonicalPath: string): Array<{ name: string; path: string }> {
  const items = [{ name: SHOP_NAME, path: '/' }];
  if (product.categoryName) {
    items.push({
      name: product.categoryFaName || product.categoryName,
      path: `/shop?${new URLSearchParams({ cat: product.categoryName }).toString()}`,
    });
  }
  items.push({ name: product.title, path: canonicalPath });
  return items;
}

export interface SeoOptions {
  /** Full document title; leave out to keep the page's own. */
  title?: string;
  description?: string;
  /** Site path of the canonical URL; null means "do not index this page". */
  canonicalPath?: string | null;
  image?: string | null;
  type?: 'website' | 'product';
  jsonLd?: ReadonlyArray<Record<string, unknown>>;
  /** Skip everything until the page's data has loaded. */
  enabled?: boolean;
}

type Restore = () => void;

function upsertMeta(attr: 'name' | 'property', key: string, content: string): Restore {
  let el = document.head.querySelector<HTMLMetaElement>(`meta[${attr}="${key}"]`);
  const created = !el;
  const previous = el?.getAttribute('content') ?? null;
  if (!el) {
    el = document.createElement('meta');
    el.setAttribute(attr, key);
    document.head.appendChild(el);
  }
  el.setAttribute('content', content);
  const node = el;
  return () => {
    if (created) node.remove();
    else if (previous != null) node.setAttribute('content', previous);
  };
}

function upsertCanonical(href: string): Restore {
  let el = document.head.querySelector<HTMLLinkElement>('link[rel="canonical"]');
  const created = !el;
  const previous = el?.getAttribute('href') ?? null;
  if (!el) {
    el = document.createElement('link');
    el.rel = 'canonical';
    document.head.appendChild(el);
  }
  el.href = href;
  const node = el;
  return () => {
    if (created) node.remove();
    else if (previous != null) node.setAttribute('href', previous);
  };
}

/** Sets the page's search and sharing tags while it is mounted, then puts the old ones back. */
export function useSeo(options: SeoOptions): void {
  const { title, description, canonicalPath, image, type = 'website', jsonLd, enabled = true } = options;
  const jsonLdText = jsonLd?.length ? JSON.stringify(jsonLd.length === 1 ? jsonLd[0] : jsonLd) : '';
  useEffect(() => {
    if (!enabled || typeof document === 'undefined') return;
    const restores: Restore[] = [];
    if (title) {
      const previous = document.title;
      document.title = title;
      restores.push(() => { document.title = previous; });
      restores.push(upsertMeta('property', 'og:title', title));
    }
    if (description) {
      restores.push(upsertMeta('name', 'description', description));
      restores.push(upsertMeta('property', 'og:description', description));
    }
    if (canonicalPath === null) {
      restores.push(upsertMeta('name', 'robots', 'noindex, follow'));
    } else if (canonicalPath) {
      const url = absoluteUrl(canonicalPath);
      restores.push(upsertCanonical(url));
      restores.push(upsertMeta('property', 'og:url', url));
    }
    restores.push(upsertMeta('property', 'og:type', type));
    restores.push(upsertMeta('property', 'og:image', image || DEFAULT_IMAGE));
    if (jsonLdText) {
      const script = document.createElement('script');
      script.type = 'application/ld+json';
      script.dataset.seo = 'page';
      script.textContent = jsonLdText.replace(/</g, '\\u003c');
      document.head.appendChild(script);
      restores.push(() => script.remove());
    }
    return () => { for (const restore of restores.reverse()) restore(); };
  }, [enabled, title, description, canonicalPath, image, type, jsonLdText]);
}

/**
 * Route-wide robots tag: private pages get `noindex, nofollow`; public routes
 * without a page-specific canonical get one for their own path.
 */
export function useRouteRobots(pathname: string, search: string): void {
  const isPrivate = isPrivatePath(pathname);
  // Product and shop pages set their own canonical (useSeo in those pages).
  const ownCanonical = pathname === '/shop' || pathname.startsWith('/p/');
  const listParam = pathname === '/prices' ? new URLSearchParams(search).get('list') : null;
  const canonical = isPrivate || ownCanonical
    ? ''
    : listParam ? `${pathname}?${new URLSearchParams({ list: listParam }).toString()}` : pathname;
  useEffect(() => {
    if (typeof document === 'undefined') return;
    const restores: Restore[] = [];
    if (isPrivate) restores.push(upsertMeta('name', 'robots', 'noindex, nofollow'));
    if (canonical) restores.push(upsertCanonical(absoluteUrl(canonical)));
    return () => { for (const restore of restores.reverse()) restore(); };
  }, [isPrivate, canonical]);
}
