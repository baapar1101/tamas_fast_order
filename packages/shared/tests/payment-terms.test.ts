import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildPaymentTermsQuote,
  buildRestrictedPaymentTermsQuote,
  parsePaymentTermsConfig,
  paymentAudienceForCategory,
  repricePaymentPlan,
  settlementPolicyFromSellType,
} from '../src/payment-terms.js';

// Prices are cash prices: a product that was listed at 1,000,000 (cheque) is now 900,000,
// and every plan still charges what it charged before.
test('default config charges the cash price for cash and adds Tamas Pay markup for cheques', () => {
  const config = parsePaymentTermsConfig(undefined);
  assert.equal(config.pricingBasis, 'cash');
  assert.equal(config.accessory.legacyCashDiscountPercent, 10);
  const quote = buildPaymentTermsQuote(900_000, ['accessory'], config);
  const cash = quote.plans.find((plan) => plan.id === 'accessory-monthly-0');
  const fourMonth = quote.plans.find((plan) => plan.id === 'accessory-monthly-4');
  assert.equal(cash?.finalAmount, 900_000);
  assert.equal(cash?.discountPercent, 0);
  assert.equal(cash?.cashAmount, 900_000);
  assert.equal(fourMonth?.finalAmount, 1_000_000);
  assert.equal(fourMonth?.serviceFeePercent, 11.11111111);
  assert.equal(fourMonth?.cashAmount, 900_000);
  assert.equal(fourMonth?.upfrontAmount, 300_000);
  assert.equal(fourMonth?.termMonths, 4);
  assert.equal(fourMonth?.installmentIntervalMonths, 1);
  assert.equal(fourMonth?.schedule.length, 4);
  assert.equal(fourMonth?.schedule.reduce((sum, item) => sum + (item.amount ?? 0), 0), 700_000);
  assert.ok(fourMonth?.schedule.every((item) => item.amount != null && item.amount % 10_000 === 0));
  const oneMonth = quote.plans.find((plan) => plan.id === 'accessory-monthly-1');
  assert.equal(oneMonth?.finalAmount, 950_000);
  const repriced = repricePaymentPlan(oneMonth!, 1_800_000);
  assert.equal(repriced.finalAmount, 1_900_000);
  assert.equal(repriced.cashAmount, 1_800_000);
});

test('a cheque plan at the old cheque price charges it to the nearest 10,000 in whole cheques', () => {
  const config = parsePaymentTermsConfig(undefined);
  for (const oldPrice of [42_000_000, 42_493_000]) {
    const cashPrice = Math.round(oldPrice * 0.9);
    const quote = buildPaymentTermsQuote(cashPrice, ['accessory'], config);
    const cash = quote.plans.find((plan) => plan.kind === 'cash');
    const cheque = quote.plans.find((plan) => plan.id === 'accessory-monthly-3');
    assert.ok(cash);
    assert.ok(cheque);
    assert.equal(cash.finalAmount, cashPrice);
    for (const plan of [cheque, repricePaymentPlan(cheque, quote.baseAmount)]) {
      assert.equal(plan.baseAmount, cashPrice);
      assert.ok(Math.abs(plan.finalAmount - oldPrice) <= 5_000);
      assert.equal(plan.finalAmount % 10_000, 0);
      assert.equal(plan.finalAmount - (plan.cashAmount ?? 0), plan.adjustmentAmount);
      const amounts = plan.schedule.map((item) => item.amount ?? 0);
      assert.equal((plan.upfrontAmount ?? 0) + amounts.reduce((sum, amount) => sum + amount, 0), plan.finalAmount);
      assert.ok(amounts.every((amount) => amount % 10_000 === 0));
    }
  }
});

test('a cheque-era config converts to the same amounts on cash prices', () => {
  const legacy = {
    version: 1, enabled: true, mobileCategoryIds: [2],
    accessory: {
      enabled: true, accountInstructions: '', weeklyCreditLimit: 0, cashDiscountPercent: 10, festivalCashDiscountPercent: 12,
      rules: [
        { id: 'c', label: 'cash', enabled: true, group: 'monthly', termMonths: 0, upfrontPercent: 100, discountPercent: 10, installmentProfitPercent: 0 },
        { id: 'm1', label: 'one', enabled: true, group: 'monthly', termMonths: 1, upfrontPercent: 0, discountPercent: 5, installmentProfitPercent: 0, festivalDiscountPercent: 7 },
        { id: 'm4', label: 'four', enabled: true, group: 'monthly', termMonths: 4, upfrontPercent: 30, discountPercent: 0, installmentProfitPercent: 2 },
      ],
    },
    mobile: { enabled: true, cashAccountInstructions: '', dailyAccountInstructions: '', rules: [] },
  };
  const config = parsePaymentTermsConfig(JSON.stringify(legacy));
  assert.equal(config.pricingBasis, 'cash');
  assert.equal(config.accessory.cashDiscountPercent, 0);
  assert.equal(config.accessory.legacyCashDiscountPercent, 10);
  assert.equal(config.accessory.festivalCashDiscountPercent, 2.22222222);
  const byId = (id: string) => config.accessory.rules.find((rule) => rule.id === id)!;
  assert.equal(byId('m1').installmentProfitPercent, 5.55555556);
  assert.equal(byId('m1').festivalInstallmentProfitPercent, 3.33333333);
  assert.equal(byId('m4').installmentProfitPercent, 13.33333333);
  // Parsing again changes nothing.
  assert.deepEqual(parsePaymentTermsConfig(JSON.stringify(config)), config);
  const plans = buildPaymentTermsQuote(9_000_000, ['accessory'], config).plans;
  assert.deepEqual(plans.map((plan) => plan.finalAmount), [9_000_000, 9_500_000, 10_200_000]);
});

