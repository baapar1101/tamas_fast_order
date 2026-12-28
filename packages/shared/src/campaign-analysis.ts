import { z } from 'zod';

/**
 * The analysis of a finished (or running) points campaign: what the admin tab
 * shows and what the presentation file is built from. Every number is counted
 * twice, for the campaign and for the period of the same length before it, so
 * nothing is called growth without its base.
 *
 * Two sale figures appear throughout: «ثبت‌شده» is every order that was not
 * cancelled, «قطعی» only the ones paid or delivered.
 */

export interface AnalysisWindow {
  from: string;
  to: string;
}

export interface CampaignSalesTotals {
  /** Not cancelled. */
  registeredOrders: number;
  registeredTotal: number;
  /** Paid or delivered. */
  finalOrders: number;
  finalTotal: number;
  cancelledOrders: number;
  cancelledTotal: number;
  /** Of the final orders: */
  units: number;
  discount: number;
  buyers: number;
  newBuyers: number;
  /** Sale less Tamas Pay fee less the cost frozen on the lines. Null when too few lines have a cost. */
  profit: number | null;
  /** Percent of the final sales whose lines have a recorded cost. */
  costCoverage: number;
  phoneTotal: number;
  otherTotal: number;
  /** Customer accounts created in the period. */
  signups: number;
}

export interface CampaignDay {
  /** Tehran calendar day, YYYY-MM-DD. */
  day: string;
  finalTotal: number;
  registeredOrders: number;
  signups: number;
  /** Distinct browsers the shop itself saw. */
  visitors: number;
  /** The same day of the comparison period. */
  previousFinalTotal: number;
  previousVisitors: number;
}

export interface RankedSale {
  label: string;
  units: number;
  total: number;
  previousTotal: number;
}

export interface CampaignSource {
  source: string;
  label: string;
  orders: number;
  total: number;
  previousOrders: number;
  previousTotal: number;
}

export interface CampaignBuyer {
  name: string;
  storeName: string;
  orders: number;
  total: number;
  points: number;
  isNew: boolean;
}

export interface CampaignFunnelStep {
  key: string;
  label: string;
  people: number;
  previousPeople: number;
}

export interface CampaignViewedProduct {
  title: string;
  viewers: number;
  buyers: number;
}

export interface CampaignMessageRow {
  label: string;
  sent: number;
  delivered: number;
  /** Recipients who placed an order within three days. */
  ordered: number;
}

export interface CampaignSmsRow {
  at: string;
  body: string;
  sent: number;
  failed: number;
  ordered: number;
}

export interface CdnPeriod {
  visitors: number;
  /** The days Arvan still had: compare periods by their daily average. */
  days: Array<{ day: string; visitors: number }>;
  requests: number | null;
  savedRequests: number | null;
  trafficBytes: number | null;
  savedTrafficBytes: number | null;
  /** Of the 30 days before the report was read: Arvan gives countries without days. */
  countries: Array<{ code: string; name: string; requests: number }>;
  /** Requests by the first digit of their answer. */
  statuses: Array<{ group: string; count: number }>;
}

export interface CdnAnalysis {
  domain: string;
  current: CdnPeriod;
  previous: CdnPeriod | null;
  fetchedAt: string;
}

const searchRow = z.object({
  key: z.string().max(600),
  clicks: z.number().min(0),
  impressions: z.number().min(0),
  /** 0–1. */
  ctr: z.number().min(0),
  position: z.number().min(0),
});
export type SearchRow = z.infer<typeof searchRow>;

/** One Excel export of Google Search Console's performance report, reduced to what the analysis shows. */
export const searchExportSchema = z.object({
  fileName: z.string().max(200),
  uploadedAt: z.string().max(40),
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  days: z.array(searchRow).min(1).max(500),
  queries: z.array(searchRow).max(200),
  pages: z.array(searchRow).max(200),
  countries: z.array(searchRow).max(50),
  devices: z.array(searchRow).max(10),
});
export type SearchExport = z.infer<typeof searchExportSchema>;

export const campaignCostsSchema = z.object({
  /** Toman; null until someone enters it. */
  trip: z.number().int().min(0).max(1e13).nullable(),
  ads: z.number().int().min(0).max(1e13).nullable(),
  other: z.number().int().min(0).max(1e13).nullable(),
});
export type CampaignCosts = z.infer<typeof campaignCostsSchema>;

