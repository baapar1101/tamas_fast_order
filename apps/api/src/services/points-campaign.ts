import { createHash, randomInt } from 'node:crypto';
import { and, count, desc, eq, gte, isNull, lt, lte, ne, or, sql } from 'drizzle-orm';
import {
  POINTS_CAMPAIGN_SETTING_KEY,
  YALDA_DRAW_RULE,
  drawUniform,
  maskPhone,
  parsePointsCampaignConfig,
  pointsCampaignPhase,
  publicFirstName,
  ticketOwner,
  yaldaLotteryCredit,
  yaldaQualifyingSpend,
  yaldaTicketRanges,
  type LiveDrawView,
  type PointsCampaignConfig,
  type PointsCampaignDraw,
  type PointsCampaignShowcase,
} from '@tamas/shared';
import { db } from '../db/client.js';
import { orderItems, orders, settings, users } from '../db/schema.js';
import { badRequest, conflict } from '../lib/errors.js';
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
    // Phones earn Yalda points too; only the 25% lottery credit is limited to non-mobile spend.
    pointsFor: (productPoints: number) => running ? Math.max(0, Math.trunc(productPoints)) : 0,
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

/** The live page spins for a few seconds after the result is stored; the public page waits for it. */
const PUBLISH_DELAY_MS = 40_000;

