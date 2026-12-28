import {
  isPhoneProduct,
  share,
  type CampaignBuyer,
  type CampaignSalesTotals,
  type CampaignSource,
  type CdnPeriod,
  type PaymentPlanQuote,
  type RankedSale,
} from '@tamas/shared';
import { PAY_PROFIT_TYPE_LABELS, payProfitType, planFee } from './profit-report.js';

/** The campaign analysis, without the database: orders and CDN answers in, figures out. */

const DAY_MS = 24 * 60 * 60 * 1000;
const TEHRAN_OFFSET_MS = 3.5 * 60 * 60 * 1000;

export interface Range { from: Date; to: Date }

/**
 * The period to compare with: moved back by whole days, so both start and end
 * at the same hour and every campaign day has a partner. A running campaign is
 * compared only up to the same moment.
 */
export function analysisRanges(startsAt: Date, endsAt: Date, now: Date): { current: Range; previous: Range; dayCount: number } {
  const dayCount = Math.max(1, Math.ceil((endsAt.getTime() - startsAt.getTime()) / DAY_MS));
  const to = new Date(Math.max(startsAt.getTime(), Math.min(endsAt.getTime(), now.getTime())));
  const back = (date: Date) => new Date(date.getTime() - dayCount * DAY_MS);
  return { current: { from: startsAt, to }, previous: { from: back(startsAt), to: back(to) }, dayCount };
}

export function tehranDay(date: Date): string {
  return new Date(date.getTime() + TEHRAN_OFFSET_MS).toISOString().slice(0, 10);
}

export function tehranHourOf(date: Date): number {
  return new Date(date.getTime() + TEHRAN_OFFSET_MS).getUTCHours();
}

/** Every Tehran day the range touches. */
export function daysOf(range: Range): string[] {
  const days: string[] = [];
  const last = tehranDay(new Date(range.to.getTime() - 1));
  for (let day = tehranDay(range.from); day <= last; day = new Date(Date.parse(`${day}T00:00:00Z`) + DAY_MS).toISOString().slice(0, 10)) days.push(day);
  return days;
}

export interface AnalysisLine {
  title: string;
  /** Colour variants of one product count as one. */
  group: string;
  qty: number;
  price: number;
  costPrice: number;
  campaignPoints: number;
  category: string;
  categoryFa: string;
  brand: string;
}

export interface AnalysisOrder {
  id: number;
  /** Account, or the phone of an order without one. */
  buyer: string;
  name: string;
  storeName: string;
  createdAt: Date;
  status: string;
  paymentStatus: string;
  subtotal: number;
  total: number;
  discount: number;
  plan: PaymentPlanQuote | null;
  source: string;
  lines: AnalysisLine[];
}

export const isCancelled = (order: Pick<AnalysisOrder, 'status'>) => order.status === 'cancelled';
/** The campaign's own rule for a real sale. */
export const isFinal = (order: Pick<AnalysisOrder, 'status' | 'paymentStatus'>) =>
  !isCancelled(order) && (order.paymentStatus === 'paid' || order.status === 'delivered');

const sum = <T>(rows: readonly T[], pick: (row: T) => number) => rows.reduce((total, row) => total + pick(row), 0);
const lineIsPhone = (line: AnalysisLine) => isPhoneProduct({ categoryName: line.category, categoryFaName: line.categoryFa });

/**
 * What each line really brought in: the order's total (after discounts and
 * fees) shared out by list price, so products always add up to the sale.
 */
function lineShares(order: AnalysisOrder): number[] {
  const list = sum(order.lines, (line) => line.price * line.qty);
  if (list <= 0) return order.lines.map(() => 0);
  let left = order.total;
  return order.lines.map((line, index) => {
    const part = index === order.lines.length - 1 ? left : Math.round((order.total * line.price * line.qty) / list);
    left -= part;
    return part;
  });
}

/** Below this share of sales with a known cost, a profit would mostly be missing costs. */
const MIN_COST_COVERAGE = 95;

