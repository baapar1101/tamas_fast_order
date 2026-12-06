import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp, { type OverlayOptions } from 'sharp';
import type { PriceListDTO } from '@tamas/shared';

/*
 * Price-list images in the designer's template (two PSDs, day and night;
 * extracted by scripts/price-list-template/extract_assets.py). The static
 * artwork comes from the PSD layers; the date, product names, colour dots and
 * prices are drawn here, so every image shows the site's current prices.
 *
 * Day theme until 16:00 Tehran time, night theme from 16:00.
 */

export type PriceListTheme = 'day' | 'night';

/** Hour (Tehran) at which the night template starts. */
export const PRICE_LIST_NIGHT_FROM_HOUR = 16;
/** Rows in one brand card before it continues on the next image. */
export const PRICE_LIST_ROWS_PER_CARD = 18;
const MAX_DOTS = 4;

interface LayerBox { left: number; top: number; width: number; height: number }
interface Manifest {
  canvas: { width: number; height: number };
  layout: {
    columns: number[];
    rowTop: number;
    rowPitch: number;
    rowHeight: number;
    stripe: { left: number; right: number };
    nameLeft: number;
    dotCenterX: number;
    dotDiameter: number;
    pricePillLeft: number;
    pricePillTop: number;
    templateRows: number;
    cardBottom: number;
  };
  modes: Record<PriceListTheme, { layers: Record<string, LayerBox>; colors: Record<'name' | 'price' | 'date' | 'stripe' | 'brand' | 'title', string> }>;
}

export interface PriceListImageRow {
  title: string;
  /** Swatch colours (#rrggbb) of the in-stock colours at this price. */
  colors: string[];
  price: number;
}

export interface PriceListImageCard {
  brand: string;
  rows: PriceListImageRow[];
}

/* ------------------------------------------------------------------ *
 * Pure rules
 * ------------------------------------------------------------------ */

