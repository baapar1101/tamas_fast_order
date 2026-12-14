import assert from 'node:assert/strict';
import test from 'node:test';
import { DEFAULT_TAMAS_PAY_TERMS, parsePaymentTermsConfig } from '@tamas/shared';
import { quotePaymentTerms } from '../src/services/payment-terms.js';
import { creditSplitFor } from '../src/services/cart-quote.js';

const config = {
  ...parsePaymentTermsConfig(undefined),
  enabled: true,
  tamasPay: { ...DEFAULT_TAMAS_PAY_TERMS, enabled: true, defaultAccessoryProfileId: 'installments-6m' },
};
type Line = Parameters<typeof quotePaymentTerms>[0][number];
const credit: Line = { categoryId: null, price: 10_000_000, qty: 1, sellType: null, ribbon: null };
const cashOnly: Line = { categoryId: null, price: 3_000_000, qty: 2, sellType: 'فقط نقدی', ribbon: null };
const quoteLines = (lines: Line[]) => quotePaymentTerms(lines, config);

test('a cart cash only because of some items offers credit for the rest, split into two invoices', () => {
  const lines = [credit, cashOnly];
  const quote = quoteLines(lines);
  assert.ok(quote.plans.every((plan) => plan.kind === 'cash'), 'the whole cart is cash only');
  const split = creditSplitFor(quote, lines, quoteLines)!;
  assert.deepEqual(split.creditItems, [0]);
  assert.deepEqual(split.cashItems, [1]);
  assert.equal(split.creditBaseAmount, 10_000_000);
  assert.equal(split.cashBaseAmount, 6_000_000);
  assert.ok(split.plans.length > 0 && split.plans.every((plan) => plan.kind !== 'cash'));
  const creditOnly = quoteLines([credit]);
  for (const plan of split.plans) {
    assert.equal(plan.finalAmount, creditOnly.plans.find((candidate) => candidate.id === plan.id)!.finalAmount, plan.label);
  }
});

test('no split when every item is cash only, every item allows credit, or there is one item', () => {
  assert.equal(creditSplitFor(quoteLines([cashOnly, cashOnly]), [cashOnly, cashOnly], quoteLines), undefined);
  assert.equal(creditSplitFor(quoteLines([credit, credit]), [credit, credit], quoteLines), undefined);
  assert.equal(creditSplitFor(quoteLines([cashOnly]), [cashOnly], quoteLines), undefined);
});
