import { and, eq, gte, inArray, isNull, lt, or, sql } from 'drizzle-orm';
import {
  campaignCostsSchema,
  pointsCampaignPhase,
  searchExportSchema,
  type CampaignAnalysis,
  type CampaignCosts,
  type CampaignFunnelStep,
  type CdnAnalysis,
  type PointsCampaignConfig,
  type SearchExport,
} from '@tamas/shared';
import { db } from '../db/client.js';
import { brands, categories, orderItems, orders, products, users } from '../db/schema.js';
import { badRequest } from '../lib/errors.js';
import { arvanReport, getArvanConfig, isArvanConfigured } from './arvan-cloud.js';
import {
  analysisRanges,
  cdnPeriod,
  daysOf,
  isCancelled,
  isFinal,
  paymentKinds,
  rankLines,
  salesBySource,
  salesTotals,
  tehranDay,
  tehranHourOf,
  topBuyers,
  type AnalysisOrder,
  type Range,
} from './campaign-analysis-model.js';
import { campaignStandings, getPointsCampaignConfig } from './points-campaign.js';
import { shopSitemapXml } from './seo.js';
import { getSetting, setSetting } from './settings.js';

const HOUR_MS = 60 * 60 * 1000;
type Row = Record<string, unknown>;
const num = (value: unknown) => Number(value ?? 0);
async function rows(query: ReturnType<typeof sql>): Promise<Row[]> {
  return (await db.execute(query)) as unknown as Row[];
}
const iso = (date: Date) => date.toISOString();

/* ------------------------------------------------------------------ *
 * What is kept beside the live figures. Each entry names its campaign,
 * so the next campaign starts empty.
 * ------------------------------------------------------------------ */

const CDN_KEY = 'points_campaign_cdn';
const SEARCH_KEY = 'points_campaign_search';
const COSTS_KEY = 'points_campaign_costs';
/** Raised when the snapshot's shape or reading changes, so an old one is fetched again. */
const CDN_VERSION = 1;

async function readKept(key: string, campaign: string): Promise<Row | null> {
  try {
    const value = JSON.parse((await getSetting(key)) || 'null') as Row | null;
    return value?.campaign === campaign ? value : null;
  } catch {
    return null;
  }
}

async function campaignKey(): Promise<string> {
  const { startsAt } = await getPointsCampaignConfig();
  if (!startsAt) throw badRequest('تاریخ کمپین مشخص نشده است.');
  return startsAt;
}

async function readSearch(campaign: string): Promise<{ current: SearchExport | null; previous: SearchExport | null }> {
  const kept = await readKept(SEARCH_KEY, campaign);
  const read = (value: unknown) => searchExportSchema.safeParse(value).data ?? null;
  return { current: read(kept?.current), previous: read(kept?.previous) };
}

export async function saveSearchExport(period: 'current' | 'previous', data: SearchExport | null): Promise<void> {
  const campaign = await campaignKey();
  await setSetting(SEARCH_KEY, JSON.stringify({ campaign, ...await readSearch(campaign), [period]: data }));
}

const NO_COSTS: CampaignCosts = { trip: null, ads: null, other: null };

async function readCosts(campaign: string): Promise<CampaignCosts> {
  return campaignCostsSchema.safeParse(await readKept(COSTS_KEY, campaign)).data ?? NO_COSTS;
}

export async function saveCampaignCosts(costs: CampaignCosts): Promise<void> {
  await setSetting(COSTS_KEY, JSON.stringify({ campaign: await campaignKey(), ...costs }));
}

/* ------------------------------------------------------------------ *
 * ArvanCloud. Its history is short, so a finished campaign's report is
 * stored the first time it is read in full.
 * ------------------------------------------------------------------ */

let lastCdnFailure: { at: number; campaign: string; message: string } | null = null;
const CDN_RETRY_MS = 5 * 60 * 1000;

/**
 * Arvan refuses a window of one's own dates, so the days are taken out of its
 * last-30-days reports.
 */
