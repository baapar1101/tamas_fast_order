import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_KERMAN_PRICE_RULE,
  kermanPriceFor,
  parseKermanPriceRule,
  setKermanPriceRule,
  warehouseUnitPrice,
} from '../src/warehouse-pricing.js';

const both = { kermanStock: 3, tehranStock: 2 };

test('the default rule keeps the old Kerman price (Tehran + 1%, smart rounding)', () => {
  assert.equal(kermanPriceFor(100_000, DEFAULT_KERMAN_PRICE_RULE), 100_999);
  assert.equal(kermanPriceFor(2_099_000, DEFAULT_KERMAN_PRICE_RULE), 2_119_999);
  assert.equal(kermanPriceFor(58_399_000, DEFAULT_KERMAN_PRICE_RULE), 58_999_000);
});

test('each mode and rounding gives the expected Kerman price', () => {
  assert.equal(kermanPriceFor(1_000_000, { mode: 'same', value: 5, rounding: 'smart', step: 1 }), 1_000_000);
  assert.equal(kermanPriceFor(1_000_000, { mode: 'percent', value: 2, rounding: 'none', step: 1 }), 1_020_000);
  assert.equal(kermanPriceFor(1_000_000, { mode: 'percent', value: 2.5, rounding: 'step', step: 10_000 }), 1_030_000);
  assert.equal(kermanPriceFor(1_000_000, { mode: 'fixed', value: 15_000, rounding: 'none', step: 1 }), 1_015_000);
  assert.equal(kermanPriceFor(1_000_000, { mode: 'fixed', value: 15_000, rounding: 'step', step: 50_000 }), 1_050_000);
  assert.equal(kermanPriceFor(0, { mode: 'fixed', value: 15_000, rounding: 'none', step: 1 }), 0, 'no price stays no price');
});

test('the active rule applies only to Kerman lines of products stocked in both warehouses', () => {
  setKermanPriceRule(JSON.stringify({ mode: 'fixed', value: 20_000, rounding: 'none' }));
  assert.equal(warehouseUnitPrice(500_000, both, 'kerman'), 520_000);
  assert.equal(warehouseUnitPrice(500_000, both, 'tehran'), 500_000);
  assert.equal(warehouseUnitPrice(500_000, { kermanStock: 4, tehranStock: 0 }, 'kerman'), 500_000);
  setKermanPriceRule(null);
  assert.equal(warehouseUnitPrice(100_000, both, 'kerman'), 100_999, 'no setting → default rule');
});

test('broken or out-of-range settings fall back safely', () => {
  assert.deepEqual(parseKermanPriceRule('not json'), DEFAULT_KERMAN_PRICE_RULE);
  assert.equal(parseKermanPriceRule({ mode: 'percent', value: 900 }).value, 100);
  assert.equal(parseKermanPriceRule({ mode: 'fixed', value: -5 }).value, 0);
  assert.equal(parseKermanPriceRule({ rounding: 'step', step: 0 }).step, DEFAULT_KERMAN_PRICE_RULE.step);
});
