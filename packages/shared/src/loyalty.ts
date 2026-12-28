import { z } from 'zod';
import { hasRealDiscount } from './money.js';
import type { PaymentAudience, PaymentPlanExtension } from './payment-terms.js';
import type { Warehouse } from './schemas.js';
import { hasWarehousePriceDifference, warehouseUnitPrice } from './warehouse-pricing.js';

/**
 * The customer club (باشگاه مشتریان). A customer's level comes from what they
 * bought in the club's window, in two groups (phones and everything else);
 * a level needs both thresholds at once. Levels bring prices, longer
 * settlement and free shipping without any code. Stored as JSON in the
 * `loyalty_club` setting; every rule here is editable in the admin panel.
 */
export const LOYALTY_CLUB_SETTING_KEY = 'loyalty_club';
export const LOYALTY_CLUB_PATH = '/club';

/** Highest first: the first level whose thresholds are met wins. */
export const LOYALTY_TIER_IDS = ['vip', 'gold', 'silver', 'bronze'] as const;
export type LoyaltyTierId = (typeof LOYALTY_TIER_IDS)[number];
export type LoyaltyLevel = LoyaltyTierId | 'regular';
export type LoyaltyGroup = PaymentAudience;

export const LOYALTY_LEVEL_LABELS: Record<LoyaltyLevel, string> = {
  vip: 'VIP', gold: 'طلایی', silver: 'نقره‌ای', bronze: 'برنزی', regular: 'عادی',
};
export const LOYALTY_GROUP_LABELS: Record<LoyaltyGroup, string> = {
  mobile: 'موبایل', accessory: 'کالاهای غیرموبایلی',
};

const amount = z.number().int().min(0).max(1_000_000_000_000);
const percent = z.number().min(0).max(50);
const isoDateTime = z.string().datetime({ offset: true });
const smsText = z.string().trim().min(1).max(500);

export const loyaltyTierSchema = z.object({
  mobileThreshold: amount,
  accessoryThreshold: amount,
  /** Extra days on day-based phone settlement, at the same fee. */
  mobileExtraDays: z.number().int().min(0).max(60),
  mobileDiscountPercent: percent,
  /** How long the phone discount lasts; 0: as long as the level's benefits do. */
  mobileDiscountDays: z.number().int().min(0).max(366),
  accessoryDiscountPercent: percent,
  /** Extra months on monthly cheques. */
  accessoryExtraMonths: z.number().int().min(0).max(12),
  /** Extra weeks on weekly dues. */
  accessoryExtraWeeks: z.number().int().min(0).max(52),
  /** Extra days on non-phone products that settle by days. */
  accessoryExtraDays: z.number().int().min(0).max(366),
  freeShipping: z.enum(['none', 'all', 'over']),
  /** With «over»: orders above this amount (toman) ship free. */
  freeShippingMinimum: amount,
}).strict();
export type LoyaltyTier = z.infer<typeof loyaltyTierSchema>;

export const LOYALTY_SMS_KINDS = ['start', 'upgrade', 'near', 'oneGroup', 'ending'] as const;
export type LoyaltySmsKind = (typeof LOYALTY_SMS_KINDS)[number];
export const LOYALTY_SMS_LABELS: Record<LoyaltySmsKind, string> = {
  start: 'شروع باشگاه', upgrade: 'ارتقای سطح', near: 'نزدیک شدن به سطح بعدی',
  oneGroup: 'تکمیل یکی از دو گروه', ending: 'نزدیک شدن به پایان بازه',
};

const smsMessageSchema = z.object({ enabled: z.boolean(), body: smsText }).strict();

