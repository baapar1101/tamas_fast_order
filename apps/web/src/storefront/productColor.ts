import type { ColorDTO, ProductDTO } from '@tamas/shared';

const FALLBACK_COLORS: Record<string, string> = {
  black: '#000000',
  white: '#FFFFFF',
  red: '#FF0000',
  blue: '#0000FF',
  green: '#008000',
  yellow: '#FFFF00',
  orange: '#FFA500',
  silver: '#C0C0C0',
  gold: '#FFD700',
  pink: '#FFC0CB',
  purple: '#800080',
  brown: '#8B4513',
  'مشکی': '#000000',
  'سفید': '#FFFFFF',
  'قرمز': '#FF0000',
  'آبی': '#0000FF',
  'سبز': '#008000',
  'زرد': '#FFFF00',
  'نارنجی': '#FFA500',
  'نقرهای': '#C0C0C0',
  'طلایی': '#FFD700',
  'صورتی': '#FFC0CB',
  'بنفش': '#800080',
  'قهوهای': '#8B4513',
};

function normalizeColorName(value: string): string {
  return value
    .normalize('NFKC')
    .trim()
    .toLocaleLowerCase('fa-IR')
    .replace(/ي/g, 'ی')
    .replace(/ك/g, 'ک')
    .replace(/[\s\u200c_-]+/g, '');
}

function normalizeHex(value: string | null | undefined): string | null {
  const code = value?.trim();
  if (!code || !/^#?[0-9a-f]{3,8}$/i.test(code)) return null;
  return code.startsWith('#') ? code : `#${code}`;
}

export function createColorMap(colors: ColorDTO[] | undefined): Map<string, string> {
  const map = new Map<string, string>();

  for (const [name, code] of Object.entries(FALLBACK_COLORS)) {
    map.set(normalizeColorName(name), code);
  }

  for (const color of colors ?? []) {
    const code = normalizeHex(color.code);
    if (!code) continue;
    if (color.name) map.set(normalizeColorName(color.name), code);
    if (color.faName) map.set(normalizeColorName(color.faName), code);
  }

  return map;
}

/** The displayed colour name is authoritative; a product-level hex is fallback only. */
export function resolveProductColor(product: ProductDTO, colorMap: Map<string, string>): string {
  for (const name of [product.color, product.colorEn]) {
    if (!name) continue;
    const mapped = colorMap.get(normalizeColorName(name));
    if (mapped) return mapped;
  }

  // ProductCard displays a missing colour name as «مشکی» for legacy rows.
  return normalizeHex(product.colorCode) ?? '#000000';
}

/**
 * Glossy colour balls (/assets/color-swatches) for the common phone colours.
 * Keys are matched against the Persian or English colour name after the same
 * normalisation as the hex map; anything else keeps its flat hex swatch.
 */
const SWATCH_ALIASES: Record<string, string[]> = {
  black: ['مشکی', 'سیاه', 'black', 'midnight', 'graphite', 'phantom black', 'space black', 'onyx'],
  blue: ['آبی', 'blue', 'ocean blue', 'sky blue'],
  brown: ['قهوه‌ای', 'قهوهای', 'قهوه ای', 'brown', 'bronze', 'برنزی'],
  gold: ['طلایی', 'گلد', 'gold', 'champagne', 'شامپاینی'],
  gray: ['خاکستری', 'طوسی', 'نوک مدادی', 'gray', 'grey', 'space gray', 'space grey', 'dark gray'],
  green: ['سبز', 'green', 'mint', 'نعنایی'],
  lilac: ['یاسی', 'بنفش روشن', 'lilac', 'lavender', 'violet', 'ارغوانی روشن'],
  lime: ['لیمویی', 'سبز لیمویی', 'فسفری', 'lime', 'light green'],
  navy: ['سرمه‌ای', 'سرمهای', 'سورمه‌ای', 'navy', 'navy blue', 'dark blue', 'آبی تیره'],
  olive: ['زیتونی', 'olive', 'khaki', 'خاکی'],
  orange: ['نارنجی', 'orange', 'coral', 'مرجانی'],
  pink: ['صورتی', 'pink', 'rose', 'رز', 'rose gold', 'رزگلد'],
  purple: ['بنفش', 'purple', 'deep purple'],
  silver: ['نقره‌ای', 'نقرهای', 'نقره ای', 'silver'],
  titanium: ['تیتانیوم', 'تیتانیومی', 'تیتانیوم طبیعی', 'titanium', 'natural titanium', 'starlight', 'استارلایت'],
  white: ['سفید', 'white', 'cream', 'کرم', 'ivory'],
  'yellow-black': ['زرد مشکی', 'زرد و مشکی', 'مشکی زرد', 'yellow black', 'yellow-black', 'black yellow'],
  yellow: ['زرد', 'yellow'],
};

const SWATCH_BY_NAME = new Map<string, string>();
for (const [file, names] of Object.entries(SWATCH_ALIASES)) {
  for (const name of names) SWATCH_BY_NAME.set(normalizeColorName(name), file);
}

export interface ProductSwatch {
  /** Flat colour, always set: the fallback and the swatch's base. */
  color: string;
  /** Glossy ball image, when the colour name is a known one. */
  image: string | null;
}

/** The swatch to draw for a product: a glossy ball when the name is known, else its flat colour. */
export function resolveProductSwatch(product: ProductDTO, colorMap: Map<string, string>): ProductSwatch {
  const color = resolveProductColor(product, colorMap);
  for (const name of [product.color, product.colorEn]) {
    if (!name) continue;
    const file = SWATCH_BY_NAME.get(normalizeColorName(name));
    if (file) return { color, image: `/assets/color-swatches/${file}.webp` };
  }
  return { color, image: null };
}

/** Inline style for a swatch element: the glossy ball over its flat colour. */
export function swatchStyle(swatch: ProductSwatch): { background: string } {
  return { background: swatch.image ? `center / cover no-repeat url("${swatch.image}"), ${swatch.color}` : swatch.color };
}
