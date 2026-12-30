import { normaliseText } from '../supplier-pricing.js';

/** What a phone title says, whichever way a site writes it. */
export interface PhoneSpec {
  family: string | null;
  /** Model words in a fixed order: «note 15 pro». */
  model: string;
  storage: number | null;
  ram: number | null;
  network: '4g' | '5g' | null;
  region: string | null;
  nfc: boolean;
  /** Sold with something that changes the price: charger box, insurance. */
  extras: string[];
  activated: boolean;
}

const REGION_WORDS: Array<[region: string, pattern: RegExp]> = [
  ['vietnam', /\b(?:vietnam|vitnam|vn)\b|ویتنام/g],
  ['india', /\bindia\b|هندوستان|(?<![\u0600-\u06ff])هند(?![\u0600-\u06ff])/g],
  ['indonesia', /\bindonesia\b|اندونزی/g],
  ['china', /\bchina\b|پک چین|(?<![\u0600-\u06ff])چین(?![\u0600-\u06ff])/g],
];
/** Apple part-number suffixes; «CH/A», «CH» and «CHA» are one region. */
const APPLE_REGION = /\b(ch|za|ll|hn|ja|j|kh|zd|ae|xa|vn|th|x|aa)\s*\/?\s*a\b|\b(ch|za|ll|hn|kh|zd|ae|vn)\b/;

const NOISE = new Set(['xiaomi', 'samsung', 'galaxy', 'apple', 'mobile', 'phone', 'global', 'gb', 'g', 'ram', 'rom', 'lte', 'dual', 'sim', 'non', 'not',
  'گوشی', 'موبایل', 'فیچرفون', 'مدل', 'ظرفیت', 'حافظه', 'با', 'و', 'دو', 'سیم', 'کارت', 'دوسیم', 'سامسونگ', 'شیائومی', 'اپل', 'گلوبال', 'برند']);
const FAMILY_NAMES: Array<[RegExp, string]> = [[/آیفون/g, 'iphone'], [/پوکو/g, 'poco'], [/ردمی/g, 'redmi'], [/گلکسی/g, 'galaxy'], [/نوکیا/g, 'nokia'], [/آنر/g, 'honor']];
const FAMILIES = ['iphone', 'redmi', 'poco', 'galaxy', 'honor', 'nokia', 'realme', 'tecno', 'motorola', 'hanofer', 'xiaomi', 'samsung'];

export function parsePhone(title: string): PhoneSpec {
  let text = ` ${normaliseText(title)} `;
  for (const [pattern, name] of FAMILY_NAMES) text = text.replace(pattern, ` ${name} `);
  text = text
    .replace(/گیگابایت|گیگ/g, 'gb').replace(/ترابایت/g, 'tb').replace(/(?<![\u0600-\u06ff])رم(?![\u0600-\u06ff])/g, 'ram')
    // «note15», «ram6gb», «flip8» → separate words; «a17», «s25» stay whole.
    .replace(/\b([a-z]{2,})(\d)/g, '$1 $2');

  const extras: string[] = [];
  const takeExtra = (name: string, pattern: RegExp) => {
    const rest = text.replace(pattern, ' ');
    if (rest !== text) { extras.push(name); text = rest; }
  };
  takeExtra('insurance', /\+?\s*بیمه|\binsurance\b/g);
  takeExtra('bigbox', /\bbig\s*box\b|(?:به همراه|با|همراه) شارژر/g);

  const activated = /\bactive\b/.test(text) && !/\b(?:non|not|nt)[\s-]*active\b/.test(text);
  text = text.replace(/\b(?:(?:non|not|nt)[\s-]*)?active\b/g, ' ');
  const nfc = /\bnfc\b/.test(text);
  text = text.replace(/\bnfc\b/g, ' ');
  const network = (/\b([45]g)\b/.exec(text)?.[1] ?? null) as PhoneSpec['network'];
  text = text.replace(/\b[45]g\b/g, ' ');

  // Virtual RAM («4GB + 12GB», «8+8») is not memory the phone has.
  text = text.replace(/(\d{1,2})\s*(gb)?\s*\+\s*\d{1,2}\s*(?:gb)?(?!\d)/g, '$1 $2 ');

  let storage: number | null = null;
  let ram: number | null = null;
  text = text.replace(/\b(\d{1,2})\s*tb\b/g, (_match, tb: string) => `${Number(tb) * 1024}gb`);
  text = text.replace(/(\d{1,4})\s*\/\s*(\d{1,4})\s*(?:gb)?/, (_match, a: string, b: string) => {
    storage = Math.max(Number(a), Number(b));
    ram = Math.min(Number(a), Number(b));
    return ' ';
  });
  if (storage === null) {
    text = text.replace(/\bram\s*(\d{1,2})\s*(?:gb)?\b/, (_match, value: string) => { ram = Number(value); return ' '; });
    text = text.replace(/\b(\d{2,4})\s*gb\b/, (match, value: string) => {
      if (Number(value) < 16) return match;
      storage = Number(value);
      return ' ';
    });
    if (ram === null && storage !== null) text = text.replace(/\b(\d{1,2})\s*gb\b/, (_match, value: string) => { ram = Number(value); return ' '; });
  }

  const family = FAMILIES.find((name) => new RegExp(`\\b${name}\\b`).test(text)) ?? null;
  let region: string | null = null;
  for (const [name, pattern] of REGION_WORDS) {
    const rest = text.replace(pattern, ' ');
    if (rest !== text) { region ??= name; text = rest; }
  }
  if (family === 'iphone') {
    const part = APPLE_REGION.exec(text);
    if (part) { region = part[1] ?? part[2] ?? region; text = text.replace(part[0], ' '); }
    if (region === 'china') region = 'ch';
  }

  const words = text.replace(/\+/g, ' plus ').split(/[^a-z0-9\u0600-\u06ff]+/)
    .filter((word) => word && word !== family && !NOISE.has(word));
  return {
    // «Samsung A17» and «Galaxy A17» are the same family.
    family: family === 'samsung' ? 'galaxy' : family,
    model: words.sort().join(' '), storage, ram, network, region, nfc, extras: extras.sort(), activated,
  };
}

