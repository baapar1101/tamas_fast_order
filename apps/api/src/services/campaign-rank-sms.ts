import { randomUUID } from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import { isValidPhone, maskPhone, normalizePhone, pointsCampaignPhase, publicFirstName } from '@tamas/shared';
import { z } from 'zod';
import { db } from '../db/client.js';
import { campaignRankNotices, smsCampaignDeliveries, smsCampaigns } from '../db/schema.js';
import { campaignStandings, getPointsCampaignConfig, type Standing } from './points-campaign.js';
import { getSetting, setSetting } from './settings.js';
import { hashSmsRecipientPhone } from './sms-campaigns.js';

/**
 * Automatic leaderboard SMS while the points campaign runs: the top three get
 * their own texts whenever their place changes, and anyone else inside the
 * watched ranks gets a congratulation when they climb. Off until an admin
 * turns it on; one SMS per customer per day; none at night (Tehran time).
 */
export const RANK_SMS_SETTING_KEY = 'private_CAMPAIGN_RANK_SMS';
export const RANK_SMS_AUDIENCE = 'rank-auto';
const RANK_SMS_LABEL = 'پیامک خودکار رتبهٔ جشنواره';
const DAY_MS = 24 * 3600 * 1000;
/** Iran has no daylight saving: local time is UTC+3:30 all year. */
const TEHRAN_OFFSET_MIN = 210;

export const rankSmsConfigSchema = z.object({
  enabled: z.boolean(),
  /** Congratulation texts go to climbers down to this rank. */
  maxRank: z.number().int().min(3).max(100),
  /** Tehran hours (0–23) when sending is allowed: from startHour up to but not including endHour. */
  startHour: z.number().int().min(0).max(23),
  endHour: z.number().int().min(1).max(24),
  first: z.string().trim().min(1).max(500),
  second: z.string().trim().min(1).max(500),
  third: z.string().trim().min(1).max(500),
  promoted: z.string().trim().min(1).max(500),
}).strict().refine(value => value.startHour < value.endHour, { message: 'ساعت شروع باید پیش از ساعت پایان باشد.', path: ['endHour'] });
export type RankSmsConfig = z.infer<typeof rankSmsConfigSchema>;

export const DEFAULT_RANK_SMS: RankSmsConfig = {
  enabled: false,
  maxRank: 10,
  startHour: 9,
  endHour: 22,
  first: '🏆 {نام} عزیز، فعلاً صدرنشین جشنواره یلدایی تماس مارکت تویی! جایگاهت رو حفظ کن؛ شاید برنده سفر کیش تو باشی! 🏝️',
  second: '🔥 {نام} عزیز، فقط {اختلاف_امتیاز} امتیاز تا صدرنشینی فاصله داری! یه قدم تا رتبه اول و سفر کیش! 🏝️',
  third: '🚀 {نام} عزیز، فقط {اختلاف_امتیاز} امتیاز تا رتبه اول فاصله داری! رقابت نزدیکه؛ برای صعود تلاش کن! 🏆',
  promoted: '🎉 تبریک {نام} عزیز! به رتبه {رتبه_جدید} جشنواره یلدایی تماس مارکت رسیدی! رقابت ادامه داره؛ برای صدرنشینی بجنگ! 🏝️',
};

export function parseRankSmsConfig(raw: string | null): RankSmsConfig {
  if (!raw) return DEFAULT_RANK_SMS;
  try {
    const parsed = rankSmsConfigSchema.safeParse({ ...DEFAULT_RANK_SMS, ...JSON.parse(raw) });
    return parsed.success ? parsed.data : DEFAULT_RANK_SMS;
  } catch { return DEFAULT_RANK_SMS; }
}

export async function getRankSmsConfig() { return parseRankSmsConfig(await getSetting(RANK_SMS_SETTING_KEY)); }
export async function saveRankSmsConfig(config: RankSmsConfig) {
  await setSetting(RANK_SMS_SETTING_KEY, JSON.stringify(config));
  return config;
}

const fa = (n: number) => n.toLocaleString('fa-IR');

export function fillRankTemplate(template: string, vars: { name: string; gap: number; rank: number }) {
  return template
    .replaceAll('{نام}', vars.name)
    .replaceAll('{اختلاف_امتیاز}', fa(vars.gap))
    .replaceAll('{رتبه_جدید}', fa(vars.rank))
    .replaceAll('{رتبه}', fa(vars.rank));
}

export type RankMessageKind = 'first' | 'second' | 'third' | 'promoted';
export interface PlannedRankSms { userId: number; rank: number; kind: RankMessageKind; body: string; phone: string; name: string }
export interface RankPlan { messages: PlannedRankSms[]; /** Ranks to record without a message (someone fell outside the top three). */ silent: { userId: number; rank: number }[] }

