import { and, eq, isNull, sql } from 'drizzle-orm';
import {
  LOYALTY_CLUB_SETTING_KEY,
  LOYALTY_LEVEL_LABELS,
  formatPersianDueDate,
  loyaltyBenefits,
  loyaltyLevelFor,
  loyaltyMobileDiscountWindow,
  loyaltyPhase,
  loyaltyProgress,
  loyaltyRank,
  loyaltySeasonKey,
  parseLoyaltyConfig,
  type LoyaltyBenefits,
  type LoyaltyConfig,
  type LoyaltyCorrection,
  type LoyaltyLevel,
  type LoyaltyMemberState,
  type LoyaltyPublicDTO,
  type LoyaltySpend,
  type LoyaltyStatusDTO,
} from '@tamas/shared';
import { db } from '../../db/client.js';
import { loyaltyEvents, loyaltyMembers, users } from '../../db/schema.js';
import { badRequest, notFound } from '../../lib/errors.js';
import { getSetting, setSetting } from '../settings.js';
import { countedSpend } from './spend.js';

export type LoyaltyMemberRow = typeof loyaltyMembers.$inferSelect;
type EventInsert = Omit<typeof loyaltyEvents.$inferInsert, 'season' | 'userId'>;
type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

export async function getLoyaltyConfig(): Promise<LoyaltyConfig> {
  return parseLoyaltyConfig(await getSetting(LOYALTY_CLUB_SETTING_KEY));
}

export async function saveLoyaltyConfig(config: LoyaltyConfig): Promise<LoyaltyConfig> {
  await setSetting(LOYALTY_CLUB_SETTING_KEY, JSON.stringify(config));
  memberCache.clear();
  return config;
}

export const emptyMember = (season: string, userId: number): LoyaltyMemberRow => ({
  season, userId, level: 'regular', levelSince: null, mobileSpend: 0, accessorySpend: 0,
  mobileAdjustment: 0, accessoryAdjustment: 0, manualLevel: null,
  mobileDiscountStartsAt: null, mobileDiscountEndsAt: null, updatedAt: new Date(0),
});

/**
 * A member's next state from their counted purchases, and what to write in the
 * history. Pure: the same purchases and settings always give the same level.
 */
export function resolveMember(
  previous: LoyaltyMemberRow,
  counted: LoyaltySpend,
  config: LoyaltyConfig,
  now: Date,
  options: { allowDowngrade?: boolean; actorId?: number; note?: string } = {},
): { next: LoyaltyMemberRow; events: EventInsert[] } {
  const spend = {
    mobile: Math.max(0, counted.mobile + previous.mobileAdjustment),
    accessory: Math.max(0, counted.accessory + previous.accessoryAdjustment),
  };
  const before = previous.level as LoyaltyLevel;
  let level = (previous.manualLevel as LoyaltyLevel | null) ?? loyaltyLevelFor(spend, config);
  if (!previous.manualLevel && config.downgrade === 'keep' && !options.allowDowngrade && loyaltyRank(before) > loyaltyRank(level)) level = before;

  const next: LoyaltyMemberRow = { ...previous, level, mobileSpend: spend.mobile, accessorySpend: spend.accessory };
  const events: EventInsert[] = [];
  const base = { mobileSpend: spend.mobile, accessorySpend: spend.accessory, actorId: options.actorId ?? null };
  if (spend.mobile !== previous.mobileSpend || spend.accessory !== previous.accessorySpend) events.push({ ...base, kind: 'purchase' });
  if (level !== before) {
    next.levelSince = now;
    events.push({ ...base, kind: 'level', fromLevel: before, toLevel: level, note: options.note ?? null });
  }
  // The limited phone discount starts once per season, on first reaching a level that has it.
  if (level !== 'regular' && !next.mobileDiscountStartsAt && config.mobileDiscountStart === 'entry') {
    const window = loyaltyMobileDiscountWindow(level, now, config);
    if (window) {
      next.mobileDiscountStartsAt = window.startsAt;
      next.mobileDiscountEndsAt = window.endsAt;
      events.push({
        ...base, kind: 'discount', toLevel: level,
        note: `${config.tiers[level].mobileDiscountPercent.toLocaleString('fa-IR')}٪ تخفیف موبایل از ${formatPersianDueDate(window.startsAt)} تا ${formatPersianDueDate(window.endsAt)}`,
      });
    }
  }
  return { next, events };
}

