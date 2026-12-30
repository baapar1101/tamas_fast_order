import type { TrackingComparisonRowDTO, TrackingGap, TrackingMatchSource, TrackingOfferDTO } from '@tamas/shared';

export type ComparisonFilter = 'linked' | 'price_differs' | 'watch_only' | 'errors' | 'unmatched' | 'all';

export const COMPARISON_FILTERS: Array<[ComparisonFilter, string]> = [
  ['linked', 'تطبیق‌شده'],
  ['price_differs', 'اختلاف با قیمت ما'],
  ['watch_only', 'فقط تماشا'],
  ['errors', 'دارای خطا'],
  ['unmatched', 'بدون تطبیق'],
  ['all', 'همه'],
];

export const GAP_LABELS: Record<TrackingGap, string> = {
  model_absent: 'این مدل در سایت نیست',
  color_absent: 'این رنگ در سایت نیست',
  own_color_missing: 'رنگ کالای ما مشخص نیست',
  review: 'در صف بازبینی',
  not_read: 'هنوز خوانده نشده',
};

export const SOURCE_LABELS: Record<TrackingMatchSource, string> = {
  link: 'لینک دستی',
  auto: 'تطبیق خودکار',
  ai: 'انتخاب هوش مصنوعی',
  confirmed: 'تأیید مدیر',
};

/** An offer whose price and stock can be trusted right now. */
export const usable = (offer: TrackingOfferDTO): boolean => offer.itemId !== null && !offer.error;
export const forSale = (offer: TrackingOfferDTO): boolean => usable(offer) && offer.inStock === true && offer.sellPrice !== null;

/** What our price would be if only these offers set it: the cheapest one in stock. */
export function resultingPrice(offers: TrackingOfferDTO[]): number | null {
  const prices = offers.filter(forSale).map((offer) => offer.sellPrice!);
  return prices.length ? Math.min(...prices) : null;
}

export function matchesFilter(row: TrackingComparisonRowDTO, filter: ComparisonFilter): boolean {
  switch (filter) {
    case 'linked': return row.offers.some((offer) => offer.itemId !== null);
    case 'price_differs': {
      const price = resultingPrice(row.offers);
      return price !== null && price !== row.price;
    }
    case 'watch_only': return row.offers.some((offer) => offer.itemId !== null && !offer.drivesPrice);
    case 'errors': return row.offers.some((offer) => offer.error !== null);
    case 'unmatched': return !row.offers.some((offer) => offer.itemId !== null);
    case 'all': return true;
  }
}

const fold = (value: string) => value.toLowerCase().replace(/ي/g, 'ی').replace(/ك/g, 'ک')
  .replace(/[۰-۹]/g, (digit) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(digit))).replace(/\u200c/g, ' ');

export function matchesSearch(row: TrackingComparisonRowDTO, search: string): boolean {
  const text = fold([row.title, row.color, row.colorEn, row.brand, row.productId].filter(Boolean).join(' '));
  return fold(search).split(/\s+/).filter(Boolean).every((word) => text.includes(word));
}

export interface PriceEffect { products: number; changes: number; up: number; down: number }

/** How our prices would move if these links also set them; Telegram price lists are not part of the estimate. */
export function priceEffect(rows: TrackingComparisonRowDTO[], linkIds: ReadonlySet<number>): PriceEffect {
  const effect: PriceEffect = { products: 0, changes: 0, up: 0, down: 0 };
  for (const row of rows) {
    if (!row.offers.some((offer) => linkIds.has(offer.linkId))) continue;
    effect.products += 1;
    const price = resultingPrice(row.offers.filter((offer) => offer.drivesPrice || linkIds.has(offer.linkId)));
    if (!row.active || price === null || price === row.price) continue;
    effect.changes += 1;
    if (price > row.price) effect.up += 1; else effect.down += 1;
  }
  return effect;
}

export function when(value: string | null | undefined): string {
  return value ? new Date(value).toLocaleString('fa-IR', { month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : 'هرگز';
}