export const loyaltyConfigSchema = z.object({
  version: z.literal(1),
  /** Off: no level is worked out and no benefit applies. The public page stays up. */
  enabled: z.boolean(),
  /** Purchases placed from startsAt until endsAt count. */
  startsAt: isoDateTime,
  endsAt: isoDateTime,
  /** Benefits stop here; null: until the club is switched off. */
  benefitsEndAt: isoDateTime.nullable(),
  /** true: exactly the threshold is enough; false: strictly more («بیش از»). */
  thresholdInclusive: z.boolean(),
  /** Which orders count. Cancelled ones never do. */
  orderBasis: z.enum(['confirmed', 'paid_or_delivered', 'paid']),
  /** Also count invoices of the in-store software matched to the account. */
  includeSepidar: z.boolean(),
  activation: z.enum(['immediate', 'after_period']),
  /**
   * How the club price meets other discounts. best: the larger one alone, and
   * no discount code on top; best_with_code: the larger one, codes still work;
   * all: everything adds up.
   */
  stacking: z.enum(['best', 'best_with_code', 'all']),
  /** both: the club price also on credit plans; cash: only when paid in cash. */
  discountOnCredit: z.enum(['both', 'cash']),
  /** shift: every due date moves later; extra_cheque: the same amount over more cheques. */
  accessoryExtraMode: z.enum(['shift', 'extra_cheque']),
  /** entry: from the day the customer reached the level; shared: one date for everyone. */
  mobileDiscountStart: z.enum(['entry', 'shared']),
  mobileDiscountStartsAt: isoDateTime.nullable(),
  /** What a cancelled or returned purchase does to a level already reached. */
  downgrade: z.enum(['immediate', 'keep']),
  tiers: z.object({ vip: loyaltyTierSchema, gold: loyaltyTierSchema, silver: loyaltyTierSchema, bronze: loyaltyTierSchema }).strict(),
  sms: z.object({
    enabled: z.boolean(),
    /** Tehran hours when sending is allowed: from startHour up to but not including endHour. */
    startHour: z.number().int().min(0).max(23),
    endHour: z.number().int().min(1).max(24),
    /** «نزدیک»: both groups are at least this far to the next level. */
    nearPercent: z.number().int().min(50).max(99),
    /** The ending reminder goes out this many days before endsAt. */
    endingDays: z.number().int().min(1).max(30),
    messages: z.object({
      start: smsMessageSchema, upgrade: smsMessageSchema, near: smsMessageSchema,
      oneGroup: smsMessageSchema, ending: smsMessageSchema,
    }).strict(),
  }).strict().refine((sms) => sms.startHour < sms.endHour, { message: 'ساعت شروع پیامک باید پیش از ساعت پایان باشد.', path: ['endHour'] }),
  /** Foreseen for later; nothing reads it yet. */
  subscription: z.object({ enabled: z.literal(false) }).strict(),
}).strict().superRefine((config, ctx) => {
  if (Date.parse(config.endsAt) <= Date.parse(config.startsAt)) {
    ctx.addIssue({ code: 'custom', path: ['endsAt'], message: 'پایان بازهٔ خرید باید بعد از شروع آن باشد.' });
  }
  if (config.benefitsEndAt && Date.parse(config.benefitsEndAt) <= Date.parse(config.startsAt)) {
    ctx.addIssue({ code: 'custom', path: ['benefitsEndAt'], message: 'پایان اعتبار مزایا باید بعد از شروع بازه باشد.' });
  }
  if (config.mobileDiscountStart === 'shared' && !config.mobileDiscountStartsAt) {
    ctx.addIssue({ code: 'custom', path: ['mobileDiscountStartsAt'], message: 'تاریخ شروع مشترک تخفیف موبایل را وارد کنید.' });
  }
  LOYALTY_TIER_IDS.slice(1).forEach((id, index) => {
    const higher = config.tiers[LOYALTY_TIER_IDS[index]!];
    const tier = config.tiers[id];
    if (tier.mobileThreshold > higher.mobileThreshold || tier.accessoryThreshold > higher.accessoryThreshold) {
      ctx.addIssue({ code: 'custom', path: ['tiers', id], message: `حد نصاب سطح ${LOYALTY_LEVEL_LABELS[id]} نباید از سطح بالاتر بیشتر باشد.` });
    }
  });
});
export type LoyaltyConfig = z.infer<typeof loyaltyConfigSchema>;

const MILLION = 1_000_000;
const BILLION = 1_000_000_000;