async function fetchCdn(domain: string, current: string[], previous: string[], now: Date): Promise<CdnAnalysis> {
  const optional = (path: string) => arvanReport(path, '30d').catch(() => null);
  const [visitors, traffics, map, statuses] = await Promise.all([
    arvanReport('/reports/visitors', '30d'), optional('/reports/traffics'), optional('/reports/traffics/map'), optional('/reports/status'),
  ]);
  const answers = { visitors, traffics, map, statuses };
  // The reports start at this hour 30 days ago, so that day is cut short.
  const cutDay = iso(new Date(now.getTime() - 30 * 24 * HOUR_MS)).slice(0, 10);
  const whole = (days: string[]) => days.filter((day) => day > cutDay);
  const period = cdnPeriod(answers, whole(current));
  if (period?.days.length !== current.length) throw new Error('آروان گزارش همهٔ روزهای کمپین را ندارد؛ فقط ۳۰ روز اخیر را نگه می‌دارد.');
  return { domain, current: period, previous: cdnPeriod(answers, whole(previous)), fetchedAt: iso(now) };
}

async function readCdn(campaign: string, current: string[], previous: string[], now: Date): Promise<{ cdn: CdnAnalysis | null; error: string | null }> {
  const kept = await readKept(CDN_KEY, campaign);
  if (kept?.version === CDN_VERSION) return { cdn: kept.cdn as CdnAnalysis, error: null };
  if (!(await isArvanConfigured())) return { cdn: null, error: 'کلید API آروان در تنظیمات وارد نشده است.' };
  if (lastCdnFailure?.campaign === campaign && now.getTime() - lastCdnFailure.at < CDN_RETRY_MS) return { cdn: null, error: lastCdnFailure.message };
  try {
    const cdn = await fetchCdn((await getArvanConfig()).domain, current, previous, now);
    // An hour past the last (UTC) day its counts no longer change.
    if (now.getTime() > Date.parse(`${current.at(-1)}T00:00:00Z`) + 25 * HOUR_MS) {
      await setSetting(CDN_KEY, JSON.stringify({ campaign, version: CDN_VERSION, cdn }));
    }
    lastCdnFailure = null;
    return { cdn, error: null };
  } catch (error) {
    lastCdnFailure = { at: now.getTime(), campaign, message: (error as Error).message };
    return { cdn: null, error: lastCdnFailure.message };
  }
}

/* ------------------------------------------------------------------ *
 * The shop's own records
 * ------------------------------------------------------------------ */

const buyerKey = sql<string>`coalesce(${orders.userId}::text, ${orders.phone})`;
const finalOrder = and(isNull(orders.deletedAt), sql`${orders.status} <> 'cancelled'`, or(eq(orders.paymentStatus, 'paid'), eq(orders.status, 'delivered')));

async function loadOrders({ from, to }: Range): Promise<AnalysisOrder[]> {
  const found = await db.select({
    id: orders.id, buyer: buyerKey, name: orders.customerName, storeName: orders.storeName, createdAt: orders.createdAt, status: orders.status,
    paymentStatus: orders.paymentStatus, subtotal: orders.subtotal, total: orders.total, discount: orders.discountAmount, plan: orders.paymentPlan, source: orders.acquisitionSource,
  }).from(orders).where(and(isNull(orders.deletedAt), gte(orders.createdAt, from), lt(orders.createdAt, to)));
  if (!found.length) return [];
  const lines = await db.select({
    orderId: orderItems.orderId, title: orderItems.title, group: sql<string>`coalesce(nullif(${products.parentProductId}, ''), ${orderItems.productId})`,
    qty: orderItems.qty, price: orderItems.price, costPrice: orderItems.costPrice, campaignPoints: orderItems.campaignPoints,
    category: categories.name, categoryFa: categories.faName, brand: sql<string>`coalesce(nullif(${brands.faName}, ''), ${brands.name}, '')`,
  }).from(orderItems)
    .leftJoin(products, eq(products.productId, orderItems.productId))
    .leftJoin(categories, eq(categories.id, products.categoryId))
    .leftJoin(brands, eq(brands.id, products.brandId))
    .where(inArray(orderItems.orderId, found.map((order) => order.id)));
  const byOrder = new Map<number, AnalysisOrder['lines']>();
  for (const { orderId, ...line } of lines) {
    byOrder.set(orderId, [...(byOrder.get(orderId) ?? []), { ...line, category: line.category ?? '', categoryFa: line.categoryFa ?? '' }]);
  }
  return found.map((order) => ({ ...order, storeName: order.storeName ?? '', source: order.source?.trim().toLowerCase() ?? '', lines: byOrder.get(order.id) ?? [] }));
}