test('cash discount applies only to non-mobile categories and is configurable', () => {
  const config = parsePaymentTermsConfig({
    ...parsePaymentTermsConfig(undefined),
    accessory: {
      ...parsePaymentTermsConfig(undefined).accessory,
      cashDiscountPercent: 12.5,
    },
  });
  const accessoryCash = buildPaymentTermsQuote(1_000_000, ['accessory'], config).plans.find((plan) => plan.kind === 'cash');
  const mobileCash = buildPaymentTermsQuote(1_000_000, ['mobile'], config).plans.find((plan) => plan.kind === 'cash');

  assert.equal(accessoryCash?.discountPercent, 12.5);
  assert.equal(accessoryCash?.finalAmount, 875_000);
  assert.equal(mobileCash?.discountPercent, 0);
  assert.equal(mobileCash?.finalAmount, 1_000_000);
});

test('accessory installment profit is configurable per cheque plan', () => {
  const defaults = parsePaymentTermsConfig(undefined);
  const config = parsePaymentTermsConfig({
    ...defaults,
    accessory: {
      ...defaults.accessory,
      rules: defaults.accessory.rules.map((rule) => rule.id === 'accessory-monthly-4'
        ? { ...rule, discountPercent: 0, installmentProfitPercent: 6 }
        : rule),
    },
  });
  const plan = buildPaymentTermsQuote(1_000_000, ['accessory'], config).plans.find((item) => item.id === 'accessory-monthly-4');

  assert.equal(plan?.serviceFeePercent, 6);
  assert.equal(plan?.finalAmount, 1_060_000);
  assert.equal(repricePaymentPlan(plan!, 2_000_000).finalAmount, 2_120_000);
});

test('rounded cheque totals stay exact for small and uneven invoices', () => {
  const config = parsePaymentTermsConfig(undefined);
  for (const base of [10_000, 40_000, 60_000, 90_000, 123_456, 1_003_333]) {
    const plans = buildPaymentTermsQuote(base, ['accessory'], config).plans.filter((plan) => plan.kind === 'cheque');
    for (const original of plans) {
      for (const plan of [original, repricePaymentPlan(original, base + 10_000)]) {
        const payments = plan.schedule.map((item) => item.amount ?? 0);
        assert.ok(payments.every((amount) => amount >= 0));
        assert.equal((plan.upfrontAmount ?? 0) + payments.reduce((sum, amount) => sum + amount, 0), plan.finalAmount);
        if (payments.length > 0) assert.ok(Math.max(...payments) - Math.min(...payments) <= 10_000);
      }
    }
  }
});

test('default config reproduces mobile service fees and daily schedule', () => {
  const config = parsePaymentTermsConfig(undefined);
  assert.equal(paymentAudienceForCategory(2, config), 'mobile');
  const quote = buildPaymentTermsQuote(10_000_000, ['mobile'], config);
  const fiveDays = quote.plans.find((plan) => plan.id === 'mobile-5-days');
  assert.equal(fiveDays?.finalAmount, 10_125_000);
  assert.equal(fiveDays?.settlementDays, 5);
  assert.deepEqual(fiveDays?.schedule.map((item) => item.percent), [null, 20, 20, 20, 20]);
  assert.equal(repricePaymentPlan(fiveDays!, 20_000_000).finalAmount, 20_250_000);
});

