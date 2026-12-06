import type { PriceListDTO } from '@tamas/shared';

/** The rows of the designer's sample image (14 آذر, 18:59), for tests and previews. */
const samsung: Array<[string, string, string, number]> = [
  ['A07 128/4 GB', 'مشکی', '#2b2d31', 49_999_000],
  ['A07 128/6 GB - Big Box', 'سبز', '#22a55a', 63_999_000],
  ['A07 64/4 GB', 'مشکی', '#2b2d31', 43_799_000],
  ['A07s 64/4 GB', 'یاسی', '#c9b6f2', 49_999_000],
  ['A08 128/4 GB', 'سرمه‌ای', '#1e3a8a', 62_999_000],
  ['A08 128/6 GB', 'سرمه‌ای', '#1e3a8a', 77_999_000],
  ['A08 64/4 GB', 'سرمه‌ای', '#1e3a8a', 53_999_000],
  ['A16 128/4 GB Vietnam', 'مشکی', '#2b2d31', 63_499_000],
  ['A17 128/4 GB Vietnam', 'مشکی', '#2b2d31', 64_999_000],
  ['A17 128/6 GB India', 'مشکی', '#2b2d31', 75_999_000],
  ['A17 256/8 GB Vietnam', 'مشکی', '#2b2d31', 89_099_000],
  ['A27 256/8 GB Vietnam', 'مشکی', '#2b2d31', 119_999_000],
  ['A36 256/8 GB Vietnam', 'مشکی', '#2b2d31', 119_999_000],
  ['A37 256/8 GB Vietnam', 'مشکی', '#2b2d31', 138_999_000],
  ['A56 256/8 GB Vietnam', 'مشکی', '#2b2d31', 140_999_000],
  ['A57 256/8 GB Vietnam', 'نقره‌ای', '#c7ccd4', 171_999_000],
];

const xiaomi: Array<[string, string, string, number]> = [
  ['Poco C71 128/4 GB Global', 'مشکی', '#2b2d31', 43_999_000],
  ['Poco C71 64/3 GB Global', 'مشکی', '#2b2d31', 38_999_000],
  ['Poco C71 64/4 GB Global', 'مشکی', '#2b2d31', 39_999_000],
  ['Poco C81 Pro 128/4 GB Global', 'طلایی', '#d9b25a', 43_999_000],
  ['Poco X8 Pro 5G 512/12 GB Global', 'زرد', '#f5d90a', 182_999_000],
  ['Redmi 15 256/8 GB Global', 'مشکی', '#2b2d31', 74_999_000],
  ['Redmi 15C 256/8 GB Global', 'مشکی', '#2b2d31', 63_999_000],
  ['Redmi 17 128/4 GB Global', 'مشکی', '#2b2d31', 58_499_000],
  ['Redmi 17 128/6 GB Global', 'آبی', '#3b82f6', 62_999_000],
  ['Redmi 17 256/6 GB Global', 'مشکی', '#2b2d31', 72_999_000],
  ['Redmi A5 128/4 GB Global', 'طلایی', '#d9b25a', 43_599_000],
  ['Redmi A5 64/3 GB Global', 'مشکی', '#2b2d31', 39_999_000],
  ['Redmi A7 64/3 GB Global', 'مشکی', '#2b2d31', 41_099_000],
  ['Redmi A7 Pro 64/4 GB Global', 'مشکی', '#2b2d31', 42_999_000],
];

const rows = (items: Array<[string, string, string, number]>) => items.map(([title, color, colorCode, price], index) => ({
  productId: `${title}-${index}`, title, color, colorCode, price, inStock: true,
}));

export const SAMPLE_PRICE_LIST: PriceListDTO = {
  id: 'mobile',
  title: 'لیست قیمت موبایل',
  updatedAt: '2026-12-05T15:29:00.000Z',
  pricesHidden: false,
  groups: [
    { brand: 'سامسونگ', rows: rows(samsung) },
    { brand: 'شیائومی', rows: rows(xiaomi) },
  ],
};

/** 14 آذر 1405, 18:59 Tehran (UTC+3:30). */
export const SAMPLE_NIGHT_TIME = new Date('2026-12-05T15:29:00.000Z');
/** The same day at 10:30 Tehran. */
export const SAMPLE_DAY_TIME = new Date('2026-12-05T07:00:00.000Z');
