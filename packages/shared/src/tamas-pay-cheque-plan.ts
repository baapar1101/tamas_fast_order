/**
 * Tamas Pay's phone cheque plan: Samsung and Xiaomi phones bought with one
 * digital cheque due in 10 to 20 days.
 *
 * The cheque covers goods up to the customer's own cheque limit; anything
 * above it is paid in cash with the order. The service fee (daily rate × the
 * whole term, on the cheque part only) is paid with the order too and is
 * never written into the cheque. Amounts are whole toman.
 *
 * Kept apart from `tamas-pay-terms.ts` (the accessory/daily table): this plan
 * has its own per-customer limit and term, one open cheque at a time, a
 * contract, and a ledger after the sale (bank assignment, bounce, costs).
 */
import type { PaymentPlanQuote } from './payment-terms.js';

/** Stored on its own, so only the audited admin screen can change it. */
export const CHEQUE_PLAN_SETTING_KEY = 'TAMAS_PAY_CHEQUE_PLAN';
export const CHEQUE_PLAN_ID = 'tp-phone-cheque';

/** Agreed ceilings: no setting or customer profile can pass them. */
export const CHEQUE_PLAN_MAX_LIMIT = 300_000_000;
export const CHEQUE_PLAN_MAX_DAYS = 20;

export interface ChequePlanConfig {
  /** Off until the open decisions (rate, contract, e-signature…) are settled. */
  enabled: boolean;
  /** Eligible brands; null = the shop's Samsung and Xiaomi brands, found by name. */
  brandIds: number[] | null;
  /** Service fee per day, percent of the cheque amount. */
  dailyFeePercent: number;
  /** Term a new customer starts with. */
  defaultDays: number;
  /** Bank's yearly rate, only for estimating the cost before the real one is recorded. */
  fundingAnnualPercent: number;
  /** Yearly late rate. Not decided (27 or 29): null = no late charge is computed. */
  lateAnnualPercent: number | null;
}

export const DEFAULT_CHEQUE_PLAN: ChequePlanConfig = {
  enabled: false,
  brandIds: null,
  dailyFeePercent: 0.17,
  defaultDays: 10,
  fundingAnnualPercent: 25,
  lateAnnualPercent: null,
};

const inRange = (value: unknown, fallback: number, min: number, max: number): number => {
  const parsed = typeof value === 'number' || (typeof value === 'string' && value.trim()) ? Number(value) : NaN;
  return Number.isFinite(parsed) ? Math.min(max, Math.max(min, parsed)) : fallback;
};

/** A broken setting falls back to the defaults, i.e. to a plan that is off. */
export function parseChequePlanConfig(raw: unknown): ChequePlanConfig {
  let value = raw;
  if (typeof raw === 'string') {
    try { value = JSON.parse(raw); } catch { value = null; }
  }
  if (!value || typeof value !== 'object') return { ...DEFAULT_CHEQUE_PLAN };
  const config = value as Record<string, unknown>;
  const defaults = DEFAULT_CHEQUE_PLAN;
  return {
    enabled: config.enabled === true,
    brandIds: Array.isArray(config.brandIds)
      ? [...new Set(config.brandIds.map(Number).filter((id) => Number.isInteger(id) && id > 0))]
      : null,
    dailyFeePercent: inRange(config.dailyFeePercent, defaults.dailyFeePercent, 0, 5),
    defaultDays: Math.round(inRange(config.defaultDays, defaults.defaultDays, 1, CHEQUE_PLAN_MAX_DAYS)),
    fundingAnnualPercent: inRange(config.fundingAnnualPercent, defaults.fundingAnnualPercent, 0, 200),
    lateAnnualPercent: config.lateAnnualPercent == null || config.lateAnnualPercent === ''
      ? null : inRange(config.lateAnnualPercent, 0, 0, 200) || null,
  };
}

/** Samsung and Xiaomi as the catalogue may spell them. */
export function isChequePlanBrandName(...names: Array<string | null | undefined>): boolean {
  return names.some((name) => /samsung|xiaomi|سامسونگ|شیا[ئیو]?ومی|شیاومی/i.test((name ?? '').replace(/ي/g, 'ی')));
}

