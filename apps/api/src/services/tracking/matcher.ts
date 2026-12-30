import { colorScore, readColors, RELATED_COLOR, SAME_COLOR, SHADE_OF_COLOR, type ColorReading } from './colors.js';
import { compareSpecs, dualNetworkModels, parsePhone, specKey, type PhoneSpec } from './phone-spec.js';

/** One of our phone variants (one row per colour). */
export interface OwnPhone {
  id: number;
  title: string;
  color: string | null;
  colorEn: string | null;
}

/** One colour of one product on a tracked site. */
export interface SiteOffer {
  id: number;
  /** The product page this colour belongs to. */
  productKey: string;
  title: string;
  /** Every name the site gives this colour. */
  colorLabels: string[];
}

export interface MatchCandidate {
  itemId: number;
  /** 0–100. */
  confidence: number;
  reason: string;
  /** Only the colour name is in doubt; memory, network and region agree. */
  colorOnly: boolean;
}

export type MatchStatus = 'matched' | 'review' | 'none';
/** Why a phone has no counterpart on a site. */
export type MatchGap = 'model_absent' | 'color_absent' | 'own_color_missing';

export interface MatchOutcome {
  status: MatchStatus;
  gap: MatchGap | null;
  /** Best first; exactly one when matched. */
  candidates: MatchCandidate[];
}

export const EXACT_CONFIDENCE = 98;
export const SHADE_CONFIDENCE = 92;
const REVIEW_COLOR_CONFIDENCE = 50;

const none = (gap: MatchGap): MatchOutcome => ({ status: 'none', gap, candidates: [] });

/**
 * Matches our phones to one site's offers. The whole catalogue is matched at
 * once because colours only make sense next to their siblings: «آبی» is the
 * light blue phone when the navy one is already our «سورمه ای».
 */
export function matchPhones(
  own: OwnPhone[],
  offers: SiteOffer[],
  options: {
    /** «our id:item id» pairs a person refused. */
    rejected?: ReadonlySet<string>;
    /** Our id → the item a person confirmed; that item is not offered to another colour. */
    confirmed?: ReadonlyMap<number, number>;
  } = {},
): Map<number, MatchOutcome> {
  const phones = own.map((phone) => ({ phone, spec: parsePhone(phone.title), colors: readColors(phone.color, phone.colorEn) }));
  const siteProducts = new Map<string, { spec: PhoneSpec; offers: Array<{ offer: SiteOffer; colors: ColorReading[] }> }>();
  for (const offer of offers) {
    const entry = siteProducts.get(offer.productKey) ?? { spec: parsePhone(offer.title), offers: [] };
    entry.offers.push({ offer, colors: readColors(...offer.colorLabels) });
    siteProducts.set(offer.productKey, entry);
  }
  const dual = dualNetworkModels(phones.map(({ spec }) => spec), [...siteProducts.values()].map(({ spec }) => spec));
  const siblings = new Map<string, typeof phones>();
  for (const entry of phones) {
    const key = specKey(entry.spec);
    siblings.set(key, [...(siblings.get(key) ?? []), entry]);
  }

  const colorsById = new Map(phones.map((entry) => [entry.phone.id, entry.colors]));
  const holders = new Map<number, number[]>();
  for (const [ownId, itemId] of options.confirmed ?? []) holders.set(itemId, [...(holders.get(itemId) ?? []), ownId]);

  const outcomes = new Map<number, MatchOutcome>();
  for (const { phone, spec, colors } of phones) {
    const comparable = [...siteProducts.values()]
      .map((product) => ({ product, ...compareSpecs(spec, product.spec, dual) }))
      .filter(({ conflict }) => conflict === null);
    if (!comparable.length) { outcomes.set(phone.id, none('model_absent')); continue; }
    if (!colors.length) { outcomes.set(phone.id, none('own_color_missing')); continue; }

    const others = siblings.get(specKey(spec))!.filter((entry) => entry.phone.id !== phone.id && colorScore(entry.colors, colors) < SAME_COLOR);
    const candidates: Array<MatchCandidate & { doubts: number; score: number }> = [];
    for (const { product, doubts } of comparable) {
      for (const { offer, colors: siteColors } of product.offers) {
        if (options.rejected?.has(`${phone.id}:${offer.id}`)) continue;
        if (holders.get(offer.id)?.some((ownId) => ownId !== phone.id && colorScore(colorsById.get(ownId) ?? [], colors) < SAME_COLOR)) continue;
        const score = colorScore(colors, siteColors);
        if (!score) continue;
        const rivals = others.map((entry) => colorScore(entry.colors, siteColors));
        // This colour is exactly another of our variants.
        if (score < SAME_COLOR && rivals.some((rival) => rival === SAME_COLOR)) continue;
        const contested = score < SAME_COLOR && rivals.some((rival) => rival >= score);
        const why = [...doubts];
        if (score === RELATED_COLOR) why.push('نام رنگ در دو طرف یکی نیست، ولی ممکن است همان رنگ باشد');
        else if (contested) why.push('این رنگ با بیش از یک رنگ ما جور است');
        const colorOnly = doubts.length === 0;
        const base = score === SAME_COLOR ? EXACT_CONFIDENCE : score === SHADE_OF_COLOR ? SHADE_CONFIDENCE : REVIEW_COLOR_CONFIDENCE;
        const confidence = Math.max(10, Math.min(base, contested ? 60 : 100) - doubts.length * 25);
        candidates.push({
          itemId: offer.id, confidence, colorOnly, doubts: doubts.length, score: contested ? RELATED_COLOR : score,
          reason: why.join('؛ ') || (score === SAME_COLOR ? 'مدل، حافظه، رم، نسخه و رنگ یکی است' : 'مدل و حافظه یکی است و این تنها طیف همین رنگ است'),
        });
      }
    }
    candidates.sort((a, b) => a.doubts - b.doubts || b.score - a.score || b.confidence - a.confidence);
    const best = candidates[0];
    if (!best) { outcomes.set(phone.id, none('color_absent')); continue; }
    const tied = candidates.filter((entry) => entry.doubts === best.doubts && entry.score === best.score);
    const certain = best.doubts === 0 && best.score >= SHADE_OF_COLOR && tied.length === 1;
    const clean = ({ itemId, confidence, reason, colorOnly }: (typeof candidates)[number]): MatchCandidate => ({ itemId, confidence, reason, colorOnly });
    if (certain) { outcomes.set(phone.id, { status: 'matched', gap: null, candidates: [clean(best)] }); continue; }
    if (tied.length > 1) {
      for (const entry of tied) {
        entry.confidence = Math.min(entry.confidence, 60);
        entry.reason = [entry.doubts || entry.score < SHADE_OF_COLOR ? entry.reason : '', 'بیش از یک گزینهٔ هم‌سطح در سایت هست'].filter(Boolean).join('؛ ');
      }
    }
    outcomes.set(phone.id, { status: 'review', gap: null, candidates: candidates.slice(0, 5).map(clean) });
  }
  return outcomes;
}