/** The model without memory, network or region: groups «Note 15 Pro» with «Note 15 Pro 5G». */
export const modelKey = (spec: PhoneSpec): string => `${spec.family ?? ''} ${spec.model}`.trim();

/** Same phone apart from colour; titles that say the same thing differently share a key. */
export const specKey = (spec: PhoneSpec): string => JSON.stringify([spec.family, spec.model, spec.storage, spec.ram, spec.network, spec.region, spec.nfc, spec.extras, spec.activated]);

/**
 * Models one catalogue sells in both a 5G and another version. For those a
 * title without «5G» means the 4G phone; elsewhere it only means the seller
 * left the word out («Galaxy A57» is the 5G phone).
 */
export function dualNetworkModels(...catalogues: PhoneSpec[][]): Set<string> {
  const dual = new Set<string>();
  for (const catalogue of catalogues) {
    const seen = new Map<string, Set<string>>();
    for (const spec of catalogue) {
      const key = modelKey(spec);
      seen.set(key, (seen.get(key) ?? new Set()).add(spec.network === '5g' ? '5g' : 'other'));
    }
    for (const [key, kinds] of seen) if (kinds.size === 2) dual.add(key);
  }
  return dual;
}

export interface SpecComparison {
  /** Why this can never be the same product; null when it can. */
  conflict: string | null;
  /** What a person should look at before trusting it. */
  doubts: string[];
}

export function compareSpecs(ours: PhoneSpec, site: PhoneSpec, dual: Set<string>): SpecComparison {
  const doubts: string[] = [];
  const no = (conflict: string): SpecComparison => ({ conflict, doubts: [] });
  if (!ours.model || ours.model !== site.model) return no('مدل متفاوت است');
  if (ours.family && site.family && ours.family !== site.family) return no('خانوادهٔ مدل متفاوت است');
  if (!ours.family !== !site.family) doubts.push('نام برند یا خانواده در یکی از دو طرف نیست');
  if (ours.storage !== null && site.storage !== null && ours.storage !== site.storage) return no('حافظه متفاوت است');
  if (ours.storage === null !== (site.storage === null)) doubts.push('حافظه در یکی از دو طرف نوشته نشده است');
  if (ours.ram !== null && site.ram !== null && ours.ram !== site.ram) return no('رم متفاوت است');
  // Apple sells one RAM size per model and storage, so sellers leave it out.
  if (ours.ram === null !== (site.ram === null) && ours.family !== 'iphone') doubts.push('رم در یکی از دو طرف نوشته نشده است');
  if (ours.nfc !== site.nfc) return no('یکی از دو طرف نسخهٔ NFC است');
  if (ours.activated !== site.activated) return no('یکی از دو طرف گوشی فعال‌شده است');
  if (ours.family !== 'iphone') {
    const assumed = dual.has(modelKey(ours)) ? '4g' : null;
    const [a, b] = [ours.network ?? assumed, site.network ?? assumed];
    if (a && b && a !== b) return no('یکی 4G و دیگری 5G است');
  }
  if (ours.region && site.region && ours.region !== site.region) return no('کشور یا پارت‌نامبر متفاوت است');
  if (ours.region !== site.region) doubts.push('کشور یا پارت‌نامبر فقط در یک طرف نوشته شده است');
  if (ours.extras.join() !== site.extras.join()) doubts.push('اقلام همراه (بیگ‌باکس، شارژر یا بیمه) یکی نیست');
  return { conflict: null, doubts };
}