export const DEFAULT_LOYALTY_CONFIG: LoyaltyConfig = {
  version: 1,
  enabled: false,
  // ۱ دی ۱۴۰۵ ساعت ۰۰:۰۰ تا پایان ۲۵ بهمن ۱۴۰۵ به وقت تهران.
  startsAt: '2026-12-21T20:30:00.000Z',
  endsAt: '2027-02-14T20:30:00.000Z',
  // پایان اسفند ۱۴۰۵.
  benefitsEndAt: '2027-03-20T20:30:00.000Z',
  thresholdInclusive: false,
  orderBasis: 'confirmed',
  includeSepidar: false,
  activation: 'immediate',
  stacking: 'best',
  discountOnCredit: 'both',
  accessoryExtraMode: 'shift',
  mobileDiscountStart: 'entry',
  mobileDiscountStartsAt: null,
  downgrade: 'immediate',
  tiers: {
    vip: {
      mobileThreshold: 5 * BILLION, accessoryThreshold: BILLION,
      mobileExtraDays: 3, mobileDiscountPercent: 0.5, mobileDiscountDays: 30,
      accessoryDiscountPercent: 3, accessoryExtraMonths: 2, accessoryExtraWeeks: 4, accessoryExtraDays: 30,
      freeShipping: 'all', freeShippingMinimum: 0,
    },
    gold: {
      mobileThreshold: 3 * BILLION, accessoryThreshold: 700 * MILLION,
      mobileExtraDays: 2, mobileDiscountPercent: 0, mobileDiscountDays: 0,
      accessoryDiscountPercent: 2, accessoryExtraMonths: 1, accessoryExtraWeeks: 4, accessoryExtraDays: 30,
      freeShipping: 'all', freeShippingMinimum: 0,
    },
    silver: {
      mobileThreshold: 2 * BILLION, accessoryThreshold: 500 * MILLION,
      mobileExtraDays: 1, mobileDiscountPercent: 0, mobileDiscountDays: 0,
      accessoryDiscountPercent: 0, accessoryExtraMonths: 1, accessoryExtraWeeks: 4, accessoryExtraDays: 30,
      freeShipping: 'all', freeShippingMinimum: 0,
    },
    bronze: {
      mobileThreshold: BILLION, accessoryThreshold: 300 * MILLION,
      mobileExtraDays: 0, mobileDiscountPercent: 0, mobileDiscountDays: 0,
      accessoryDiscountPercent: 0, accessoryExtraMonths: 1, accessoryExtraWeeks: 4, accessoryExtraDays: 30,
      freeShipping: 'over', freeShippingMinimum: 10 * MILLION,
    },
  },
  sms: {
    enabled: false,
    startHour: 9,
    endHour: 21,
    nearPercent: 80,
    endingDays: 5,
    messages: {
      // These two go to many customers at once, so each needs its own switch.
      start: { enabled: false, body: '🎉 باشگاه مشتریان تماس مارکت آغاز شد! با خرید موبایل و لوازم جانبی، سطح خودت رو ارتقا بده و از مزایای ویژه تسویه، تخفیف و ارسال بهره‌مند شو. وضعیتت رو ببین: TamasMarket.com' },
      upgrade: { enabled: true, body: '🎉 تبریک! شما به سطح {نام_سطح} باشگاه مشتریان تماس مارکت رسیدید. از این پس می‌تونید از مزایای اختصاصی این سطح استفاده کنید. مشاهده مزایا: TamasMarket.com' },
      near: { enabled: true, body: '🔥 فقط یک قدم تا سطح {سطح_بعدی}! برای تکمیل شرایط، {مانده_موبایل} خرید موبایل و {مانده_غیرموبایل} خرید کالای غیرموبایلی نیاز دارید. وضعیت شما: TamasMarket.com' },
      oneGroup: { enabled: true, body: '⭐ خرید {گروه_کالا} شما به حد نصاب سطح {سطح_هدف} رسیده؛ فقط باید حد نصاب گروه کالایی دیگر را هم تکمیل کنید. مشاهده وضعیت: TamasMarket.com' },
      ending: { enabled: false, body: '⏳ فرصت ارتقای سطح باشگاه مشتریان تماس مارکت تا ۲۵ بهمن ادامه دارد. وضعیت خرید و مزایای خود را در پنل ببینید: TamasMarket.com' },
    },
  },
  subscription: { enabled: false },
};

/** A broken or partial value falls back to the defaults, which are switched off: never to free benefits. */
export function parseLoyaltyConfig(raw: string | null | undefined): LoyaltyConfig {
  if (!raw) return structuredClone(DEFAULT_LOYALTY_CONFIG);
  try {
    const value = JSON.parse(raw) as Partial<LoyaltyConfig>;
    const parsed = loyaltyConfigSchema.safeParse({ ...DEFAULT_LOYALTY_CONFIG, ...value });
    if (parsed.success) return parsed.data;
  } catch { /* fall through */ }
  return structuredClone(DEFAULT_LOYALTY_CONFIG);
}

/** Members, history and SMS records belong to one season, named by the Persian year it starts in. */
export function loyaltySeasonKey(config: Pick<LoyaltyConfig, 'startsAt'>): string {
  const parts = new Intl.DateTimeFormat('en-US-u-ca-persian', { timeZone: 'Asia/Tehran', year: 'numeric' })
    .formatToParts(new Date(config.startsAt));
  return parts.find((part) => part.type === 'year')?.value ?? 'season';
}

