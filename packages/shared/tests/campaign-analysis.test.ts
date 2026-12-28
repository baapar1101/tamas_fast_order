import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { campaignCost, cdnChange, countryLabel, campaignInsights, campaignRecommendations, changePercent, isBrandQuery, parseSearchExport, searchChange, searchTotals, type CampaignAnalysis, type CampaignSalesTotals } from '../src/campaign-analysis.js';

const totals = (over: Partial<CampaignSalesTotals> = {}): CampaignSalesTotals => ({
  registeredOrders: 0, registeredTotal: 0, finalOrders: 0, finalTotal: 0, cancelledOrders: 0, cancelledTotal: 0, units: 0, discount: 0, buyers: 0, newBuyers: 0,
  profit: 0, costCoverage: 100, phoneTotal: 0, otherTotal: 0, signups: 0, ...over,
});
const analysis = (over: Partial<CampaignAnalysis> = {}): CampaignAnalysis => ({
  title: 'یلدا', phase: 'ended', yalda: true, current: { from: '', to: '' }, previous: { from: '', to: '' }, dayCount: 15, generatedAt: '',
  sales: { current: totals(), previous: totals() }, days: [], hours: [], products: [], categories: [], brands: [], payments: [], sources: [], customers: [],
  points: { participants: 0, total: 0, top: 0 }, draw: null, behaviour: { steps: [], campaignPageVisitors: 0, viewed: [], comparable: true },
  messages: [], sms: [], inStore: null, cdn: null, cdnError: null, search: { current: null, previous: null },
  catalog: { live: 0, withDescription: 0, withPhoto: 0, sitemapUrls: 0 }, costs: { trip: null, ads: null, other: null }, ...over,
});

const header = (name: string) => [name, 'Clicks', 'Impressions', 'CTR', 'Position'];
const workbook = [
  { name: 'Chart', rows: [header('Date'), ['2026-12-13', 30, 300, 0.1, 4], ['2026-12-12', 10, 100, 0.1, 8]] },
  { name: 'Queries', rows: [header('Top queries'), ['شارژر انکر', 5, 90, '5.56%', 6.1], ['تماس مارکت', 20, 40, 0.5, 1]] },
  { name: 'Pages', rows: [header('Top pages'), ['https://tamasmarket.com/', 25, 200, 0.125, 2]] },
  { name: 'Countries', rows: [header('Country'), ['Iran', 38, 390, 0.097, 5]] },
  { name: 'Devices', rows: [header('Device'), ['Mobile', 35, 350, 0.1, 5], ['Desktop', 5, 50, 0.1, 5]] },
  { name: 'Filters', rows: [['Filter', 'Value'], ['Search type', 'Web']] },
];

