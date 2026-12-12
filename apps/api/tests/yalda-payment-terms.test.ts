import assert from 'node:assert/strict';
import test from 'node:test';
import { parsePaymentRoutingConfig, parsePaymentTermsConfig, planChequeDueDate, repricePaymentPlan } from '@tamas/shared';
import { quotePaymentTerms, selectPaymentPlan } from '../src/services/payment-terms.js';
import { securePaymentPlan } from '../src/services/payment-routing.js';
import { accessoryPaymentCampaign } from '../src/services/campaign-payment-terms.js';

const config = parsePaymentTermsConfig(undefined);
const accessory = { categoryId: 4, price: 10_000_000, qty: 1, sellType: null };
const eligible = { ...accessory, campaignEligible: true };

test('Yalda checkout quotes every term from the payment workbook', () => {
  const quote = quotePaymentTerms([eligible], config, 'yalda');
  const terms = (kind: string) => quote.plans.filter((plan) => plan.id.startsWith(`yalda-${kind}-`))
    .map((plan) => [plan.termWeeks ?? plan.termMonths, plan.discountPercent, plan.upfrontPercent]);
  // Catalogue prices are cash prices: no campaign payment term carries a discount.
  assert.equal(selectPaymentPlan(quote, 'yalda-cash')?.finalAmount, 10_000_000);
  assert.deepEqual(terms('monthly'), [[1, 0, 0], [2, 0, 0], [3, 0, 0], [4, 0, 10], [5, 0, 25], [6, 0, 30], [7, 0, 35], [8, 0, 40]]);
  assert.deepEqual(terms('bimonthly'), [[2, 0, 0], [4, 0, 20], [6, 0, 40], [8, 0, 50]]);
  assert.deepEqual(terms('weekly'), [[1, 0, 0], [2, 0, 0], [4, 0, 0], [8, 0, 0], [12, 0, 0], [14, 0, 0], [18, 0, 20], [22, 0, 25], [26, 0, 30]]);
  const weekly = selectPaymentPlan(quote, 'yalda-weekly-26')!;
  assert.equal(weekly.schedule.length, 26);
  assert.equal(planChequeDueDate(new Date('2026-12-12T06:00:00Z'), 25, weekly), '2027-06-12');
});

test('non-eligible and mobile quotes cannot select a Yalda plan', () => {
  const normal = quotePaymentTerms([accessory], config, 'yalda');
  assert.equal(normal.plans.find((plan) => plan.kind === 'cash')?.finalAmount, 9_000_000);
  assert.equal(selectPaymentPlan(normal, 'yalda-cash'), null);
  const mobile = quotePaymentTerms([{ ...eligible, categoryId: config.mobileCategoryIds[0]! }], config, 'yalda');
  assert.equal(mobile.plans.find((plan) => plan.kind === 'cash')?.finalAmount, 10_000_000);
  assert.equal(selectPaymentPlan(mobile, 'yalda-cash'), null);
});

test('mixed quotes price each portion independently on common settlement dates', () => {
  const mixed = quotePaymentTerms([eligible, accessory], config, 'yalda');
  const cash = selectPaymentPlan(mixed, 'yalda-cash')!;
  assert.equal(cash.finalAmount, 19_000_000);
  assert.equal(repricePaymentPlan(cash, 10_000_000, 2_000_000).finalAmount, 9_200_000);
  assert.equal(selectPaymentPlan(mixed, 'yalda-weekly-26'), null);

  const weekly = selectPaymentPlan(mixed, 'yalda-weekly-4')!;
  assert.equal(weekly.termWeeks, 4);
  assert.equal(weekly.finalAmount, 19_500_000);
  const scheduled = weekly.schedule.map((item, index) => ({
    ...item, dueDate: planChequeDueDate(new Date('2026-12-12T06:00:00Z'), index, weekly),
  }));
  const repriced = repricePaymentPlan({ ...weekly, schedule: scheduled }, 19_000_000);
  assert.equal(repriced.schedule[0]?.dueDate, '2026-12-19');
  assert.equal(repriced.schedule.reduce((sum, item) => sum + (item.amount ?? 0), 0), repriced.finalAmount);
});

test('settlement restrictions are respected and delayed bank instructions cover every portion', () => {
  const quote = quotePaymentTerms([{ ...eligible, sellType: 'فقط نقدی' }, accessory], config, 'yalda');
  assert.equal(quote.enforcedSettlement, true);
  assert.deepEqual(quote.plans.map((plan) => plan.id), ['yalda-cash']);
  const cash = quote.plans[0]!;
  const routing = parsePaymentRoutingConfig(undefined);
  const secured = securePaymentPlan({ ...cash, finalAmount: 999_000_000 }, routing);
  assert.ok(secured.pending);
  assert.ok(secured.plan.components?.every((plan) => plan.instructions === routing.pendingMessage));
});

test('the named festival can quote the workbook before Yalda starts', () => {
  const active = { ...config, activeAccessoryFestival: 'not-16' as const };
  assert.equal(accessoryPaymentCampaign(config, false), undefined);
  assert.equal(accessoryPaymentCampaign(active, false), 'not-16');
  const quote = quotePaymentTerms([eligible], active, accessoryPaymentCampaign(active, false));
  assert.equal(selectPaymentPlan(quote, 'not-16-cash')?.finalAmount, 10_000_000);
  assert.equal(selectPaymentPlan(quote, 'not-16-weekly-26')?.schedule.length, 26);
  assert.equal(selectPaymentPlan(quote, 'yalda-cash'), null);
  const normal = quotePaymentTerms([accessory], active, 'not-16');
  assert.equal(normal.plans.find((plan) => plan.kind === 'cash')?.finalAmount, 9_000_000);
});