function drawPublished(draw: PointsCampaignDraw, now: Date): boolean {
  return !draw.publishAt || now.getTime() >= Date.parse(draw.publishAt);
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
    lotteryMode: config.draw && drawPublished(config.draw, now) ? config.draw.lotteryMode ?? 'weighted'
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
    winners: config.draw && drawPublished(config.draw, now)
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

/**
 * The Yalda pool, best score first, with each entrant's chances: customers with
 * points, and accounts that signed up during the campaign (one chance). First
 * place has their own prize and is left out.
 */
async function yaldaDrawPool(config: PointsCampaignConfig, reader: Reader, now: Date) {
  const [standings, eligible] = await Promise.all([
    campaignStandings(config, reader),
    reader.select({ userId: users.id, name: users.name, lastName: users.lastName, phone: users.phone, createdAt: users.createdAt })
      .from(users).where(eligibleLotteryCustomers(config, now)),
  ]);
  const first = standings[0];
  const points = new Map(standings.map((row) => [row.userId, row.points]));
  const start = config.startsAt ? Date.parse(config.startsAt) : Infinity;
  const entrants = yaldaTicketRanges(eligible
    .map(({ createdAt, ...row }) => ({ ...row, points: points.get(row.userId) ?? 0, signedUp: createdAt.getTime() >= start }))
    .filter((row) => row.userId !== first?.userId && (row.points > 0 || row.signedUp))
    .sort((a, b) => b.points - a.points || a.userId - b.userId));
  const totalTickets = entrants.at(-1)?.to ?? 0;
  const fingerprint = createHash('sha256').update(JSON.stringify([first?.userId, first?.points, entrants.map((row) => [row.userId, row.points])])).digest('hex').slice(0, 16);
  return { first, entrants, totalTickets, fingerprint };
}

export async function countLotteryEntrants(config: PointsCampaignConfig, now = new Date()): Promise<number> {
  if (config.draw) return config.draw.entrants;
  if (config.theme === 'yalda-1405') return (await yaldaDrawPool(config, db, now)).entrants.length;
  const [row] = await db.select({ count: count() }).from(users).where(eligibleLotteryCustomers(config, now));
  return row?.count ?? 0;
}

/** What the live-draw page shows. It is on air, so names are first names and phones are masked. */
export async function liveDrawView(now = new Date()): Promise<LiveDrawView> {
  const config = await getPointsCampaignConfig();
  if (config.theme !== 'yalda-1405') throw badRequest('صفحهٔ قرعه‌کشی زنده فقط برای جشنوارهٔ یلداست.');
  const pool = await yaldaDrawPool(config, db, now);
  const person = (row: { name: string | null; phone: string; points: number }) => ({ name: publicFirstName(row.name), phone: maskPhone(row.phone), points: row.points });
  const winner = config.draw?.winners.find((row) => row.kind === 'lottery');
  // Once drawn, first place comes from the record: a later cancellation must not rewrite it.
  const first = config.draw ? config.draw.winners.find((row) => row.kind === 'first') : pool.first;
  return {
    title: config.title,
    phase: pointsCampaignPhase(config, now),
    firstPrize: config.firstPrize,
    rule: YALDA_DRAW_RULE,
    first: first ? person(first) : null,
    entrants: pool.entrants.map((row) => ({ ...person(row), from: row.from, to: row.to })),
    totalTickets: pool.totalTickets,
    fingerprint: pool.fingerprint,
    result: config.draw && winner ? {
      ...person(winner),
      drawnAt: config.draw.drawnAt,
      ticket: config.draw.ticket ?? null,
      totalTickets: config.draw.totalTickets ?? null,
      creditAmount: winner.creditAmount ?? 0,
    } : null,
  };
}

/** Each customer's net non-mobile spend on qualifying Yalda orders. */
export async function yaldaNonMobileSpend(reader: Reader, startsAt: Date, endsAt: Date, userId?: number): Promise<Map<number, number>> {
  const rows = await reader.select({
    userId: orders.userId,
    subtotal: orders.subtotal,
    total: orders.total,
    discount: orders.discountAmount,
    eligibleSubtotal: sql<number>`sum(${orderItems.price} * ${orderItems.qty})`.mapWith(Number),
  })
    .from(orders)
    .innerJoin(orderItems, eq(orderItems.orderId, orders.id))
    .where(and(userId === undefined ? undefined : eq(orders.userId, userId), eq(orderItems.yaldaNonMobile, true),
      orderInCampaign(startsAt, endsAt, true)))
    .groupBy(orders.id);
  const spend = new Map<number, number>();
  for (const row of rows) {
    if (row.userId == null) continue;
    spend.set(row.userId, (spend.get(row.userId) ?? 0) + yaldaQualifyingSpend(
      row.eligibleSubtotal, row.subtotal, Math.max(row.discount, row.subtotal - row.total),
    ));
  }
  return spend;
}

async function awardYaldaLotteryCredit(tx: Transaction, userId: number, startsAt: Date, endsAt: Date): Promise<number> {
  const spend = await yaldaNonMobileSpend(tx, startsAt, endsAt, userId);
  const amount = yaldaLotteryCredit(spend.get(userId) ?? 0);
  await grantYaldaCredit(tx, userId, startsAt, amount);
  return amount;
}

/**
 * First place is settled by score and the lottery by chance, once. For Yalda,
 * `shownFingerprint` is the list the live page displayed: if an order changed
 * it since, nobody is drawn and the page shows the new list first.
 */
export function drawPointsCampaign(shownFingerprint?: string, now: Date = new Date()): Promise<PointsCampaignDraw> {
  return changeCampaign(async (config, tx) => {
    if (pointsCampaignPhase(config, now) !== 'ended') throw badRequest('قرعه‌کشی بعد از پایان کمپین انجام می‌شود.');
    if (config.draw) throw badRequest('برندگان این کمپین قبلاً ثبت شده‌اند.');
    const draw = config.theme === 'yalda-1405' ? await drawYalda(config, tx, shownFingerprint, now) : await drawGeneric(config, tx, now);
    return { config: { ...config, draw }, result: draw };
  });
}

type DrawnRow = { userId: number; name: string | null; lastName: string | null; phone: string; points: number };
const winnerRow = (row: DrawnRow, kind: 'first' | 'lottery', creditAmount?: number) => ({
  userId: row.userId, name: `${row.name ?? ''} ${row.lastName ?? ''}`.trim(), phone: row.phone, points: row.points, kind, creditAmount,
});

async function drawYalda(config: PointsCampaignConfig, tx: Transaction, shownFingerprint: string | undefined, now: Date): Promise<PointsCampaignDraw> {
  const { first, entrants, totalTickets, fingerprint } = await yaldaDrawPool(config, tx, now);
  if (!shownFingerprint) throw badRequest('قرعه‌کشی یلدا از صفحهٔ «قرعه‌کشی زنده» انجام می‌شود.');
  if (shownFingerprint !== fingerprint) throw conflict('فهرست شرکت‌کننده‌ها تغییر کرده است. فهرست تازه را ببینید و دوباره شروع کنید.');
  if (!totalTickets) throw badRequest('کسی برای قرعه‌کشی پیدا نشد.');
  const ticket = randomInt(1, totalTickets + 1);
  const winner = ticketOwner(entrants, ticket)!;
  const creditAmount = await awardYaldaLotteryCredit(tx, winner.userId, new Date(config.startsAt!), new Date(config.endsAt!));
  return {
    drawnAt: now.toISOString(),
    entrants: entrants.length,
    totalPoints: entrants.reduce((sum, row) => sum + row.points, 0),
    lotteryMode: 'weighted-campaign-entrants',
    ticket,
    totalTickets,
    publishAt: new Date(now.getTime() + PUBLISH_DELAY_MS).toISOString(),
    winners: [...(first ? [winnerRow(first, 'first')] : []), winnerRow(winner, 'lottery', creditAmount)],
  };
}

async function drawGeneric(config: PointsCampaignConfig, tx: Transaction, now: Date): Promise<PointsCampaignDraw> {
  const standings = await campaignStandings(config, tx);
  const [first] = standings;
  const eligible = config.lotteryWinners > 0 ? await tx.select({
    userId: users.id, name: users.name, lastName: users.lastName, phone: users.phone,
  }).from(users).where(eligibleLotteryCustomers(config, now)) : [];
  const points = new Map(standings.map((row) => [row.userId, row.points]));
  const entrants = eligible.map((row) => ({ ...row, points: points.get(row.userId) ?? 0 }));
  const lottery = drawUniform(entrants, config.lotteryWinners, randomInt);
  if (!first && !lottery.length) throw badRequest('مشتری واجد شرایط برای جایزه یا قرعه‌کشی پیدا نشد.');
  return {
    drawnAt: now.toISOString(),
    entrants: eligible.length,
    totalPoints: entrants.reduce((sum, row) => sum + row.points, 0),
    lotteryMode: 'all-customers',
    winners: [...(first ? [winnerRow(first, 'first')] : []), ...lottery.map((row) => winnerRow(row, 'lottery'))],
  };
}

/** A fingerprint of what the campaign page shows; equal on every API replica for the same data. */
async function campaignRevision(): Promise<string> {
  const config = await getPointsCampaignConfig();
  const phase = pointsCampaignPhase(config);
  const rows = phase === 'running' || phase === 'ended' ? await cachedStandings(config) : [];
  return createHash('sha256').update(JSON.stringify([config, phase, config.draw && drawPublished(config.draw, new Date()), rows.map((row) => [row.userId, row.points, row.name, row.phone])])).digest('hex');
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