/** Purchases count and levels move only while the season is open; before and after it nothing changes. */
export const isSeasonOpen = (config: LoyaltyConfig, now: Date): boolean => {
  const phase = loyaltyPhase(config, now);
  return phase === 'running' || phase === 'benefits';
};

async function writeMember(tx: Tx, next: LoyaltyMemberRow, events: EventInsert[]): Promise<void> {
  const { season, userId, ...rest } = next;
  const values = { ...rest, updatedAt: new Date() };
  await tx.insert(loyaltyMembers).values({ season, userId, ...values })
    .onConflictDoUpdate({ target: [loyaltyMembers.season, loyaltyMembers.userId], set: values });
  if (events.length) await tx.insert(loyaltyEvents).values(events.map((event) => ({ ...event, season, userId })));
}

/** One writer per member at a time, on every API replica. */
async function lockMember(tx: Tx, season: string, userId: number): Promise<LoyaltyMemberRow> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`loyalty:${season}`}), ${userId})`);
  const [row] = await tx.select().from(loyaltyMembers)
    .where(and(eq(loyaltyMembers.season, season), eq(loyaltyMembers.userId, userId))).limit(1);
  return row ?? emptyMember(season, userId);
}

/** Works out one customer's level now and saves it when it changed. */
export async function refreshMember(userId: number, config: LoyaltyConfig, now = new Date(), counted?: LoyaltySpend): Promise<LoyaltyMemberRow> {
  const season = loyaltySeasonKey(config);
  const [stored] = await db.select().from(loyaltyMembers)
    .where(and(eq(loyaltyMembers.season, season), eq(loyaltyMembers.userId, userId))).limit(1);
  const current = stored ?? emptyMember(season, userId);
  if (!isSeasonOpen(config, now)) return current;
  const spend = counted ?? (await countedSpend(config, userId)).get(userId) ?? { mobile: 0, accessory: 0 };
  if (resolveMember(current, spend, config, now).events.length === 0) return current;
  return db.transaction(async (tx) => {
    const { next, events } = resolveMember(await lockMember(tx, season, userId), spend, config, now);
    if (events.length) await writeMember(tx, next, events);
    return next;
  });
}

const CATALOG_TTL_MS = 30_000;
const memberCache = new Map<number, { at: number; value: Promise<LoyaltyMemberRow> }>();

/** The catalogue asks on every page; the cart quote and the order always work it out afresh. */
function cachedMember(userId: number, config: LoyaltyConfig): Promise<LoyaltyMemberRow> {
  const hit = memberCache.get(userId);
  if (hit && Date.now() - hit.at < CATALOG_TTL_MS) return hit.value;
  if (memberCache.size > 5_000) memberCache.clear();
  const value = refreshMember(userId, config);
  memberCache.set(userId, { at: Date.now(), value });
  value.catch(() => memberCache.delete(userId));
  return value;
}

export function forgetLoyaltyMember(userId: number): void {
  memberCache.delete(userId);
}

const memberState = (row: LoyaltyMemberRow): LoyaltyMemberState => ({
  level: row.level as LoyaltyLevel,
  mobileDiscountStartsAt: row.mobileDiscountStartsAt?.toISOString() ?? null,
  mobileDiscountEndsAt: row.mobileDiscountEndsAt?.toISOString() ?? null,
});

/** The benefits in force for a customer; null for guests, regular customers and while the club is off. */
export async function loyaltyBenefitsFor(userId: number | null | undefined, options: { cached?: boolean } = {}): Promise<LoyaltyBenefits | null> {
  if (!userId) return null;
  const config = await getLoyaltyConfig();
  if (!isSeasonOpen(config, new Date())) return null;
  const row = options.cached ? await cachedMember(userId, config) : await refreshMember(userId, config);
  return loyaltyBenefits(memberState(row), config);
}

export function publicLoyalty(config: LoyaltyConfig, now = new Date()): LoyaltyPublicDTO {
  return {
    phase: loyaltyPhase(config, now),
    startsAt: config.startsAt, endsAt: config.endsAt, benefitsEndAt: config.benefitsEndAt,
    thresholdInclusive: config.thresholdInclusive, tiers: config.tiers,
    orderBasis: config.orderBasis, stacking: config.stacking, includesInStore: config.includeSepidar,
  };
}

/** The customer's own panel, worked out at the moment of asking. */
export async function loyaltyStatus(userId: number, now = new Date()): Promise<LoyaltyStatusDTO> {
  const config = await getLoyaltyConfig();
  const row = await refreshMember(userId, config, now);
  memberCache.delete(userId);
  const phase = loyaltyPhase(config, now);
  const shown = phase === 'off' || phase === 'upcoming' ? emptyMember(row.season, userId) : row;
  const level = shown.level as LoyaltyLevel;
  const spend = { mobile: shown.mobileSpend, accessory: shown.accessorySpend };
  const benefits = loyaltyBenefits(memberState(shown), config, now);
  return {
    ...publicLoyalty(config, now),
    level, levelLabel: LOYALTY_LEVEL_LABELS[level], levelSince: shown.levelSince?.toISOString() ?? null,
    spend, progress: loyaltyProgress(spend, level, config), benefits,
    mobileDiscountEndsAt: benefits?.mobileDiscountEndsAt ?? null,
    updatedAt: now.toISOString(),
  };
}

/** A staff correction with its reason; the level is worked out again at once. */
export async function correctMember(userId: number, input: LoyaltyCorrection, actorId: number, now = new Date()): Promise<LoyaltyMemberRow> {
  const config = await getLoyaltyConfig();
  if (!isSeasonOpen(config, now)) throw badRequest('باشگاه مشتریان در حال اجرا نیست؛ اصلاح فقط در زمان اجرای باشگاه ممکن است.');
  const [user] = await db.select({ id: users.id }).from(users).where(and(eq(users.id, userId), isNull(users.deletedAt))).limit(1);
  if (!user) throw notFound('مشتری پیدا نشد.');
  const season = loyaltySeasonKey(config);
  const counted = (await countedSpend(config, userId)).get(userId) ?? { mobile: 0, accessory: 0 };
  const row = await db.transaction(async (tx) => {
    const previous = await lockMember(tx, season, userId);
    const adjusted = previous.mobileAdjustment !== input.mobileAdjustment || previous.accessoryAdjustment !== input.accessoryAdjustment;
    const manual = previous.manualLevel !== input.manualLevel;
    if (!adjusted && !manual) throw badRequest('چیزی برای اصلاح تغییر نکرده است.');
    const { next, events } = resolveMember({
      ...previous, mobileAdjustment: input.mobileAdjustment, accessoryAdjustment: input.accessoryAdjustment, manualLevel: input.manualLevel,
    }, counted, config, now, { allowDowngrade: true, actorId, note: input.reason });
    const base = { mobileSpend: next.mobileSpend, accessorySpend: next.accessorySpend, actorId, note: input.reason };
    const corrections: EventInsert[] = [
      ...(adjusted ? [{ ...base, kind: 'adjustment' }] : []),
      ...(manual ? [{ ...base, kind: 'manual_level', fromLevel: previous.manualLevel, toLevel: input.manualLevel }] : []),
    ];
    // The correction itself says what changed; a second «purchase» line would only repeat it.
    await writeMember(tx, next, [...corrections, ...events.filter((event) => event.kind !== 'purchase')]);
    return next;
  });
  memberCache.delete(userId);
  return row;
}

/** Brings every customer with counted purchases up to date, so levels move without anyone opening a page. */
export async function sweepMembers(config: LoyaltyConfig, now = new Date()): Promise<{ checked: number; changed: number }> {
  if (!isSeasonOpen(config, now)) return { checked: 0, changed: 0 };
  const season = loyaltySeasonKey(config);
  const [spend, rows] = await Promise.all([
    countedSpend(config),
    db.select().from(loyaltyMembers).where(eq(loyaltyMembers.season, season)),
  ]);
  const byUser = new Map(rows.map((row) => [row.userId, row]));
  const userIds = new Set([...spend.keys(), ...byUser.keys()]);
  let changed = 0;
  for (const userId of userIds) {
    const counted = spend.get(userId) ?? { mobile: 0, accessory: 0 };
    if (resolveMember(byUser.get(userId) ?? emptyMember(season, userId), counted, config, now).events.length === 0) continue;
    // Counted again for this customer, so a purchase that landed during the sweep is not lost.
    await refreshMember(userId, config, now);
    memberCache.delete(userId);
    changed += 1;
  }
  return { checked: userIds.size, changed };
}