describe('campaign analysis', () => {
  it('reads a Search Console workbook', () => {
    const data = parseSearchExport(workbook, 'export.xlsx');
    assert.deepEqual([data.from, data.to], ['2026-12-12', '2026-12-13']);
    assert.deepEqual(data.queries.map((row) => row.key), ['تماس مارکت', 'شارژر انکر']);
    assert.equal(Math.round(data.queries[1]!.ctr * 1e4), 556);
    assert.deepEqual([data.pages.length, data.countries.length, data.devices.length], [1, 1, 2]);
    // The mean position is weighted by impressions: (4×300 + 8×100) / 400.
    assert.deepEqual(searchTotals(data), { clicks: 40, impressions: 400, ctr: 0.1, position: 5 });
  });

  it('explains a workbook it cannot use', () => {
    assert.throws(() => parseSearchExport([{ name: 'Sheet1', rows: [['a', 'b'], [1, 2]] }], 'x.xlsx'), /سرچ کنسول/);
    assert.throws(() => parseSearchExport([{ name: 'Chart', rows: [['Date', 'Clicks 1', 'Clicks 2', 'I1', 'I2', 'C1', 'C2'], ['2026-12-12', 1, 2, 3, 4, 5, 6]] }], 'x.xlsx'), /Compare/);
  });

  it('tells the shop’s own name from a product search', () => {
    assert.ok(isBrandQuery('تماس مارکت') && isBrandQuery('Tamas Market') && isBrandQuery('tamasmarket.com'));
    assert.ok(!isBrandQuery('گوشی سامسونگ') && !isBrandQuery('شماره تماس دیجی کالا'));
  });

  it('never calls something growth without a base', () => {
    assert.equal(changePercent(10, 0), null);
    assert.equal(changePercent(150, 100), 50);
    const first = campaignInsights(analysis({ sales: { current: totals({ finalOrders: 2, finalTotal: 5_000_000 }), previous: totals() } }))[0]!;
    assert.match(first.text, /مقایسهٔ درصدی ممکن نیست/);
  });

  it('warns when a percentage rests on a few orders', () => {
    const text = (orders: number) => campaignInsights(analysis({ sales: { current: totals({ finalOrders: orders, finalTotal: 200 }), previous: totals({ finalOrders: orders, finalTotal: 100 }) } }))[0]!.text;
    assert.match(text(4), /تعداد سفارش‌ها کم است/);
    assert.doesNotMatch(text(40), /تعداد سفارش‌ها کم است/);
  });

  it('judges the cost only once it is known', () => {
    const sales = { current: totals({ finalTotal: 1000, profit: 300 }), previous: totals({ finalTotal: 500, profit: 100 }) };
    const draw = { first: null, lottery: null, credit: 50, entrants: 3 };
    assert.equal(campaignCost(analysis({ draw })), null);
    assert.ok(campaignRecommendations(analysis({ sales })).some((row) => row.title.includes('هزینه')));
    const known = analysis({ sales, draw, costs: { trip: 100, ads: null, other: null } });
    assert.equal(campaignCost(known), 150);
    assert.ok(campaignInsights(known).some((row) => row.tone === 'good' && row.title.includes('پوشاند')));
  });

  it('gives no profit verdict when most costs are missing', () => {
    const sales = { current: totals({ finalTotal: 1000, profit: null, costCoverage: 12 }), previous: totals({ finalTotal: 500, profit: null, costCoverage: 0 }) };
    const titles = campaignInsights(analysis({ sales, costs: { trip: 100, ads: null, other: null } })).filter((row) => row.area === 'finance').map((row) => row.title);
    assert.deepEqual(titles, ['سود کمپین قابل محاسبه نیست', 'هزینهٔ کمپین ۲۰٪ فروش اضافه بود']);
  });

  it('compares Google clicks by day when Google has fewer days of the earlier period', () => {
    const report = (count: number, clicks: number) => parseSearchExport([{ name: 'Chart', rows: [header('Date'), ...Array.from({ length: count }, (_, i) => [`2026-12-${10 + i}`, clicks, 40, 0.1, 5])] }], 'x.xlsx');
    const search = { current: report(6, 12), previous: report(2, 10) };
    assert.equal(Math.round(searchChange(search, 'clicks')!), 20);
    assert.equal(searchChange(search, 'impressions'), 0);
    assert.ok(campaignInsights(analysis({ search })).some((row) => row.title === 'کلیک گوگل ۲۰٪ بیشتر'));
  });

  it('names a country in Persian, and keeps the given name without a valid code', () => {
    assert.equal(countryLabel({ code: 'IRN', name: 'IR' }), 'ایران');
    assert.equal(countryLabel({ code: 'DE', name: 'Germany' }), 'آلمان');
    assert.equal(countryLabel({ code: '', name: 'نامشخص' }), 'نامشخص');
  });

  it('compares CDN periods by day, not by total, when days are missing', () => {
    const period = (visitors: number, count: number) => ({ visitors, days: Array.from({ length: count }, (_, i) => ({ day: String(i), visitors: visitors / count })), requests: null, savedRequests: null, trafficBytes: null, savedTrafficBytes: null, countries: [], statuses: [] });
    assert.equal(cdnChange({ domain: '', fetchedAt: '', current: period(300, 3), previous: period(200, 2) }, 'visitors'), 0);
  });
});