export type LoyaltyPhase = 'off' | 'upcoming' | 'running' | 'benefits' | 'ended';
/** running: purchases count; benefits: the window closed but levels still pay out. */
export function loyaltyPhase(config: LoyaltyConfig, now: Date = new Date()): LoyaltyPhase {
  if (!config.enabled) return 'off';
  const time = now.getTime();
  if (time < Date.parse(config.startsAt)) return 'upcoming';
  if (config.benefitsEndAt && time >= Date.parse(config.benefitsEndAt)) return 'ended';
  return time < Date.parse(config.endsAt) ? 'running' : 'benefits';
}

/* --- Level --- */

export interface LoyaltySpend { mobile: number; accessory: number }

const reaches = (spent: number, target: number, inclusive: boolean) => inclusive ? spent >= target : spent > target;

/** The highest level whose two thresholds are both met. */
export function loyaltyLevelFor(spend: LoyaltySpend, config: Pick<LoyaltyConfig, 'tiers' | 'thresholdInclusive'>): LoyaltyLevel {
  return LOYALTY_TIER_IDS.find((id) => {
    const tier = config.tiers[id];
    return reaches(spend.mobile, tier.mobileThreshold, config.thresholdInclusive)
      && reaches(spend.accessory, tier.accessoryThreshold, config.thresholdInclusive);
  }) ?? 'regular';
}

/** 0 for regular up to 4 for VIP. */
export const loyaltyRank = (level: LoyaltyLevel): number => level === 'regular' ? 0 : LOYALTY_TIER_IDS.length - LOYALTY_TIER_IDS.indexOf(level);

export function nextLoyaltyTier(level: LoyaltyLevel): LoyaltyTierId | null {
  if (level === 'regular') return LOYALTY_TIER_IDS.at(-1)!;
  return LOYALTY_TIER_IDS[LOYALTY_TIER_IDS.indexOf(level) - 1] ?? null;
}

export interface LoyaltyGroupProgress {
  spent: number;
  target: number;
  /** 0–100, rounded down so 100 means the group is complete. */
  percent: number;
  remaining: number;
  done: boolean;
}
export interface LoyaltyProgress { next: LoyaltyTierId; mobile: LoyaltyGroupProgress; accessory: LoyaltyGroupProgress }

function groupProgress(spent: number, target: number, inclusive: boolean): LoyaltyGroupProgress {
  const done = reaches(spent, target, inclusive);
  const ratio = target > 0 ? Math.floor(Math.max(0, spent) * 100 / target) : 100;
  return {
    spent, target, done,
    percent: done ? 100 : Math.min(99, ratio),
    remaining: done ? 0 : Math.max(1, target - spent),
  };
}

/** Where the customer stands towards the level above theirs; null at the top. */
export function loyaltyProgress(spend: LoyaltySpend, level: LoyaltyLevel, config: Pick<LoyaltyConfig, 'tiers' | 'thresholdInclusive'>): LoyaltyProgress | null {
  const next = nextLoyaltyTier(level);
  if (!next) return null;
  const tier = config.tiers[next];
  return {
    next,
    mobile: groupProgress(spend.mobile, tier.mobileThreshold, config.thresholdInclusive),
    accessory: groupProgress(spend.accessory, tier.accessoryThreshold, config.thresholdInclusive),
  };
}

export const isNearLoyaltyTier = (progress: LoyaltyProgress | null, nearPercent: number): boolean =>
  Boolean(progress && progress.mobile.percent >= nearPercent && progress.accessory.percent >= nearPercent);

/* --- Benefits --- */

export interface LoyaltyMemberState {
  level: LoyaltyLevel;
  /** The customer's own phone-discount month, once it has started. */
  mobileDiscountStartsAt: string | null;
  mobileDiscountEndsAt: string | null;
}

/** What applies to a customer at one moment. */
export interface LoyaltyBenefits {
  tier: LoyaltyTierId;
  label: string;
  mobileDiscountPercent: number;
  mobileDiscountEndsAt: string | null;
  accessoryDiscountPercent: number;
  mobileExtraDays: number;
  accessoryExtraMonths: number;
  accessoryExtraWeeks: number;
  accessoryExtraDays: number;
  accessoryExtraMode: LoyaltyConfig['accessoryExtraMode'];
  freeShipping: LoyaltyTier['freeShipping'];
  freeShippingMinimum: number;
  stacking: LoyaltyConfig['stacking'];
  discountOnCredit: LoyaltyConfig['discountOnCredit'];
  endsAt: string | null;
}

const DAY_MS = 86_400_000;