/** What the board change since the last notices calls for. `notified` is the last rank each customer was told about. */
export function planRankMessages(
  standings: Pick<Standing, 'userId' | 'name' | 'phone' | 'points'>[],
  notified: ReadonlyMap<number, number>,
  config: Pick<RankSmsConfig, 'maxRank' | 'first' | 'second' | 'third' | 'promoted'>,
): RankPlan {
  const leader = standings[0];
  const plan: RankPlan = { messages: [], silent: [] };
  if (!leader) return plan;
  standings.slice(0, config.maxRank).forEach((row, index) => {
    const rank = index + 1;
    const previous = notified.get(row.userId);
    if (previous === rank) return;
    const kind: RankMessageKind | null = rank === 1 ? 'first' : rank === 2 ? 'second' : rank === 3 ? 'third'
      : previous === undefined || rank < previous ? 'promoted' : null;
    if (!kind) { plan.silent.push({ userId: row.userId, rank }); return; }
    const name = publicFirstName(row.name);
    plan.messages.push({
      userId: row.userId, rank, kind, name, phone: row.phone,
      body: fillRankTemplate(config[kind], { name, gap: Math.max(0, leader.points - row.points), rank }),
    });
  });
  return plan;
}

export function tehranHour(now: Date) {
  return Math.floor(((now.getUTCHours() * 60 + now.getUTCMinutes() + TEHRAN_OFFSET_MIN) % 1440) / 60);
}
export const inSendingHours = (config: Pick<RankSmsConfig, 'startHour' | 'endHour'>, now: Date) => {
  const hour = tehranHour(now);
  return hour >= config.startHour && hour < config.endHour;
};

async function currentPlan(now: Date) {
  const [config, campaign] = await Promise.all([getRankSmsConfig(), getPointsCampaignConfig()]);
  const phase = pointsCampaignPhase(campaign, now);
  if (phase !== 'running' || !campaign.startsAt) return { config, phase, campaignKey: null, plan: { messages: [], silent: [] } as RankPlan, recent: new Set<number>() };
  const campaignKey = campaign.startsAt;
  const [standings, notices] = await Promise.all([
    campaignStandings(campaign),
    db.select().from(campaignRankNotices).where(eq(campaignRankNotices.campaignKey, campaignKey)),
  ]);
  const notified = new Map(notices.map(n => [n.userId, n.rank]));
  const recent = new Set(notices.filter(n => n.smsAt && now.getTime() - n.smsAt.getTime() < DAY_MS).map(n => n.userId));
  const plan = planRankMessages(standings, notified, config);
  plan.messages = plan.messages.filter(m => isValidPhone(normalizePhone(m.phone)));
  return { config, phase, campaignKey, plan, recent };
}

/** The texts the next run would queue, for the admin panel. Phones are masked. */
export async function previewRankSms(now = new Date()) {
  const { config, phase, plan, recent } = await currentPlan(now);
  return {
    config,
    phase,
    sendingHours: inSendingHours(config, now),
    items: plan.messages.map(m => ({
      rank: m.rank, kind: m.kind, name: m.name, phone: maskPhone(normalizePhone(m.phone)), body: m.body,
      waiting: recent.has(m.userId),
    })),
  };
}

/** One pass: queue the texts the board change calls for and remember what each customer was told. */
export async function runRankSms(now = new Date()): Promise<{ queued: number } | null> {
  const config = await getRankSmsConfig();
  if (!config.enabled || !inSendingHours(config, now)) return null;
  return db.transaction(async tx => {
    const [lock] = await tx.execute<{ ok: boolean }>(sql`select pg_try_advisory_xact_lock(hashtext(${RANK_SMS_SETTING_KEY})) as ok`);
    if (!lock?.ok) return null;
    const { campaignKey, plan, recent } = await currentPlan(now);
    if (!campaignKey) return null;
    const due = plan.messages.filter(m => !recent.has(m.userId));
    for (const row of plan.silent) {
      await tx.insert(campaignRankNotices).values({ campaignKey, userId: row.userId, rank: row.rank })
        .onConflictDoUpdate({ target: [campaignRankNotices.campaignKey, campaignRankNotices.userId], set: { rank: row.rank } });
    }
    if (!due.length) return { queued: 0 };
    const [campaign] = await tx.insert(smsCampaigns).values({
      requestId: randomUUID(), body: RANK_SMS_LABEL, audience: RANK_SMS_AUDIENCE, total: due.length, createdBy: null,
    }).returning({ id: smsCampaigns.id });
    await tx.insert(smsCampaignDeliveries).values(due.map(m => ({
      campaignId: campaign!.id, userId: m.userId, phoneHash: hashSmsRecipientPhone(normalizePhone(m.phone)), body: m.body,
    })));
    for (const m of due) {
      await tx.insert(campaignRankNotices).values({ campaignKey, userId: m.userId, rank: m.rank, smsAt: now })
        .onConflictDoUpdate({ target: [campaignRankNotices.campaignKey, campaignRankNotices.userId], set: { rank: m.rank, smsAt: now } });
    }
    return { queued: due.length };
  });
}