export function salesTotals(orders: readonly AnalysisOrder[], firstSaleAt: ReadonlyMap<string, Date>, from: Date, signups: number): CampaignSalesTotals {
  const live = orders.filter((order) => !isCancelled(order));
  const cancelled = orders.filter(isCancelled);
  const final = orders.filter(isFinal);
  const buyers = new Set(final.map((order) => order.buyer));
  let phoneTotal = 0;
  let otherTotal = 0;
  let costedTotal = 0;
  for (const order of final) {
    lineShares(order).forEach((part, index) => {
      if (order.lines[index]!.costPrice > 0) costedTotal += part;
      if (lineIsPhone(order.lines[index]!)) phoneTotal += part;
      else otherTotal += part;
    });
  }
  const costCoverage = share(costedTotal, phoneTotal + otherTotal);
  return {
    registeredOrders: live.length,
    registeredTotal: sum(live, (order) => order.total),
    finalOrders: final.length,
    finalTotal: sum(final, (order) => order.total),
    cancelledOrders: cancelled.length,
    cancelledTotal: sum(cancelled, (order) => order.total),
    units: sum(final, (order) => sum(order.lines, (line) => line.qty)),
    discount: sum(final, (order) => order.discount),
    buyers: buyers.size,
    newBuyers: [...buyers].filter((buyer) => (firstSaleAt.get(buyer)?.getTime() ?? 0) >= from.getTime()).length,
    profit: final.length && costCoverage < MIN_COST_COVERAGE ? null : sum(final, (order) => order.total - planFee(order.plan).fee - sum(order.lines, (line) => line.costPrice * line.qty)),
    costCoverage,
    phoneTotal,
    otherTotal,
    signups,
  };
}

/** Final sales grouped by a line's property, beside the comparison period's. */
export function rankLines(current: readonly AnalysisOrder[], previous: readonly AnalysisOrder[], keyOf: (line: AnalysisLine) => { key: string; label: string }, limit: number): RankedSale[] {
  const rows = new Map<string, RankedSale>();
  const row = (line: AnalysisLine) => {
    const { key, label } = keyOf(line);
    const found = rows.get(key) ?? { label, units: 0, total: 0, previousTotal: 0 };
    rows.set(key, found);
    return found;
  };
  for (const order of current.filter(isFinal)) {
    lineShares(order).forEach((part, index) => {
      const target = row(order.lines[index]!);
      target.units += order.lines[index]!.qty;
      target.total += part;
    });
  }
  for (const order of previous.filter(isFinal)) lineShares(order).forEach((part, index) => { row(order.lines[index]!).previousTotal += part; });
  return [...rows.values()].filter((entry) => entry.units > 0).sort((a, b) => b.total - a.total).slice(0, limit);
}

export function paymentKinds(current: readonly AnalysisOrder[], previous: readonly AnalysisOrder[]): RankedSale[] {
  const rows = new Map<string, RankedSale>();
  const row = (order: AnalysisOrder) => {
    const type = payProfitType(order.plan);
    const label = type ? PAY_PROFIT_TYPE_LABELS[type] : 'نقدی';
    const found = rows.get(label) ?? { label, units: 0, total: 0, previousTotal: 0 };
    rows.set(label, found);
    return found;
  };
  // `units` counts orders here.
  for (const order of current.filter(isFinal)) { const target = row(order); target.units += 1; target.total += order.total; }
  for (const order of previous.filter(isFinal)) row(order).previousTotal += order.total;
  return [...rows.values()].filter((entry) => entry.units > 0).sort((a, b) => b.total - a.total);
}

const SOURCE_LABELS: Record<string, string> = {
  google: 'گوگل', instagram: 'اینستاگرام', telegram: 'تلگرام', whatsapp: 'واتساپ', eitaa: 'ایتا', sms: 'پیامک', android: 'اپ اندروید', 'copy-link': 'لینک کپی‌شده از سایت', direct: 'مستقیم یا نامشخص',
};

export function salesBySource(current: readonly AnalysisOrder[], previous: readonly AnalysisOrder[]): CampaignSource[] {
  const rows = new Map<string, CampaignSource>();
  const row = (order: AnalysisOrder) => {
    const source = order.source || 'direct';
    const found = rows.get(source) ?? { source, label: SOURCE_LABELS[source] ?? source, orders: 0, total: 0, previousOrders: 0, previousTotal: 0 };
    rows.set(source, found);
    return found;
  };
  for (const order of current.filter(isFinal)) { const target = row(order); target.orders += 1; target.total += order.total; }
  for (const order of previous.filter(isFinal)) { const target = row(order); target.previousOrders += 1; target.previousTotal += order.total; }
  return [...rows.values()].sort((a, b) => b.total - a.total || b.previousTotal - a.previousTotal);
}

