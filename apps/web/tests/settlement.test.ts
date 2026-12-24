import { test } from 'node:test';
import assert from 'node:assert/strict';
import { settlementSummary } from '../src/lib/settlement.ts';

const cheque = (upfrontAmount: number | null, amounts: number[]) => ({
  label: 'چک ۶ ماهه', kind: 'cheque' as const, finalAmount: 125_930_000,
  upfrontAmount, upfrontPercent: upfrontAmount ? 25 : null,
  schedule: amounts.map((amount, index) => ({ dueLabel: `ماه ${index + 1}`, dueDate: null, percent: null, amount, optional: false })),
});

test('a cheque plan shows its upfront payment and every cheque', () => {
  const summary = settlementSummary(cheque(31_480_000, [15_750_000, 15_740_000, 15_740_000, 15_740_000, 15_740_000, 15_740_000]), 125_930_000);
  assert.equal(summary?.upfrontAmount, 31_480_000);
  assert.equal(summary?.upfrontPercent, 25);
  assert.equal(summary?.rows.length, 6);
  assert.equal(summary?.rows[0]?.amount, 15_750_000);
});

test('a plan without upfrontAmount takes what its cheques leave of the total', () => {
  const summary = settlementSummary(cheque(null, [50_000_000, 50_000_000]), 125_930_000);
  assert.equal(summary?.upfrontAmount, 25_930_000);
  assert.equal(summary?.upfrontPercent, 20.6);
});

test('cash and missing plans have no settlement to show', () => {
  assert.equal(settlementSummary(null, 1000), null);
  assert.equal(settlementSummary({ ...cheque(0, []), kind: 'cash' }, 1000), null);
});