export function tehranHour(now = new Date()): number {
  return Number(new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Tehran', hour: 'numeric', hourCycle: 'h23' }).format(now));
}

/** Day template until 16:00 Tehran time, night template from 16:00 until midnight. */
export function priceListThemeAt(now = new Date()): PriceListTheme {
  return tehranHour(now) < PRICE_LIST_NIGHT_FROM_HOUR ? 'day' : 'night';
}

const PERSIAN_DIGITS = '۰۱۲۳۴۵۶۷۸۹';
const persianDigits = (value: string) => value.replace(/\d/g, (digit) => PERSIAN_DIGITS[Number(digit)]!);

/**
 * «۴۹,۹۹۹,۰۰۰», as in the template. The separator is U+201A: Peyda draws a
 * plain comma between Persian digits as a raised Arabic comma.
 */
export function formatImagePrice(price: number): string {
  return persianDigits(Math.round(price).toString().replace(/\B(?=(\d{3})+(?!\d))/g, '\u201A'));
}

/** «۱۴ آذر · ساعت ۱۸:۵۹» in Tehran time. */
export function formatImageDate(now = new Date()): string {
  const parts = new Intl.DateTimeFormat('fa-IR-u-ca-persian', {
    timeZone: 'Asia/Tehran', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(now);
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((item) => item.type === type)?.value ?? '';
  // Peyda's space is narrow: two of them read like the template's spacing.
  return `${part('day')}  ${part('month')}  ·  ساعت  ${part('hour')}:${part('minute')}`;
}

const NAMED_COLORS: Array<[RegExp, string]> = [
  [/مشکی|سیاه|black|graphite|midnight/i, '#2b2d31'],
  [/سفید|white|ivory/i, '#f3f4f6'],
  [/نقره|silver/i, '#c7ccd4'],
  [/خاکستری|طوسی|gray|grey|titanium/i, '#9aa1ab'],
  [/سرمه|navy/i, '#1e3a8a'],
  [/آبی|blue|آسمانی/i, '#3b82f6'],
  [/سبز|green|mint|نعنا/i, '#22a55a'],
  [/طلایی|gold|شامپاینی|champagne/i, '#d9b25a'],
  [/زرد|yellow|لیمو/i, '#f5d90a'],
  [/بنفش|یاسی|purple|violet|lavender|lilac/i, '#b69cf2'],
  [/صورتی|pink|rose/i, '#f4a5c2'],
  [/قرمز|red/i, '#e11d48'],
  [/نارنجی|orange|coral/i, '#f97316'],
  [/قهوه|brown|bronze|برنز/i, '#8b5e3c'],
  [/کرم|beige|cream|sand/i, '#e9dcc0'],
];

/** The swatch for a product colour: the panel's colour code, else a guess from its name. */
export function swatchColor(color: string | null | undefined, colorCode: string | null | undefined): string {
  const code = String(colorCode ?? '').trim();
  if (/^#?[0-9a-f]{6}$/i.test(code)) return code.startsWith('#') ? code.toLowerCase() : `#${code.toLowerCase()}`;
  if (/^#?[0-9a-f]{3}$/i.test(code)) {
    const hex = code.replace('#', '');
    return `#${[...hex].map((char) => char + char).join('')}`.toLowerCase();
  }
  const name = String(color ?? '');
  return NAMED_COLORS.find(([pattern]) => pattern.test(name))?.[1] ?? '#8a9099';
}

/**
 * Brand cards for the images: in-stock rows with a price only; the colours of
 * one model at one price share a row (one dot per colour), and a long brand
 * continues in a second card.
 */
export function priceListImageCards(list: PriceListDTO, rowsPerCard = PRICE_LIST_ROWS_PER_CARD): PriceListImageCard[] {
  const cards: PriceListImageCard[] = [];
  for (const group of list.groups) {
    const rows: PriceListImageRow[] = [];
    const byKey = new Map<string, PriceListImageRow>();
    for (const row of group.rows) {
      if (!row.inStock || row.price == null || row.price <= 0) continue;
      const key = `${row.title.trim().toLowerCase()}::${row.price}`;
      const swatch = swatchColor(row.color, row.colorCode);
      const existing = byKey.get(key);
      if (existing) {
        if (!existing.colors.includes(swatch)) existing.colors.push(swatch);
        continue;
      }
      const item = { title: row.title.trim(), colors: [swatch], price: row.price };
      byKey.set(key, item);
      rows.push(item);
    }
    for (let index = 0; index < rows.length; index += rowsPerCard) {
      cards.push({ brand: group.brand, rows: rows.slice(index, index + rowsPerCard) });
    }
  }
  return cards;
}

/** Two cards per image, side by side, in list order (the first one on the left, as in the template). */
export function pairPriceListCards(cards: PriceListImageCard[]): PriceListImageCard[][] {
  const pages: PriceListImageCard[][] = [];
  for (let index = 0; index < cards.length; index += 2) pages.push(cards.slice(index, index + 2));
  return pages;
}

type BandKind = 'samsung' | 'xiaomi' | 'generic';
export function brandBand(brand: string): BandKind {
  if (/samsung|سامسونگ/i.test(brand)) return 'samsung';
  if (/xiaomi|شیائومی|شیامی|redmi|ردمی|poco|پوکو/i.test(brand)) return 'xiaomi';
  return 'generic';
}

/* ------------------------------------------------------------------ *
 * Assets
 * ------------------------------------------------------------------ */

function findAssetsDir(): string {
  // src/services (tsx) and dist/src/services (build) sit at different depths.
  let dir = dirname(fileURLToPath(import.meta.url));
  for (let depth = 0; depth < 6; depth++) {
    const candidate = join(dir, 'assets', 'price-list');
    if (existsSync(join(candidate, 'manifest.json'))) return candidate;
    dir = resolve(dir, '..');
  }
  throw new Error('قالب تصویر لیست قیمت (assets/price-list) پیدا نشد.');
}

let assetsDir: string | null = null;
let manifest: Manifest | null = null;
const fileCache = new Map<string, Buffer>();

function assets(): { dir: string; manifest: Manifest } {
  assetsDir ??= findAssetsDir();
  manifest ??= JSON.parse(readFileSync(join(assetsDir, 'manifest.json'), 'utf8')) as Manifest;
  return { dir: assetsDir, manifest };
}

function asset(path: string): Buffer {
  const { dir } = assets();
  const full = join(dir, path);
  let buffer = fileCache.get(full);
  if (!buffer) {
    buffer = readFileSync(full);
    fileCache.set(full, buffer);
  }
  return buffer;
}

const FONTS = {
  name: { file: 'Vazirmatn-Bold.ttf', family: 'Vazirmatn Bold' },
  price: { file: 'Peyda-ExtraBold.ttf', family: 'Peyda ExtraBold' },
  date: { file: 'Peyda-Bold.ttf', family: 'Peyda Bold' },
  heading: { file: 'Peyda-ExtraBold.ttf', family: 'Peyda ExtraBold' },
} as const;

const escapeMarkup = (value: string) => value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');

async function textImage(text: string, font: keyof typeof FONTS, size: number, color: string): Promise<{ data: Buffer; width: number; height: number }> {
  const { dir } = assets();
  const spec = FONTS[font];
  const { data, info } = await sharp({
    text: {
      text: `<span foreground="${color}">${escapeMarkup(text)}</span>`,
      font: `${spec.family} ${size}`,
      fontfile: join(dir, 'fonts', spec.file),
      rgba: true,
      dpi: 72,
    },
  }).png().toBuffer({ resolveWithObject: true });
  return { data, width: info.width, height: info.height };
}

/** Text no wider than `maxWidth`: smaller sizes first, then cropped. */
async function fittedText(text: string, font: keyof typeof FONTS, size: number, minSize: number, color: string, maxWidth: number) {
  let current = size;
  let image = await textImage(text, font, current, color);
  while (image.width > maxWidth && current > minSize) {
    current -= 1;
    image = await textImage(text, font, current, color);
  }
  if (image.width > maxWidth) {
    const data = await sharp(image.data).extract({ left: 0, top: 0, width: maxWidth, height: image.height }).png().toBuffer();
    image = { data, width: maxWidth, height: image.height };
  }
  return image;
}

function shade(hex: string, amount: number): string {
  const value = Number.parseInt(hex.slice(1), 16);
  const channel = (shift: number) => {
    const base = (value >> shift) & 255;
    const next = amount >= 0 ? base + (255 - base) * amount : base * (1 + amount);
    return Math.round(Math.min(255, Math.max(0, next))).toString(16).padStart(2, '0');
  };
  return `#${channel(16)}${channel(8)}${channel(0)}`;
}

/** A glossy colour dot like the template's: highlight top-left, darker rim, soft shadow. */
function dotSvg(color: string, diameter: number): Buffer {
  const size = diameter + 6;
  const radius = diameter / 2;
  const center = size / 2;
  return Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}">
  <defs>
    <radialGradient id="g" cx="38%" cy="30%" r="75%">
      <stop offset="0" stop-color="${shade(color, 0.55)}"/>
      <stop offset="0.45" stop-color="${color}"/>
      <stop offset="1" stop-color="${shade(color, -0.55)}"/>
    </radialGradient>
    <filter id="s" x="-30%" y="-30%" width="160%" height="160%"><feDropShadow dx="0" dy="1.5" stdDeviation="1.5" flood-color="#000" flood-opacity="0.35"/></filter>
  </defs>
  <circle cx="${center}" cy="${center - 1}" r="${radius}" fill="url(#g)" filter="url(#s)"/>
  <ellipse cx="${center - radius * 0.25}" cy="${center - radius * 0.5}" rx="${radius * 0.42}" ry="${radius * 0.24}" fill="#fff" fill-opacity="0.35"/>
</svg>`);
}

/** The template card, stretched to `rows` rows: top and bottom kept, the uniform middle repeated. */
async function cardImage(theme: PriceListTheme, rows: number): Promise<{ data: Buffer; width: number; height: number }> {
  const { manifest: m } = assets();
  const box = m.modes[theme].layers.card!;
  const source = asset(`${theme}/card.png`);
  const topHeight = m.layout.rowTop - box.top;
  const templateEnd = m.layout.rowTop + m.layout.templateRows * m.layout.rowPitch;
  const bottomHeight = box.top + box.height - templateEnd;
  const middleHeight = Math.max(1, rows * m.layout.rowPitch);
  const [top, middleRow, bottom] = await Promise.all([
    sharp(source).extract({ left: 0, top: 0, width: box.width, height: topHeight }).png().toBuffer(),
    sharp(source).extract({ left: 0, top: Math.round(box.height / 2), width: box.width, height: 1 }).png().toBuffer(),
    sharp(source).extract({ left: 0, top: templateEnd - box.top, width: box.width, height: bottomHeight }).png().toBuffer(),
  ]);
  const middle = await sharp(middleRow).resize(box.width, middleHeight, { fit: 'fill', kernel: 'nearest' }).png().toBuffer();
  const height = topHeight + middleHeight + bottomHeight;
  const data = await sharp({ create: { width: box.width, height, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
    .composite([{ input: top, left: 0, top: 0 }, { input: middle, left: 0, top: topHeight }, { input: bottom, left: 0, top: topHeight + middleHeight }])
    .png().toBuffer();
  return { data, width: box.width, height };
}

/* ------------------------------------------------------------------ *
 * Rendering
 * ------------------------------------------------------------------ */

const TEMPLATE_TITLE = 'لیست قیمت موبایل';

async function renderPage(title: string, cards: PriceListImageCard[], theme: PriceListTheme, now: Date): Promise<Buffer> {
  const { manifest: m } = assets();
  const mode = m.modes[theme];
  const L = m.layout;
  const layer = (name: string) => mode.layers[name]!;
  const place = (name: string, dy = 0): OverlayOptions => ({ input: asset(`${theme}/${name}.png`), left: layer(name).left, top: layer(name).top + dy });

  const maxRows = Math.max(1, ...cards.map((card) => card.rows.length));
  const shift = (maxRows - L.templateRows) * L.rowPitch;
  const width = m.canvas.width;
  const height = m.canvas.height + shift;
  const overlays: OverlayOptions[] = [];

  // Header
  overlays.push(place('header_panel'), place('header_logo'), place('status_badge'), place('date_pill'));
  if (title.trim() === TEMPLATE_TITLE) {
    overlays.push(place('header_title'));
  } else {
    const titleBox = layer('header_title');
    const heading = await fittedText(title.trim(), 'heading', 54, 34, mode.colors.title, titleBox.width + 120);
    overlays.push({ input: heading.data, left: titleBox.left + titleBox.width - heading.width, top: titleBox.top + 4 });
    const sub = await textImage('قیمت‌ها به تومان', 'date', 24, mode.colors.title);
    overlays.push({ input: sub.data, left: titleBox.left + titleBox.width - sub.width, top: titleBox.top + titleBox.height - sub.height - 2 });
  }
  const pill = layer('date_pill');
  const date = await textImage(formatImageDate(now), 'date', 32, mode.colors.date);
  overlays.push({ input: date.data, left: Math.round(pill.left + (pill.width - date.width) / 2), top: Math.round(pill.top + (pill.height - date.height) / 2) });

  // Cards: two columns; a single card is centred.
  const single = cards.length === 1;
  for (const [index, card] of cards.entries()) {
    const columnShift = single ? Math.round((width - layer('card').width) / 2) - layer('card').left : L.columns[index] ?? 0;
    const cardImg = await cardImage(theme, card.rows.length);
    overlays.push({ input: cardImg.data, left: layer('card').left + columnShift, top: layer('card').top });

    // Every band has the Samsung band's size; the PSD has the Xiaomi one in the right column already.
    const band = brandBand(card.brand);
    const bandBox = layer('band_samsung');
    const bandLeft = bandBox.left + columnShift;
    overlays.push({ input: asset(`${theme}/band_${band}.png`), left: bandLeft, top: layer(`band_${band}`).top });
    if (band === 'generic') {
      const label = await fittedText(card.brand, 'heading', 44, 26, mode.colors.brand, bandBox.width - 60);
      overlays.push({ input: label.data, left: Math.round(bandLeft + (bandBox.width - label.width) / 2), top: Math.round(bandBox.top + (bandBox.height - label.height) / 2) + 4 });
    }

    for (const [rowIndex, row] of card.rows.entries()) {
      const rowTop = L.rowTop + rowIndex * L.rowPitch;
      if (rowIndex % 2 === 0) {
        const stripe = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${L.stripe.right - L.stripe.left}" height="${L.rowHeight}"><rect width="100%" height="100%" fill="${mode.colors.stripe}"/></svg>`);
        overlays.push({ input: stripe, left: L.stripe.left + columnShift, top: rowTop });
      }
      // Colour dots: the template's dot first, further colours to its left.
      const colors = row.colors.slice(0, MAX_DOTS);
      const dotSize = L.dotDiameter + 6;
      const dotStep = L.dotDiameter - 6;
      colors.forEach((color, dotIndex) => {
        overlays.push({
          input: dotSvg(color, L.dotDiameter),
          left: Math.round(L.dotCenterX + columnShift - dotSize / 2 - dotIndex * dotStep),
          top: Math.round(rowTop + L.rowHeight / 2 - dotSize / 2),
        });
      });
      const nameMax = Math.round(L.dotCenterX - L.dotDiameter / 2 - (colors.length - 1) * dotStep - L.nameLeft - 14);
      const name = await fittedText(row.title, 'name', 25, 18, mode.colors.name, nameMax);
      overlays.push({ input: name.data, left: L.nameLeft + columnShift, top: Math.round(rowTop + (L.rowHeight - name.height) / 2) });

      const pricePill = layer('price_pill');
      const pillTop = L.pricePillTop + rowIndex * L.rowPitch;
      overlays.push({ input: asset(`${theme}/price_pill.png`), left: pricePill.left + columnShift, top: pillTop });
      const price = await textImage(formatImagePrice(row.price), 'price', 29, mode.colors.price);
      overlays.push({
        input: price.data,
        left: Math.round(pricePill.left + columnShift + (pricePill.width - price.width) / 2),
        top: Math.round(pillTop + (pricePill.height - price.height) / 2) + 1,
      });
    }
  }

  // Notes and footer move down (or up) with the longest card.
  for (const name of ['note1_panel', 'note1_content', 'note2_panel', 'note2_content', 'note3_panel', 'note3_content', 'footer']) {
    overlays.push(place(name, shift));
  }

  const background = await sharp(asset(`${theme}/background.jpg`)).resize(width, height, { fit: 'fill' }).toBuffer();
  return sharp(background).composite(overlays).jpeg({ quality: 92, chromaSubsampling: '4:4:4' }).toBuffer();
}

/** How many images a list makes (no drawing). */
export function priceListImagePageCount(list: PriceListDTO): number {
  return pairPriceListCards(priceListImageCards(list)).length;
}

export interface PriceListImage {
  buffer: Buffer;
  fileName: string;
  mimeType: 'image/jpeg';
  theme: PriceListTheme;
}

/** One image per two brand cards. Prices must be visible: never call this with a guest's list. */
export async function renderPriceListImages(
  list: PriceListDTO,
  options: { now?: Date; theme?: PriceListTheme } = {},
): Promise<PriceListImage[]> {
  if (list.pricesHidden) throw new Error('تصویر لیست قیمت فقط با قیمت‌ها ساخته می‌شود.');
  const now = options.now ?? new Date();
  const theme = options.theme ?? priceListThemeAt(now);
  const pages = pairPriceListCards(priceListImageCards(list));
  const images: PriceListImage[] = [];
  for (const [index, cards] of pages.entries()) {
    images.push({
      buffer: await renderPage(list.title, cards, theme, now),
      fileName: `${list.id}-${theme}${pages.length > 1 ? `-${index + 1}` : ''}.jpg`,
      mimeType: 'image/jpeg',
      theme,
    });
  }
  return images;
}
