import assert from 'node:assert/strict';
import test from 'node:test';
import {
  CHEQUE_PLAN_MAX_LIMIT,
  buildChequePlanQuote,
  chequePlanContract,
  chequePlanFee,
  chequePlanMissing,
  chequePlanProfit,
  extendPaymentPlan,
  isChequePlanBrandName,
  normalizeSayadId,
  parseChequePlanConfig,
  parsePaymentTermsConfig,
  planChequeDueDate,
  repricePaymentPlan,
  simpleInterest,
  splitChequePlan,
} from '../src/index.js';

const terms = { limit: 200_000_000, days: 10, feePercentDaily: 0.17 };

test('the fee is the daily rate over the whole term, on the cheque amount', () => {
  assert.equal(chequePlanFee(300_000_000, 0.17, 10), 5_100_000);
  assert.equal(chequePlanFee(300_000_000, 0.17, 20), 10_200_000);
});

test('goods above the limit are paid in cash and carry no fee', () => {
  const split = splitChequePlan(250_000_000, terms);
  assert.deepEqual([split.principal, split.cashExcess, split.fee], [200_000_000, 50_000_000, 3_400_000]);
  assert.deepEqual([splitChequePlan(80_000_000, terms).principal, splitChequePlan(80_000_000, terms).cashExcess], [80_000_000, 0]);
});

test('no setting or profile passes 300 million toman or 20 days', () => {
  const split = splitChequePlan(900_000_000, { limit: 800_000_000, days: 45, feePercentDaily: 0.17 });
  assert.equal(split.principal, CHEQUE_PLAN_MAX_LIMIT);
  assert.equal(split.days, 20);
  assert.equal(parseChequePlanConfig({ defaultDays: 60 }).defaultDays, 20);
});

test('the cheque holds the principal only; cash and fee are due with the order', () => {
  const plan = buildChequePlanQuote(250_000_000, terms, '');
  assert.equal(plan.schedule.length, 1);
  assert.equal(plan.schedule[0]!.amount, 200_000_000);
  assert.equal(plan.upfrontAmount, 53_400_000);
  assert.equal(plan.finalAmount, 253_400_000);
  assert.equal(plan.finalAmount - plan.upfrontAmount!, plan.schedule[0]!.amount);
});

test('repricing keeps the agreed limit, term and rate, and the due date', () => {
  const plan = buildChequePlanQuote(250_000_000, terms, 'x');
  const dated = { ...plan, schedule: [{ ...plan.schedule[0]!, dueDate: '2027-01-10', dueLabel: 'ده' }] };
  const cheaper = repricePaymentPlan(dated, 210_000_000);
  assert.deepEqual([cheaper.chequePlan!.principal, cheaper.chequePlan!.cashExcess, cheaper.chequePlan!.fee], [200_000_000, 10_000_000, 3_400_000]);
  assert.equal(cheaper.schedule[0]!.dueDate, '2027-01-10');
  assert.equal(repricePaymentPlan(dated, 250_000_000), dated);
});

test('a cash-only product discount is added back, also after a discount code', () => {
  const plan = buildChequePlanQuote(90_000_000, terms, '', 10_000_000);
  assert.equal(plan.chequePlan!.principal, 100_000_000);
  assert.equal(repricePaymentPlan(plan, 45_000_000).chequePlan!.principal, 50_000_000);
});

test('the cheque is due the agreed number of days after the order; club extensions do not move it', () => {
  const plan = buildChequePlanQuote(100_000_000, terms, '');
  assert.equal(planChequeDueDate(new Date('2026-12-30T10:00:00+03:30'), 0, plan), '2027-01-09');
  assert.equal(extendPaymentPlan(plan, { tier: 'gold', label: 'طلایی', months: 1, weeks: 4, days: 10, mode: 'shift' }), plan);
});

test('the plan is off, and has no late rate, unless a valid setting says otherwise', () => {
  for (const raw of [null, undefined, '', '{broken', 'null', {}]) {
    const config = parseChequePlanConfig(raw);
    assert.equal(config.enabled, false);
    assert.equal(config.lateAnnualPercent, null);
    assert.equal(config.dailyFeePercent, 0.17);
  }
  assert.equal(parseChequePlanConfig('{"enabled":"true"}').enabled, false);
  assert.equal(parseChequePlanConfig({ dailyFeePercent: '' }).dailyFeePercent, 0.17);
  assert.equal(parsePaymentTermsConfig('{"chequePlan":{"enabled":true}}').chequePlan, undefined);
});

test('bank cost and late charge estimates use simple yearly interest', () => {
  assert.equal(simpleInterest(300_000_000, 25, 7), 1_438_356);
  assert.equal(simpleInterest(10_000_000, 29, 30), 238_356);
});

test('the weekly result subtracts recorded costs and is shared in halves', () => {
  const result = chequePlanProfit({ serviceFees: 5_100_000, costs: { bank_cost: 1_438_000, direct_cost: 100_000, bank_penalty: 500_000, recovery: 200_000 } });
  assert.equal(result.net, 3_562_000);
  assert.equal(result.investorShare + result.tamasPayShare, result.net);
  assert.equal(result.outstandingAdvances, 300_000);
  const lossWeek = chequePlanProfit({ serviceFees: 1_000_000, costs: { loss: 3_000_001 } });
  assert.equal(lossWeek.investorShare + lossWeek.tamasPayShare, -2_000_001);
});

test('an order is final only after payment, a verified cheque and a signed contract', () => {
  assert.equal(chequePlanMissing({ upfrontPaid: false, chequeRegistered: false, chequeVerified: false, contractSigned: false }).length, 3);
  assert.deepEqual(chequePlanMissing({ upfrontPaid: true, chequeRegistered: true, chequeVerified: false, contractSigned: true }), ['تأیید چک دیجیتال']);
  assert.deepEqual(chequePlanMissing({ upfrontPaid: true, chequeRegistered: true, chequeVerified: true, contractSigned: true }), []);
});

test('Sayad ids are 16 digits in any digit set; brands match by name', () => {
  assert.equal(normalizeSayadId('۱۲۳۴ ۵۶۷۸-۹۰۱۲۳۴۵۶'), '1234567890123456');
  assert.equal(normalizeSayadId('12345'), null);
  assert.ok(isChequePlanBrandName('SAMSUNG') && isChequePlanBrandName('x', 'شیائومی') && isChequePlanBrandName('Xiaomi'));
  assert.ok(!isChequePlanBrandName('Apple', 'اپل', null));
});

test('the contract states the order code and its own amounts, and promises no late charge', () => {
  const lines = chequePlanContract({
    orderCode: 'KP-1', customerName: 'علی', storeName: null, nationalId: null, phone: '0912', issueDate: 'الف', dueDate: 'ب',
    terms: splitChequePlan(250_000_000, terms),
  }).join('\n');
  assert.match(lines, /KP-1/);
  assert.match(lines, /۲۰۰٬۰۰۰٬۰۰۰/);
  assert.match(lines, /۵۰٬۰۰۰٬۰۰۰/);
  assert.doesNotMatch(lines, /دیرکرد|۲۷٪|۲۹٪/);
});
