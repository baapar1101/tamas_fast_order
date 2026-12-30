import { z } from 'zod';
import { readLimitedText, validatePublicUrl } from '../target-tracking.js';
import { normaliseText } from '../supplier-pricing.js';

/** One colour of one product, as a site's catalogue lists it. */
export interface CatalogItem {
  itemKey: string;
  productKey: string;
  url: string;
  title: string;
  colorLabels: string[];
  /** Toman; null when the site shows no price. */
  price: number | null;
  quantity: number;
  inStock: boolean;
}

/** Reads a tracked site's whole phone catalogue in a handful of requests. */
export interface CatalogReader {
  hosts: string[];
  /** The product a page address belongs to, or null when it is not a product page. */
  productKey(url: string): string | null;
  read(): Promise<CatalogItem[]>;
}

const USER_AGENT = 'Mozilla/5.0 (compatible; TamasTrackingBot/3.0)';
const MAX_PAGES = 20;
const PAGE_PAUSE_MS = 700;

async function postCatalog(endpoint: string, body: unknown): Promise<unknown> {
  const url = await validatePublicUrl(endpoint);
  const response = await fetch(url, {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(20_000),
    headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'User-Agent': USER_AGENT },
    body: JSON.stringify(body),
  });
  if (!response.ok) throw new Error(`سایت خطای HTTP ${response.status} داد.`);
  try {
    return JSON.parse(await readLimitedText(response));
  } catch (error) {
    if (error instanceof SyntaxError) throw new Error('پاسخ سایت قابل خواندن نبود.', { cause: error });
    throw error;
  }
}

function parsePage<T>(schema: z.ZodType<T>, raw: unknown): T {
  const parsed = schema.safeParse(raw);
  if (!parsed.success) throw new Error('شکل پاسخ سایت عوض شده است و باید دوباره با آن هماهنگ شود.');
  return parsed.data;
}

const pause = () => new Promise((resolve) => setTimeout(resolve, PAGE_PAUSE_MS));
const labels = (names: string[]) => [...new Set(names.map((name) => name.trim()).filter(Boolean))];

/**
 * A site may sell one colour under several warranties. They are one item here:
 * the cheapest offer that can be bought, with its own quantity.
 */
export function mergeOffers(items: CatalogItem[]): CatalogItem[] {
  const merged = new Map<string, CatalogItem>();
  const better = (a: CatalogItem, b: CatalogItem) => {
    if (a.inStock !== b.inStock) return a.inStock;
    if ((a.price === null) !== (b.price === null)) return a.price !== null;
    return (a.price ?? 0) < (b.price ?? 0) || (a.price === b.price && a.quantity > b.quantity);
  };
  for (const item of items) {
    const current = merged.get(item.itemKey);
    if (!current || better(item, current)) merged.set(item.itemKey, item);
  }
  return [...merged.values()];
}

/* ------------------------------ Hamrahtel ------------------------------ */

const HAMRAH_API = 'https://core-api.hamrahtel.com/graphql/';
const HAMRAH_CATEGORIES = '{ categories(first: 100) { edges { node { id slug } } } }';
const HAMRAH_PAGE = `query TamasCatalog($category: ID!, $after: String) {
  products(first: 50, after: $after, filter: { categories: [$category] }) {
    pageInfo { hasNextPage endCursor }
    edges { node {
      name slug isAvailable isAvailableForPurchase
      variants {
        name quantityAvailable
        attributes { attribute { slug } values { name } }
        pricing { price { gross { amount currency } } }
      }
    } }
  }
}`;

const hamrahCategories = z.object({
  data: z.object({ categories: z.object({ edges: z.array(z.object({ node: z.object({ id: z.string(), slug: z.string() }) })) }) }),
});
const hamrahPage = z.object({
  errors: z.array(z.unknown()).max(0).optional(),
  data: z.object({ products: z.object({
    pageInfo: z.object({ hasNextPage: z.boolean(), endCursor: z.string().nullable() }),
    edges: z.array(z.object({ node: z.object({
      name: z.string(),
      slug: z.string().min(1),
      isAvailable: z.boolean().nullable(),
      isAvailableForPurchase: z.boolean().nullable(),
      variants: z.array(z.object({
        name: z.string(),
        quantityAvailable: z.number().int().nullable(),
        attributes: z.array(z.object({ attribute: z.object({ slug: z.string().nullable() }), values: z.array(z.object({ name: z.string().nullable() })) })),
        pricing: z.object({ price: z.object({ gross: z.object({ amount: z.number(), currency: z.string() }) }).nullish() }).nullish(),
      })).nullable(),
    }) })),
  }) }),
});

