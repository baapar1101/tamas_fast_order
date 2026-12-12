import { and, eq, inArray, isNull, notInArray, or, sql } from 'drizzle-orm';
import {
  cashPriceFactor,
  FLASH_SALE_SETTING_KEY,
  parsePaymentTermsConfig,
  PAYMENT_TERMS_SETTING_KEY,
  paymentAudienceForCategory,
} from '@tamas/shared';
import { db } from '../db/client.js';
import { products, settings, supplierPriceRules } from '../db/schema.js';

/**
 * Prices become cash prices (once, at deploy).
 *
 * Until now a non-mobile product's price was its cheque price and paying cash
 * took a discount off it (10%). From now on the price is the cash price, and
 * Tamas Pay adds a markup for cheque, weekly and credit plans; that markup is
 * Tamas Pay's income. Every customer still pays what they paid before:
 *  - non-mobile prices and struck-out prices × (1 − cash discount)
 *  - flash-sale prices of those products, likewise
 *  - supplier price formulas wrapped so they yield cash prices
 *  - payment terms rewritten as cash-basis discounts and markups
 * Mobile prices were always cash prices and stay as they are.
 *
 * Runs in the migration step, before the new API serves anything, in one
 * transaction; a marker setting makes it run only once.
 */
export const PRICING_BASIS_SETTING_KEY = 'PRICING_BASIS';

/** Supplier formula results are rounded to a thousand toman once scaled. */
const FORMULA_ROUNDING = 1_000;
const FORMULA_MAX_LENGTH = 500;

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

export interface CashPricingReport {
  migrated: boolean;
  legacyCashDiscountPercent: number;
  products: number;
  flashSaleItems: number;
  formulas: number;
  /** Formulas too long to wrap; an admin must divide them by hand. */
  skippedFormulas: string[];
}

async function readSetting(tx: Tx, key: string): Promise<string | null> {
  const [row] = await tx.select({ value: settings.value }).from(settings)
    .where(and(eq(settings.key, key), isNull(settings.deletedAt)));
  return row?.value ?? null;
}

async function writeSetting(tx: Tx, key: string, value: string): Promise<void> {
  await tx.insert(settings).values({ key, value })
    .onConflictDoUpdate({ target: settings.key, set: { value, updatedAt: new Date(), deletedAt: null } });
}

/** `round((formula) * 0.9, 1000)`, or null when that would not fit the column. */
export function cashFormula(formula: string, factor: number): string | null {
  const wrapped = `round((${formula.trim()}) * ${factor}, ${FORMULA_ROUNDING})`;
  return wrapped.length <= FORMULA_MAX_LENGTH ? wrapped : null;
}

export async function migrateToCashPricing(): Promise<CashPricingReport> {
  return db.transaction(async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('tamas-cash-pricing'))`);
    const empty: CashPricingReport = {
      migrated: false, legacyCashDiscountPercent: 0, products: 0, flashSaleItems: 0, formulas: 0, skippedFormulas: [],
    };
    if (await readSetting(tx, PRICING_BASIS_SETTING_KEY)) return empty;

    // Parsing converts a cheque-basis config and records its cash discount.
    const rawTerms = await readSetting(tx, PAYMENT_TERMS_SETTING_KEY);
    const terms = parsePaymentTermsConfig(rawTerms);
    const legacy = terms.accessory.legacyCashDiscountPercent ?? 0;
    const factor = cashPriceFactor(legacy);
    const report: CashPricingReport = { ...empty, migrated: true, legacyCashDiscountPercent: legacy };

    if (factor < 1) {
      const mobileIds = terms.mobileCategoryIds;
      const nonMobile = mobileIds.length
        ? or(isNull(products.categoryId), notInArray(products.categoryId, mobileIds))
        : undefined;
      const updated = await tx.update(products).set({
        price: sql`round(${products.price} * ${factor}::numeric)::bigint`,
        oldPrice: sql`CASE WHEN ${products.oldPrice} IS NULL THEN NULL ELSE round(${products.oldPrice} * ${factor}::numeric)::bigint END`,
        updatedAt: new Date(),
      }).where(nonMobile).returning({ id: products.id });
      report.products = updated.length;

      const rawFlash = await readSetting(tx, FLASH_SALE_SETTING_KEY);
      if (rawFlash) {
        const flash = JSON.parse(rawFlash) as { items?: Array<{ productId?: string; salePrice?: number }> };
        const items = Array.isArray(flash.items) ? flash.items : [];
        const ids = items.flatMap((item) => typeof item.productId === 'string' ? [item.productId] : []);
        const categories = ids.length
          ? new Map((await tx.select({ productId: products.productId, categoryId: products.categoryId })
            .from(products).where(inArray(products.productId, ids))).map((row) => [row.productId, row.categoryId]))
          : new Map<string, number | null>();
        for (const item of items) {
          if (typeof item.salePrice !== 'number' || typeof item.productId !== 'string') continue;
          if (paymentAudienceForCategory(categories.get(item.productId) ?? null, terms) !== 'accessory') continue;
          item.salePrice = Math.max(1, Math.round(item.salePrice * factor));
          report.flashSaleItems += 1;
        }
        if (report.flashSaleItems > 0) await writeSetting(tx, FLASH_SALE_SETTING_KEY, JSON.stringify(flash));
      }

      const rules = await tx.select({ id: supplierPriceRules.id, name: supplierPriceRules.name, formula: supplierPriceRules.formula })
        .from(supplierPriceRules);
      for (const rule of rules) {
        const formula = cashFormula(rule.formula, factor);
        if (!formula) {
          report.skippedFormulas.push(rule.name);
          continue;
        }
        await tx.update(supplierPriceRules).set({ formula }).where(eq(supplierPriceRules.id, rule.id));
        report.formulas += 1;
      }
    }

    if (rawTerms) await writeSetting(tx, PAYMENT_TERMS_SETTING_KEY, JSON.stringify(terms));
    await writeSetting(tx, PRICING_BASIS_SETTING_KEY, JSON.stringify({
      basis: 'cash',
      legacyCashDiscountPercent: legacy,
      migratedAt: new Date().toISOString(),
      products: report.products,
      flashSaleItems: report.flashSaleItems,
      formulas: report.formulas,
      skippedFormulas: report.skippedFormulas,
    }));
    return report;
  });
}
