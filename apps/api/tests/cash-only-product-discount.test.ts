import assert from 'node:assert/strict';
import test from 'node:test';
import { DEFAULT_TAMAS_PAY_TERMS, parsePaymentTermsConfig, repricePaymentPlan, type PaymentPlanQuote } from '@tamas/shared';
import { cashOnlyOriginalPrice, productCreditTerms, productCreditWarehouses, quotePaymentTerms } from '../src/services/payment-terms.js';

const config = parsePaymentTermsConfig(undefined);
// A product listed at 42M with its own discount to 38M (struck-out price 42M).
const discounted = { categoryId: null, price: 38_000_000, originalPrice: 42_000_000, qty: 1, sellType: null, ribbon: null };
const regular = { categoryId: null, price: 10_000_000, qty: 1, sellType: null, ribbon: null };
const nonCash = (plans: PaymentPlanQuote[]) => plans.filter((plan) => plan.kind !== 'cash');

test('the struck-out price applies only when the line is at the discounted price', () => {
  assert.equal(cashOnlyOriginalPrice({ price: 38_000_000, oldPrice: 42_000_000 }, 38_000_000), 42_000_000);
  assert.equal(cashOnlyOriginalPrice({ price: 38_000_000, oldPrice: 42_000_000 }, 35_000_000), null); // flash sale price
  assert.equal(cashOnlyOriginalPrice({ price: 38_000_000, oldPrice: null }, 38_000_000), null);
  assert.equal(cashOnlyOriginalPrice({ price: 38_000_000, oldPrice: 30_000_000 }, 38_000_000), null);
});

test('cash keeps the product discount; cheque and weekly plans charge exactly the original 42M', () => {
  const before = quotePaymentTerms([{ ...discounted, originalPrice: null }], config);
  const after = quotePaymentTerms([discounted], config);
  const cashBefore = before.plans.find((plan) => plan.kind === 'cash')!;
  const cashAfter = after.plans.find((plan) => plan.kind === 'cash')!;
  assert.equal(cashAfter.finalAmount, cashBefore.finalAmount, 'cash is unchanged');
  assert.ok(nonCash(after.plans).length > 0);
  for (const plan of nonCash(after.plans)) {
    assert.equal(plan.finalAmount, 42_000_000, plan.label);
    assert.equal(plan.baseAmount, 38_000_000);
    assert.equal(plan.restoredDiscountAmount, 4_000_000);
    assert.equal(plan.id, before.plans.find((p) => p.label === plan.label)?.id);
    const scheduled = (plan.upfrontAmount ?? 0) + plan.schedule.reduce((sum, item) => sum + (item.amount ?? 0), 0);
    if (plan.kind === 'cheque') assert.equal(scheduled, plan.finalAmount, `${plan.label} schedule adds up`);
  }
});

test('in a mixed invoice only the discounted line loses its discount; the rest keeps the plan price', () => {
  const plain = quotePaymentTerms([regular], config);
  const mixed = quotePaymentTerms([discounted, regular], config);
  for (const plan of nonCash(mixed.plans)) {
    const regularOnly = plain.plans.find((candidate) => candidate.id === plan.id)!;
    assert.equal(plan.finalAmount, regularOnly.finalAmount + 42_000_000, plan.label);
    assert.equal(plan.restoredDiscountAmount, 4_000_000);
    assert.equal(plan.baseAmount, 48_000_000);
  }
});

test('repricing a non-cash plan (discount code, admin edit) keeps restoring the discount', () => {
  const plan = nonCash(quotePaymentTerms([discounted], config).plans)[0]!;
  assert.equal(repricePaymentPlan(plan, 38_000_000).finalAmount, 42_000_000);
  const mixedPlan = nonCash(quotePaymentTerms([discounted, regular], config).plans)[0]!;
  const repriced = repricePaymentPlan(mixedPlan, mixedPlan.baseAmount);
  assert.equal(repriced.finalAmount, mixedPlan.finalAmount);
  assert.equal(repriced.id, mixedPlan.id);
  assert.equal(repriced.restoredDiscountAmount, 4_000_000);
});

test('invoices without product discounts are priced exactly as before', () => {
  const quote = quotePaymentTerms([regular], config);
  assert.ok(quote.plans.every((plan) => plan.restoredDiscountAmount === undefined));
});

