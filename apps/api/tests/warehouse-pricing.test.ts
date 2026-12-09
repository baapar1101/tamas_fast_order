import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DEFAULT_FLASH_SALE_CONFIG, warehouseUnitPrice } from '@tamas/shared';
import { orderLinePrices } from '../src/services/payment-terms.js';
import { parseExcelStockRows } from '../src/services/sheets/excel-stock-parser.js';
import { kermanPriceReportWorkbook } from '../src/services/supplier-stock-report.js';

const phone = { productId: '01010100001', price: 38_099_000, oldPrice: 42_000_000, kermanStock: 3, tehranStock: 2 };
const now = new Date('2026-12-09T12:00:00Z');

test('Kerman carries the exact 1% premium in both the cash and original prices when both warehouses have stock', () => {
  assert.deepEqual(orderLinePrices(phone, 'kerman', DEFAULT_FLASH_SALE_CONFIG, now), { price: 38_479_990, originalPrice: 42_420_000 });
  assert.deepEqual(orderLinePrices(phone, 'tehran', DEFAULT_FLASH_SALE_CONFIG, now), { price: phone.price, originalPrice: phone.oldPrice });
  assert.deepEqual(orderLinePrices({ ...phone, tehranStock: 0 }, 'kerman', DEFAULT_FLASH_SALE_CONFIG, now), { price: phone.price, originalPrice: phone.oldPrice });
  assert.equal(warehouseUnitPrice(10_055, phone, 'kerman'), 10_156);
  assert.throws(() => orderLinePrices(phone, 'site', DEFAULT_FLASH_SALE_CONFIG, now), /انبار تهران یا کرمان/);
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
