import { createHash, randomBytes, randomInt } from 'node:crypto';
import { and, count, desc, eq, gte, isNull, lt, lte, ne, or, sql } from 'drizzle-orm';
import {
  POINTS_CAMPAIGN_SETTING_KEY,
  drawUniform,
  drawYaldaLotteryWinner,
  maskPhone,
  parsePointsCampaignConfig,
  pointsCampaignPhase,
  publicFirstName,
  YALDA_LOTTERY_CREDIT,
  yaldaCashback,
  yaldaQualifyingSpend,
  type PointsCampaignConfig,
  type PointsCampaignDraw,
  type PointsCampaignShowcase,
} from '@tamas/shared';
import { db } from '../db/client.js';
import { orderItems, orders, settings, users } from '../db/schema.js';
import { badRequest } from '../lib/errors.js';
import { getSetting, invalidateSettings } from './settings.js';
import { grantYaldaCredit } from './yalda-reward.js';

type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];
type Reader = Pick<typeof db, 'select'>;

export async function getPointsCampaignConfig(): Promise<PointsCampaignConfig> {
  return parsePointsCampaignConfig(await getSetting(POINTS_CAMPAIGN_SETTING_KEY));
}

// Saving settings and settling prizes must agree on the same campaign across API replicas.
async function changeCampaign<T>(update: (config: PointsCampaignConfig, tx: Transaction) => Promise<{ config: PointsCampaignConfig; result: T }>): Promise<T> {
  const result = await db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${POINTS_CAMPAIGN_SETTING_KEY}))`);
    const [row] = await tx.select({ value: settings.value }).from(settings)
      .where(and(eq(settings.key, POINTS_CAMPAIGN_SETTING_KEY), isNull(settings.deletedAt)));
    const next = await update(parsePointsCampaignConfig(row?.value), tx);
    const value = JSON.stringify(next.config);
    await tx.insert(settings).values({ key: POINTS_CAMPAIGN_SETTING_KEY, value }).onConflictDoUpdate({
      target: settings.key,
      set: { value, updatedAt: new Date(), deletedAt: null },
    });
    return next.result;
  });
  invalidateSettings();
  standingsCache = null;
  return result;
}

export function savePointsCampaignConfig(next: PointsCampaignConfig): Promise<PointsCampaignConfig> {
  return changeCampaign(async (current) => {
    if (current.draw && (
      next.startsAt !== current.startsAt || next.endsAt !== current.endsAt ||
      next.firstPrize !== current.firstPrize || next.lotteryPrize !== current.lotteryPrize ||
      next.lotteryWinners !== current.lotteryWinners
    )) throw badRequest('پس از اعلام برندگان، تاریخ و جایزه‌های کمپین قابل تغییر نیست.');
    if (current.theme === 'yalda-1405' && current.startsAt && Date.now() >= Date.parse(current.startsAt) &&
      (next.theme !== current.theme || next.startsAt !== current.startsAt || next.endsAt !== current.endsAt)) {
      throw badRequest('بازهٔ یلدا پس از شروع قابل تغییر نیست.');
    }
    const config = { ...next, draw: current.draw };
    return { config, result: config };
  });
}

/** Points per unit to freeze on an order line placed now: the product's points while the campaign runs. */
export function checkoutCampaignAt(config: PointsCampaignConfig, now: Date) {
  const running = pointsCampaignPhase(config, now) === 'running';
  const yalda = running && config.theme === 'yalda-1405';
  return {
    yalda,
    pointsFor: (productPoints: number, nonMobile: boolean) => running && (!yalda || nonMobile)
      ? Math.max(0, Math.trunc(productPoints)) : 0,
  };
}

export interface Standing {
  userId: number;
  name: string;
  lastName: string;
  phone: string;
  storeName: string;
  points: number;
  orders: number;
}

function orderInCampaign(start: Date, end: Date, yalda: boolean) {
  return and(isNull(orders.deletedAt), gte(orders.createdAt, start), lt(orders.createdAt, end),
    ne(orders.status, 'cancelled'), or(eq(orders.paymentStatus, 'paid'), eq(orders.status, 'delivered')),
    yalda ? lt(orders.campaignQualifiedAt, end) : undefined);
}

/**
 * Every customer's points: orders placed inside the campaign window that are
 * paid or delivered and not cancelled, summed over their frozen line points.
 * Ties use the placement time of the last counted order, then customer ID.
 */
export async function campaignStandings(config: PointsCampaignConfig, reader: Reader = db): Promise<Standing[]> {
  if (!config.startsAt || !config.endsAt) return [];
  const points = sql<number>`coalesce(sum(${orderItems.qty}::bigint * ${orderItems.campaignPoints}), 0)`.mapWith(Number);
  const rows = await reader
    .select({
      userId: users.id,
      name: users.name,
      lastName: users.lastName,
      phone: users.phone,
      storeName: users.storeName,
      points,
      orders: sql<number>`count(distinct ${orders.id})::int`,
      lastAt: sql<string>`max(${orders.createdAt})`,
    })
    .from(orders)
    .innerJoin(orderItems, eq(orderItems.orderId, orders.id))
    .innerJoin(users, eq(users.id, orders.userId))
    .where(and(
      eq(users.role, 'customer'),
      isNull(users.deletedAt),
      orderInCampaign(new Date(config.startsAt), new Date(config.endsAt), config.theme === 'yalda-1405'),
    ))
    .groupBy(users.id)
    .having(sql`${points} > 0`)
    .orderBy(desc(points), sql`max(${orders.createdAt}) asc`, users.id);
  return rows.map(({ lastAt: _lastAt, ...row }) => ({
    ...row,
    name: row.name ?? '',
    lastName: row.lastName ?? '',
    storeName: row.storeName ?? '',
  }));
}

// The public board is polled by every open campaign page; a few seconds of
// staleness is invisible and keeps the aggregate off the hot path.
const STANDINGS_TTL_MS = 2_000;
let standingsCache: { key: string; at: number; rows: Promise<Standing[]> } | null = null;

function cachedStandings(config: PointsCampaignConfig): Promise<Standing[]> {
  const key = `${config.theme}|${config.startsAt}|${config.endsAt}`;
  const now = Date.now();
  if (standingsCache && standingsCache.key === key && now - standingsCache.at < STANDINGS_TTL_MS) return standingsCache.rows;
  const rows = campaignStandings(config);
  standingsCache = { key, at: now, rows };
  rows.catch(() => { if (standingsCache?.rows === rows) standingsCache = null; });
  return rows;
}

export async function pointsCampaignShowcase(userId: number | null, now: Date = new Date()): Promise<PointsCampaignShowcase | null> {
  const config = await getPointsCampaignConfig();
  const phase = pointsCampaignPhase(config, now);
  if (phase === 'off') return null;
  const standings = phase === 'unscheduled' || phase === 'upcoming' ? [] : await cachedStandings(config);
  const index = userId ? standings.findIndex((row) => row.userId === userId) : -1;
  return {
    title: config.title,
    subtitle: config.subtitle,
    phase,
    theme: config.theme,
    startsAt: config.startsAt,
    endsAt: config.endsAt,
    serverTime: now.toISOString(),
    firstPrize: config.firstPrize,
    lotteryPrize: config.lotteryPrize,
    lotteryWinners: config.lotteryWinners,
    lotteryMode: config.draw ? config.draw.lotteryMode ?? 'weighted'
      : config.theme === 'yalda-1405' ? 'weighted-active-customers' : 'all-customers',
    rules: config.rules.split('\n').map((line) => line.trim()).filter(Boolean),
    participants: standings.length,
    leaderboard: standings.slice(0, config.leaderboardSize).map((row, rank) => ({
      rank: rank + 1,
      name: publicFirstName(row.name),
      phone: maskPhone(row.phone),
      points: row.points,
    })),
    me: userId && (config.theme !== 'yalda-1405' || phase === 'running')
      ? { rank: index >= 0 ? index + 1 : null, points: index >= 0 ? standings[index]!.points : 0 }
      : null,
    winners: config.draw
      ? config.draw.winners.map((winner) => ({ name: publicFirstName(winner.name), phone: maskPhone(winner.phone), points: winner.points, kind: winner.kind }))
      : null,
  };
}

function eligibleLotteryCustomers(config: PointsCampaignConfig, now: Date) {
  const cutoff = config.endsAt ? new Date(Math.min(now.getTime(), Date.parse(config.endsAt))) : now;
  const yalda = config.theme === 'yalda-1405';
  return and(eq(users.role, 'customer'), isNull(users.deletedAt), lte(users.createdAt, cutoff),
    yalda ? eq(users.isActive, true) : undefined, yalda ? lte(users.activatedAt, cutoff) : undefined);
}

export async function countLotteryEntrants(config: PointsCampaignConfig, now = new Date()): Promise<number> {
  if (config.draw) return config.draw.entrants;
  const [row] = await db.select({ count: count() }).from(users).where(eligibleLotteryCustomers(config, now));
  return row?.count ?? 0;
}

/** Each customer's net non-mobile spend on Yalda orders that count for the campaign. */
async function yaldaSpendByCustomer(tx: Transaction, startsAt: Date, endsAt: Date): Promise<Map<number, number>> {
  const rows = await tx.select({
    userId: orders.userId,
    subtotal: orders.subtotal,
    total: orders.total,
    discount: orders.discountAmount,
    eligibleSubtotal: sql<number>`sum(${orderItems.price} * ${orderItems.qty})`.mapWith(Number),
  })
    .from(orders)
    .innerJoin(orderItems, eq(orderItems.orderId, orders.id))
    .innerJoin(users, eq(users.id, orders.userId))
    .where(and(eq(users.role, 'customer'), isNull(users.deletedAt), eq(orderItems.yaldaNonMobile, true),
      orderInCampaign(startsAt, endsAt, true)))
    .groupBy(orders.id);
  const spend = new Map<number, number>();
  for (const row of rows) {
    if (row.userId == null) continue;
    const net = yaldaQualifyingSpend(row.eligibleSubtotal, row.subtotal, Math.max(row.discount, row.subtotal - row.total));
    spend.set(row.userId, (spend.get(row.userId) ?? 0) + net);
  }
  return spend;
}

/**
 * Every buyer gets 25% of their non-mobile spend back, without a draw; the
 * lottery winner also gets the fixed prize. One wallet credit per customer.
 */
async function awardYaldaCredits(tx: Transaction, winnerId: number | undefined, startsAt: Date, endsAt: Date) {
  const credits = new Map<number, number>();
  for (const [userId, spend] of await yaldaSpendByCustomer(tx, startsAt, endsAt)) {
    const amount = yaldaCashback(spend);
    if (amount > 0) credits.set(userId, amount);
  }
  const cashback = { customers: credits.size, total: [...credits.values()].reduce((sum, amount) => sum + amount, 0) };
  if (winnerId != null) credits.set(winnerId, (credits.get(winnerId) ?? 0) + YALDA_LOTTERY_CREDIT);
  for (const [userId, amount] of credits) await grantYaldaCredit(tx, userId, startsAt, amount);
  return cashback;
}

/** Generate an unbiased ticket index even when the total is larger than randomInt supports. */
function randomTicket(size: bigint): bigint {
  const bytes = Math.ceil(size.toString(2).length / 8);
  const range = 1n << BigInt(bytes * 8);
  const limit = range - (range % size);
  let ticket: bigint;
  do {
    ticket = BigInt(`0x${randomBytes(bytes).toString('hex')}`);
  } while (ticket >= limit);
  return ticket % size;
}

/** First place is settled by score. Eligible first-place and zero-point accounts can also enter the lottery. */
export function drawPointsCampaign(now: Date = new Date()): Promise<PointsCampaignDraw> {
  return changeCampaign(async (config, tx) => {
    if (pointsCampaignPhase(config, now) !== 'ended') throw badRequest('قرعه‌کشی بعد از پایان کمپین انجام می‌شود.');
    if (config.draw) throw badRequest('برندگان این کمپین قبلاً ثبت شده‌اند.');

    const standings = await campaignStandings(config, tx);
    const [first] = standings;
    const eligible = config.lotteryWinners > 0 ? await tx.select({
      userId: users.id, name: users.name, lastName: users.lastName, phone: users.phone,
    }).from(users).where(eligibleLotteryCustomers(config, now)) : [];
    const points = new Map(standings.map((row) => [row.userId, row.points]));
    const yalda = config.theme === 'yalda-1405';
    const entrants = eligible.map((row) => ({ ...row, points: points.get(row.userId) ?? 0 }));
    const winner = yalda ? drawYaldaLotteryWinner(entrants, randomTicket) : undefined;
    const lottery = yalda ? (winner ? [winner] : []) : drawUniform(entrants, config.lotteryWinners, randomInt);
    if (!first && !lottery.length) throw badRequest('مشتری واجد شرایط برای جایزه یا قرعه‌کشی پیدا نشد.');
    const cashback = yalda && config.startsAt && config.endsAt
      ? await awardYaldaCredits(tx, winner?.userId, new Date(config.startsAt), new Date(config.endsAt))
      : undefined;
    const lotteryWinners = lottery.map((row) => ({
      userId: row.userId, name: `${row.name ?? ''} ${row.lastName ?? ''}`.trim(), phone: row.phone,
      points: row.points, kind: 'lottery' as const, creditAmount: cashback ? YALDA_LOTTERY_CREDIT : undefined,
    }));
    const draw: PointsCampaignDraw = {
      drawnAt: now.toISOString(),
      entrants: eligible.length,
      totalPoints: entrants.reduce((sum, row) => sum + row.points, 0),
      lotteryMode: yalda ? 'weighted-active-customers' : 'all-customers',
      ...(cashback ? { cashback } : {}),
      winners: [
        ...(first ? [{ userId: first.userId, name: `${first.name} ${first.lastName}`.trim(), phone: first.phone, points: first.points, kind: 'first' as const }] : []),
        ...lotteryWinners,
      ],
    };
    return { config: { ...config, draw }, result: draw };
  });
}

/** A fingerprint of what the campaign page shows; equal on every API replica for the same data. */
async function campaignRevision(): Promise<string> {
  const config = await getPointsCampaignConfig();
  const phase = pointsCampaignPhase(config);
  const rows = phase === 'running' || phase === 'ended' ? await cachedStandings(config) : [];
  return createHash('sha256').update(JSON.stringify([config, phase, rows.map((row) => [row.userId, row.points, row.name, row.phone])])).digest('hex');
}

/** How long one live request waits for a change before answering with the current revision. */
export const LIVE_WAIT_MS = 25_000;
const MAX_WAITERS = 500;

// One revision check every 2 s per API process, shared by every waiting request.
const waiters = new Set<(revision: string) => void>();
const releases = new Set<() => void>();
let revision: string | undefined;
let revisionTimer: ReturnType<typeof setTimeout> | undefined;
let checking = false;

async function checkCampaignRevision(): Promise<void> {
  revisionTimer = undefined;
  if (!waiters.size) {
    revision = undefined;
    return;
  }
  if (checking) return;
  checking = true;
  try {
    revision = await campaignRevision();
    for (const waiter of [...waiters]) waiter(revision);
  } catch {
    // The next check retries; waiting requests still answer at their deadline.
  } finally {
    checking = false;
    if (waiters.size) revisionTimer = setTimeout(() => void checkCampaignRevision(), 2_000);
    else revision = undefined;
  }
}

/**
 * Long poll for the live leaderboard: resolves with the campaign's revision as
 * soon as it differs from `known`, or with the latest one after `timeoutMs`.
 * Each answer is a complete, short response, so a CDN that holds streamed
 * bodies (as ArvanCloud does with server-sent events) still passes it on at
 * once. Resolves null when too many requests are already waiting.
 */
export function waitForPointsCampaignChange(known: string, signal: AbortSignal, timeoutMs = LIVE_WAIT_MS): Promise<string | null> {
  if (waiters.size >= MAX_WAITERS) return Promise.resolve(null);
  return new Promise((resolve) => {
    let latest = known;
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      waiters.delete(onRevision);
      releases.delete(finish);
      signal.removeEventListener('abort', finish);
      if (!waiters.size && revisionTimer) {
        clearTimeout(revisionTimer);
        revisionTimer = undefined;
        revision = undefined;
      }
      resolve(latest);
    };
    const onRevision = (next: string) => {
      latest = next;
      if (next !== known) finish();
    };
    const timer = setTimeout(finish, timeoutMs);
    if (signal.aborted) return finish();
    signal.addEventListener('abort', finish, { once: true });
    waiters.add(onRevision);
    releases.add(finish);
    if (revision !== undefined) onRevision(revision);
    if (!done && !revisionTimer && !checking) void checkCampaignRevision();
  });
}

/** Answers every waiting live request now, so a shutting-down API process is not held for the full wait. */
export function releasePointsCampaignWaiters(): void {
  for (const finish of [...releases]) finish();
}
