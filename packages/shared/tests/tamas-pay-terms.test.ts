import assert from 'node:assert/strict';
import test from 'node:test';
import {
  DEFAULT_TAMAS_PAY_TERMS,
  buildTamasPayQuote,
  parsePaymentTermsConfig,
  parseTamasPaySheet,
  parseTamasPayTerms,
  tamasPayProfileFor,
  type TamasPayQuoteLine,
  type TamasPayTerms,
} from '../src/index.js';

const config = parsePaymentTermsConfig(undefined);
const YESIDO = 13;
const XIAOMI = 4;
const CABLE = 12;
const AIRPOD = 4;

const terms: TamasPayTerms = {
  ...DEFAULT_TAMAS_PAY_TERMS,
  enabled: true,
  rules: [
    { categoryId: CABLE, brandId: YESIDO, warehouse: 'kerman', audience: 'accessory', profileId: 'installments-6m' },
    { categoryId: CABLE, brandId: null, warehouse: 'kerman', audience: 'accessory', profileId: 'installments-2m' },
    { categoryId: AIRPOD, brandId: XIAOMI, warehouse: 'kerman', audience: 'accessory', profileId: 'accessory-daily-20' },
    { categoryId: AIRPOD, brandId: XIAOMI, warehouse: 'tehran', audience: 'accessory', profileId: 'cash' },
    { categoryId: null, brandId: XIAOMI, warehouse: 'kerman', audience: 'mobile', profileId: 'mobile-daily-10' },
  ],
};
const line = (amount: number, patch: Partial<TamasPayQuoteLine> = {}): TamasPayQuoteLine => ({
  amount, categoryId: CABLE, brandId: YESIDO, warehouse: 'kerman', audience: 'accessory', ...patch,
});

test('the most specific rule wins and unknown products fall back to cash', () => {
  assert.equal(tamasPayProfileFor(line(1), terms).id, 'installments-6m');
  assert.equal(tamasPayProfileFor(line(1, { brandId: 99 }), terms).id, 'installments-2m');
  assert.equal(tamasPayProfileFor(line(1, { categoryId: 77 }), terms).id, 'cash');
  assert.equal(tamasPayProfileFor(line(1, { categoryId: AIRPOD, brandId: XIAOMI, warehouse: 'tehran' }), terms).id, 'cash');
});

test('instalments add the sheet fee and upfront, never a discount', () => {
  const quote = buildTamasPayQuote([line(10_000_000)], config, terms);
  assert.deepEqual(quote.plans.map((plan) => plan.id), ['tp-cash', 'tp-m1', 'tp-w4', 'tp-m2', 'tp-w8', 'tp-m3', 'tp-w10', 'tp-m4', 'tp-w14', 'tp-m5', 'tp-w16', 'tp-m6', 'tp-w18']);
  const cash = quote.plans[0]!;
  assert.equal(cash.finalAmount, 10_000_000);
  assert.ok(quote.plans.every((plan) => plan.discountPercent === 0 && plan.finalAmount >= 10_000_000));
  const free = quote.plans.find((plan) => plan.id === 'tp-m2')!;
  assert.equal(free.finalAmount, 10_000_000);
  assert.equal(free.schedule.length, 2);
  const six = quote.plans.find((plan) => plan.id === 'tp-m6')!;
  assert.equal(six.finalAmount, 12_000_000);
  assert.equal(six.upfrontAmount, 3_000_000);
  assert.equal(six.schedule.reduce((sum, item) => sum + item.amount!, 0), 9_000_000);
  const weekly = quote.plans.find((plan) => plan.id === 'tp-w14')!;
  assert.equal(weekly.termWeeks, 14);
  assert.equal(weekly.finalAmount, 10_700_000);
  assert.equal(weekly.schedule.length, 14);
});

test('a mixed invoice offers only the terms every product allows, each at its own fee', () => {
  const quote = buildTamasPayQuote([line(10_000_000), line(10_000_000, { brandId: 99 })], config, terms);
  assert.deepEqual(quote.plans.map((plan) => plan.id), ['tp-cash', 'tp-m1', 'tp-w4', 'tp-m2', 'tp-w8']);
  assert.equal(quote.plans.find((plan) => plan.id === 'tp-m2')!.finalAmount, 20_500_000);
});

