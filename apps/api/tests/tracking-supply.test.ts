import assert from 'node:assert/strict';
import test from 'node:test';
import { trackedSiteSupply, type TrackedSiteReading } from '../src/services/product-tracking-sync.js';

const site = (price: number | null, quantity: number, extra: Partial<TrackedSiteReading> = {}): TrackedSiteReading =>
  ({ inStock: quantity > 0, quantity, price, error: null, ...extra });

test('a phone sells only the units of the cheapest site, the one its price comes from', () => {
  assert.equal(trackedSiteSupply([site(100_000_000, 1), site(105_000_000, 10)], true), 1);
  assert.equal(trackedSiteSupply([site(105_000_000, 10), site(100_000_000, 3)], true), 3);
});

test('sites sharing the cheapest price: the largest stock among them', () => {
  assert.equal(trackedSiteSupply([site(100_000_000, 2), site(100_000_000, 6), site(120_000_000, 20)], true), 6);
});

test('out-of-stock, failed and unpriced sites do not set the phone price, so they do not set its stock', () => {
  assert.equal(trackedSiteSupply([
    site(90_000_000, 0),
    site(80_000_000, 5, { error: 'timeout' }),
    site(null, 9),
    site(100_000_000, 4),
  ], true), 4);
});

test('with no priced site a phone falls back to the largest stock; nothing in stock is 0', () => {
  assert.equal(trackedSiteSupply([site(null, 2), site(null, 7)], true), 7);
  assert.equal(trackedSiteSupply([site(100_000_000, 0)], true), 0);
  assert.equal(trackedSiteSupply([], true), 0);
});

test('other products keep their own price, so the largest stock of any site counts', () => {
  assert.equal(trackedSiteSupply([site(100_000, 1), site(150_000, 10)], false), 10);
});