/** One customer's cheque limit and term. */
export interface ChequePlanAccess { limit: number; days: number }

/** The agreed terms of one order, frozen when it is placed. */
export interface ChequePlanSnapshot {
  /** Written on the cheque. */
  principal: number;
  /** Goods above the limit, paid with the order; no fee on it. */
  cashExcess: number;
  feePercentDaily: number;
  days: number;
  fee: number;
  /** The customer's limit when the order was placed. */
  limit: number;
}

export function chequePlanFee(principal: number, dailyPercent: number, days: number): number {
  return Math.round(Math.max(0, principal) * dailyPercent * days / 100);
}

export function splitChequePlan(goods: number, terms: { limit: number; days: number; feePercentDaily: number }): ChequePlanSnapshot {
  const limit = Math.min(CHEQUE_PLAN_MAX_LIMIT, Math.max(0, Math.floor(terms.limit)));
  const days = Math.min(CHEQUE_PLAN_MAX_DAYS, Math.max(1, Math.round(terms.days)));
  const principal = Math.min(Math.max(0, goods), limit);
  return {
    principal,
    cashExcess: Math.max(0, goods - principal),
    feePercentDaily: terms.feePercentDaily,
    days,
    fee: chequePlanFee(principal, terms.feePercentDaily, days),
    limit,
  };
}

const fa = (value: number) => value.toLocaleString('fa-IR');

/**
 * The plan in the shape every checkout, invoice and cheque screen already
 * reads: `upfrontAmount` is what is paid with the order (cash part + fee) and
 * the schedule is the single cheque.
 */
export function buildChequePlanQuote(
  baseAmount: number,
  terms: { limit: number; days: number; feePercentDaily: number },
  instructions: string,
  /** Struck-out product discounts are cash-only: what the cheque price adds back for them. */
  restoredDiscountAmount = 0,
): PaymentPlanQuote {
  const split = splitChequePlan(baseAmount + restoredDiscountAmount, terms);
  const upfrontAmount = split.cashExcess + split.fee;
  const finalAmount = split.principal + upfrontAmount;
  const parts = [
    `چک ${fa(split.principal)} تومان`,
    ...(split.cashExcess > 0 ? [`${fa(split.cashExcess)} تومان نقدی`] : []),
    `${fa(split.fee)} تومان هزینهٔ خدمات تماس پی که جدا از چک و هنگام سفارش پرداخت می‌شود`,
  ];
  return {
    id: CHEQUE_PLAN_ID,
    label: `چک دیجیتال ${fa(split.days)} روزه`,
    description: parts.join('، '),
    audience: 'mobile',
    kind: 'cheque',
    baseAmount,
    finalAmount,
    adjustmentAmount: finalAmount - baseAmount,
    discountPercent: 0,
    serviceFeePercent: baseAmount > 0 ? (finalAmount - baseAmount) * 100 / baseAmount : 0,
    upfrontPercent: finalAmount > 0 ? Math.round(upfrontAmount * 1000 / finalAmount) / 10 : 0,
    upfrontAmount,
    schedule: [{
      dueLabel: `روز ${split.days}`, dueDate: null,
      percent: finalAmount > 0 ? split.principal * 100 / finalAmount : 0,
      amount: split.principal, optional: false,
    }],
    instructions,
    requiresPaymentInfo: true,
    termMonths: null,
    installmentIntervalMonths: null,
    settlementDays: split.days,
    chequePlan: split,
    ...(restoredDiscountAmount > 0 ? { restoredDiscountAmount } : {}),
  };
}

/** The same order terms on another goods amount (a discount code): the limit, term and rate stay as agreed. */
export function repriceChequePlan(plan: PaymentPlanQuote, baseAmount: number): PaymentPlanQuote {
  if (!plan.chequePlan || baseAmount === plan.baseAmount) return plan;
  const restored = plan.restoredDiscountAmount && plan.baseAmount > 0
    ? Math.round(plan.restoredDiscountAmount * baseAmount / plan.baseAmount) : 0;
  const next = buildChequePlanQuote(baseAmount, plan.chequePlan, plan.instructions, restored);
  const due = plan.schedule[0];
  return {
    ...next,
    requiresPaymentInfo: plan.requiresPaymentInfo,
    schedule: next.schedule.map((item) => due?.dueDate ? { ...item, dueDate: due.dueDate, dueLabel: due.dueLabel } : item),
  };
}