/** When a level reached at `reachedAt` gets its limited phone discount; null when it has none. */
export function loyaltyMobileDiscountWindow(tier: LoyaltyTierId, reachedAt: Date, config: LoyaltyConfig): { startsAt: Date; endsAt: Date } | null {
  const { mobileDiscountPercent, mobileDiscountDays } = config.tiers[tier];
  if (mobileDiscountPercent <= 0 || mobileDiscountDays <= 0) return null;
  const opensAt = config.activation === 'after_period' ? Date.parse(config.endsAt) : 0;
  const start = config.mobileDiscountStart === 'shared' && config.mobileDiscountStartsAt
    ? Date.parse(config.mobileDiscountStartsAt)
    : Math.max(reachedAt.getTime(), opensAt);
  return { startsAt: new Date(start), endsAt: new Date(start + mobileDiscountDays * DAY_MS) };
}

export function loyaltyBenefits(member: LoyaltyMemberState, config: LoyaltyConfig, now: Date = new Date()): LoyaltyBenefits | null {
  const phase = loyaltyPhase(config, now);
  if (member.level === 'regular' || (phase !== 'running' && phase !== 'benefits')) return null;
  if (phase === 'running' && config.activation === 'after_period') return null;
  const tier = config.tiers[member.level];
  const window = config.mobileDiscountStart === 'shared'
    ? loyaltyMobileDiscountWindow(member.level, now, config)
    : member.mobileDiscountStartsAt && member.mobileDiscountEndsAt
      ? { startsAt: new Date(member.mobileDiscountStartsAt), endsAt: new Date(member.mobileDiscountEndsAt) }
      : null;
  const mobileOn = tier.mobileDiscountPercent > 0
    && (tier.mobileDiscountDays === 0 || Boolean(window && now >= window.startsAt && now < window.endsAt));
  return {
    tier: member.level,
    label: LOYALTY_LEVEL_LABELS[member.level],
    mobileDiscountPercent: mobileOn ? tier.mobileDiscountPercent : 0,
    mobileDiscountEndsAt: mobileOn && tier.mobileDiscountDays > 0 ? window!.endsAt.toISOString() : null,
    accessoryDiscountPercent: tier.accessoryDiscountPercent,
    mobileExtraDays: tier.mobileExtraDays,
    accessoryExtraMonths: tier.accessoryExtraMonths,
    accessoryExtraWeeks: tier.accessoryExtraWeeks,
    accessoryExtraDays: tier.accessoryExtraDays,
    accessoryExtraMode: config.accessoryExtraMode,
    freeShipping: tier.freeShipping,
    freeShippingMinimum: tier.freeShippingMinimum,
    stacking: config.stacking,
    discountOnCredit: config.discountOnCredit,
    endsAt: config.benefitsEndAt,
  };
}

/** «بالای ۱۰ میلیون»: strictly more than the minimum. */
export function loyaltyFreeShipping(benefits: Pick<LoyaltyBenefits, 'freeShipping' | 'freeShippingMinimum'> | null | undefined, goodsAmount: number): boolean {
  if (!benefits || goodsAmount <= 0) return false;
  return benefits.freeShipping === 'all' || (benefits.freeShipping === 'over' && goodsAmount > benefits.freeShippingMinimum);
}

/** Extra settlement time for an invoice of one group; null when the level adds none. */
export function loyaltyPlanExtension(benefits: LoyaltyBenefits | null | undefined, audience: PaymentAudience | 'mixed' | null): PaymentPlanExtension | null {
  if (!benefits || (audience !== 'mobile' && audience !== 'accessory')) return null;
  const extension: PaymentPlanExtension = audience === 'mobile'
    ? { tier: benefits.tier, label: benefits.label, months: 0, weeks: 0, days: benefits.mobileExtraDays, mode: 'shift' }
    : {
      tier: benefits.tier, label: benefits.label, months: benefits.accessoryExtraMonths,
      weeks: benefits.accessoryExtraWeeks, days: benefits.accessoryExtraDays, mode: benefits.accessoryExtraMode,
    };
  return extension.months || extension.weeks || extension.days ? extension : null;
}

/* --- Price --- */

export interface LoyaltyPricing {
  percent: number;
  stacking: LoyaltyConfig['stacking'];
  discountOnCredit: LoyaltyConfig['discountOnCredit'];
}

export function loyaltyPricing(benefits: LoyaltyBenefits | null | undefined, group: LoyaltyGroup | null | undefined): LoyaltyPricing | null {
  if (!benefits || !group) return null;
  const value = group === 'mobile' ? benefits.mobileDiscountPercent : benefits.accessoryDiscountPercent;
  return value > 0 ? { percent: value, stacking: benefits.stacking, discountOnCredit: benefits.discountOnCredit } : null;
}

