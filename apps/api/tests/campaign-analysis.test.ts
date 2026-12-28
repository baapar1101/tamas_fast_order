import assert from 'node:assert/strict';
import test from 'node:test';
import { analysisRanges, cdnPeriod, daysOf, paymentKinds, rankLines, salesBySource, salesTotals, topBuyers, type AnalysisLine, type AnalysisOrder } from '../src/services/campaign-analysis-model.js';

const starts = new Date('2026-12-11T21:30:00.000Z');
const ends = new Date('2026-12-26T20:29:00.000Z');
const line = (over: Partial<AnalysisLine> = {}): AnalysisLine => ({ title: 'کابل', group: 'cable', qty: 1, price: 100, costPrice: 60, campaignPoints: 5, category: 'Cables', categoryFa: 'کابل', brand: 'انکر', ...over });
let id = 0;
const order = (over: Partial<AnalysisOrder> = {}): AnalysisOrder => ({
  id: ++id, buyer: '1', name: 'رضا', storeName: '', createdAt: new Date('2026-12-15T10:00:00Z'), status: 'new', paymentStatus: 'paid', subtotal: 100, total: 100, discount: 0, plan: null, source: '', lines: [line()], ...over,
});

test('the comparison period starts and ends at the same hour, day for day', () => {
  const ranges = analysisRanges(starts, ends, new Date('2027-01-01T00:00:00Z'));
  assert.equal(ranges.dayCount, 15);
  assert.equal(ranges.previous.from.toISOString(), '2026-11-26T21:30:00.000Z');
  assert.equal(ranges.previous.to.toISOString(), '2026-12-11T20:29:00.000Z');
  assert.deepEqual([daysOf(ranges.current).length, daysOf(ranges.current)[0], daysOf(ranges.current).at(-1)], [15, '2026-12-12', '2026-12-26']);
  assert.deepEqual([daysOf(ranges.previous).length, daysOf(ranges.previous)[0], daysOf(ranges.previous).at(-1)], [15, '2026-11-27', '2026-12-11']);
});

test('a running campaign is compared up to the same moment', () => {
  const ranges = analysisRanges(starts, ends, new Date('2026-12-14T09:00:00Z'));
  assert.equal(ranges.current.to.toISOString(), '2026-12-14T09:00:00.000Z');
  assert.equal(ranges.previous.to.toISOString(), '2026-11-29T09:00:00.000Z');
});

test('totals separate registered, final and cancelled orders', () => {
  const phone = line({ title: 'گوشی', group: 'phone', price: 900, costPrice: 800, category: 'Mobile Phones', categoryFa: 'گوشی موبایل', brand: 'سامسونگ' });
  const orders = [
    order({ lines: [phone, line()], subtotal: 1000, total: 900, discount: 100 }),
    order({ buyer: '2', paymentStatus: 'unpaid' }),
    order({ buyer: '2', paymentStatus: 'unpaid', status: 'delivered', lines: [line({ costPrice: 0 })] }),
    order({ buyer: '3', status: 'cancelled' }),
  ];
  const first = new Map([['1', new Date('2026-05-01T00:00:00Z')], ['2', new Date('2026-12-15T10:00:00Z')]]);
  const totals = salesTotals(orders, first, starts, 7);
  assert.deepEqual([totals.registeredOrders, totals.registeredTotal, totals.finalOrders, totals.finalTotal, totals.cancelledOrders, totals.cancelledTotal], [3, 1100, 2, 1000, 1, 100]);
  assert.deepEqual([totals.buyers, totals.newBuyers, totals.signups, totals.units, totals.discount], [2, 1, 7, 3, 100]);
  // The order's 10% discount is spread over its lines: 810 phone, 90 cable.
  assert.deepEqual([totals.phoneTotal, totals.otherTotal], [810, 190]);
  // The last order's cable has no cost: 10% of the sales, too much to call the rest profit.
  assert.deepEqual([totals.costCoverage, totals.profit], [90, null]);
  assert.equal(salesTotals(orders.slice(0, 1), first, starts, 0).profit, 900 - 860);

  const products = rankLines(orders, [order({ total: 50 })], (row) => ({ key: row.group, label: row.title }), 5);
  assert.deepEqual(products, [{ label: 'گوشی', units: 1, total: 810, previousTotal: 0 }, { label: 'کابل', units: 2, total: 190, previousTotal: 50 }]);
  assert.equal(products.reduce((sum, row) => sum + row.total, 0), totals.finalTotal);
  assert.deepEqual(paymentKinds(orders, []), [{ label: 'نقدی', units: 2, total: 1000, previousTotal: 0 }]);
  assert.deepEqual(topBuyers(orders, first, starts, 5).map((row) => [row.total, row.points, row.isNew]), [[900, 10, false], [100, 5, true]]);
});

test('sources keep a channel that only sold before', () => {
  const rows = salesBySource([order({ source: 'google' }), order()], [order({ source: 'telegram', total: 40 })]);
  assert.deepEqual(rows.map((row) => [row.label, row.orders, row.total, row.previousTotal]), [['گوگل', 1, 100, 0], ['مستقیم یا نامشخص', 1, 100, 0], ['تلگرام', 0, 0, 40]]);
});

test('reads the campaign days out of Arvan reports, and leaves out days it no longer has', () => {
  const categories = ['2026-12-11T00:00:00Z', '2026-12-12T00:00:00Z', '2026-12-13T00:00:00Z'];
  const chart = (...series: Array<[string, number[]]>) => ({ categories, series: series.map(([name, data]) => ({ name, data })) });
  const answers = {
    visitors: { data: { charts: { visitors: chart(['reports.visitors.visitors', [7, 10, 20]]) } } },
    traffics: { data: { charts: { requests: chart(['reports.requests.total', [900, 60, 40]], ['reports.requests.saved', [800, 15, 10]]), traffics: chart(['reports.traffics.total', [1, 3000, 2000]], ['reports.traffics.saved', [1, 600, 400]]) } } },
    map: { data: { lists: [{ country: 'Germany', code: 'DE', requests: 5, traffics: 1 }, { country: 'Iran', code: 'ir', requests: 95, traffics: 9 }] } },
    // Unknown names are read by their place.
    statuses: { data: { charts: { status_code: chart(['a', [5, 50, 40]], ['b', [5, 3, 2]], ['c', [5, 2, 2]], ['d', [5, 1, 0]]) } } },
  };
  const period = cdnPeriod(answers, ['2026-12-12', '2026-12-13'])!;
  assert.deepEqual([period.visitors, period.requests, period.savedRequests, period.trafficBytes, period.savedTrafficBytes, period.countries[0]!.code], [30, 100, 25, 5000, 1000, 'IR']);
  assert.deepEqual(period.statuses.map((row) => row.count), [90, 5, 4, 1]);
  assert.deepEqual(cdnPeriod(answers, ['2026-12-10', '2026-12-11'])!.days, [{ day: '2026-12-11', visitors: 7 }]);
  assert.equal(cdnPeriod(answers, ['2026-12-01']), null);
  const bare = cdnPeriod({ ...answers, traffics: null, map: null, statuses: null }, ['2026-12-12'])!;
  assert.deepEqual([bare.requests, bare.countries, bare.statuses], [null, [], []]);
});
