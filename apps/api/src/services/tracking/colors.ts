import { normaliseText } from '../supplier-pricing.js';

/**
 * One colour dictionary for our catalogue and every tracked site: Persian,
 * English and marketing names («آبی یخی», «Ice Blue», «Icyblu») become a base
 * colour plus a tone, so «سورمه ای» meets «سرمه‌ای (Navy)» but never «آبی روشن».
 */

export type BaseColor =
  | 'black' | 'graphite' | 'gray' | 'silver' | 'white' | 'blue' | 'teal' | 'turquoise' | 'green' | 'lime'
  | 'red' | 'pink' | 'purple' | 'yellow' | 'gold' | 'rosegold' | 'orange' | 'cream' | 'brown' | 'copper'
  | 'titanium' | 'desert';
type Tone = 'light' | 'dark';

export interface ColorReading {
  base: BaseColor;
  tone: Tone | null;
  /** The other colour of a two-tone phone («زرد - مشکی»). */
  second: BaseColor | null;
}

type Entry = [base: BaseColor, tone: Tone | null, persian: string[], english: string[]];

const ENTRIES: Entry[] = [
  ['black', null, ['مشکی', 'سیاه'], ['midnight black', 'jet black', 'jetblack', 'power black', 'powerblack', 'phantom black', 'black', 'midnight', 'onyx']],
  ['graphite', null, ['گرافیتی', 'گرافیت', 'ذغالی', 'زغالی', 'دودی'], ['graphite', 'charcoal']],
  ['gray', null, ['خاکستری', 'خاکسری', 'طوسی', 'توسی'], ['titan grey', 'titan gray', 'space gray', 'space grey', 'lunar dust', 'gray', 'grey']],
  ['gray', 'light', [], ['light gray', 'light grey', 'lightgray', 'lightgrey']],
  ['silver', null, ['نقرهای', 'سیلور'], ['silver']],
  ['white', null, ['سفید'], ['white', 'starlight']],
  ['blue', null, ['ابی'], ['ocean blue', 'starry blue', 'star blue', 'cool blue', 'ultramarine', 'blue']],
  ['blue', 'dark', ['سرمهای', 'سورمهای', 'سرمه', 'سورمه'], ['navy blue', 'navy', 'deep blue', 'midnight blue']],
  ['blue', 'light', ['ابییخی', 'ابیاسمانی', 'اسمانی'], ['light blue', 'ice blue', 'icy blue', 'icyblue', 'icyblu', 'sky blue', 'glacier']],
  ['teal', null, ['ابیسبز', 'سبزابی', 'کلهغازی'], ['teal']],
  ['turquoise', null, ['سبزفیروزهای', 'فیروزهای'], ['turquoise', 'cyan']],
  ['green', null, ['سبز'], ['lake green', 'green']],
  ['green', 'light', ['سبزنعنایی', 'سبزنعناعی', 'نعنایی', 'نعناعی'], ['mint green', 'light green', 'lime green', 'sage green', 'mint']],
  ['green', 'dark', ['سبززیتونی', 'زیتونی'], ['olive twilight', 'olive green', 'dark green', 'olive']],
  ['lime', null, ['لیمویی', 'لیمو'], ['lime', 'lemon']],
  ['red', null, ['قرمز'], ['red']],
  ['red', 'dark', ['شرابی', 'زرشکی'], ['burgundy', 'wine']],
  ['pink', null, ['صورتی'], ['pink']],
  ['pink', 'light', ['صورتیهلویی', 'گلبهی', 'هلویی'], ['peach pink', 'peach', 'coral']],
  ['pink', 'dark', ['سرخابی'], ['magenta']],
  ['purple', null, ['بنفش'], ['sandy purple', 'aurora purple', 'purple', 'violet']],
  ['purple', 'light', ['یاسی', 'یاسمنی'], ['lavender frost', 'light violet', 'light purple', 'lavender', 'lilac']],
  ['yellow', null, ['زرد'], ['yellow']],
  ['gold', null, ['طلایی', 'گلد'], ['desert gold', 'sandy gold', 'sand gold', 'gold']],
  ['rosegold', null, ['رزگلد'], ['rose gold']],
  ['orange', null, ['نارنجی'], ['cosmic orange', 'orange']],
  ['cream', null, ['کرمی', 'کرم', 'بژ'], ['cream', 'beige']],
  ['brown', null, ['قهوهای'], ['mocha', 'brown']],
  ['copper', null, ['مسی'], ['copper']],
  ['desert', null, ['تیتانیومصحرایی'], ['desert titanium']],
  ['titanium', null, ['تیتانیومی', 'تیتانیوم'], ['natural titanium', 'titanium']],
];

