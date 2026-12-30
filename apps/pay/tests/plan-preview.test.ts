import assert from 'node:assert/strict';
import test from 'node:test';
import { DEFAULT_CHEQUE_PLAN, chequePlanPublic } from '@tamas/shared';
import { dayChoices, glideValue, lastDueLabel, phonePreview } from '../src/lib/planPreview.js';

const plan = chequePlanPublic(DEFAULT_CHEQUE_PLAN);
const today = new Date('2026-12-30T09:00:00+03:30');

test('an invoice within the highest limit is all cheque, and only the fee is paid now', () => {
  const preview = phonePreview(plan, 300_000_000, 10, today);
  assert.deepEqual([preview.cheque, preview.cash, preview.fee, preview.now], [300_000_000, 0, 5_100_000, 5_100_000]);
  assert.match(preview.dueLabel, /۱۹ دی ۱۴۰۵/);
});

test('what passes the limit is cash, and the fee stays on the cheque', () => {
  const preview = phonePreview(plan, 400_000_000, 20, today);
  assert.deepEqual([preview.cheque, preview.cash, preview.fee, preview.now], [300_000_000, 100_000_000, 10_200_000, 110_200_000]);
});

test('a customer sees the split at their own limit, never above the plan\'s', () => {
  const own = phonePreview(plan, 250_000_000, 10, today, 200_000_000);
  assert.deepEqual([own.cheque, own.cash, own.fee, own.now], [200_000_000, 50_000_000, 3_400_000, 53_400_000]);
  assert.equal(phonePreview(plan, 500_000_000, 10, today, 900_000_000).cheque, 300_000_000);
});

test('the terms to compare have no repeats', () => {
  assert.deepEqual(dayChoices(plan), [10, 15, 20]);
  assert.deepEqual(dayChoices({ ...plan, defaultDays: 20 }), [20]);
});

test('accessory terms show the last due date', () => {
  assert.match(lastDueLabel('weekly', 16, today), /۱ اردیبهشت ۱۴۰۶|۳۱ فروردین ۱۴۰۶/);
  assert.match(lastDueLabel('cheque', 6, today), /تیر ۱۴۰۶/);
});

test('a gliding slider stays on its steps and ends on the target', () => {
  assert.equal(glideValue(50_000_000, 250_000_000, 0, 10_000_000), 50_000_000);
  assert.equal(glideValue(50_000_000, 250_000_000, 0.3, 10_000_000) % 10_000_000, 0);
  assert.equal(glideValue(300_000_000, 100_000_000, 1, 10_000_000), 100_000_000);
});