test('festival accessory terms override discounts and prepayments and add weekly cheques', () => {
  const config = { ...parsePaymentTermsConfig(undefined), festivalActive: true };
  const quote = buildPaymentTermsQuote(900_000, ['accessory'], config);
  const byId = (id: string) => quote.plans.find((plan) => plan.id === id);
  assert.equal(byId('accessory-monthly-0')?.finalAmount, 880_000);
  assert.equal(byId('accessory-monthly-1')?.finalAmount, 930_000);
  assert.equal(byId('accessory-monthly-1')?.serviceFeePercent, 3.33333333);
  assert.equal(byId('accessory-monthly-1')?.upfrontAmount, 0);
  assert.equal(byId('accessory-monthly-2')?.discountPercent, 0);
  assert.equal(byId('accessory-monthly-2')?.upfrontAmount, 50_000);
  assert.equal(byId('accessory-monthly-3')?.upfrontAmount, 100_000);
  assert.equal(byId('accessory-monthly-3')?.discountPercent, 0);
  assert.equal(byId('accessory-monthly-8')?.upfrontAmount, 400_000);
  assert.equal(byId('accessory-bimonthly-2')?.discountPercent, 0);
  assert.equal(byId('accessory-bimonthly-2')?.upfrontAmount, 30_000);
  assert.equal(byId('accessory-bimonthly-8')?.upfrontAmount, 500_000);
  const fourWeeks = byId('accessory-weekly-4');
  assert.equal(fourWeeks?.finalAmount, 930_000);
  assert.equal(fourWeeks?.termWeeks, 4);
  assert.deepEqual(fourWeeks?.schedule.map((item) => item.dueLabel), ['هفته 1', 'هفته 2', 'هفته 3', 'هفته 4']);
  assert.equal(fourWeeks?.schedule.reduce((sum, item) => sum + (item.amount ?? 0), 0), 930_000);
  assert.equal(byId('accessory-weekly-8')?.discountPercent, 0);
  assert.equal(byId('accessory-weekly-8')?.upfrontAmount, 50_000);
  assert.equal(byId('accessory-weekly-10')?.discountPercent, 0);
  assert.equal(byId('accessory-weekly-10')?.upfrontAmount, 20_000);
  assert.equal(byId('accessory-weekly-10')?.schedule.length, 10);
  assert.equal(repricePaymentPlan(fourWeeks!, 1_800_000).schedule.reduce((sum, item) => sum + (item.amount ?? 0), 0), 1_860_000);
});

test('mixed mobile and accessory cart does not expose an ambiguous plan', () => {
  const quote = buildPaymentTermsQuote(2_000_000, ['mobile', 'accessory'], parsePaymentTermsConfig(undefined));
  assert.equal(quote.audience, 'mixed');
  assert.equal(quote.plans.length, 0);
  assert.match(quote.message ?? '', /دو سفارش جدا/);
});

test('product sell type is converted to a strict settlement policy', () => {
  assert.equal(settlementPolicyFromSellType('فقط نقدی'), 'cash_only');
  assert.equal(settlementPolicyFromSellType('چک فقط ۲ ماهه'), 'cheque_2');
  assert.equal(settlementPolicyFromSellType('چک فقط دو ماهه'), 'cheque_2');
  assert.equal(settlementPolicyFromSellType('نقدی، اعتباری، چکی'), 'unrestricted');
  assert.equal(settlementPolicyFromSellType(null), 'unrestricted');
});

test('cash-only products expose no non-cash settlement plans', () => {
  const quote = buildRestrictedPaymentTermsQuote([
    { amount: 900_000, audience: 'accessory', sellType: 'فقط نقدی' },
  ], parsePaymentTermsConfig(undefined));
  assert.equal(quote.enforcedSettlement, true);
  assert.equal(quote.settlementPolicy, 'cash_only');
  assert.deepEqual(quote.plans.map((plan) => plan.kind), ['cash']);
  assert.equal(quote.plans[0]?.finalAmount, 900_000);
});

test('mixed settlement policies merge every month-two amount into one cheque', () => {
  const config = parsePaymentTermsConfig(undefined);
  const quote = buildRestrictedPaymentTermsQuote([
    { amount: 900_000, audience: 'accessory', sellType: 'فقط نقدی' },
    { amount: 900_000, audience: 'accessory', sellType: 'چک فقط ۲ ماهه' },
    { amount: 900_000, audience: 'accessory', sellType: 'بدون محدودیت تا ۶ ماه' },
  ], config);
  const plan = quote.plans[0]!;
  assert.equal(quote.enforcedSettlement, true);
  assert.equal(quote.settlementPolicy, 'combined');
  assert.equal(plan.finalAmount, 2_900_000);
  assert.equal(plan.upfrontAmount, 1_600_000);
  assert.deepEqual(plan.schedule.map((item) => item.dueLabel), ['ماه 2', 'ماه 4', 'ماه 6']);
  assert.equal(plan.schedule[0]?.amount, 970_000);
  assert.equal(plan.schedule.reduce((sum, item) => sum + (item.amount ?? 0), 0), 1_300_000);
  assert.equal(plan.schedule.length, 3);

  assert.equal(plan.cashAmount, 2_700_000);
  const repriced = repricePaymentPlan(plan, 2_430_000);
  assert.equal(repriced.finalAmount, 2_610_000);
  assert.equal(repriced.upfrontAmount, 1_440_000);
  assert.equal(repriced.schedule[0]?.amount, 870_000);
  assert.equal((repriced.upfrontAmount ?? 0) + repriced.schedule.reduce((sum, item) => sum + (item.amount ?? 0), 0), repriced.finalAmount);
});