test('cash-only products and cash rules leave only the cash plan', () => {
  const restricted = buildTamasPayQuote([line(5_000_000), line(5_000_000, { cashOnly: true })], config, terms);
  assert.deepEqual(restricted.plans.map((plan) => plan.id), ['tp-cash']);
  assert.equal(restricted.enforcedSettlement, true);
  const tehran = buildTamasPayQuote([line(5_000_000, { categoryId: AIRPOD, brandId: XIAOMI, warehouse: 'tehran' })], config, terms);
  assert.deepEqual(tehran.plans.map((plan) => plan.id), ['tp-cash']);
});

test('daily settlement charges per day after the free days', () => {
  const accessory = buildTamasPayQuote([line(10_000_000, { categoryId: AIRPOD, brandId: XIAOMI })], config, terms);
  assert.equal(accessory.plans.find((plan) => plan.id === 'tp-d20')!.finalAmount, 10_300_000);
  const phone = buildTamasPayQuote([line(100_000_000, { categoryId: 2, brandId: XIAOMI, audience: 'mobile' })], config, terms);
  assert.deepEqual(phone.plans.map((plan) => plan.id), ['tp-cash', 'tp-d2', 'tp-d5', 'tp-d7', 'tp-d10']);
  assert.equal(phone.plans.find((plan) => plan.id === 'tp-d2')!.finalAmount, 100_000_000);
  assert.equal(phone.plans.find((plan) => plan.id === 'tp-d10')!.finalAmount, 102_000_000);
  const odd = buildTamasPayQuote([line(165_999_000, { categoryId: 2, brandId: XIAOMI, audience: 'mobile' })], config, terms);
  assert.equal(odd.plans.find((plan) => plan.id === 'tp-d2')!.finalAmount, 165_999_000, 'no fee, no rounding');
  assert.equal(odd.plans.find((plan) => plan.id === 'tp-d5')!.finalAmount, 167_240_000, 'rounded to 10,000');
  const small = buildTamasPayQuote([line(501_000, { categoryId: AIRPOD, brandId: XIAOMI })], config, terms);
  assert.equal(small.plans.find((plan) => plan.id === 'tp-d5')!.finalAmount, 510_000, 'never below the cash price');
  const mixed = buildTamasPayQuote([line(1_000_000), line(1_000_000, { categoryId: AIRPOD, brandId: XIAOMI })], config, terms);
  assert.deepEqual(mixed.plans.map((plan) => plan.id), ['tp-cash']);
});

test('a broken stored table never grants credit', () => {
  const parsed = parseTamasPayTerms({ enabled: true, profiles: 'oops', rules: [{ categoryId: 1, profileId: 'missing' }] });
  assert.equal(parsed.rules.length, 0);
  assert.equal(tamasPayProfileFor(line(1), parsed).kind, 'cash');
  assert.equal(parsePaymentTermsConfig(JSON.stringify({ tamasPay: { enabled: true } })).tamasPay?.enabled, true);
});

