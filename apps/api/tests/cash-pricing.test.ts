import assert from 'node:assert/strict';
import test from 'node:test';
import { importedCashPrice, parsePaymentTermsConfig } from '@tamas/shared';
import { cashFormula } from '../src/services/cash-pricing-migration.js';
import { splitIncome } from '../src/services/income-split.js';
import { compileFormula } from '../src/services/supplier-pricing.js';

const config = parsePaymentTermsConfig(undefined);

test('the example: 900 cost, 1000 cash price; a cheque buyer pays 1200 and Tamas Pay keeps 200', () => {
  const split = splitIncome([
    { total: 1_000, planFinal: 1_000, planCash: 1_000, cost: 900 },
    { total: 1_200, planFinal: 1_200, planCash: 1_000, cost: 900 },
  ]);
  assert.equal(split.sales, 2_200);
  assert.equal(split.tamasPayIncome, 200);
  assert.equal(split.tamasMarketIncome, 200);
  assert.equal(split.cost, 1_800);
});

test('gateway orders without a plan are cash; orders from before the switch are counted apart', () => {
  const split = splitIncome([
    { total: 5_000, planFinal: null, planCash: null, cost: 4_000 },
    { total: 9_999, planFinal: 9_999, planCash: null, cost: 1 },
  ]);
  assert.equal(split.orders, 1);
  assert.equal(split.tamasPayIncome, 0);
  assert.equal(split.tamasMarketIncome, 1_000);
  assert.equal(split.unsplitOrders, 1);
  assert.equal(split.unsplitSales, 9_999);
});

test('supplier formulas are wrapped to give the cash price', () => {
  const formula = 'round(cost * 1.04 + 150000, 10000)';
  const wrapped = cashFormula(formula, 0.9)!;
  assert.equal(wrapped, 'round((round(cost * 1.04 + 150000, 10000)) * 0.9, 1000)');
  const before = compileFormula(formula).run(10_000_000);
  assert.equal(compileFormula(wrapped).run(10_000_000), Math.round(before * 0.9 / 1_000) * 1_000);
  assert.equal(cashFormula('x'.repeat(480), 0.9), null);
});

test('Excel prices of non-mobile items are converted unless the file holds cash prices', () => {
  assert.equal(importedCashPrice(1_000_000, 4, config), 900_000);
  assert.equal(importedCashPrice(1_000_000, null, config), 900_000);
  assert.equal(importedCashPrice(1_000_000, config.mobileCategoryIds[0]!, config), 1_000_000);
  const cashFile = { ...config, accessory: { ...config.accessory, importedPricesAreCash: true } };
  assert.equal(importedCashPrice(1_000_000, 4, cashFile), 1_000_000);
});
