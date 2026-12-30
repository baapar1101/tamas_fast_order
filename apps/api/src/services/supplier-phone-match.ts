import { matchPhones, type OwnPhone, type SiteOffer } from './tracking/matcher.js';
import { colorScore, readColors } from './tracking/colors.js';
import { compareSpecs, dualNetworkModels, parsePhone, specKey } from './tracking/phone-spec.js';
import { normaliseText } from './supplier-pricing.js';
import { sameSupplierColor, sameSupplierPhone, type SupplierRow } from './supplier-matching.js';

/**
 * Matches the rows of a supplier's price list to our phones with the engine of
 * the tracking sites. A list writes less than a site: the family is the section
 * heading («GALAXY A»), and the region is often in the colour cell («Black
 * vietnam»). What it finds is a suggestion; an admin approves it once.
 */

const REGION_IN_COLOR = /\b(?:vietnam|vietna|viet|vitnam|vn|india|indonesia|china|global)\b|ویتنام|هندوستان|هند|اندونزی|چین|گلوبال/g;
const FAMILY_OF_SECTION: Array<[RegExp, string]> = [
  [/iphone|آیفون/, 'iphone'], [/galaxy|samsung|گلکسی|سامسونگ/, 'galaxy'], [/poco|پوکو/, 'poco'], [/redmi|ردمی/, 'redmi'],
  [/honor|آنر/, 'honor'], [/nokia|نوکیا/, 'nokia'], [/realme/, 'realme'], [/motorola|moto\b/, 'motorola'],
];
/** Redmi and Poco phones share one heading («XIAOMI»); these model names belong to Redmi alone. */
const REDMI_MODEL = /\b(?:note\s*\d{1,2}s?|a[1-7]x?|1[2-9]c)\b/;
const XIAOMI_SECTION = /xiaomi|redmi|poco|شیائومی|شیایومی/;

/** The row written the way a site would title it: family, model, region; and the colour on its own. */
export function phoneOfRow(row: SupplierRow): { title: string; color: string } {
  const section = normaliseText(row.section);
  const color = normaliseText(row.color);
  const regions = [...color.matchAll(REGION_IN_COLOR)].map(([word]) => (word.startsWith('viet') ? 'vietnam' : word));
  let title = normaliseText(row.title).replace(/^z\s?(fold|flip)/, 'z $1');
  if (!parsePhone(title).family) {
    const family = XIAOMI_SECTION.test(section) && REDMI_MODEL.test(title) ? 'redmi'
      : FAMILY_OF_SECTION.find(([pattern]) => pattern.test(section))?.[1];
    if (family) title = `${family} ${title}`;
  }
  if (regions.length && !parsePhone(title).region) title = `${title} ${regions[0]}`;
  return { title, color: color.replace(REGION_IN_COLOR, ' ').replace(/\s+/g, ' ').trim() };
}

export interface RowSuggestion {
  productDbId: number;
  confidence: number;
  /** What a person should check; also says why when nothing is in doubt. */
  reason: string;
  /** Nothing is in doubt: model, memory, network, region and colour all agree. */
  certain: boolean;
}

/** The best phone for each row (by position). A row that fits none is left out. */
export function suggestPhones(rows: SupplierRow[], phones: OwnPhone[]): Map<number, RowSuggestion> {
  const offers: SiteOffer[] = rows.map((row, id) => {
    const { title, color } = phoneOfRow(row);
    return { id, productKey: title, title, colorLabels: [color] };
  });
  const suggestions = new Map<number, RowSuggestion>();
  for (const [productDbId, outcome] of matchPhones(phones, offers)) {
    const best = outcome.candidates[0];
    if (!best) continue;
    const next = { productDbId, confidence: best.confidence, reason: best.reason, certain: outcome.status === 'matched' };
    const current = suggestions.get(best.itemId);
    if (!current || Number(next.certain) - Number(current.certain) > 0
      || (next.certain === current.certain && next.confidence > current.confidence)) suggestions.set(best.itemId, next);
  }
  return suggestions;
}

/** Another storage, RAM, network, region or colour: never this phone, whoever connects them. */
export function rowContradictsPhone(row: SupplierRow, phone: Omit<OwnPhone, 'id'>): boolean {
  const { title, color } = phoneOfRow(row);
  const [ours, theirs] = [parsePhone(phone.title), parsePhone(title)];
  if (compareSpecs(ours, theirs, dualNetworkModels([ours], [theirs])).conflict) return true;
  return color !== '' && colorScore(readColors(phone.color, phone.colorEn), readColors(color)) === 0;
}

/**
 * One phone in one colour however today's list spells it, so an approval
 * survives another word order or heading. Null when the row leaves out the
 * memory or the colour: such a row is only recognised by its exact text.
 */
export function rowPhoneKey(row: SupplierRow): string | null {
  const { title, color } = phoneOfRow(row);
  const spec = parsePhone(title);
  if (!spec.model || spec.storage === null || (spec.ram === null && spec.family !== 'iphone') || !color) return null;
  return `${specKey(spec)}|${color}`;
}


/** Whether a list row prices this phone: it says so exactly, or an admin approved it and nothing contradicts that. */
export function rowPricesPhone(row: SupplierRow & { approved: boolean }, phone: Omit<OwnPhone, 'id'>): boolean {
  if (sameSupplierColor(row.color, phone) && sameSupplierPhone(row.title, phone.title)) return true;
  return row.approved && !rowContradictsPhone(row, phone);
}