/** A price less a percentage, in whole hundreds of toman and never above what the percentage gives. */
export function loyaltyDiscounted(price: number, percentOff: number): number {
  if (price <= 0 || percentOff <= 0) return price;
  // Percentages have at most a few decimals; scaling keeps 0.5% of a phone price exact.
  const exact = Math.floor(price * Math.round((100 - percentOff) * 1000) / 100_000);
  return exact >= 100_000 ? Math.floor(exact / 100) * 100 : Math.max(1, exact);
}

export interface LoyaltyUnitPrice {
  price: number;
  /** What credit plans charge when it is more than the cash price, else null. */
  originalPrice: number | null;
  /** What the club takes off one unit, compared with the same purchase without it. */
  cashSaving: number;
  creditSaving: number;
}

/**
 * One unit's club price. `price` is today's cash price (after the product's
 * own discount or the daily sale), `originalPrice` what credit plans charge,
 * and `regular` the price those discounts were taken from.
 */
export function loyaltyUnitPrice(
  unit: { price: number; originalPrice: number | null; regular: number },
  pricing: LoyaltyPricing | null | undefined,
): LoyaltyUnitPrice {
  const credit = unit.originalPrice != null && unit.originalPrice > unit.price ? unit.originalPrice : unit.price;
  if (!pricing || pricing.percent <= 0 || unit.price <= 0) {
    return { price: unit.price, originalPrice: unit.originalPrice, cashSaving: 0, creditSaving: 0 };
  }
  const club = (current: number) => pricing.stacking === 'all'
    ? loyaltyDiscounted(current, pricing.percent)
    : Math.min(current, loyaltyDiscounted(Math.max(unit.regular, unit.price), pricing.percent));
  const cashPrice = club(unit.price);
  const creditPrice = pricing.discountOnCredit === 'both' ? club(credit) : credit;
  return {
    price: cashPrice,
    originalPrice: creditPrice > cashPrice ? creditPrice : null,
    cashSaving: unit.price - cashPrice,
    creditSaving: credit - creditPrice,
  };
}

/** The price a product's own discount or sale is measured from; an implausible old price is ignored. */
export function loyaltyRegularPrice(product: { price: number; oldPrice?: number | null }): number {
  return hasRealDiscount(product.price, product.oldPrice) ? product.oldPrice! : product.price;
}

/** The regular price in one warehouse, kept above the warehouse's current price when it was above in general. */
export function loyaltyWarehouseRegular(
  regular: number, price: number, stock: { kermanStock: number; tehranStock: number }, warehouse: Warehouse | undefined,
): number {
  const warehousePrice = warehouseUnitPrice(price, stock, warehouse);
  const warehouseRegular = warehouseUnitPrice(regular, stock, warehouse);
  return warehouseRegular <= warehousePrice && regular > price ? warehousePrice + (regular - price) : warehouseRegular;
}

/** The club price shown on a product, as the API adds it for a signed-in member. */
export interface LoyaltyProductPrice {
  tier: LoyaltyTierId;
  label: string;
  percent: number;
  /** The member's Kerman price when the two warehouses differ; `price` is the other one. */
  kermanPrice: number | null;
  /** What the same product costs without the club. */
  regularPrice: number;
  saving: number;
}

type PricedProduct = { price: number; oldPrice: number | null; discount: number; kermanStock: number; tehranStock: number; club?: LoyaltyProductPrice };

/** A copy of the product at the member's price; the product itself when the club changes nothing. */
export function withLoyaltyPrice<T extends PricedProduct>(product: T, benefits: LoyaltyBenefits | null | undefined, group: LoyaltyGroup | null | undefined): T {
  const pricing = loyaltyPricing(benefits, group);
  if (!pricing || !benefits || product.price <= 0) return product;
  const regular = loyaltyRegularPrice(product);
  const unit = loyaltyUnitPrice({ price: product.price, originalPrice: null, regular }, pricing);
  const split = hasWarehousePriceDifference(product);
  const kerman = split ? loyaltyUnitPrice({
    price: warehouseUnitPrice(product.price, product, 'kerman'),
    originalPrice: null,
    regular: loyaltyWarehouseRegular(regular, product.price, product, 'kerman'),
  }, pricing) : null;
  if (unit.cashSaving <= 0 && (kerman?.cashSaving ?? 0) <= 0) return product;
  return {
    ...product,
    price: unit.price,
    oldPrice: regular,
    // Rounded down: a half-percent club price must not read as «۱٪ تخفیف».
    discount: Math.floor((regular - unit.price) * 100 / regular),
    club: {
      tier: benefits.tier, label: benefits.label, percent: pricing.percent,
      kermanPrice: kerman?.price ?? null, regularPrice: product.price, saving: unit.cashSaving,
    },
  };
}

