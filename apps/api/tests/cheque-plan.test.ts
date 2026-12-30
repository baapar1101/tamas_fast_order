import assert from 'node:assert/strict';
import test from 'node:test';
import { CHEQUE_PLAN_ID, DEFAULT_CHEQUE_PLAN, DEFAULT_PAYMENT_ROUTING_CONFIG, parsePaymentTermsConfig, type PaymentTermsConfig } from '@tamas/shared';
import { creditSplitFor } from '../src/services/cart-quote.js';
import { chequePlanDiscrepancies } from '../src/services/cheque-plan.js';
import { chequePlanRefusal, chequePlanReleased, orderLedgerAmount, type ChequePlanStanding } from '../src/services/cheque-plan-state.js';
import { securePaymentPlan } from '../src/services/payment-routing.js';
import { productCreditTerms, quotePaymentTerms, type PaymentTermsProductLine } from '../src/services/payment-terms.js';

const SAMSUNG = 1;
const APPLE = 2;
const base = parsePaymentTermsConfig(undefined);
const PHONE = base.mobileCategoryIds[0]!;
const on: PaymentTermsConfig = { ...base, chequePlan: { ...DEFAULT_CHEQUE_PLAN, enabled: true, brandIds: [SAMSUNG] } };
const access = { limit: 200_000_000, days: 10 };
const phone = (brandId: number, price = 100_000_000, extra: Partial<PaymentTermsProductLine> = {}): PaymentTermsProductLine =>
  ({ categoryId: PHONE, brandId, price, qty: 1, sellType: null, warehouse: 'kerman', ...extra });
const ids = (lines: PaymentTermsProductLine[], config = on, who: typeof access | undefined = access) =>
  quotePaymentTerms(lines, config, undefined, who).plans.map((plan) => plan.id);

test('while the plan is off, phones are quoted exactly as before', () => {
  assert.deepEqual(quotePaymentTerms([phone(SAMSUNG)], base, undefined, access), quotePaymentTerms([phone(SAMSUNG)], base));
  assert.ok(!ids([phone(SAMSUNG)], base).includes(CHEQUE_PLAN_ID));
});

test('eligible phones get cash and the cheque plan; other phones cash only', () => {
  assert.deepEqual(ids([phone(SAMSUNG)]), ['tp-cash', CHEQUE_PLAN_ID]);
  for (const line of [phone(APPLE), phone(SAMSUNG, 1, { tehranMobileCash: true }), phone(SAMSUNG, 1, { sellType: 'فقط نقدی' })]) {
    const quote = quotePaymentTerms([line], on, undefined, access);
    assert.deepEqual(quote.plans.map((plan) => plan.kind), ['cash']);
    assert.equal(quote.settlementPolicy, 'cash_only');
  }
});

test('accessories keep their own terms while the plan is on', () => {
  const accessory = phone(SAMSUNG, 1_000_000, { categoryId: null });
  assert.deepEqual(quotePaymentTerms([accessory], on, undefined, access), quotePaymentTerms([accessory], base));
});

test('without the buyer\'s limit (bot, staff edits) the plan is not offered', () => {
  assert.deepEqual(quotePaymentTerms([phone(SAMSUNG)], on).plans.map((plan) => plan.id), ['tp-cash']);
});

test('a cart of eligible and other phones splits into a cheque and a cash invoice', () => {
  const lines = [phone(SAMSUNG), phone(APPLE)];
  const quote = (subset: PaymentTermsProductLine[]) => quotePaymentTerms(subset, on, undefined, access);
  const split = creditSplitFor(quote(lines), lines, quote)!;
  assert.deepEqual([split.creditItems, split.cashItems], [[0], [1]]);
  assert.deepEqual(split.plans.map((plan) => plan.id), [CHEQUE_PLAN_ID]);
});

