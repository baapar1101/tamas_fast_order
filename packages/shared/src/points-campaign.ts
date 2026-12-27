import { z } from 'zod';

/**
 * The points campaign (for example «یلدای تماس مارکت»): every product can carry
 * points; a customer earns a product's points for each unit in an order that
 * is paid or delivered during the campaign. The live leaderboard ranks
 * customers by points; at the end the top customer wins a prize outright and
 * all eligible customer accounts enter a separate lottery. Yalda's lottery
 * awards one winner wallet credit worth 25% of their qualifying non-mobile spend.
 *
 * Stored as JSON in the `points_campaign` setting.
 */
export const POINTS_CAMPAIGN_SETTING_KEY = 'points_campaign';
export const POINTS_LOTTERY_RULE = 'همهٔ مشتریانی که تا پایان کمپین ثبت‌نام کرده‌اند، حتی بدون امتیاز، در قرعه‌کشی شانس برابر دارند.';
export const YALDA_LOTTERY_RULE = 'هر امتیاز یک شانس در قرعه‌کشی است؛ مثلاً ۱۰۰ امتیاز یعنی ۱۰۰ شانس. همهٔ کاربرانی که تا پایان جشنواره حساب کاربری خود را فعال کرده باشند، حتی بدون خرید، یک شانس دارند.';
export const YALDA_LOTTERY_PRIZE = 'یک نفر با قرعه‌کشی برندهٔ اعتبار کیف پول تماس پی می‌شود. مبلغ اعتبار برابر با ۲۵٪ مبلغ خالص خرید کالاهای غیرموبایلی همان برنده در طول جشنواره و حداکثر ۲۵ میلیون تومان است.';
/** What the Yalda draw really does, as the shop's manager settled it after the festival. */
export const YALDA_DRAW_RULE = 'هر امتیاز یک شانس است و هر ثبت‌نام در طول جشنواره هم یک شانس دارد. نفر اول جدول جایزهٔ خودش را گرفته و در قرعه‌کشی نیست.';
/** The lottery winner gets this much when they bought no non-mobile goods (25% of nothing). */
export const YALDA_MINIMUM_CREDIT = 3_000_000;
/** However much the lottery winner bought, their credit stops here. */
export const YALDA_MAXIMUM_CREDIT = 25_000_000;
export const YALDA_CREDIT_RULE = 'اعتبار برندهٔ قرعه‌کشی تا پایان ۳۰ دی برای خرید کالای غیرموبایلی از تماس مارکت قابل استفاده است.';
export const YALDA_REWARD_EXPIRES_AT = '2027-01-20T20:30:00.000Z';
const OLD_LOTTERY_RULE = 'بقیهٔ شرکت‌کنندگان در قرعه‌کشی هستند و هر امتیاز یک شانس است.';
const OLD_YALDA_LOTTERY_RULES = [
  'همهٔ حساب‌های مشتری که تا پایان کمپین ثبت شده‌اند در قرعه‌کشی شانس برابر دارند. اگر برنده خرید غیرموبایلی واجد شرایط نداشته باشد، مبلغ اعتبار او صفر است.',
  'هر امتیاز یک شانس در قرعه‌کشی است. مشتریانی که تا پایان کمپین حساب فعال داشته باشند، حتی بدون امتیاز، یک شانس دارند.',
  OLD_LOTTERY_RULE,
  POINTS_LOTTERY_RULE,
];
const OLD_YALDA_CREDIT_RULES = [
  'اعتبار قرعه‌کشی فقط برای سبدهای غیرموبایلی و تا پایان ۳۰ دی قابل استفاده است.',
  'شارژ ۲۵٪ و جایزهٔ قرعه‌کشی بعد از پایان جشنواره به کیف پول تماس پی اضافه می‌شود و تا پایان ۳۰ دی برای خرید کالای غیرموبایلی از تماس مارکت قابل استفاده است.',
];

export const pointsCampaignWinnerSchema = z.object({
  userId: z.number().int(),
  name: z.string(),
  phone: z.string(),
  points: z.number().int(),
  kind: z.enum(['first', 'lottery']),
  creditAmount: z.number().int().nonnegative().optional(),
});
export type PointsCampaignWinner = z.infer<typeof pointsCampaignWinnerSchema>;

