import { normaliseText } from './supplier-pricing.js';

/**
 * Matches a supplier price-list row («A17 6/128 Vietnam — Black») to a site
 * product («Galaxy A17 128/6 GB Vietnam», colour مشکی). Hard gates (memory,
 * variant words, region, colour) rule a product out; the rest is token
 * overlap. Only a clear winner is matched automatically — anything doubtful is
 * left for the admin, whose choice is remembered per supplier.
 */

export interface MatchCandidate {
  id: number;
  title: string;
  color: string | null;
  model?: string | null;
}

export interface SupplierRow {
  section: string;
  title: string;
  color: string;
}

export interface MatchResult {
  productId: number;
  score: number;
}

const COLOURS: Record<string, string> = {
  black: 'مشکی', 'jet black': 'مشکی', midnight: 'مشکی', graphite: 'خاکستری', gray: 'خاکستری', grey: 'خاکستری',
  'space gray': 'خاکستری', 'space grey': 'خاکستری', silver: 'نقره ای', white: 'سفید', starlight: 'سفید',
  blue: 'آبی', 'light blue': 'آبی', 'dark blue': 'سورمه ای', navy: 'سورمه ای', 'deep blue': 'سورمه ای',
  green: 'سبز', 'mint': 'سبز', 'light green': 'سبز', red: 'قرمز', pink: 'صورتی', purple: 'بنفش', violet: 'بنفش',
  lavender: 'بنفش', yellow: 'زرد', gold: 'طلایی', orange: 'نارنجی', 'cosmic orange': 'نارنجی', cream: 'کرمی',
  beige: 'کرمی', brown: 'قهوه ای', titanium: 'تیتانیومی', 'natural titanium': 'تیتانیومی', 'desert titanium': 'تیتانیومی',
};
const PERSIAN_COLOURS = ['مشکی', 'خاکستری', 'نقره ای', 'سفید', 'آبی', 'سورمه ای', 'سبز', 'قرمز', 'صورتی', 'بنفش', 'زرد', 'طلایی', 'نارنجی', 'کرمی', 'قهوه ای', 'تیتانیومی'];

/** Words that make a different model: «A17» is not «A17 Pro». */
const VARIANT_WORDS = new Set(['pro', 'max', 'ultra', 'plus', '+', 'fe', 'lite', 'mini', 'neo', 'edge', 'fold', 'flip', 'prime', 'turbo', 'air', 'e', 's', 'x', 'c', 'se']);
const REGIONS: Record<string, string> = {
  vietnam: 'vietnam', vn: 'vietnam', ویتنام: 'vietnam', india: 'india', هند: 'india', ch: 'ch', cha: 'ch', za: 'za', zaa: 'za',
  ll: 'll', lla: 'll', hn: 'hn', hna: 'hn', ja: 'ja', jpa: 'ja', kh: 'kh', kha: 'kh', global: 'global', گلوبال: 'global',
  eu: 'eu', uae: 'uae', ae: 'uae', zd: 'zd', zda: 'zd', xa: 'xa', xaa: 'xa', tr: 'tr',
};
const NOISE = new Set(['a', 'gb', 'g','گیگ', 'گیگابایت', 'رم', 'ram', 'گوشی', 'موبایل', 'mobile', 'phone', 'galaxy', 'samsung', 'سامسونگ', 'xiaomi', 'شیائومی', 'redmi', 'apple', 'اپل', 'iphone', 'آیفون', 'honor', 'آنر', 'poco', 'پوکو', 'realme', 'nokia', 'motorola', 'moto', 'برند', 'مدل', 'ظرفیت', 'دو', 'سیم', 'کارت', 'dual', 'sim', 'ds', 'nt', 'not', 'active']);
const BRANDS = new Set(['galaxy', 'samsung', 'xiaomi', 'redmi', 'apple', 'iphone', 'honor', 'poco', 'realme', 'nokia', 'motorola', 'moto', 'ipad', 'airpods', 'watch']);

export function englishColour(value: string): string {
  const v = normaliseText(value);
  if (!v) return '';
  for (const p of PERSIAN_COLOURS) if (v.includes(normaliseText(p))) return normaliseText(p);
  const sorted = Object.keys(COLOURS).sort((a, b) => b.length - a.length);
  for (const key of sorted) if (new RegExp(`\\b${key.replace('+', '\\+')}\\b`).test(v)) return normaliseText(COLOURS[key]!);
  return v;
}

const basicEnglishColors = /^(black|white|gray|grey|silver|blue|navy|green|red|pink|purple|yellow|gold|orange|cream|brown)$/;

export function sameSupplierColor(source: string, product: { color: string | null; colorEn: string | null }): boolean {
  const keys = (value: string) => value.split(/[()（）]/).map((part) => {
    const text = normaliseText(part);
    return basicEnglishColors.test(text) ? englishColour(text) : text;
  }).filter(Boolean);
  const expected = new Set([product.color, product.colorEn].flatMap((color) => color ? keys(color) : []));
  return keys(source).some((key) => expected.has(key));
}