/** When each buyer's first real order on the site was. */
async function firstSales(): Promise<Map<string, Date>> {
  const found = await db.select({ buyer: buyerKey, first: sql<string>`min(${orders.createdAt})` }).from(orders).where(finalOrder).groupBy(buyerKey);
  return new Map(found.map((row) => [row.buyer, new Date(row.first)]));
}

async function signupsPerDay({ from, to }: Range): Promise<Map<string, number>> {
  const found = await db.select({ createdAt: users.createdAt }).from(users)
    .where(and(eq(users.role, 'customer'), isNull(users.deletedAt), gte(users.createdAt, from), lt(users.createdAt, to)));
  const days = new Map<string, number>();
  for (const { createdAt } of found) days.set(tehranDay(createdAt), (days.get(tehranDay(createdAt)) ?? 0) + 1);
  return days;
}

const between = (column: ReturnType<typeof sql>, { from, to }: Range) => sql`${column} >= ${iso(from)} and ${column} < ${iso(to)}`;
const created = sql`created_at`;

async function visitorsPerDay(range: Range): Promise<Map<string, number>> {
  const found = await rows(sql`select to_char(created_at at time zone 'Asia/Tehran', 'YYYY-MM-DD') as day, count(distinct visitor_id) as n
    from funnel_events where type = 'visit' and ${between(created, range)} group by 1`);
  return new Map(found.map((row) => [String(row.day), num(row.n)]));
}

const STEP_LABELS = {
  visit: 'بازدید از سایت', logged_in: 'بازدید با حساب کاربری', product_view: 'مشاهدهٔ صفحهٔ کالا', add_to_cart: 'افزودن به سبد', checkout_start: 'شروع تکمیل سفارش',
  order: 'ثبت سفارش', final: 'پرداخت یا تحویل',
} as const;

async function funnelCounts(range: Range, periodOrders: AnalysisOrder[]): Promise<Record<keyof typeof STEP_LABELS, number>> {
  const person = sql`coalesce(user_id::text, visitor_id)`;
  const [found] = await rows(sql`select
      count(distinct ${person}) filter (where type = 'visit') as visit,
      count(distinct user_id) filter (where type = 'visit') as logged_in,
      count(distinct ${person}) filter (where type = 'product_view') as product_view,
      count(distinct ${person}) filter (where type = 'add_to_cart') as add_to_cart,
      count(distinct ${person}) filter (where type = 'checkout_start') as checkout_start
    from funnel_events where ${between(created, range)}`);
  const people = (list: AnalysisOrder[]) => new Set(list.map((order) => order.buyer)).size;
  return {
    visit: num(found?.visit), logged_in: num(found?.logged_in), product_view: num(found?.product_view), add_to_cart: num(found?.add_to_cart), checkout_start: num(found?.checkout_start),
    order: people(periodOrders.filter((order) => !isCancelled(order))), final: people(periodOrders.filter(isFinal)),
  };
}

const MESSAGE_LABELS: Record<string, string> = {
  cart_expiring: 'هشدار حذف از سبد', cart_reminder_1: 'یادآوری اول سبد', cart_reminder_2: 'یادآوری دوم سبد', unpaid_order: 'یادآوری پرداخت سفارش', browse_nudge: 'دعوت بینندهٔ بدون خرید',
};