/** Simple interest: amount × yearly rate × days ÷ 365. */
export function simpleInterest(amount: number, annualPercent: number, days: number): number {
  return Math.round(Math.max(0, amount) * annualPercent * Math.max(0, days) / 100 / 365);
}

/* ------------------------------------------------------------------ *
 * After the sale
 * ------------------------------------------------------------------ */

/** Money and milestones recorded by staff. Every amount is the actual one, with its document. */
export const CHEQUE_PLAN_COSTS = ['bank_cost', 'bank_penalty', 'collection_cost', 'direct_cost', 'loss', 'reserve', 'recovery'] as const;
export type ChequePlanCost = (typeof CHEQUE_PLAN_COSTS)[number];

export const CHEQUE_PLAN_COST_LABELS: Record<ChequePlanCost, string> = {
  bank_cost: 'هزینهٔ واقعی تأمین بانکی',
  bank_penalty: 'جریمهٔ واقعی بانک',
  collection_cost: 'هزینهٔ پیگیری و وصول',
  direct_cost: 'هزینهٔ مستقیم توافق‌شده',
  loss: 'زیان قطعی',
  reserve: 'ذخیرهٔ ریسک توافق‌شده',
  recovery: 'مبلغ وصول‌شده از مشتری',
};

/** What an order still needs before it is final. */
export interface ChequePlanReadiness {
  upfrontPaid: boolean;
  chequeRegistered: boolean;
  chequeVerified: boolean;
  contractSigned: boolean;
}

export function chequePlanMissing(state: ChequePlanReadiness): string[] {
  return [
    ...(state.upfrontPaid ? [] : ['پرداخت هزینهٔ خدمات و مبلغ نقدی']),
    ...(state.chequeRegistered ? state.chequeVerified ? [] : ['تأیید چک دیجیتال'] : ['ثبت چک دیجیتال']),
    ...(state.contractSigned ? [] : ['امضای قرارداد']),
  ];
}

export interface ChequePlanProfitInput {
  serviceFees: number;
  costs: Partial<Record<ChequePlanCost, number>>;
}

/**
 * Weekly result shared 50/50 with the investor:
 * fee income − actual bank cost − direct costs − realised losses − reserves.
 * Penalties and collection costs are advances to be recovered from the
 * customer; they enter only once written off as a loss.
 */
export function chequePlanProfit({ serviceFees, costs }: ChequePlanProfitInput) {
  const cost = (kind: ChequePlanCost) => costs[kind] ?? 0;
  const net = serviceFees - cost('bank_cost') - cost('direct_cost') - cost('loss') - cost('reserve');
  const investorShare = Math.trunc(net / 2);
  return {
    net,
    investorShare,
    tamasPayShare: net - investorShare,
    /** Paid for customers and not collected back yet. */
    outstandingAdvances: cost('bank_penalty') + cost('collection_cost') - cost('recovery'),
  };
}

/** Decisions the plan still waits for; the admin screen shows them beside the switch. */
export const CHEQUE_PLAN_OPEN_DECISIONS = [
  'تأیید نهایی نرخ روزانهٔ ۰٫۱۷٪',
  'تأیید حقوقی و قراردادی شیوهٔ دریافت هزینهٔ خدمات',
  'مجوز و ساختار درگاه برای دریافت هزینهٔ خدمات',
  'نرخ دیرکرد (۲۷٪ یا ۲۹٪ سالانه) و روش محاسبهٔ آن',
  'مبنای هزینهٔ واقعی بانک (روزشمار، کارمزد و خالص دریافتی)',
  'حق رجوع بانک پس از برگشت چک واگذارشده',
  'شرط افزایش مهلت از ۱۰ تا ۲۰ روز',
  'زمان دقیق واگذاری چک به بانک و قاعدهٔ روزهای تعطیل',
  'تاریخ شروع محاسبهٔ دیرکرد',
  'امکان حقوقی دریافت هزینه‌های وصول از مشتری',
  'محدودیت مشتری پس از برگشت چک',
  'میزان ذخیرهٔ ریسک',
  'روش لغو و مرجوعی',
  'سبد ترکیبی کالای مشمول و غیرمشمول',
  'ارائه‌دهندهٔ امضای الکترونیکی',
  'واحد ذخیرهٔ پول و قاعدهٔ گرد کردن',
] as const;