export const pointsCampaignDrawSchema = z.object({
  drawnAt: z.string(),
  /** Customers and their total points at the moment of the draw. */
  entrants: z.number().int(),
  totalPoints: z.number().int(),
  lotteryMode: z.enum(['all-customers', 'weighted-active-customers', 'weighted-campaign-entrants']).optional(),
  /** The drawn chance, 1 to totalTickets. */
  ticket: z.number().int().positive().optional(),
  totalTickets: z.number().int().positive().optional(),
  /** The public page keeps the winners back until then, so it cannot spoil the live reveal. */
  publishAt: z.string().optional(),
  /** Retained for archived draws that awarded wallet credit to all buyers. */
  cashback: z.object({ customers: z.number().int().nonnegative(), total: z.number().int().nonnegative() }).optional(),
  winners: z.array(pointsCampaignWinnerSchema),
});
export type PointsCampaignDraw = z.infer<typeof pointsCampaignDrawSchema>;

export const pointsCampaignConfigSchema = z.object({
  version: z.literal(1),
  enabled: z.boolean(),
  theme: z.literal('yalda-1405').optional(),
  title: z.string().trim().min(1, 'عنوان کمپین را بنویسید.').max(80),
  subtitle: z.string().trim().max(240),
  /** ISO instants; points count for orders placed between them. */
  startsAt: z.string().datetime().nullable(),
  endsAt: z.string().datetime().nullable(),
  leaderboardSize: z.number().int().min(3).max(50),
  firstPrize: z.string().trim().max(200),
  lotteryPrize: z.string().trim().max(200),
  lotteryWinners: z.number().int().min(0).max(50),
  rules: z.string().trim().max(3000),
  draw: pointsCampaignDrawSchema.nullable(),
}).refine((config) => !config.startsAt || !config.endsAt || config.endsAt > config.startsAt, {
  message: 'پایان کمپین باید بعد از شروع آن باشد.',
  path: ['endsAt'],
}).refine((config) => config.theme !== 'yalda-1405' || config.lotteryWinners === 1, {
  message: 'قرعه‌کشی یلدا دقیقاً یک برنده دارد.',
  path: ['lotteryWinners'],
});
export type PointsCampaignConfig = z.infer<typeof pointsCampaignConfigSchema>;

export const DEFAULT_POINTS_CAMPAIGN_CONFIG: PointsCampaignConfig = {
  version: 1,
  enabled: false,
  title: 'کمپین یلدای تماس مارکت',
  subtitle: 'با هر خرید امتیاز بگیرید؛ نفر اول جایزهٔ ویژه می‌گیرد و همه در قرعه‌کشی شرکت می‌کنند.',
  startsAt: null,
  endsAt: null,
  leaderboardSize: 10,
  firstPrize: '',
  lotteryPrize: '',
  lotteryWinners: 3,
  rules: [
    'هر کالای کمپین امتیاز مشخصی دارد که روی کارت کالا نوشته شده است.',
    'امتیاز سفارش وقتی حساب می‌شود که سفارش پرداخت یا تحویل شود؛ سفارش لغوشده امتیاز ندارد.',
    'نفر اول جدول در پایان کمپین بدون قرعه‌کشی جایزه می‌گیرد.',
    POINTS_LOTTERY_RULE,
  ].join('\n'),
  draw: null,
};

export function parsePointsCampaignConfig(raw: string | null | undefined): PointsCampaignConfig {
  if (!raw) return DEFAULT_POINTS_CAMPAIGN_CONFIG;
  try {
    const parsed = pointsCampaignConfigSchema.safeParse(JSON.parse(raw));
    if (!parsed.success) return DEFAULT_POINTS_CAMPAIGN_CONFIG;
    const config = parsed.data;
    if (config.draw) return config;
    if (config.theme !== 'yalda-1405') return { ...config, rules: config.rules.replace(OLD_LOTTERY_RULE, POINTS_LOTTERY_RULE) };
    return {
      ...config,
      lotteryPrize: YALDA_LOTTERY_PRIZE,
      rules: config.rules.split('\n').map((line) => OLD_YALDA_LOTTERY_RULES.includes(line.trim()) ? YALDA_LOTTERY_RULE
        : OLD_YALDA_CREDIT_RULES.includes(line.trim()) ? YALDA_CREDIT_RULE : line).join('\n'),
    };
  } catch {
    return DEFAULT_POINTS_CAMPAIGN_CONFIG;
  }
}

export type PointsCampaignPhase = 'off' | 'unscheduled' | 'upcoming' | 'running' | 'ended';

export function pointsCampaignPhase(config: Pick<PointsCampaignConfig, 'enabled' | 'startsAt' | 'endsAt'>, now: Date = new Date()): PointsCampaignPhase {
  if (!config.enabled) return 'off';
  if (!config.startsAt || !config.endsAt) return 'unscheduled';
  const time = now.getTime();
  if (time < Date.parse(config.startsAt)) return 'upcoming';
  if (time < Date.parse(config.endsAt)) return 'running';
  return 'ended';
}