/** Loads and works out everything the analysis tab and the presentation show. */
async function buildAnalysis(config: PointsCampaignConfig, now: Date): Promise<CampaignAnalysis> {
  if (!config.startsAt || !config.endsAt) throw badRequest('تاریخ شروع و پایان کمپین مشخص نشده است.');
  if (Date.parse(config.startsAt) >= now.getTime()) throw badRequest('کمپین هنوز شروع نشده است و داده‌ای برای تحلیل ندارد.');
  const ranges = analysisRanges(new Date(config.startsAt), new Date(config.endsAt), now);
  const { current, previous, dayCount } = ranges;
  const days = daysOf(current);
  const previousDays = daysOf(previous);
  const campaign = config.startsAt;

  const [currentOrders, previousOrders, firstSaleAt, signups, previousSignups, visitors, previousVisitors, standings] = await Promise.all([
    loadOrders(current), loadOrders(previous), firstSales(), signupsPerDay(current), signupsPerDay(previous),
    visitorsPerDay(current), visitorsPerDay(previous), campaignStandings(config),
  ]);
  const [steps, previousSteps, pageRows, viewedRows, trackingRows, messageRows, smsRows, inStoreRows, catalogRows, sitemap, { cdn, error: cdnError }, search, costs] = await Promise.all([
    funnelCounts(current, currentOrders),
    funnelCounts(previous, previousOrders),
    rows(sql`select count(distinct visitor_id) as n from funnel_events where path in ('/campaign', '/yalda') and ${between(created, current)}`),
    rows(sql`select coalesce(nullif(p.parent_product_id, ''), p.product_id) as product, min(p.title) as title, count(distinct e.visitor_id) as viewers
      from funnel_events e join products p on p.product_id = e.product_id
      where e.type = 'product_view' and ${between(sql`e.created_at`, current)} group by 1 order by viewers desc limit 15`),
    rows(sql`select min(created_at) as first from funnel_events`),
    rows(sql`select m.kind, count(*) as sent, count(*) filter (where m.delivered) as delivered,
        count(*) filter (where exists (select 1 from orders o where o.user_id = m.user_id and o.deleted_at is null and o.status <> 'cancelled'
          and o.created_at > m.created_at and o.created_at <= m.created_at + interval '3 days')) as ordered
      from funnel_messages m where m.kind <> 'unpaid_order' and ${between(sql`m.created_at`, current)} group by m.kind order by sent desc`),
    // Announcements go out shortly before the start; the same text sent twice is one row, and a try-out to a few phones is none.
    rows(sql`select min(c.created_at) as at, c.body, count(*) filter (where d.status = 'accepted') as sent,
        count(*) filter (where d.status not in ('accepted', 'queued', 'processing')) as failed,
        count(distinct d.user_id) filter (where d.status = 'accepted' and exists (select 1 from orders o where o.user_id = d.user_id and o.deleted_at is null
          and o.status <> 'cancelled' and o.created_at > d.sent_at and o.created_at <= d.sent_at + interval '3 days')) as ordered
      from sms_campaigns c join sms_campaign_deliveries d on d.campaign_id = c.id
      where ${between(sql`c.created_at`, { from: new Date(current.from.getTime() - 72 * HOUR_MS), to: current.to })}
      group by c.body having count(*) filter (where d.status = 'accepted') >= 5 order by at limit 30`),
    rows(sql`select count(*) as synced,
        count(*) filter (where day between ${days[0]!} and ${days.at(-1)!}) as invoices,
        coalesce(sum(net_rial) filter (where day between ${days[0]!} and ${days.at(-1)!}), 0) as total,
        count(*) filter (where day between ${previousDays[0]!} and ${previousDays.at(-1)!}) as previous_invoices,
        coalesce(sum(net_rial) filter (where day between ${previousDays[0]!} and ${previousDays.at(-1)!}), 0) as previous_total
      from (select net_rial, to_char(date at time zone 'Asia/Tehran', 'YYYY-MM-DD') as day from sepidar_documents where kind = 'invoice') d`),
    rows(sql`select count(*) as live, count(*) filter (where length(trim(coalesce(description, ''))) >= 40) as described,
        count(*) filter (where coalesce(image_url, '') <> '' or jsonb_array_length(gallery) > 0) as photographed
      from products where deleted_at is null and status = 'active'`),
    shopSitemapXml(),
    readCdn(campaign, days, previousDays, now),
    readSearch(campaign),
    readCosts(campaign),
  ]);

  const saleByDay = (list: AnalysisOrder[]) => {
    const totals = new Map<string, number>();
    for (const order of list) totals.set(tehranDay(order.createdAt), (totals.get(tehranDay(order.createdAt)) ?? 0) + order.total);
    return totals;
  };
  const finalByDay = saleByDay(currentOrders.filter(isFinal));
  const previousFinalByDay = saleByDay(previousOrders.filter(isFinal));
  const registered = currentOrders.filter((order) => !isCancelled(order));
  const hours = Array.from({ length: 24 }, () => 0);
  for (const order of registered) hours[tehranHourOf(order.createdAt)]! += 1;

  const buyersOf = new Map<string, Set<string>>();
  for (const order of currentOrders.filter(isFinal)) for (const line of order.lines) buyersOf.set(line.group, (buyersOf.get(line.group) ?? new Set()).add(order.buyer));

  const count = (map: Map<string, number>) => [...map.values()].reduce((total, value) => total + value, 0);
  const trackedSince = trackingRows[0]?.first ? new Date(trackingRows[0].first as string) : null;
  const draw = config.draw;
  const firstWinner = draw?.winners.find((winner) => winner.kind === 'first');
  const lotteryWinner = draw?.winners.find((winner) => winner.kind === 'lottery');
  const inStore = inStoreRows[0];

  return {
    title: config.title,
    phase: pointsCampaignPhase(config, now),
    yalda: config.theme === 'yalda-1405',
    current: { from: iso(current.from), to: iso(current.to) },
    previous: { from: iso(previous.from), to: iso(previous.to) },
    dayCount,
    generatedAt: iso(now),
    sales: {
      current: salesTotals(currentOrders, firstSaleAt, current.from, count(signups)),
      previous: salesTotals(previousOrders, firstSaleAt, previous.from, count(previousSignups)),
    },
    days: days.map((day, index) => ({
      day,
      finalTotal: finalByDay.get(day) ?? 0,
      registeredOrders: registered.filter((order) => tehranDay(order.createdAt) === day).length,
      signups: signups.get(day) ?? 0,
      visitors: visitors.get(day) ?? 0,
      previousFinalTotal: previousFinalByDay.get(previousDays[index] ?? '') ?? 0,
      previousVisitors: previousVisitors.get(previousDays[index] ?? '') ?? 0,
    })),
    hours,
    products: rankLines(currentOrders, previousOrders, (line) => ({ key: line.group, label: line.title }), 15),
    categories: rankLines(currentOrders, previousOrders, (line) => ({ key: line.category, label: line.categoryFa || line.category || 'بدون دسته' }), 10),
    brands: rankLines(currentOrders, previousOrders, (line) => ({ key: line.brand, label: line.brand || 'بدون برند' }), 10),
    payments: paymentKinds(currentOrders, previousOrders),
    sources: salesBySource(currentOrders, previousOrders),
    customers: topBuyers(currentOrders, firstSaleAt, current.from, 10),
    points: { participants: standings.length, total: standings.reduce((total, row) => total + row.points, 0), top: standings[0]?.points ?? 0 },
    draw: draw ? { first: firstWinner?.name ?? null, lottery: lotteryWinner?.name ?? null, credit: lotteryWinner?.creditAmount ?? 0, entrants: draw.entrants } : null,
    behaviour: {
      steps: (Object.keys(STEP_LABELS) as Array<keyof typeof STEP_LABELS>)
        .map((key): CampaignFunnelStep => ({ key, label: STEP_LABELS[key], people: steps[key], previousPeople: previousSteps[key] })),
      campaignPageVisitors: num(pageRows[0]?.n),
      viewed: viewedRows.map((row) => ({ title: String(row.title), viewers: num(row.viewers), buyers: buyersOf.get(String(row.product))?.size ?? 0 })),
      comparable: Boolean(trackedSince && trackedSince <= previous.from),
    },
    messages: messageRows.map((row) => ({ label: MESSAGE_LABELS[String(row.kind)] ?? String(row.kind), sent: num(row.sent), delivered: num(row.delivered), ordered: num(row.ordered) })),
    sms: smsRows.map((row) => ({ at: iso(new Date(row.at as string)), body: String(row.body), sent: num(row.sent), failed: num(row.failed), ordered: num(row.ordered) })),
    inStore: num(inStore?.synced) ? {
      invoices: num(inStore?.invoices), total: Math.round(num(inStore?.total) / 10),
      previousInvoices: num(inStore?.previous_invoices), previousTotal: Math.round(num(inStore?.previous_total) / 10),
    } : null,
    cdn,
    cdnError,
    search,
    catalog: {
      live: num(catalogRows[0]?.live), withDescription: num(catalogRows[0]?.described), withPhoto: num(catalogRows[0]?.photographed),
      sitemapUrls: sitemap.split('<url>').length - 1,
    },
    costs,
  };
}

export async function campaignAnalysis(now = new Date()): Promise<CampaignAnalysis> {
  return buildAnalysis(await getPointsCampaignConfig(), now);
}
