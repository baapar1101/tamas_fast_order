import { randomUUID } from 'node:crypto';
import { and, eq, isNull, sql } from 'drizzle-orm';
import {
  LOYALTY_GROUP_LABELS,
  LOYALTY_LEVEL_LABELS,
  fillLoyaltyTemplate,
  isNearLoyaltyTier,
  isValidPhone,
  loyaltyPhase,
  loyaltyProgress,
  loyaltyRank,
  loyaltySeasonKey,
  maskPhone,
  normalizePhone,
  type LoyaltyConfig,
  type LoyaltyLevel,
  type LoyaltySmsKind,
  type LoyaltySpend,
} from '@tamas/shared';
import { db } from '../../db/client.js';
import { loyaltyMembers, loyaltyNotices, smsCampaignDeliveries, smsCampaigns, users } from '../../db/schema.js';
import { inSendingHours } from '../campaign-rank-sms.js';
import { hashSmsRecipientPhone } from '../sms-campaigns.js';
import { getLoyaltyConfig, sweepMembers } from './members.js';

/**
 * The club's automatic SMS. Off until an admin turns it on; each message has
 * its own switch. Nobody gets the same message twice in a season, more than
 * one a day, or any at night.
 */
export const LOYALTY_SMS_AUDIENCE = 'loyalty-auto';
const LOYALTY_SMS_LABEL = 'پیامک خودکار باشگاه مشتریان';
const DAY_MS = 86_400_000;

export interface LoyaltySmsCustomer {
  userId: number;
  name: string;
  phone: string;
  level: LoyaltyLevel;
  spend: LoyaltySpend;
  /** «kind:ref» of what they were already sent this season. */
  sent: ReadonlySet<string>;
  lastSentAt: Date | null;
}
export interface PlannedLoyaltySms { userId: number; name: string; phone: string; kind: LoyaltySmsKind; ref: string; body: string }

/** The most useful message a customer is due now; null when there is none. */
export function planLoyaltySms(customer: LoyaltySmsCustomer, config: LoyaltyConfig, now: Date): PlannedLoyaltySms | null {
  const phase = loyaltyPhase(config, now);
  if (phase !== 'running' && phase !== 'benefits') return null;
  if (customer.lastSentAt && now.getTime() - customer.lastSentAt.getTime() < DAY_MS) return null;
  const { messages, nearPercent, endingDays } = config.sms;
  const plan = (kind: LoyaltySmsKind, ref: string, values: Parameters<typeof fillLoyaltyTemplate>[1] = {}): PlannedLoyaltySms | null =>
    messages[kind].enabled && !customer.sent.has(`${kind}:${ref}`)
      ? { userId: customer.userId, name: customer.name, phone: customer.phone, kind, ref, body: fillLoyaltyTemplate(messages[kind].body, values) }
      : null;

  if (customer.level !== 'regular') {
    // A level lost and won back is not news, nor is one below what they were already congratulated on.
    const told = [...customer.sent].some((key) => key.startsWith('upgrade:') && loyaltyRank(key.slice(8) as LoyaltyLevel) >= loyaltyRank(customer.level));
    const upgrade = told ? null : plan('upgrade', customer.level, { level: LOYALTY_LEVEL_LABELS[customer.level] });
    if (upgrade) return upgrade;
  }
  if (phase !== 'running') return null;

  const progress = loyaltyProgress(customer.spend, customer.level, config);
  const bought = customer.spend.mobile > 0 || customer.spend.accessory > 0;
  if (progress && bought) {
    const next = LOYALTY_LEVEL_LABELS[progress.next];
    if (progress.mobile.done !== progress.accessory.done) {
      const done = progress.mobile.done ? 'mobile' : 'accessory';
      const oneGroup = plan('oneGroup', `${progress.next}:${done}`, { group: LOYALTY_GROUP_LABELS[done], target: next });
      if (oneGroup) return oneGroup;
    } else if (isNearLoyaltyTier(progress, nearPercent)) {
      const near = plan('near', progress.next, {
        next, remainingMobile: progress.mobile.remaining, remainingAccessory: progress.accessory.remaining,
      });
      if (near) return near;
    }
    if (Date.parse(config.endsAt) - now.getTime() <= endingDays * DAY_MS) {
      const ending = plan('ending', '');
      if (ending) return ending;
    }
  }
  return plan('start', '');
}