/** What an order keeps of the club: later edits use it, not the customer's level at that time. */
export interface LoyaltyOrderSnapshot {
  benefits: LoyaltyBenefits;
  /** Per «product::warehouse» line, what the club price took off one unit. */
  savings: Record<string, number>;
  /** What the club price took off this order's lines on the chosen payment method. */
  discountAmount: number;
  extension: PaymentPlanExtension | null;
  freeShipping: boolean;
}
/** The part of it customers and staff see. */
export interface LoyaltyOrderDTO { tier: LoyaltyTierId; label: string; discountAmount: number; extension: string | null; freeShipping: boolean }

/* --- Words --- */

const fa = (value: number) => value.toLocaleString('fa-IR', { maximumFractionDigits: 3 });
const count = (value: number) => value === 1 ? 'یک' : fa(value);

/** «۵ میلیارد تومان», «۷۰۰ میلیون تومان»; the full number when it is not a round one. */
export function formatLoyaltyAmount(value: number): string {
  if (value >= BILLION && value % MILLION === 0) return `${fa(value / BILLION)} میلیارد تومان`;
  if (value >= MILLION && value % 100_000 === 0) return `${fa(value / MILLION)} میلیون تومان`;
  return `${fa(value)} تومان`;
}

export function describeExtension(extension: Pick<PaymentPlanExtension, 'months' | 'weeks' | 'days'>): string {
  return extension.months ? `${count(extension.months)} ماه` : extension.weeks ? `${count(extension.weeks)} هفته` : `${count(extension.days)} روز`;
}

export function loyaltyConditionLines(tier: LoyaltyTier, inclusive = false): string[] {
  const prefix = inclusive ? 'حداقل' : 'بیش از';
  return [
    `${prefix} ${formatLoyaltyAmount(tier.mobileThreshold)} خرید موبایل`,
    `${prefix} ${formatLoyaltyAmount(tier.accessoryThreshold)} خرید کالاهای غیرموبایلی`,
  ];
}

export function loyaltyBenefitLines(tier: LoyaltyTier): string[] {
  const weeksDiffer = tier.accessoryExtraWeeks > 0 && tier.accessoryExtraWeeks !== tier.accessoryExtraMonths * 4;
  const lines: string[] = [];
  if (tier.mobileExtraDays) lines.push(`${count(tier.mobileExtraDays)} روز مهلت تسویه بیشتر برای خرید موبایل نسبت به کاربران عادی، بدون کارمزد اضافه`);
  if (tier.mobileDiscountPercent) {
    const length = tier.mobileDiscountDays === 0 ? '' : tier.mobileDiscountDays % 30 === 0
      ? ` به مدت ${count(tier.mobileDiscountDays / 30)} ماه` : ` به مدت ${count(tier.mobileDiscountDays)} روز`;
    lines.push(`${fa(tier.mobileDiscountPercent)}٪ تخفیف اختصاصی گروه موبایل${length}`);
  }
  const accessoryDiscount = tier.accessoryDiscountPercent ? [`${fa(tier.accessoryDiscountPercent)}٪ تخفیف کالاهای غیرموبایلی`] : [];
  const extra = [
    ...(tier.accessoryExtraMonths ? [`${count(tier.accessoryExtraMonths)} ماه مهلت تسویه بیشتر کالاهای غیرموبایلی${weeksDiffer ? ' به‌صورت چکی' : ''}`] : []),
    ...(weeksDiffer ? [`${tier.accessoryExtraMonths ? 'یا ' : ''}${count(tier.accessoryExtraWeeks)} هفته مهلت بیشتر برای سررسیدهای هفتگی کالاهای غیرموبایلی`] : []),
  ];
  // The two-choice extension reads better after the discounts, as in the club's own text.
  lines.push(...(weeksDiffer ? [...accessoryDiscount, ...extra] : [...extra, ...accessoryDiscount]));
  if (tier.freeShipping === 'all') lines.push('ارسال رایگان تمام سفارش‌ها از طریق ماهکس');
  if (tier.freeShipping === 'over') lines.push(`ارسال رایگان سفارش‌های بالای ${formatLoyaltyAmount(tier.freeShippingMinimum)} از طریق ماهکس`);
  return lines;
}