const tamasPayConfig = {
  ...config,
  enabled: true,
  tamasPay: { ...DEFAULT_TAMAS_PAY_TERMS, enabled: true, defaultAccessoryProfileId: 'installments-6m' },
};
const fa = (value: number) => value.toLocaleString('fa-IR');

test('Tamas Pay: a discounted product costs its regular price plus the Tamas Pay fee on credit', () => {
  const quote = quotePaymentTerms([discounted], tamasPayConfig);
  const plan = (id: string) => quote.plans.find((candidate) => candidate.id === id)!;
  assert.equal(plan('tp-cash').finalAmount, 38_000_000, 'cash keeps the discount');
  assert.equal(plan('tp-m1').finalAmount, 42_000_000, 'no fee: the regular price');
  assert.equal(plan('tp-m6').finalAmount, 50_400_000, '42M + 20% fee');
  assert.equal(plan('tp-m6').upfrontAmount, 12_600_000);
  assert.equal(plan('tp-m6').baseAmount, 38_000_000);
  assert.equal(plan('tp-m6').restoredDiscountAmount, 4_000_000);
  assert.match(plan('tp-m6').description, new RegExp(`${fa(8_400_000)} تومان هزینهٔ خدمات تماس پی`));
  assert.ok(new Set(nonCash(quote.plans).map((candidate) => candidate.finalAmount)).size > 1, 'terms differ');
  assert.equal(repricePaymentPlan(plan('tp-m6'), 38_000_000).finalAmount, 50_400_000, 'an order keeps the amount');
});

test('Tamas Pay: in a mixed invoice the fee applies to the regular total of every line', () => {
  const quote = quotePaymentTerms([discounted, regular], tamasPayConfig);
  const m6 = quote.plans.find((plan) => plan.id === 'tp-m6')!;
  assert.equal(quote.plans.find((plan) => plan.kind === 'cash')!.finalAmount, 48_000_000);
  assert.equal(m6.finalAmount, 62_400_000);
  assert.equal(m6.adjustmentAmount, 14_400_000);
  assert.equal(m6.restoredDiscountAmount, 4_000_000);
});

test('Tamas Pay: product cards are tagged per warehouse from the table', () => {
  const product = { categoryId: 7, brandId: 3, sellType: null, ribbon: null };
  assert.equal(productCreditTerms(product, config), undefined, 'no tags while the table is off');
  assert.deepEqual(productCreditTerms(product, tamasPayConfig), { kerman: 'اعتباری تا ۶ ماه', tehran: 'اعتباری تا ۶ ماه' });
  const table = {
    ...tamasPayConfig,
    mobileCategoryIds: [9],
    tamasPay: {
      ...tamasPayConfig.tamasPay,
      rules: [
        { categoryId: 7, brandId: 3, warehouse: 'tehran' as const, audience: 'accessory' as const, profileId: 'cash' },
        { categoryId: 9, brandId: null, warehouse: 'any' as const, audience: 'mobile' as const, profileId: 'mobile-daily-10' },
      ],
    },
  };
  assert.deepEqual(productCreditTerms(product, table), { kerman: 'اعتباری تا ۶ ماه', tehran: null });
  assert.deepEqual(productCreditTerms({ ...product, categoryId: 9 }, table), { kerman: 'اعتباری تا ۱۰ روز', tehran: null }, 'Tehran phones are cash');
  assert.deepEqual(productCreditTerms({ ...product, sellType: 'فقط نقدی' }, table), { kerman: null, tehran: null });
});

test('the cash / credit catalogue filter follows the same per-warehouse tags', () => {
  const product = { categoryId: 7, brandId: 3, sellType: null, ribbon: null };
  const table = {
    ...tamasPayConfig,
    tamasPay: {
      ...tamasPayConfig.tamasPay,
      rules: [{ categoryId: 7, brandId: 3, warehouse: 'tehran' as const, audience: 'accessory' as const, profileId: 'cash' }],
    },
  };
  assert.deepEqual(productCreditWarehouses(product, table), { kerman: true, tehran: false });
  assert.deepEqual(productCreditWarehouses({ ...product, sellType: 'فقط نقدی' }, table), { kerman: false, tehran: false });
  // Table off: the free-text sell type decides.
  assert.deepEqual(productCreditWarehouses({ ...product, sellType: 'نقدی، اعتباری' }, config), { kerman: true, tehran: true });
  assert.deepEqual(productCreditWarehouses(product, config), { kerman: false, tehran: false });
});