const PERSIAN = ENTRIES.flatMap(([base, tone, words]) => words.map((word) => ({ word, base, tone })))
  .sort((a, b) => b.word.length - a.word.length);
const ENGLISH = ENTRIES.flatMap(([base, tone, , words]) => words.map((word) => ({ word, base, tone })))
  .sort((a, b) => b.word.length - a.word.length);

/** Different names people use for one physical colour: possible, never certain. */
const RELATED = new Set([
  'graphite|black', 'graphite|gray', 'gray|silver', 'silver|titanium', 'gray|titanium', 'teal|blue', 'teal|green',
  'turquoise|teal', 'turquoise|blue', 'turquoise|green', 'lime|yellow', 'lime|green', 'gold|yellow', 'gold|cream',
  'gold|rosegold', 'rosegold|pink', 'cream|brown', 'desert|gold', 'desert|titanium', 'copper|orange', 'copper|brown',
].flatMap((pair) => [pair, pair.split('|').reverse().join('|')]));

function readSegment(segment: string): ColorReading | null {
  type Hit = { at: number; base: BaseColor; tone: Tone | null };
  const hits: Hit[] = [];
  // Persian names are written with a space, a half-space or nothing («سرمه ای», «سبزروشن»): compare them without any.
  let persian = segment.replace(/[آأ]/g, 'ا').replace(/[^\u0600-\u06ff]+/g, '');
  for (const { word, base, tone } of PERSIAN) {
    for (let at = persian.indexOf(word); at >= 0; at = persian.indexOf(word)) {
      const rest = persian.slice(at + word.length);
      const shade: Tone | null = /^(?:ها)?ی?(?:تیره|سیر|پررنگ)/.test(rest) ? 'dark' : /^ی?(?:روشن|کمرنگ)/.test(rest) ? 'light' : tone;
      hits.push({ at, base, tone: shade });
      persian = persian.slice(0, at) + '\u0000'.repeat(word.length) + rest;
    }
  }
  if (!hits.length) {
    let english = segment.replace(/[^a-z]+/g, ' ').trim();
    for (const { word, base, tone } of ENGLISH) {
      const found = new RegExp(`\\b${word}\\b`).exec(english);
      if (!found) continue;
      const shade: Tone | null = /\bdark $/.test(english.slice(0, found.index)) ? 'dark'
        : /\blight $/.test(english.slice(0, found.index)) ? 'light' : tone;
      hits.push({ at: found.index, base, tone: shade });
      english = english.slice(0, found.index) + '#'.repeat(word.length) + english.slice(found.index + word.length);
    }
  }
  hits.sort((a, b) => a.at - b.at);
  // «تیتانیوم مشکی» is a black phone; the metal only counts when it is the whole name.
  const coloured = hits.filter((hit) => hit.base !== 'titanium');
  const [first, next] = coloured.length ? coloured : hits;
  if (!first) return null;
  // «مشکی تیره» is still black.
  const tone = first.base === 'black' || first.base === 'white' ? null : first.tone;
  return { base: first.base, tone, second: next && next.base !== first.base ? next.base : null };
}

/** Every way the given labels name the colour: «بنفش (Lilac)» is both «بنفش» and «یاسی». */
export function readColors(...labels: Array<string | null | undefined>): ColorReading[] {
  const readings = new Map<string, ColorReading>();
  for (const label of labels) {
    for (const segment of normaliseText(label ?? '').split(/[()（）]/)) {
      const reading = readSegment(segment);
      if (reading) readings.set(`${reading.base}|${reading.tone}|${reading.second}`, reading);
    }
  }
  return [...readings.values()];
}

export const SAME_COLOR = 1;
export const SHADE_OF_COLOR = 0.9;
export const RELATED_COLOR = 0.5;

function compareReadings(a: ColorReading, b: ColorReading): number {
  if (a.base !== b.base) return RELATED.has(`${a.base}|${b.base}`) ? RELATED_COLOR : 0;
  if (a.tone && b.tone && a.tone !== b.tone) return 0;
  if (a.second && b.second && a.second !== b.second) return RELATED_COLOR;
  return a.tone === b.tone && a.second === b.second ? SAME_COLOR : SHADE_OF_COLOR;
}

/** 1 same colour, 0.9 one side names no shade, 0.5 only related names, 0 different. */
export function colorScore(a: ColorReading[], b: ColorReading[]): number {
  let best = 0;
  for (const left of a) for (const right of b) best = Math.max(best, compareReadings(left, right));
  return best;
}
