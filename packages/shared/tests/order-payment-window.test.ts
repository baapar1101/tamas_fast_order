import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ORDER_PAYMENT_MINUTES, orderPaymentDueAt, orderPaymentMinutesLeft, orderPaymentWindowApplies } from '../src/order-payment-window.js';

test('invoices get ten minutes to pay, phones and accessories alike', () => {
  assert.equal(ORDER_PAYMENT_MINUTES, 10);
  const placed = new Date('2026-12-20T10:00:00Z');
  assert.equal(orderPaymentDueAt(placed).toISOString(), '2026-12-20T10:10:00.000Z');
  assert.equal(orderPaymentMinutesLeft('2026-12-20T10:10:00Z', placed.getTime()), 10);
  assert.equal(orderPaymentMinutesLeft('2026-12-20T10:10:00Z', placed.getTime() + 9 * 60_000 + 1), 1);
  assert.equal(orderPaymentMinutesLeft('2026-12-20T10:10:00Z', placed.getTime() + 11 * 60_000), 0);
});

test('only cash and cheque invoices have the window; later-pay plans and wallet do not', () => {
  assert.equal(orderPaymentWindowApplies(null), true, 'card or online payment');
  assert.equal(orderPaymentWindowApplies({ kind: 'cash' }), true);
  assert.equal(orderPaymentWindowApplies({ kind: 'cheque' }), true);
  assert.equal(orderPaymentWindowApplies({ kind: 'cheque', termWeeks: 4 }), false, 'weekly plan');
  assert.equal(orderPaymentWindowApplies({ kind: 'daily' }), false, 'day-based plan');
  assert.equal(orderPaymentWindowApplies(null, true), false, 'wallet invoices are already paid');
});