/** Orders placed now earn points (the snapshot is taken at checkout). */
export function pointsCampaignAcceptsOrders(config: PointsCampaignConfig, now: Date = new Date()): boolean {
  return pointsCampaignPhase(config, now) === 'running';
}

/** The order discount is allocated across mobile and non-mobile goods in proportion to line value. */
export function yaldaQualifyingSpend(eligibleSubtotal: number, subtotal: number, discount: number): number {
  if (subtotal <= 0 || eligibleSubtotal <= 0) return 0;
  return Number(BigInt(eligibleSubtotal) * BigInt(Math.max(0, subtotal - discount)) / BigInt(subtotal));
}

/** The draw winner receives a quarter of their net non-mobile spend up to a ceiling, or a fixed credit when that is nothing. */
export function yaldaLotteryCredit(spend: number): number {
  return Math.min(YALDA_MAXIMUM_CREDIT, spend > 0 ? Math.floor(spend / 4) : 0) || YALDA_MINIMUM_CREDIT;
}

/** «۰۹۱۲***۴۵۶۷»: enough to recognise yourself, not enough to call someone. */
export function maskPhone(phone: string): string {
  const digits = phone.replace(/\D/g, '');
  if (digits.length < 8) return '***';
  return `${digits.slice(0, 4)}***${digits.slice(-4)}`;
}

/** First name only, for the public board. */
export function publicFirstName(name: string | null | undefined): string {
  const first = String(name ?? '').trim().split(/\s+/)[0] ?? '';
  return first.slice(0, 24) || 'همکار';
}

export interface PointsLeaderboardEntry {
  rank: number;
  name: string;
  phone: string;
  points: number;
}

/** The public view of the campaign; null from the API when it is off. */
export interface PointsCampaignShowcase {
  title: string;
  subtitle: string;
  phase: Exclude<PointsCampaignPhase, 'off'>;
  theme?: PointsCampaignConfig['theme'];
  startsAt: string | null;
  endsAt: string | null;
  serverTime: string;
  firstPrize: string;
  lotteryPrize: string;
  lotteryWinners: number;
  lotteryMode?: 'all-customers' | 'weighted' | 'weighted-active-customers' | 'weighted-campaign-entrants';
  rules: string[];
  participants: number;
  leaderboard: PointsLeaderboardEntry[];
  /** The signed-in customer's own standing. */
  me: { rank: number | null; points: number } | null;
  /** Published once the admin has drawn the winners. */
  winners: Array<{ name: string; phone: string; points: number; kind: 'first' | 'lottery' }> | null;
}

/** Equal chances without replacement. The server supplies a cryptographic index. */
export function drawUniform<T>(entrants: readonly T[], count: number, randomIndex: (size: number) => number): T[] {
  const pool = [...entrants];
  const limit = Math.min(count, pool.length);
  for (let index = 0; index < limit; index++) {
    const chosen = index + randomIndex(pool.length - index);
    [pool[index], pool[chosen]] = [pool[chosen]!, pool[index]!];
  }
  return pool.slice(0, limit);
}

/** Consecutive chances per entrant, starting at 1: one per point, and one for an entrant without points. */
export function yaldaTicketRanges<T extends { points: number }>(entrants: readonly T[]): Array<T & { from: number; to: number }> {
  let last = 0;
  return entrants.map((entrant) => {
    const from = last + 1;
    last += Math.max(1, entrant.points);
    return { ...entrant, from, to: last };
  });
}

/** Whose chance a ticket number is. */
export function ticketOwner<T extends { from: number; to: number }>(ranges: readonly T[], ticket: number): T | undefined {
  return ranges.find((range) => ticket >= range.from && ticket <= range.to);
}

/** The live-draw page's data: public names and masked phones only, because the screen is on air. */
export interface LiveDrawEntrant {
  name: string;
  phone: string;
  /** 0 for someone who only signed up during the campaign. */
  points: number;
  from: number;
  to: number;
}

export interface LiveDrawView {
  title: string;
  phase: PointsCampaignPhase;
  firstPrize: string;
  rule: string;
  first: { name: string; phone: string; points: number } | null;
  entrants: LiveDrawEntrant[];
  totalTickets: number;
  /** Identifies this exact list; the draw is refused if the list has changed since it was shown. */
  fingerprint: string;
  result: { drawnAt: string; ticket: number | null; totalTickets: number | null; name: string; phone: string; points: number; creditAmount: number } | null;
}
