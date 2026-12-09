import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DEFAULT_FLASH_SALE_CONFIG, warehouseUnitPrice } from '@tamas/shared';
import { orderLinePrices } from '../src/services/payment-terms.js';
import { parseExcelStockRows } from '../src/services/sheets/excel-stock-parser.js';
import { kermanPriceReportWorkbook } from '../src/services/supplier-stock-report.js';

const phone = { productId: '01010100001', price: 38_099_000, oldPrice: 42_000_000, kermanStock: 3, tehranStock: 2 };
const now = new Date('2026-12-09T12:00:00Z');

test('Kerman rounds both prices after adding the warehouse premium when both warehouses have stock', () => {
  assert.deepEqual(orderLinePrices(phone, 'kerman', DEFAULT_FLASH_SALE_CONFIG, now), { price: 38_499_000, originalPrice: 42_399_000 });
  assert.deepEqual(orderLinePrices(phone, 'tehran', DEFAULT_FLASH_SALE_CONFIG, now), { price: phone.price, originalPrice: phone.oldPrice });
  assert.deepEqual(orderLinePrices({ ...phone, tehranStock: 0 }, 'kerman', DEFAULT_FLASH_SALE_CONFIG, now), { price: phone.price, originalPrice: phone.oldPrice });
  assert.equal(warehouseUnitPrice(10_055, phone, 'kerman'), 10_156);
  assert.equal(warehouseUnitPrice(100_000, phone, 'kerman'), 100_999);
  assert.equal(warehouseUnitPrice(2_099_000, phone, 'kerman'), 2_119_999);
  assert.equal(warehouseUnitPrice(58_399_000, phone, 'kerman'), 58_999_000);
  assert.equal(warehouseUnitPrice(0, phone, 'kerman'), 0);
  assert.throws(() => orderLinePrices(phone, 'site', DEFAULT_FLASH_SALE_CONFIG, now), /انبار تهران یا کرمان/);
});

test('rounding does not collapse a cash-only discount when both prices fall in the same band', () => {
  const adjacentPrices = { ...phone, oldPrice: phone.price + 100 };
  assert.deepEqual(orderLinePrices(adjacentPrices, 'kerman', DEFAULT_FLASH_SALE_CONFIG, now), {
    price: 38_499_000, originalPrice: 38_499_100,
  });
});

test('Kerman report keeps the exact variant ID and leaves every writable field blank before manual pricing', () => {
  const report = kermanPriceReportWorkbook([{
    id: 1, productId: phone.productId, sku: '00001', title: 'Galaxy Test', color: 'مشکی', colorEn: 'Black',
    price: phone.price, kermanStock: phone.kermanStock, categoryName: 'Mobile phones', categoryFaName: 'گوشی موبایل',
  }]);
  const [row] = parseExcelStockRows(report);
  assert.equal(row?.productId, phone.productId);
  assert.equal(row?.priceRial, null);
  assert.equal(row?.kermanStock, null);
  assert.equal(row?.tehranStock, null);
  assert.equal(row?.stock, null);
});
