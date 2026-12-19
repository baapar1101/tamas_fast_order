import { test } from 'node:test';
import assert from 'node:assert/strict';
import { allocate, invoiceUpfrontDue, mergedChequeSchedule, minimumDepositFor } from '../src/services/settlement-groups.js';

const chequePlan = (total: number, upfront: number, months: number[]) => {
  const rest = total - upfront;
  const each = Math.floor(rest / months.length);
  return {
    id: 'cheque', label: 'چک', description: '', audience: 'accessory', kind: 'cheque',
    baseAmount: total, finalAmount: total, adjustmentAmount: 0, discountPercent: 0, serviceFeePercent: 0,
    upfrontPercent: null, upfrontAmount: upfront,
    schedule: months.map((m, i) => ({ dueLabel: `ماه ${m}`, dueDate: null, percent: null, amount: i === months.length - 1 ? rest - each * i : each, optional: false })),
    instructions: '', requiresPaymentInfo: true, termMonths: Math.max(...months), installmentIntervalMonths: months[0] ?? 1, settlementDays: null,
  } as any;
};

test('deposit is ten percent of the upfront, rounded up to 1,000 toman', () => {
  assert.equal(minimumDepositFor(3_000_000, 10_000_000), 300_000);
  assert.equal(minimumDepositFor(1_234_567, 9_000_000), 124_000);
  // No upfront (weekly credit): ten percent of the invoice.
  assert.equal(minimumDepositFor(0, 2_000_000), 200_000);
});

test('upfront owed is the plan upfront for credit and the whole total for cash', () => {
  assert.equal(invoiceUpfrontDue({ total: 5_000_000, paymentPlan: null }), 5_000_000);
  assert.equal(invoiceUpfrontDue({ total: 5_000_000, paymentPlan: chequePlan(5_000_000, 1_500_000, [2, 4]) }), 1_500_000);
  assert.equal(invoiceUpfrontDue({ total: 5_000_000, paymentPlan: { ...chequePlan(5_000_000, 0, [1]), kind: 'cash' } }), 5_000_000);
});

test('cheques of the same month across invoices become one cheque', () => {
  const day = new Date('2026-12-19T08:00:00Z');
  const merged = mergedChequeSchedule([
    { id: 1, createdAt: day, paymentPlan: chequePlan(10_000_000, 3_000_000, [1, 2, 3, 4, 5, 6]) },
    { id: 2, createdAt: new Date(day.getTime() + 86_400_000), paymentPlan: chequePlan(6_000_000, 1_800_000, [1, 2, 3, 4, 5, 6]) },
  ]);
  assert.equal(merged.length, 6, 'twelve cheques become six');
  assert.equal(merged.reduce((sum, item) => sum + item.amount, 0), 7_000_000 + 4_200_000);
  for (const item of merged) assert.deepEqual(item.parts.map((part) => part.orderId), [1, 2]);
  // Each merged cheque is due on the earliest of the dates it replaces, in order.
  const dates = merged.map((item) => item.dueDate);
  assert.deepEqual([...dates].sort(), dates);
});

test('different terms keep their own months', () => {
  const day = new Date('2026-12-19T08:00:00Z');
  const merged = mergedChequeSchedule([
    { id: 1, createdAt: day, paymentPlan: chequePlan(6_000_000, 0, [2, 4, 6]) },
    { id: 2, createdAt: day, paymentPlan: chequePlan(3_000_000, 0, [2, 4]) },
    { id: 3, createdAt: day, paymentPlan: null },
  ]);
  assert.equal(merged.length, 3);
  assert.equal(merged[0]!.amount, 2_000_000 + 1_500_000);
  assert.equal(merged[2]!.amount, 2_000_000);
  assert.deepEqual(merged[2]!.parts.map((part) => part.orderId), [1]);
});

test('payments are spread in proportion to what each invoice owes', () => {
  const parts = allocate(1_000_000, [{ orderId: 1, amount: 3_000_000 }, { orderId: 2, amount: 1_000_000 }, { orderId: 3, amount: 0 }]);
  assert.deepEqual(parts, [{ orderId: 1, amount: 750_000 }, { orderId: 2, amount: 250_000 }]);
  assert.equal(allocate(1_000_001, [{ orderId: 1, amount: 1 }, { orderId: 2, amount: 2 }]).reduce((s, p) => s + p.amount, 0), 1_000_001);
});