const dayMonth = (date: Date) => {
  const parts = new Intl.DateTimeFormat('fa-IR-u-ca-persian', { timeZone: 'Asia/Tehran', day: 'numeric', month: 'long' }).formatToParts(date);
  const value = (type: string) => parts.find((part) => part.type === type)?.value ?? '';
  return `${value('day')} ${value('month')}`;
};

/** «۱ دی تا ۲۵ بهمن». The end is exclusive, so midnight belongs to the day before it. */
export function loyaltyPeriodLabel(config: Pick<LoyaltyConfig, 'startsAt' | 'endsAt'>): string {
  return `${dayMonth(new Date(config.startsAt))} تا ${loyaltyEndLabel(config.endsAt)}`;
}
export const loyaltyEndLabel = (endsAt: string): string => dayMonth(new Date(Date.parse(endsAt) - 1));

export function fillLoyaltyTemplate(body: string, values: { level?: string; next?: string; remainingMobile?: number; remainingAccessory?: number; group?: string; target?: string }): string {
  const money = (value: number | undefined) => value == null ? '' : `${value.toLocaleString('fa-IR')} تومان`;
  return body
    .replaceAll('{نام_سطح}', values.level ?? '')
    .replaceAll('{سطح_بعدی}', values.next ?? '')
    .replaceAll('{مانده_موبایل}', money(values.remainingMobile))
    .replaceAll('{مانده_غیرموبایل}', money(values.remainingAccessory))
    .replaceAll('{گروه_کالا}', values.group ?? '')
    .replaceAll('{سطح_هدف}', values.target ?? '');
}

/* --- API shapes --- */

/** What anyone may read: the page's rules, never a customer's figures. */
export interface LoyaltyPublicDTO {
  phase: LoyaltyPhase;
  startsAt: string;
  endsAt: string;
  benefitsEndAt: string | null;
  thresholdInclusive: boolean;
  tiers: Record<LoyaltyTierId, LoyaltyTier>;
  /** What the page's questions and answers depend on. */
  orderBasis: LoyaltyConfig['orderBasis'];
  stacking: LoyaltyConfig['stacking'];
  includesInStore: boolean;
}

export interface LoyaltyStatusDTO extends LoyaltyPublicDTO {
  level: LoyaltyLevel;
  levelLabel: string;
  levelSince: string | null;
  spend: LoyaltySpend;
  progress: LoyaltyProgress | null;
  /** Null until the benefits are in force. */
  benefits: LoyaltyBenefits | null;
  mobileDiscountEndsAt: string | null;
  updatedAt: string;
}

export const LOYALTY_EVENT_KINDS = ['level', 'purchase', 'adjustment', 'manual_level', 'discount'] as const;
export type LoyaltyEventKind = (typeof LOYALTY_EVENT_KINDS)[number];
export interface LoyaltyEventDTO {
  id: number;
  userId: number;
  customerName: string;
  kind: LoyaltyEventKind;
  fromLevel: LoyaltyLevel | null;
  toLevel: LoyaltyLevel | null;
  spend: LoyaltySpend;
  note: string | null;
  actorName: string | null;
  createdAt: string;
}

export interface LoyaltyMemberDTO {
  userId: number;
  name: string;
  storeName: string | null;
  phone: string;
  level: LoyaltyLevel;
  manualLevel: LoyaltyLevel | null;
  spend: LoyaltySpend;
  adjustment: LoyaltySpend;
  progress: LoyaltyProgress | null;
  near: boolean;
  levelSince: string | null;
  mobileDiscountStartsAt: string | null;
  mobileDiscountEndsAt: string | null;
}

export interface LoyaltyReportDTO {
  phase: LoyaltyPhase;
  counts: Record<LoyaltyLevel, number>;
  near: number;
  upgrades: number;
  spend: LoyaltySpend;
  /** Orders placed with a club benefit, and what the club price took off them. */
  orders: number;
  discountAmount: number;
}

export const loyaltyCorrectionSchema = z.object({
  /** Added to the purchases the system counted; negative takes away. */
  mobileAdjustment: z.number().int().min(-1_000_000_000_000).max(1_000_000_000_000),
  accessoryAdjustment: z.number().int().min(-1_000_000_000_000).max(1_000_000_000_000),
  /** Null: the level follows the purchases. */
  manualLevel: z.enum([...LOYALTY_TIER_IDS, 'regular']).nullable(),
  reason: z.string().trim().min(3, 'دلیل اصلاح را بنویسید.').max(500),
}).strict();
export type LoyaltyCorrection = z.infer<typeof loyaltyCorrectionSchema>;