export interface CampaignAnalysis {
  title: string;
  phase: string;
  yalda: boolean;
  current: AnalysisWindow;
  previous: AnalysisWindow;
  dayCount: number;
  generatedAt: string;
  sales: { current: CampaignSalesTotals; previous: CampaignSalesTotals };
  days: CampaignDay[];
  /** Orders registered in each hour of the Tehran day, 0–23. */
  hours: number[];
  products: RankedSale[];
  categories: RankedSale[];
  brands: RankedSale[];
  payments: RankedSale[];
  sources: CampaignSource[];
  customers: CampaignBuyer[];
  points: { participants: number; total: number; top: number };
  draw: { first: string | null; lottery: string | null; credit: number; entrants: number } | null;
  behaviour: {
    steps: CampaignFunnelStep[];
    /** Distinct browsers seen on the campaign page. */
    campaignPageVisitors: number;
    viewed: CampaignViewedProduct[];
    /** Null when tracking began after the comparison period did, so the two cannot be compared. */
    comparable: boolean;
  };
  messages: CampaignMessageRow[];
  sms: CampaignSmsRow[];
  /** In-store sales from Sepidar; null when nothing has been synced. */
  inStore: { invoices: number; total: number; previousInvoices: number; previousTotal: number } | null;
  cdn: CdnAnalysis | null;
  /** Why there is no CDN report, in the admin's words. */
  cdnError: string | null;
  search: { current: SearchExport | null; previous: SearchExport | null };
  catalog: { live: number; withDescription: number; withPhoto: number; sitemapUrls: number };
  costs: CampaignCosts;
}

/* ------------------------------------------------------------------ *
 * Small calculations the page, the insights and the file all share
 * ------------------------------------------------------------------ */

/** Change from `before` to `now` in percent; null when there is no base to compare with. */
export function changePercent(now: number, before: number): number | null {
  return before > 0 ? ((now - before) / before) * 100 : null;
}

export function share(part: number, whole: number): number {
  return whole > 0 ? (part / whole) * 100 : 0;
}

export function averageOrder(totals: Pick<CampaignSalesTotals, 'finalOrders' | 'finalTotal'>): number {
  return totals.finalOrders ? Math.round(totals.finalTotal / totals.finalOrders) : 0;
}

export function searchTotals(data: Pick<SearchExport, 'days'>): Omit<SearchRow, 'key'> {
  const clicks = data.days.reduce((sum, row) => sum + row.clicks, 0);
  const impressions = data.days.reduce((sum, row) => sum + row.impressions, 0);
  const weighted = data.days.reduce((sum, row) => sum + row.position * row.impressions, 0);
  return { clicks, impressions, ctr: impressions ? clicks / impressions : 0, position: impressions ? weighted / impressions : 0 };
}

/** Percent change per day: Google may have fewer days of the earlier period. */
export function searchChange(search: CampaignAnalysis['search'], figure: 'clicks' | 'impressions'): number | null {
  if (!search.current || !search.previous) return null;
  return changePercent(searchTotals(search.current)[figure] / search.current.days.length, searchTotals(search.previous)[figure] / search.previous.days.length);
}

/** Somebody who types the shop's name already knows it; the rest is what SEO brought. */
export function isBrandQuery(query: string): boolean {
  return /تماس\s*مارکت|tamas\s*-?\s*market|^\s*(تماس|tamas)\s*$/i.test(query.replace(/\u200c/g, ' '));
}

/** How much more profit than in the period before. Null when either is not known. */
export function extraProfit({ sales: { current, previous } }: Pick<CampaignAnalysis, 'sales'>): number | null {
  return current.profit === null || previous.profit === null ? null : current.profit - previous.profit;
}

/** Persian name of a country. Arvan sends «IRN» as the code and «IR» as the name; only two letters can be looked up. */
export function countryLabel({ code, name }: { code: string; name: string }): string {
  const region = [code, name].find((value) => /^[A-Z]{2}$/.test(value));
  return (region && new Intl.DisplayNames(['fa'], { type: 'region' }).of(region)) ?? name;
}