async function plannedSms(config: LoyaltyConfig, now: Date): Promise<PlannedLoyaltySms[]> {
  const season = loyaltySeasonKey(config);
  const [rows, notices] = await Promise.all([
    db.select({
      userId: users.id, phone: users.phone, name: users.name, lastName: users.lastName,
      level: loyaltyMembers.level, mobile: loyaltyMembers.mobileSpend, accessory: loyaltyMembers.accessorySpend,
    }).from(users)
      .leftJoin(loyaltyMembers, and(eq(loyaltyMembers.userId, users.id), eq(loyaltyMembers.season, season)))
      .where(and(eq(users.role, 'customer'), eq(users.isActive, true), isNull(users.deletedAt))),
    db.select().from(loyaltyNotices).where(eq(loyaltyNotices.season, season)),
  ]);
  const byUser = new Map<number, { sent: Set<string>; last: Date }>();
  for (const notice of notices) {
    const entry = byUser.get(notice.userId) ?? { sent: new Set<string>(), last: notice.sentAt };
    entry.sent.add(`${notice.kind}:${notice.ref}`);
    if (notice.sentAt > entry.last) entry.last = notice.sentAt;
    byUser.set(notice.userId, entry);
  }
  return rows.flatMap((row) => {
    if (!isValidPhone(normalizePhone(row.phone))) return [];
    const history = byUser.get(row.userId);
    const planned = planLoyaltySms({
      userId: row.userId, phone: row.phone, name: [row.name, row.lastName].filter(Boolean).join(' '),
      level: (row.level ?? 'regular') as LoyaltyLevel,
      spend: { mobile: row.mobile ?? 0, accessory: row.accessory ?? 0 },
      sent: history?.sent ?? new Set(), lastSentAt: history?.last ?? null,
    }, config, now);
    return planned ? [planned] : [];
  });
}

/** What the next run would queue, for the admin panel. Phones are masked. */
export async function previewLoyaltySms(config: LoyaltyConfig, now = new Date()) {
  const planned = await plannedSms(config, now);
  return {
    sendingHours: inSendingHours(config.sms, now),
    total: planned.length,
    items: planned.slice(0, 50).map((item) => ({ userId: item.userId, name: item.name, phone: maskPhone(normalizePhone(item.phone)), kind: item.kind, body: item.body })),
  };
}

/** Queues what is due and records it in the same transaction, so a crash can neither repeat nor lose a message. */
export async function queueLoyaltySms(config: LoyaltyConfig, now = new Date()): Promise<number> {
  if (!config.sms.enabled || !inSendingHours(config.sms, now)) return 0;
  return db.transaction(async (tx) => {
    const [lock] = await tx.execute<{ ok: boolean }>(sql`select pg_try_advisory_xact_lock(hashtext(${LOYALTY_SMS_AUDIENCE})) as ok`);
    if (!lock?.ok) return 0;
    const season = loyaltySeasonKey(config);
    const planned = await plannedSms(config, now);
    if (!planned.length) return 0;
    const [campaign] = await tx.insert(smsCampaigns).values({
      requestId: randomUUID(), body: LOYALTY_SMS_LABEL, audience: LOYALTY_SMS_AUDIENCE, total: planned.length, createdBy: null,
    }).returning({ id: smsCampaigns.id });
    for (let at = 0; at < planned.length; at += 500) {
      const part = planned.slice(at, at + 500);
      await tx.insert(smsCampaignDeliveries).values(part.map((item) => ({
        campaignId: campaign!.id, userId: item.userId, phoneHash: hashSmsRecipientPhone(normalizePhone(item.phone)), body: item.body,
      })));
      await tx.insert(loyaltyNotices).values(part.map((item) => ({ season, userId: item.userId, kind: item.kind, ref: item.ref, sentAt: now })));
    }
    return planned.length;
  });
}

/** One scheduler pass: levels first, then the messages they call for. */
export async function runLoyaltyJob(now = new Date()): Promise<{ changed: number; queued: number } | null> {
  const config = await getLoyaltyConfig();
  const phase = loyaltyPhase(config, now);
  if (phase !== 'running' && phase !== 'benefits') return null;
  const { changed } = await sweepMembers(config, now);
  return { changed, queued: await queueLoyaltySms(config, now) };
}