test('the invoice above the limit is split, and a cash-only discount is not given on the cheque', () => {
  const plan = quotePaymentTerms([phone(SAMSUNG, 250_000_000)], on, undefined, access).plans[1]!;
  assert.deepEqual([plan.chequePlan!.principal, plan.chequePlan!.cashExcess, plan.chequePlan!.fee], [200_000_000, 50_000_000, 3_400_000]);
  const discounted = quotePaymentTerms([phone(SAMSUNG, 90_000_000, { originalPrice: 100_000_000 })], on, undefined, access);
  assert.equal(discounted.plans[0]!.finalAmount, 90_000_000);
  assert.equal(discounted.plans[1]!.chequePlan!.principal, 100_000_000);
});

test('large-amount routing looks at what is paid now, not at the cheque', () => {
  const plan = quotePaymentTerms([phone(SAMSUNG, 200_000_000)], on, undefined, access).plans[1]!;
  const routing = { ...DEFAULT_PAYMENT_ROUTING_CONFIG, enabled: true, thresholdAmount: 100_000_000 };
  assert.equal(securePaymentPlan(plan, routing).pending, false);
});

test('product cards tag eligible Kerman phones only', () => {
  const product = { categoryId: PHONE, brandId: SAMSUNG, sellType: null, ribbon: null };
  assert.ok(productCreditTerms(product, on)!.kerman);
  assert.equal(productCreditTerms(product, on)!.tehran, null);
  assert.deepEqual(productCreditTerms({ ...product, brandId: APPLE }, on), { kerman: null, tehran: null });
});

test('a purchase needs an approved file, a limit, no block and no open cheque', () => {
  const ready: ChequePlanStanding = { approved: true, blocked: false, access, openOrderCode: null };
  assert.equal(chequePlanRefusal(ready), null);
  assert.match(chequePlanRefusal({ ...ready, approved: false })!, /تأیید/);
  assert.match(chequePlanRefusal({ ...ready, blocked: true })!, /بسته/);
  assert.match(chequePlanRefusal({ ...ready, access: null })!, /سقف/);
  assert.match(chequePlanRefusal({ ...ready, openOrderCode: 'KP-7', openOrderPaid: true })!, /KP-7 هنوز تسویه نشده/);
  assert.match(chequePlanRefusal({ ...ready, openOrderCode: 'KP-7', openOrderPaid: false })!, /KP-7 .*پرداخت نشده/);
});

test('the credit stays locked until the cheque clears or is handed back', () => {
  assert.equal(chequePlanReleased(null, 'new'), false);
  assert.equal(chequePlanReleased(null, 'cancelled'), true);
  assert.equal(chequePlanReleased('pending', 'cancelled'), false);
  assert.equal(chequePlanReleased('bounced', 'delivered'), false);
  assert.equal(chequePlanReleased('passed', 'delivered'), true);
  assert.equal(chequePlanReleased('returned', 'cancelled'), true);
});

test('the order\'s own payment row covers the cheque only', () => {
  const plan = quotePaymentTerms([phone(SAMSUNG, 250_000_000)], on, undefined, access).plans[1]!;
  assert.equal(orderLedgerAmount(plan, plan.finalAmount), 200_000_000);
  assert.equal(orderLedgerAmount(null, 5), 5);
});

test('discrepancies name money that does not add up', () => {
  const clean = { principal: 200, upfront: 53, cancelled: false, upfrontPaidAmount: 53, chequeAmount: 200, chequeStatus: 'pending' as const, entries: [] };
  assert.deepEqual(chequePlanDiscrepancies(clean), []);
  assert.equal(chequePlanDiscrepancies({ ...clean, chequeAmount: 190 }).length, 1);
  assert.equal(chequePlanDiscrepancies({ ...clean, cancelled: true }).length, 2);
  assert.equal(chequePlanDiscrepancies({ ...clean, entries: [{ kind: 'duplicate_payment', amount: 53 }, { kind: 'bank_penalty', amount: 9 }] }).length, 2);
});