/** Percent change of a CDN figure per day, since the earlier period may have lost days. */
export function cdnChange(cdn: CdnAnalysis, figure: 'visitors' | 'requests'): number | null {
  const now = cdn.current[figure];
  const before = cdn.previous?.[figure];
  return now === null || before == null ? null : changePercent(now / cdn.current.days.length, before / cdn.previous!.days.length);
}

/** What the campaign cost: the entered amounts and the lottery credit. Null until an amount is entered. */
export function campaignCost(analysis: Pick<CampaignAnalysis, 'costs' | 'draw'>): number | null {
  const entered = [analysis.costs.trip, analysis.costs.ads, analysis.costs.other];
  if (entered.every((value) => value == null)) return null;
  return entered.reduce<number>((sum, value) => sum + (value ?? 0), 0) + (analysis.draw?.credit ?? 0);
}

/* ------------------------------------------------------------------ *
 * Google Search Console export
 * ------------------------------------------------------------------ */

export interface SheetRows {
  name: string;
  rows: unknown[][];
}

function cellNumber(value: unknown): number {
  if (typeof value === 'number') return Number.isFinite(value) ? value : 0;
  const text = String(value ?? '').trim();
  const parsed = Number(text.replace(/[,%\s]/g, ''));
  if (!Number.isFinite(parsed)) return 0;
  return text.includes('%') ? parsed / 100 : parsed;
}

function cellDay(value: unknown): string | null {
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value.toISOString().slice(0, 10);
  const text = String(value ?? '').trim();
  return /^\d{4}-\d{2}-\d{2}/.test(text) ? text.slice(0, 10) : null;
}

const DEVICES = new Set(['mobile', 'desktop', 'tablet']);

/**
 * Reads the workbook «Export → Excel» makes in Search Console. Sheets are told
 * apart by what is in them first and by name second, because the names have
 * changed over the years («Dates» became «Chart»).
 */