/** What the public Tamas Pay pages may say about the plan. */
export interface ChequePlanPublic {
  enabled: boolean;
  dailyFeePercent: number;
  defaultDays: number;
  maxDays: number;
  maxLimit: number;
}

export function chequePlanPublic(config: ChequePlanConfig): ChequePlanPublic {
  return {
    enabled: config.enabled,
    dailyFeePercent: config.dailyFeePercent,
    defaultDays: config.defaultDays,
    maxDays: CHEQUE_PLAN_MAX_DAYS,
    maxLimit: CHEQUE_PLAN_MAX_LIMIT,
  };
}

/** A Sayad cheque identifier: 16 digits, typed in any digit set. Null when it is not one. */
export function normalizeSayadId(value: string): string | null {
  const digits = value
    .replace(/[۰-۹]/g, (digit) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(digit)))
    .replace(/[٠-٩]/g, (digit) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(digit)))
    .replace(/[\s-]/g, '');
  return /^\d{16}$/.test(digits) ? digits : null;
}

export interface ChequePlanContractInput {
  orderCode: string;
  customerName: string;
  storeName: string | null;
  nationalId: string | null;
  phone: string;
  issueDate: string;
  dueDate: string;
  terms: ChequePlanSnapshot;
}

/** Marks the wording an order was signed under. Raise it when the text below changes. */
export const CHEQUE_PLAN_CONTRACT_VERSION = 'draft-1';

/**
 * The per-invoice contract. A draft: the legal text, the late charge and the
 * recovery of collection costs still need approval, so it promises none.
 */
export function chequePlanContract(input: ChequePlanContractInput): string[] {
  const { terms } = input;
  return [
    `شمارهٔ قرارداد و سفارش: ${input.orderCode}`,
    `خریدار: ${input.customerName}${input.storeName ? `، فروشگاه ${input.storeName}` : ''}${input.nationalId ? `، کد ملی ${input.nationalId}` : ''}، تلفن ${input.phone}`,
    `موضوع: خرید اعتباری گوشی موبایل با تسویهٔ چک دیجیتال ${fa(terms.days)} روزه.`,
    `تاریخ صدور: ${input.issueDate}. تاریخ سررسید چک: ${input.dueDate}.`,
    `مبلغ چک دیجیتال: ${fa(terms.principal)} تومان. این مبلغ فقط بابت اصل کالاست.`,
    ...(terms.cashExcess > 0 ? [`مبلغ نقدی مازاد بر سقف چک: ${fa(terms.cashExcess)} تومان که هم‌زمان با سفارش پرداخت می‌شود و هزینهٔ خدمات ندارد.`] : []),
    `هزینهٔ خدمات تماس پی: ${fa(terms.fee)} تومان، برابر ${fa(terms.feePercentDaily)}٪ مبلغ چک برای هر روز و برای ${fa(terms.days)} روز. این هزینه جدا از چک و هنگام سفارش دریافت می‌شود و واگذاری زودتر چک به بانک آن را تغییر نمی‌دهد.`,
    'سفارش پس از پرداخت هزینهٔ خدمات و مبلغ نقدی، ثبت و تأیید چک و امضای این قرارداد نهایی می‌شود.',
    'تماس پی می‌تواند چک را پیش از سررسید به بانک واگذار کند. خریدار متعهد است موجودی حساب را تا روز سررسید تأمین کند.',
    'تا وصول قطعی این چک، خرید چکی تازه در این طرح ممکن نیست و سقف استفاده‌شده آزاد نمی‌شود.',
  ];
}
