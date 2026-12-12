import { toAsciiDigits } from './phone.js';

const rialFormatter = new Intl.NumberFormat('fa-IR');

/** Prices are stored as whole Toman — no decimals anywhere in the catalogue. */
export function formatMoney(value: number | string | null | undefined): string {
  return `${rialFormatter.format(Number(value ?? 0))} تومان`;
}

export function formatNumber(value: number | string | null | undefined): string {
  return rialFormatter.format(Number(value ?? 0));
}

export function toToman(value: unknown): number {
  const n = Number(toAsciiDigits(value).replace(/[^\d.-]/g, ''));
  return Number.isFinite(n) ? Math.max(0, Math.round(n)) : 0;
}

/** Nearest positive price ending in 99,000 toman. */
export function roundSupplierSalePrice(amount: number): number {
  return Math.max(99_000, Math.round((amount + 1_000) / 100_000) * 100_000 - 1_000);
}

/** A "was" price beyond this multiple of the current price is data entry noise. */
export const MAX_DISCOUNT_RATIO = 3;

/**
 * Whether an old price is worth showing as a strikethrough.
 *
 * The legacy sheet carries a single fill-down value (482,000,000) in the
 * `old_price` column of almost every row, which would render the whole
 * catalogue as a 99% discount. A genuine sale is higher than the current price
 * but not by an implausible multiple.
 */
export function hasRealDiscount(price: number, oldPrice: number | null | undefined): boolean {
  if (!oldPrice || !Number.isFinite(oldPrice) || price <= 0) return false;
  return oldPrice > price && oldPrice <= price * MAX_DISCOUNT_RATIO;
}