export function parseHamrahPage(raw: unknown): { items: CatalogItem[]; next: string | null } {
  const { products } = parsePage(hamrahPage, raw).data;
  const items = products.edges.flatMap(({ node }) => (node.variants ?? []).map((variant): CatalogItem => {
    const colorLabels = labels([variant.name, ...variant.attributes.filter(({ attribute }) => attribute.slug === 'color')
      .flatMap(({ values }) => values.map(({ name }) => name ?? ''))]);
    const money = variant.pricing?.price?.gross;
    const toman = !money ? 0 : money.currency === 'IRT' ? money.amount : money.currency === 'IRR' ? money.amount / 10 : 0;
    const price = Number.isSafeInteger(Math.round(toman)) && toman > 0 ? Math.round(toman) : null;
    const quantity = node.isAvailable && node.isAvailableForPurchase ? Math.max(0, variant.quantityAvailable ?? 0) : 0;
    return {
      itemKey: `${node.slug}|${colorLabels.map(normaliseText).sort().join('|')}`.slice(0, 400),
      productKey: node.slug,
      url: `https://hamrahtel.com/products/${encodeURIComponent(node.slug)}`,
      title: node.name.trim(), colorLabels, price, quantity, inStock: quantity > 0,
    };
  }));
  const { hasNextPage, endCursor } = products.pageInfo;
  if (hasNextPage && !endCursor) throw new Error('صفحهٔ بعدی کاتالوگ سایت پیدا نشد.');
  return { items: mergeOffers(items), next: hasNextPage ? endCursor : null };
}

const lastSegment = (value: string, pattern: RegExp): string | null => {
  const path = URL.parse(value)?.pathname;
  if (!path) return null;
  try { return pattern.exec(decodeURIComponent(path))?.[1]?.toLowerCase() ?? null; } catch { return null; }
};

const hamrahtel: CatalogReader = {
  hosts: ['hamrahtel.com'],
  productKey: (url) => lastSegment(url, /^\/products\/([^/]+)\/?$/i),
  async read() {
    const { edges } = parsePage(hamrahCategories, await postCatalog(HAMRAH_API, { query: HAMRAH_CATEGORIES })).data.categories;
    const category = edges.find(({ node }) => node.slug === 'mobile')?.node.id;
    if (!category) throw new Error('دستهٔ گوشی در سایت پیدا نشد.');
    const items: CatalogItem[] = [];
    let after: string | null = null;
    for (let page = 0; page < MAX_PAGES; page += 1) {
      await pause();
      const result = parseHamrahPage(await postCatalog(HAMRAH_API, { query: HAMRAH_PAGE, variables: { category, after } }));
      items.push(...result.items);
      after = result.next;
      if (!after) return mergeOffers(items);
    }
    throw new Error('تعداد صفحه‌های کاتالوگ سایت بیش از حد انتظار است.');
  },
};

/* ------------------------------ Exontel ------------------------------ */

const EXON_API = 'https://api.exontel.com/api/catalog/searchandfilter/withvariants';
const EXON_PHONES = 19;

const exonPage = z.object({ data: z.object({
  totalPages: z.number().int().nonnegative(),
  items: z.array(z.object({
    id: z.number().int(),
    name: z.string(),
    variants: z.array(z.object({
      id: z.number().int(),
      name: z.string(),
      price: z.number().nullable(),
      attributes: z.array(z.object({ groupName: z.string(), label: z.string() })).nullish(),
      purchasableQuantity: z.number().int().nullable(),
      isPurchasable: z.boolean().nullable(),
    })).nullable(),
  })),
}) });

export function parseExonPage(raw: unknown): { items: CatalogItem[]; totalPages: number } {
  const { data } = parsePage(exonPage, raw);
  const items = data.items.flatMap((product) => (product.variants ?? []).map((variant): CatalogItem => {
    const price = variant.price && Number.isSafeInteger(Math.round(variant.price)) && variant.price > 0 ? Math.round(variant.price) : null;
    // Exontel lists a phone without a price only when it cannot be bought.
    const quantity = variant.isPurchasable && price ? Math.max(0, variant.purchasableQuantity ?? 0) : 0;
    return {
      itemKey: `v${variant.id}`,
      productKey: `exp-${product.id}`,
      url: `https://exontel.com/product/exp-${product.id}`,
      title: product.name.trim(),
      colorLabels: labels([variant.name, ...(variant.attributes ?? []).filter(({ groupName }) => groupName.trim() === 'رنگ').map(({ label }) => label)]),
      price, quantity, inStock: quantity > 0,
    };
  }));
  return { items, totalPages: data.totalPages };
}

const exontel: CatalogReader = {
  hosts: ['exontel.com'],
  productKey: (url) => lastSegment(url, /^\/product\/(exp-\d+)(?:\/.*)?$/i),
  async read() {
    const items: CatalogItem[] = [];
    for (let pageNumber = 1; pageNumber <= MAX_PAGES; pageNumber += 1) {
      if (pageNumber > 1) await pause();
      const page = parseExonPage(await postCatalog(EXON_API, { pageNumber, pageSize: 100, categoryId: EXON_PHONES }));
      items.push(...page.items);
      if (pageNumber >= page.totalPages) return mergeOffers(items);
    }
    throw new Error('تعداد صفحه‌های کاتالوگ سایت بیش از حد انتظار است.');
  },
};

const READERS = [hamrahtel, exontel];

/** The reader for a tracked site, found by the site's own address or, without one, by its name. */
export function catalogReaderFor(site: { name: string; baseUrl: string | null }): CatalogReader | null {
  const host = site.baseUrl ? URL.parse(site.baseUrl)?.hostname.replace(/^www\./, '') : null;
  if (host) return READERS.find((reader) => reader.hosts.includes(host)) ?? null;
  const name = normaliseText(site.name).replace(/\s/g, '');
  if (/همراهتل|hamrahtel/.test(name)) return hamrahtel;
  if (/[اآ]کسون|exon/.test(name)) return exontel;
  return null;
}
