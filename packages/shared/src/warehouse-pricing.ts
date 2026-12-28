import { roundSupplierSalePrice } from './money.js';
import type { Warehouse } from './schemas.js';

type WarehouseStock = {
  kermanStock: number;
  tehranStock: number;
  /** A customer-club price from the API: its Kerman price is worked out there, on that warehouse's own price. */
  price?: number;
  club?: { kermanPrice: number | null } | null;
};

/**
 * How a product's Kerman price follows its Tehran (base) price when it is in
 * stock in both warehouses. Set by the admin in Settings → «قیمت انبار کرمان»
 * (setting `kerman_price_rule`).
 */
export interface KermanPriceRule {
  /** same: Kerman = Tehran; percent: + `value` percent; fixed: + `value` toman. */
  mode: 'same' | 'percent' | 'fixed';
  value: number;
  /** smart: the shop's 99,000 / 999 endings; none: as calculated; step: up to the next `step` toman. */
  rounding: 'smart' | 'none' | 'step';
  step: number;
}

export const KERMAN_PRICE_RULE_SETTING_KEY = 'kerman_price_rule';

/** The behaviour before the rule was configurable: Tehran + 1%, smart rounding. */
export const DEFAULT_KERMAN_PRICE_RULE: KermanPriceRule = { mode: 'percent', value: 1, rounding: 'smart', step: 10_000 };

export function parseKermanPriceRule(raw: string | Partial<KermanPriceRule> | null | undefined): KermanPriceRule {
  let value: Partial<KermanPriceRule>;
  try {
    value = (typeof raw === 'string' ? JSON.parse(raw) : raw) ?? {};
  } catch {
    value = {};
  }
  const mode = value.mode === 'same' || value.mode === 'fixed' || value.mode === 'percent' ? value.mode : DEFAULT_KERMAN_PRICE_RULE.mode;
  const rounding = value.rounding === 'none' || value.rounding === 'step' || value.rounding === 'smart' ? value.rounding : DEFAULT_KERMAN_PRICE_RULE.rounding;
  const amount = Number(value.value);
  const step = Math.round(Number(value.step));
  return {
    mode,
    value: Number.isFinite(amount) ? Math.min(Math.max(0, amount), mode === 'percent' ? 100 : 1_000_000_000) : DEFAULT_KERMAN_PRICE_RULE.value,
    rounding,
    step: Number.isFinite(step) && step >= 1 ? Math.min(step, 10_000_000) : DEFAULT_KERMAN_PRICE_RULE.step,
  };
}

let activeRule: KermanPriceRule = DEFAULT_KERMAN_PRICE_RULE;

/** The site and the API set the configured rule once they have read the settings. */
export function setKermanPriceRule(rule: KermanPriceRule | string | null | undefined): void {
  activeRule = parseKermanPriceRule(rule);
}

export function getKermanPriceRule(): KermanPriceRule {
  return activeRule;
}

export function hasWarehousePriceDifference(product: WarehouseStock): boolean {
  return product.kermanStock > 0 && product.tehranStock > 0;
}

/** The Kerman price for a Tehran price under a rule (whether the product qualifies is checked by the caller). */
export function kermanPriceFor(price: number, rule: KermanPriceRule = activeRule): number {
  if (price <= 0 || rule.mode === 'same' || rule.value <= 0) return price;
  const markup = rule.mode === 'percent' ? price * rule.value / 100 : rule.value;
  const markedUp = price + markup;
  if (rule.rounding === 'none') return Math.max(price + 1, Math.round(markedUp));
  if (rule.rounding === 'step') return Math.max(price + 1, Math.ceil(markedUp / rule.step) * rule.step);
  // Use a finer price step when 100,000 toman would erase or more than double the premium.
  const rounded = [roundSupplierSalePrice(markedUp), Math.round((markedUp + 1) / 1_000) * 1_000 - 1]
    .find((amount) => amount > price && amount <= price + 2 * markup);
  return rounded ?? Math.max(price + 1, Math.round(markedUp));
}

export function warehouseUnitPrice(price: number, product: WarehouseStock, warehouse?: Warehouse, rule: KermanPriceRule = activeRule): number {
  if (price <= 0 || warehouse !== 'kerman' || !hasWarehousePriceDifference(product)) return price;
  if (product.club?.kermanPrice != null && price === product.price) return product.club.kermanPrice;
  return kermanPriceFor(price, rule);
}