test('the sheet layout imports categories, brands, warehouses and profiles', () => {
  const rows = [
    ['کابل', '', '', '', '', ''],
    ['برند ها', 'انبار ها', 'تسویه در تماس پی', 'تگ ها', '', 'هزینه خدمات تماس پی'],
    ['', '', '', '', '', '1 ماهه / 4 هفته'],
    ['YESIDO', 'کرمان', 'تا 6 ماه', 'نقدی - اعتباری - چکی', '', 'بدون پیش پرداخت - بدون هزینه'],
    ['Hadron', 'کرمان', 'تا 2 ماه', 'نقدی - اعتباری - چکی', '', 'بدون پیش پرداخت - 3 در صد هزینه'],
    ['XIAOMI', 'کرمان', 'تا 20 روز با اضافه شدن 0.15 درصد هزینه روزانه', 'نقدی - اعتباری', '', '-'],
    ['ANKER', 'تهران', 'تحویل یک روز کاری', 'فقط نقدی', 'ارسال 1 روز کاری', 'فقط نقدی'],
    ['OTHER', 'کرمان', 'تا 6 ماه', 'نقدی - اعتباری - چکی', '', 'بدون پیش پرداخت - بدون هزینه'],
    ['NOPE', 'کرمان', 'تا 6 ماه', '', '', ''],
    ['گیمینگ', '', '', '', '', ''],
    ['برند ها', 'انبار ها', 'تسویه در تماس پی', 'تگ ها', '', 'هزینه خدمات تماس پی'],
    ['OXYGEN', 'تهران', 'تا 6 ماه - تحویل کالا 7 روز کاری', 'نقدی - اعتباری - چکی', '', 'بدون پیش پرداخت - بدون هزینه'],
  ];
  const result = parseTamasPaySheet(rows, {
    audience: 'accessory',
    categories: [{ id: CABLE, name: 'Cable', faName: 'کابل' }, { id: 16, name: 'Gaming', faName: 'لوازم جانبی گیمینگ' }],
    brands: [{ id: YESIDO, name: 'YESIDO' }, { id: 14, name: 'Hadron' }, { id: XIAOMI, name: 'Xiaomi' }, { id: 12, name: 'ANKER' }, { id: 22, name: 'OXIGEN' }],
  });
  assert.deepEqual(result.rules.map((rule) => [rule.categoryId, rule.brandId, rule.warehouse, rule.profileId]), [
    [CABLE, YESIDO, 'kerman', 'installments-6m'],
    [CABLE, 14, 'kerman', 'installments-2m'],
    [CABLE, XIAOMI, 'kerman', 'accessory-daily-20'],
    [CABLE, 12, 'tehran', 'cash'],
    [CABLE, null, 'kerman', 'installments-6m'],
    [16, 22, 'tehran', 'installments-6m'],
  ]);
  assert.equal(result.warnings.length, 1);
  assert.match(result.warnings[0]!, /NOPE/);
});

test('the phone tab imports daily terms by brand', () => {
  const rows = [
    ['برند ها', 'انبار ها', 'تگ ها', '', 'تسویه در تماس پی', 'هزینه خدمات تماس پی'],
    ['SAMSUNG', 'کرمان ', 'تسویه نقدی - اعتباری', '', 'تا 10 روز', 'روزانه 0.25 درصد - تا دو روز بدون کارمزد'],
    ['APPLE', 'کرمان ', 'تسویه نقدی - اعتباری', '', 'فقط نقدی', '-'],
    ['NOKIA', 'کرمان ', 'تسویه نقدی - اعتباری', '', 'تسویه تا 20 روزه', 'روزانه 0.15 درصد - تا 10 روز بدون کارمزد'],
    ['Hanoofer', 'کرمان ', 'تسویه نقدی - اعتباری', '', 'تسویه تا 20 روزه', 'روزانه 0.15 درصد - تا 10 روز بدون کارمزد'],
    ['SAMSUNG', 'تهران', 'تسویه فقط نقدی', 'ارسال 1 روز کاری', 'فقط نقدی', 'فقط نقدی'],
  ];
  const result = parseTamasPaySheet(rows, {
    audience: 'mobile', categories: [],
    brands: [{ id: 3, name: 'Samsung' }, { id: 2, name: 'Apple' }, { id: 6, name: 'NOKIA' }, { id: 5, name: 'hanofer' }],
  });
  assert.deepEqual(result.rules.map((rule) => [rule.brandId, rule.warehouse, rule.profileId, rule.audience]), [
    [3, 'kerman', 'mobile-daily-10', 'mobile'],
    [2, 'kerman', 'cash', 'mobile'],
    [6, 'kerman', 'mobile-daily-20', 'mobile'],
    [5, 'kerman', 'mobile-daily-20', 'mobile'],
    [3, 'tehran', 'cash', 'mobile'],
  ]);
  assert.deepEqual(result.warnings, []);
});

test('rules are stored compactly and read back unchanged', async () => {
  const { storablePaymentTerms } = await import('../src/index.js');
  const stored = JSON.stringify(storablePaymentTerms({ ...config, tamasPay: terms }));
  assert.match(stored, /"12\|13\|kerman\|accessory\|installments-6m"/);
  const back = parsePaymentTermsConfig(stored).tamasPay!;
  assert.deepEqual(back.rules, terms.rules);
  assert.equal(back.enabled, true);
});
