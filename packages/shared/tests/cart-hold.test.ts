import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CART_HOLD_MINUTES, applyCartHold, cartHoldMinutes, cartLineExpiresAt, cartMinutesLeft } from '../src/cart-hold.js';

const rules = {
  mobileCategoryIds: [2],
  categories: [{ id: 2, name: 'Mobile phones' }, { id: 10, name: 'Speaker' }],
};
const T0 = Date.parse('2026-12-06T10:00:00Z');
const MIN = 60_000;

test('phones are held 10 minutes, everything else an hour', () => {
  assert.equal(CART_HOLD_MINUTES.mobile, 10);
  assert.equal(CART_HOLD_MINUTES.other, 60);
  assert.equal(cartHoldMinutes({ categoryName: 'Mobile phones' }, rules), 10);
  assert.equal(cartHoldMinutes({ categoryName: 'Speaker' }, rules), 60);
  assert.equal(cartHoldMinutes({ categoryName: null }, rules), 60);
  assert.equal(cartLineExpiresAt({ addedAt: T0, categoryName: 'Mobile phones' }, rules), T0 + 10 * MIN);
});

test('minutes left round up and never go below zero', () => {
  assert.equal(cartMinutesLeft(T0 + 10 * MIN, T0), 10);
  assert.equal(cartMinutesLeft(T0 + 10 * MIN, T0 + 9 * MIN + 1), 1);
  assert.equal(cartMinutesLeft(T0 + 10 * MIN, T0 + 11 * MIN), 0);
});

test('expired lines are split off; older lines without a time start their hold now', () => {
  const phone = { key: 'p', addedAt: T0, categoryName: 'Mobile phones' };
  const speaker = { key: 's', addedAt: T0, categoryName: 'Speaker' };
  const legacy = { key: 'l', categoryName: 'Mobile phones' };
  const at11 = applyCartHold([phone, speaker, legacy], rules, T0 + 11 * MIN);
  assert.deepEqual(at11.expired.map((line) => line.key), ['p']);
  assert.deepEqual(at11.kept.map((line) => line.key), ['s', 'l']);
  assert.equal(at11.kept[1]!.addedAt, T0 + 11 * MIN);
  assert.equal(at11.stamped, true);
  const at61 = applyCartHold([speaker], rules, T0 + 61 * MIN);
  assert.deepEqual(at61.expired.map((line) => line.key), ['s']);
  assert.equal(at61.stamped, false);
});