function cleanTitle(value: string): string {
  return normaliseText(value)
    .replace(/(\d+)\s*(?:gb|g|گیگ|گیگابایت)\b/g, '$1')
    .replace(/(\d+)\s*\+\s*(\d+)/g, '$1/$2')
    .replace(/[()[\]{}|،,;:]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

interface Parsed {
  tokens: Set<string>;
  memory: string | null;
  variants: Set<string>;
  regions: Set<string>;
  brandTokens: Set<string>;
}

/** «6/128», «128/6», «8+256», «256GB 8GB» → «256-8» (bigger first). */
function memoryOf(text: string): string | null {
  const pair = /(\d{1,4})\s*\/\s*(\d{1,4})/.exec(text);
  if (pair) {
    const [a, b] = [Number(pair[1]), Number(pair[2])];
    return `${Math.max(a, b)}-${Math.min(a, b)}`;
  }
  const single = /\b(64|128|256|512|1024)\b/.exec(text);
  return single ? `${single[1]}` : null;
}

function parse(value: string): Parsed {
  const text = cleanTitle(value);
  const memory = memoryOf(text);
  const withoutMemory = text.replace(/\d{1,4}\s*\/\s*\d{1,4}/g, ' ');
  const words = withoutMemory.split(/[\s/\-_.]+/).filter(Boolean);
  const tokens = new Set<string>();
  const variants = new Set<string>();
  const regions = new Set<string>();
  const brandTokens = new Set<string>();
  for (const word of words) {
    if (BRANDS.has(word)) brandTokens.add(word);
    if (REGIONS[word]) { regions.add(REGIONS[word]!); continue; }
    if (VARIANT_WORDS.has(word)) { variants.add(word === '+' ? 'plus' : word); continue; }
    if (NOISE.has(word)) continue;
    if (/^(4g|5g|lte)$/.test(word)) continue;
    // Memory is compared on its own («256» alone, or a stray «12» RAM figure).
    if (memory && memory.split('-').includes(word)) continue;
    tokens.add(word);
  }
  return { tokens, memory, variants, regions, brandTokens };
}

/** «256» (storage only) agrees with «256-12»; two full pairs must be equal. */
function memoryAgrees(supplier: string, site: string | null): boolean {
  if (!site) return false;
  if (supplier === site) return true;
  const [a] = supplier.split('-');
  const [b] = site.split('-');
  return (!supplier.includes('-') || !site.includes('-')) && a === b;
}

function sameSet(a: Set<string>, b: Set<string>): boolean {
  return a.size === b.size && [...a].every((x) => b.has(x));
}

export function sameSupplierPhone(sourceTitle: string, productTitle: string): boolean {
  const describe = (title: string) => {
    const text = normaliseText(title)
      .replace(/(\d{2,4})\s*(?:gb|گیگابایت|گیگ)\s*(?:ram|رم)\s*(\d{1,2})(?:\s*gb)?/g, '$1/$2')
      .replace(/\b(\d{2,4})\s*gb\s+(\d{1,2})\s*gb\b/g, '$1/$2')
      .replace(/به همراه شارژر/g, 'big box');
    const network = /\b[45]g\b/.exec(text)?.[0];
    // The title parser treats «G» as a memory unit. Read network generation
    // separately so an explicit 5G marker never becomes a stray model digit.
    const spec = parse(text.replace(/\b[45]g\b/g, ' '));
    const family = /\b(iphone|poco|redmi)\b/.exec(text)?.[0]
      ?? (/\b(galaxy|samsung)\b/.test(text) ? 'galaxy' : null);
    const region = new Set([...spec.regions].filter((entry) => entry !== 'global'));
    return { ...spec, network, family, region };
  };
  const source = describe(sourceTitle);
  const product = describe(productTitle);
  return Boolean(source.memory?.includes('-') && source.memory === product.memory && product.tokens.size > 0)
    && (!source.family || !product.family || source.family === product.family)
    && (!source.network || !product.network || source.network === product.network)
    && sameSet(source.region, product.region)
    && sameSet(source.variants, product.variants)
    && sameSet(source.tokens, product.tokens);
}

/** 0–100; 0 means ruled out. */
export function matchScore(row: SupplierRow, product: MatchCandidate): number {
  const supplier = parse(`${row.title}`);
  const site = parse(`${product.title} ${product.model ?? ''}`);
  if (!supplier.tokens.size) return 0;
  // Memory must agree when the supplier states it; a phone row never matches a product without it (covers, glass…).
  if (supplier.memory && !memoryAgrees(supplier.memory, site.memory)) return 0;
  if (!sameSet(supplier.variants, site.variants)) return 0;
  if (supplier.regions.size && site.regions.size && ![...supplier.regions].some((r) => site.regions.has(r))) return 0;
  // Every model word of the supplier row must be in the product (A17 → A17, not A16).
  for (const token of supplier.tokens) if (!site.tokens.has(token)) return 0;
  const rowColour = englishColour(row.color);
  const siteColour = englishColour(product.color ?? '');
  if (rowColour && siteColour && rowColour !== siteColour) return 0;

  const extra = [...site.tokens].filter((token) => !supplier.tokens.has(token)).length;
  let score = 100 - extra * 12;
  if (supplier.regions.size && !site.regions.size) score -= 10;
  if (!supplier.regions.size && site.regions.size) score -= 5;
  if (rowColour && !siteColour) score -= 15;
  return Math.max(0, score);
}

/** The single clear best product, or null when nothing fits or two products tie. */
export function bestMatch(row: SupplierRow, products: MatchCandidate[]): MatchResult | null {
  let best: MatchResult | null = null;
  let second = 0;
  for (const product of products) {
    const score = matchScore(row, product);
    if (!score) continue;
    if (!best || score > best.score) {
      second = best?.score ?? 0;
      best = { productId: product.id, score };
    } else if (score > second) {
      second = score;
    }
  }
  if (!best || best.score < 70 || best.score - second < 10) return null;
  return best;
}

/** Stable identity of a supplier row across days, used to remember admin decisions. */
export function supplierMatchKey(row: SupplierRow): string {
  return normaliseText(`${row.section}|${row.title}|${row.color}`).slice(0, 300);
}