export function parseSearchExport(sheets: readonly SheetRows[], fileName: string, now = new Date()): SearchExport {
  const found: Record<'days' | 'queries' | 'pages' | 'countries' | 'devices', SearchRow[]> = { days: [], queries: [], pages: [], countries: [], devices: [] };
  for (const sheet of sheets) {
    const header = (sheet.rows[0] ?? []).map((cell) => String(cell ?? '').trim());
    if (header.length > 5 && header.filter(Boolean).length > 5) {
      throw new Error('این خروجی در حالت مقایسه (Compare) گرفته شده است. مقایسه را بردارید و برای هر بازه یک فایل جدا بگیرید.');
    }
    if (header.length < 5) continue;
    const body = sheet.rows.slice(1).filter((row) => String(row[0] ?? '').trim());
    if (!body.length) continue;
    const name = `${sheet.name} ${header[0]}`.toLowerCase();
    const isDays = body.every((row) => cellDay(row[0]));
    const kind = isDays ? 'days'
      : body.every((row) => /^https?:\/\//i.test(String(row[0]))) ? 'pages'
      : body.every((row) => DEVICES.has(String(row[0]).trim().toLowerCase())) ? 'devices'
      : /countr/.test(name) ? 'countries'
      : /quer/.test(name) ? 'queries' : null;
    if (!kind) continue;
    found[kind] = body.map((row) => ({
      key: isDays ? cellDay(row[0])! : String(row[0]).trim().slice(0, 600),
      clicks: cellNumber(row[1]), impressions: cellNumber(row[2]), ctr: cellNumber(row[3]), position: cellNumber(row[4]),
    }));
  }
  if (!found.days.length) throw new Error('این فایل خروجی «عملکرد» سرچ کنسول نیست. در سرچ کنسول، Export و بعد Download Excel را بزنید.');
  const days = [...found.days].sort((a, b) => a.key.localeCompare(b.key));
  const top = (rows: SearchRow[], count: number) => [...rows].sort((a, b) => b.clicks - a.clicks || b.impressions - a.impressions).slice(0, count);
  return searchExportSchema.parse({
    fileName: fileName.slice(0, 200), uploadedAt: now.toISOString(), from: days[0]!.key, to: days.at(-1)!.key,
    days: days.slice(-500), queries: top(found.queries, 200), pages: top(found.pages, 200), countries: top(found.countries, 50), devices: top(found.devices, 10),
  });
}

/* ------------------------------------------------------------------ *
 * What the numbers say
 * ------------------------------------------------------------------ */

export interface CampaignInsight {
  area: 'sales' | 'customers' | 'traffic' | 'search' | 'messages' | 'finance';
  tone: 'good' | 'bad' | 'note';
  title: string;
  text: string;
}

const fa = (value: number, digits = 0) => value.toLocaleString('fa-IR', { maximumFractionDigits: digits });
const percent = (value: number) => `${fa(Math.abs(value), Math.abs(value) < 10 ? 1 : 0)}٪`;

/** «۱۲٫۴ میلیون»: amounts as people say them. */
export function spokenAmount(value: number): string {
  const abs = Math.abs(value);
  if (abs >= 1e9) return `${fa(value / 1e9, 2)} میلیارد`;
  if (abs >= 1e6) return `${fa(value / 1e6, 1)} میلیون`;
  if (abs >= 1e3) return `${fa(value / 1e3)} هزار`;
  return fa(value);
}

/** Below this many orders a percentage says more about chance than about the campaign. */
const SMALL_SAMPLE = 10;

/** Findings in plain sentences, only from numbers that are there. */
export function campaignInsights(a: CampaignAnalysis): CampaignInsight[] {
  const out: CampaignInsight[] = [];
  const { current, previous } = a.sales;
  const add = (area: CampaignInsight['area'], tone: CampaignInsight['tone'], title: string, text: string) => out.push({ area, tone, title, text });

  const growth = changePercent(current.finalTotal, previous.finalTotal);
  if (growth === null) {
    add('sales', 'note', `فروش قطعی ${spokenAmount(current.finalTotal)} تومان`, 'در دورهٔ قبل فروش قطعی ثبت نشده است؛ مقایسهٔ درصدی ممکن نیست.');
  } else {
    add('sales', growth >= 0 ? 'good' : 'bad', `فروش قطعی ${percent(growth)} ${growth >= 0 ? 'بیشتر' : 'کمتر'} از دورهٔ قبل`,
      `${spokenAmount(current.finalTotal)} تومان در برابر ${spokenAmount(previous.finalTotal)} تومان در ${fa(a.dayCount)} روز پیش از کمپین.${
        Math.min(current.finalOrders, previous.finalOrders) < SMALL_SAMPLE ? ' تعداد سفارش‌ها کم است؛ چند سفارش بزرگ می‌تواند این درصد را جابه‌جا کند.' : ''}`);
  }
  const best = [...a.days].sort((x, y) => y.finalTotal - x.finalTotal)[0];
  if (best && best.finalTotal > 0 && current.finalTotal > 0) {
    const part = share(best.finalTotal, current.finalTotal);
    if (part >= 25) add('sales', 'note', `${percent(part)} فروش در یک روز`, `${jalaliDay(best.day)} پرفروش‌ترین روز بود: ${spokenAmount(best.finalTotal)} تومان.`);
  }
  const open = current.registeredOrders - current.finalOrders;
  if (open > 0) add('sales', 'bad', `${fa(open)} سفارش هنوز قطعی نشده`, `این سفارش‌ها ${spokenAmount(current.registeredTotal - current.finalTotal)} تومان ارزش دارند و در فروش قطعی نیامده‌اند.`);
  const inStore = a.inStore && changePercent(a.inStore.total, a.inStore.previousTotal);
  if (a.inStore && inStore != null && Math.abs(inStore) >= 10) {
    add('sales', 'note', `فروش حضوری ${percent(inStore)} ${inStore > 0 ? 'بیشتر' : 'کمتر'}`,
      `${spokenAmount(a.inStore.total)} تومان در برابر ${spokenAmount(a.inStore.previousTotal)}.${inStore < 0 && (growth ?? 0) > 0 ? ' بخشی از رشد سایت می‌تواند جابه‌جایی خرید حضوری به سایت باشد.' : ''}`);
  }
  const allOrders = current.registeredOrders + current.cancelledOrders;
  if (allOrders >= SMALL_SAMPLE && share(current.cancelledOrders, allOrders) >= 25) {
    add('sales', 'bad', `${percent(share(current.cancelledOrders, allOrders))} سفارش‌ها لغو شد`, `${fa(current.cancelledOrders)} سفارش به ارزش ${spokenAmount(current.cancelledTotal)} تومان. سفارشی که در مهلت پرداخت نشود هم خودکار لغو می‌شود.`);
  }

  if (current.buyers) {
    add('customers', current.newBuyers ? 'good' : 'note', `${fa(current.newBuyers)} خریدار تازه از ${fa(current.buyers)} خریدار`,
      current.newBuyers ? `${percent(share(current.newBuyers, current.buyers))} خریداران کمپین برای اولین بار از سایت خرید کردند.` : 'همهٔ خریداران قبلاً هم از سایت خرید کرده بودند.');
    const top = a.customers.slice(0, 3).reduce((sum, row) => sum + row.total, 0);
    const part = share(top, current.finalTotal);
    if (a.customers.length > 3 && part >= 50) add('customers', 'bad', `${percent(part)} فروش از سه مشتری`, 'فروش کمپین به چند خریدار بزرگ وابسته بوده است؛ نبود یکی از آن‌ها نتیجه را زیاد عوض می‌کرد.');
  }

  const steps = new Map(a.behaviour.steps.map((step) => [step.key, step.people]));
  const viewed = steps.get('product_view') ?? 0;
  const added = steps.get('add_to_cart') ?? 0;
  if (viewed >= 100) add('traffic', share(added, viewed) < 3 ? 'bad' : 'good', `از هر ۱۰۰ بینندهٔ کالا، ${fa(share(added, viewed), 1)} نفر به سبد رسید`,
    `${fa(viewed)} نفر صفحهٔ کالا را دیدند و ${fa(added)} نفر کالایی به سبد اضافه کردند.${share(added, viewed) < 3 ? ' بزرگ‌ترین ریزش مسیر خرید همین‌جاست.' : ''}`);
  const visit = a.behaviour.steps.find((step) => step.key === 'visit');
  const visitChange = visit && a.behaviour.comparable ? changePercent(visit.people, visit.previousPeople) : null;
  if (visit && visitChange !== null && Math.abs(visitChange) >= 10) {
    add('traffic', visitChange > 0 ? 'good' : 'note', `بازدیدکنندهٔ سایت ${percent(visitChange)} ${visitChange > 0 ? 'بیشتر' : 'کمتر'}`,
      `${fa(visit.people)} نفر در برابر ${fa(visit.previousPeople)}. بخشی از بازدید ناشناس می‌تواند ربات باشد؛ تعداد خریدار معیار مطمئن‌تری است.`);
  }
  const cdnVisitors = a.cdn && cdnChange(a.cdn, 'visitors');
  if (a.cdn?.previous && cdnVisitors != null) {
    const daily = (period: CdnPeriod) => fa(Math.round(period.visitors / period.days.length));
    add('traffic', cdnVisitors >= 0 ? 'good' : 'bad', `بازدید آروان ${percent(cdnVisitors)} ${cdnVisitors >= 0 ? 'بیشتر' : 'کمتر'}`, `به‌طور میانگین روزی ${daily(a.cdn.current)} بازدیدکننده در برابر ${daily(a.cdn.previous)} در دورهٔ قبل.`);
  }
  const errors = a.cdn?.current.statuses.find((row) => row.group === '5xx')?.count ?? 0;
  const answers = a.cdn?.current.statuses.reduce((sum, row) => sum + row.count, 0) ?? 0;
  if (answers && share(errors, answers) >= 0.5) add('traffic', 'bad', `${percent(share(errors, answers))} پاسخ‌ها خطای سرور بود`, `${fa(errors)} درخواست در کمپین با خطای ۵xx جواب گرفت.`);

  const google = a.sources.find((row) => row.source === 'google');
  if (google?.orders) {
    add('search', google.total >= google.previousTotal ? 'good' : 'bad', `گوگل ${spokenAmount(google.total)} تومان فروش آورد`,
      `${fa(google.orders)} سفارش قطعی از کسانی بود که اولین بار از گوگل آمده بودند؛ ${percent(share(google.total, current.finalTotal))} فروش کمپین.${google.previousTotal ? ` در دورهٔ قبل ${spokenAmount(google.previousTotal)} تومان بود.` : ''}`);
  }
  else if (current.finalOrders) add('search', 'note', 'هیچ سفارش قطعی از گوگل ثبت نشد', 'منبع هر سفارش اولین ورود مشتری با همان مرورگر است؛ مشتری قدیمی که مستقیم آمده «مستقیم» حساب می‌شود.');
  if (a.search.current) {
    const now = searchTotals(a.search.current);
    const change = searchChange(a.search, 'clicks');
    const daily = (data: SearchExport) => fa(searchTotals(data).clicks / data.days.length, 1);
    add('search', change === null ? 'note' : change >= 0 ? 'good' : 'bad', change === null ? `${fa(now.clicks)} کلیک از گوگل` : `کلیک گوگل ${percent(change)} ${change >= 0 ? 'بیشتر' : 'کمتر'}`,
      `${fa(now.impressions)} نمایش، نرخ کلیک ${percent(now.ctr * 100)} و میانگین رتبهٔ ${fa(now.position, 1)}.${change === null ? '' : ` به‌طور میانگین روزی ${daily(a.search.current)} کلیک در برابر ${daily(a.search.previous!)}.`}`);
    const clicks = a.search.current.queries.reduce((sum, row) => sum + row.clicks, 0);
    const brand = a.search.current.queries.filter((row) => isBrandQuery(row.key)).reduce((sum, row) => sum + row.clicks, 0);
    if (clicks >= 20 && share(brand, clicks) >= 60) add('search', 'note', `${percent(share(brand, clicks))} کلیک‌ها با نام خود فروشگاه بود`, `از ${fa(clicks)} کلیکی که گوگل عبارتشان را نشان می‌دهد. این افراد تماس مارکت را می‌شناختند؛ سهم جست‌وجوی نام کالا هنوز کم است.`);
  }

  const sms = a.sms.reduce((sum, row) => ({ sent: sum.sent + row.sent, ordered: sum.ordered + row.ordered }), { sent: 0, ordered: 0 });
  if (sms.sent) add('messages', 'note', `${fa(sms.sent)} پیامک، ${fa(sms.ordered)} سفارش‌دهنده در سه روز`, 'سفارش بعد از پیامک لزوماً به‌خاطر پیامک نیست؛ این عدد سقف اثر آن است.');

  if (current.finalTotal && current.profit === null) {
    add('finance', 'bad', 'سود کمپین قابل محاسبه نیست', `قیمت خرید فقط برای ${percent(current.costCoverage)} فروش کمپین ثبت شده است.`);
  } else if (current.finalTotal && current.profit) {
    add('finance', current.profit > 0 ? 'good' : 'bad', `سود ناخالص ${spokenAmount(current.profit)} تومان`, `${percent(share(current.profit, current.finalTotal))} فروش قطعی.`);
  }
  const cost = campaignCost(a);
  const extra = extraProfit(a);
  const extraSales = current.finalTotal - previous.finalTotal;
  if (cost && extra === null && extraSales > 0) {
    add('finance', 'note', `هزینهٔ کمپین ${percent(share(cost, extraSales))} فروش اضافه بود`,
      `${spokenAmount(cost)} تومان هزینه در برابر ${spokenAmount(extraSales)} تومان فروش بیشتر از دورهٔ قبل؛ اگر حاشیهٔ سود از ${percent(share(cost, extraSales))} بیشتر باشد، کمپین هزینه‌اش را پوشانده است.`);
  } else if (cost && extra !== null) {
    add('finance', extra >= cost ? 'good' : 'bad', extra >= cost ? 'سود اضافه هزینهٔ کمپین را پوشاند' : 'سود اضافه هزینهٔ کمپین را نپوشاند',
      `هزینه ${spokenAmount(cost)} تومان؛ سود نسبت به دورهٔ قبل ${spokenAmount(Math.abs(extra))} تومان ${extra >= 0 ? 'بیشتر' : 'کمتر'}.`);
  }
  return out;
}

/** What to do next time, each tied to the number that calls for it. */
export function campaignRecommendations(a: CampaignAnalysis): Array<{ title: string; text: string }> {
  const out: Array<{ title: string; text: string }> = [];
  const { current } = a.sales;
  const steps = new Map(a.behaviour.steps.map((step) => [step.key, step.people]));
  const viewed = steps.get('product_view') ?? 0;
  const added = steps.get('add_to_cart') ?? 0;
  const loggedIn = steps.get('logged_in') ?? 0;
  const visits = steps.get('visit') ?? 0;
  if (viewed >= 100 && share(added, viewed) < 3) out.push({ title: 'صفحهٔ کالا را اول درست کنید', text: `از ${fa(viewed)} بیننده فقط ${fa(added)} نفر به سبد رسیدند. امتیاز، شرایط پرداخت و دکمهٔ خرید باید بدون اسکرول دیده شوند.` });
  if (visits >= 100 && share(loggedIn, visits) < 5) out.push({ title: 'بازدیدکنندهٔ ناشناس را به ثبت‌نام برسانید', text: `فقط ${percent(share(loggedIn, visits))} بازدیدکنندگان وارد حساب شدند. برای ثبت‌نام در طول کمپین یک امتیاز شروع بگذارید.` });
  const open = current.registeredOrders - current.finalOrders;
  if (open > 0) out.push({ title: 'سفارش‌های باز را پیگیری کنید', text: `${fa(open)} سفارش به ارزش ${spokenAmount(current.registeredTotal - current.finalTotal)} تومان هنوز قطعی نشده است؛ نزدیک‌ترین فروش همین‌هاست.` });
  const unsold = a.behaviour.viewed.filter((row) => row.viewers >= 20 && !row.buyers).slice(0, 3);
  if (unsold.length) out.push({ title: 'کالاهای پربازدید بدون فروش را بررسی کنید', text: `${unsold.map((row) => `«${row.title}»`).join('، ')} دیده شدند ولی فروش نداشتند؛ قیمت و موجودی‌شان را با بازار بسنجید.` });
  const top = a.customers.slice(0, 3).reduce((sum, row) => sum + row.total, 0);
  if (a.customers.length > 3 && share(top, current.finalTotal) >= 50) out.push({ title: 'جایزه را بین مشتریان متوسط هم پخش کنید', text: 'بیشتر فروش از سه مشتری آمد. جایزهٔ پله‌ای (رسیدن به یک امتیاز مشخص) به خریدار کوچک‌تر هم دلیل خرید می‌دهد.' });
  if (a.catalog.live && share(a.catalog.withDescription, a.catalog.live) < 80) out.push({ title: 'برای گوگل متن کالاها را کامل کنید', text: `${fa(a.catalog.live - a.catalog.withDescription)} کالای فعال توضیح ندارد. از کالاهای پربازدید شروع کنید.` });
  if (!a.search.current) out.push({ title: 'گزارش سرچ کنسول را اضافه کنید', text: 'بدون آن معلوم نیست مشتری با چه جست‌وجویی به سایت رسیده است.' });
  if (current.finalTotal && current.profit === null) out.push({ title: 'قیمت خرید کالاها را ثبت کنید', text: `قیمت خرید فقط برای ${percent(current.costCoverage)} فروش ثبت شده است؛ بدون آن سود هیچ کمپینی معلوم نمی‌شود.` });
  if (campaignCost(a) === null) out.push({ title: 'هزینه‌های کمپین را وارد کنید', text: 'تا هزینهٔ سفر و تبلیغات وارد نشود، سودآوری کمپین قابل قضاوت نیست.' });
  out.push({ title: 'لینک هر کانال را جدا کنید', text: 'در پیامک، اینستاگرام و تلگرام از لینک با ‎utm_source‎ استفاده کنید تا در کمپین بعدی فروش هر کانال جدا دیده شود.' });
  return out;
}

/** «۲۱ آذر» for a YYYY-MM-DD day. */
export function jalaliDay(day: string, options: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'long' }): string {
  const date = new Date(`${day}T12:00:00Z`);
  return Number.isNaN(date.getTime()) ? day : date.toLocaleDateString('fa-IR', { ...options, timeZone: 'Asia/Tehran' });
}