export function topBuyers(orders: readonly AnalysisOrder[], firstSaleAt: ReadonlyMap<string, Date>, from: Date, limit: number): CampaignBuyer[] {
  const rows = new Map<string, CampaignBuyer>();
  for (const order of orders.filter(isFinal)) {
    const row = rows.get(order.buyer) ?? { name: order.name, storeName: order.storeName, orders: 0, total: 0, points: 0, isNew: (firstSaleAt.get(order.buyer)?.getTime() ?? 0) >= from.getTime() };
    row.orders += 1;
    row.total += order.total;
    row.points += sum(order.lines, (line) => line.campaignPoints * line.qty);
    rows.set(order.buyer, row);
  }
  return [...rows.values()].sort((a, b) => b.total - a.total).slice(0, limit);
}

/* ------------------------------------------------------------------ *
 * ArvanCloud's report answers
 * ------------------------------------------------------------------ */

type Json = Record<string, unknown>;
const object = (value: unknown): Json => (value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Json : {});
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
const amount = (value: unknown): number | null => (value != null && Number.isFinite(Number(value)) ? Number(value) : null);

/** Answers of the last-30-days reports. */
export interface CdnAnswers { visitors: unknown; traffics: unknown; map: unknown; statuses: unknown }

const regionNames = new Intl.DisplayNames(['fa'], { type: 'region' });
function countryName(code: string, fallback: string): string {
  try { return regionNames.of(code.toUpperCase()) ?? fallback; } catch { return fallback; }
}

/** One series of a report's chart by UTC day: the series with this name, else the one in this place. */
function seriesByDay(answer: unknown, chartKey: string, name: RegExp, place: number): Map<string, number> {
  const chart = object(object(object(object(answer).data).charts)[chartKey]);
  const series = list(chart.series).map(object);
  const values = list((series.find((row) => name.test(String(row.name ?? ''))) ?? series[place])?.data);
  const byDay = new Map<string, number>();
  if (!values.length) return byDay;
  list(chart.categories).forEach((at, index) => {
    const date = new Date(String(at));
    if (Number.isNaN(date.getTime())) return;
    const day = date.toISOString().slice(0, 10);
    byDay.set(day, (byDay.get(day) ?? 0) + (amount(values[index]) ?? 0));
  });
  return byDay;
}

/**
 * The given days out of Arvan's reports, or null when it has none of them.
 * A day Arvan no longer keeps is left out, never counted as a day without
 * visitors; the page compares daily averages for that reason. Countries come
 * without days, so they describe the whole report.
 */
export function cdnPeriod(answers: CdnAnswers, days: readonly string[]): CdnPeriod | null {
  const visitors = seriesByDay(answers.visitors, 'visitors', /visitor/i, 0);
  const kept = days.filter((day) => visitors.has(day));
  if (!kept.length) return null;
  const total = (byDay: Map<string, number>) => (kept.some((day) => byDay.has(day)) ? sum(kept, (day) => byDay.get(day) ?? 0) : null);

  const countries = list(object(object(answers.map).data).lists).map(object).map((row) => {
    const code = String(row.code ?? '').toUpperCase();
    return { code, name: countryName(code, String(row.country ?? code)), requests: amount(row.requests) ?? 0 };
  }).filter((row) => row.requests > 0).sort((a, b) => b.requests - a.requests);

  const statuses = ['2xx', '3xx', '4xx', '5xx'].map((group, index) => ({ group, count: total(seriesByDay(answers.statuses, 'status_code', new RegExp(group), index)) ?? 0 }));

  return {
    visitors: sum(kept, (day) => visitors.get(day) ?? 0),
    days: kept.map((day) => ({ day, visitors: visitors.get(day) ?? 0 })),
    requests: total(seriesByDay(answers.traffics, 'requests', /total/i, 0)),
    savedRequests: total(seriesByDay(answers.traffics, 'requests', /saved/i, 1)),
    trafficBytes: total(seriesByDay(answers.traffics, 'traffics', /total/i, 0)),
    savedTrafficBytes: total(seriesByDay(answers.traffics, 'traffics', /saved/i, 1)),
    countries,
    statuses: statuses.some((row) => row.count > 0) ? statuses : [],
  };
}
