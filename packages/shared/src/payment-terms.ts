export const PAYMENT_TERMS_SETTING_KEY = 'PAYMENT_TERMS_CONFIG';

export type PaymentAudience = 'accessory' | 'mobile';
export type PaymentPlanKind = 'cash' | 'cheque' | 'daily';
export type AccessoryPaymentCampaign = 'yalda' | 'not-16';
export type ProductSettlementPolicy = 'cash_only' | 'cheque_2' | 'unrestricted';

export interface AccessoryPaymentRule {
  id: string;
  label: string;
  enabled: boolean;
  group: 'monthly' | 'bimonthly' | 'weekly';
  termMonths: number;
  termWeeks?: number;
  upfrontPercent: number;
  discountPercent: number;
  installmentProfitPercent: number;
  festivalEnabled?: boolean;
  festivalUpfrontPercent?: number;
  festivalDiscountPercent?: number;
  /** Tamas Pay's markup while a festival is on; set together with festivalDiscountPercent. */
  festivalInstallmentProfitPercent?: number;
}

export interface MobileInstallmentRule {
  day: number;
  percent: number | null;
}

export interface MobilePaymentRule {
  id: string;
  label: string;
  enabled: boolean;
  days: number;
  receivedLabel: string;
  dailyServicePercent: number;
  totalServicePercent: number;
  installments: MobileInstallmentRule[];
}

export interface PaymentTermsConfig {
  version: 1;
  /**
   * 'cash': product prices are cash prices; cash pays them as they are, and
   * cheque, weekly and daily plans add Tamas Pay's markup on top (that markup
   * is Tamas Pay's income). Configs saved before this have no basis: their
   * prices were cheque prices with a cash discount, and parsing converts them.
   */
  pricingBasis?: 'cash';
  enabled: boolean;
  /** Runtime campaign mode, derived by the API rather than edited by admins. */
  festivalActive?: boolean;
  /** Runtime override selected by the server's festival settings. */
  activeAccessoryFestival?: 'not-16';
  mobileCategoryIds: number[];
  accessory: {
    enabled: boolean;
    accountInstructions: string;
    weeklyCreditLimit: number;
    /** Cash discount for every category that is not configured as mobile (0 once prices are cash prices). */
    cashDiscountPercent: number;
    /**
     * The price/stock Excel already holds cash prices. Off (the default), its
     * non-mobile prices are cheque prices and are converted on import.
     */
    importedPricesAreCash?: boolean;
    /**
     * The cash discount the cheque-priced catalogue had when prices became
     * cash prices. Converts the fixed festival tables, and keeps products'
     * own discounts cash-only on the same terms as before.
     */
    legacyCashDiscountPercent?: number;
    festivalCashDiscountPercent?: number;
    rules: AccessoryPaymentRule[];
  };
  mobile: {
    enabled: boolean;
    cashAccountInstructions: string;
    dailyAccountInstructions: string;
    rules: MobilePaymentRule[];
  };
}

export interface PaymentScheduleItem {
  dueLabel: string;
  dueDate: string | null;
  percent: number | null;
  amount: number | null;
  optional: boolean;
}

export interface PaymentPlanQuote {
  id: string;
  label: string;
  description: string;
  audience: PaymentAudience;
  kind: PaymentPlanKind;
  baseAmount: number;
  finalAmount: number;
  adjustmentAmount: number;
  discountPercent: number;
  serviceFeePercent: number;
  upfrontPercent: number | null;
  upfrontAmount: number | null;
  schedule: PaymentScheduleItem[];
  installmentReminderApproval?: { actorId: number; approvedAt: string };
  instructions: string;
  requiresPaymentInfo: boolean;
  /** Checkout selector metadata for accessory cheque plans. */
  termMonths: number | null;
  installmentIntervalMonths: number | null;
  /** Checkout selector metadata for mobile settlement plans. */
  settlementDays: number | null;
  termWeeks?: number | null;
  /** Pricing snapshots used when one invoice combines products with different settlement policies. */
  components?: PaymentPlanQuote[];
  /** Component order is the promotional portion followed by the regular portion, on equivalent schedules. */
  alignedComponents?: boolean;
  /** Product discounts (struck-out prices) are cash-only: what this non-cash plan adds back for them. */
  restoredDiscountAmount?: number;
  /** What the same invoice costs paid cash. finalAmount − cashAmount is Tamas Pay's income. */
  cashAmount?: number;
  /** The cash discount behind cashAmount, so repricing keeps it. */
  cashDiscountPercent?: number;
}

export interface PaymentTermsQuoteResult {
  audience: PaymentAudience | 'mixed' | null;
  baseAmount: number;
  plans: PaymentPlanQuote[];
  message?: string;
  /** When true, checkout must use one of these plans and may not bypass it with another payment method. */
  enforcedSettlement?: boolean;
  settlementPolicy?: ProductSettlementPolicy | 'combined';
}

export interface PaymentTermsLineQuote {
  amount: number;
  audience: PaymentAudience;
  sellType: string | null | undefined;
}

const accessoryRules = (
  group: AccessoryPaymentRule['group'],
  upfront: number[],
  discount: number[],
): AccessoryPaymentRule[] => {
  const prefix = group === 'monthly' ? 'accessory-monthly' : 'accessory-bimonthly';
  const groupLabel = group === 'monthly' ? 'ماه‌به‌ماه' : 'دوماه‌به‌دوماه';
  return upfront.map((upfrontPercent, index) => {
    const termMonths = index;
    return {
      id: `${prefix}-${termMonths}`,
      label: termMonths === 0 ? `نقدی (${groupLabel})` : `چک ${termMonths} ماهه - ${groupLabel}`,
      enabled: termMonths === 0 || upfrontPercent > 0 || (discount[index] ?? 0) > 0,
      group,
      termMonths,
      upfrontPercent,
      discountPercent: discount[index] ?? 0,
      installmentProfitPercent: 0,
    };
  });
};

/** Percentages are kept to eight decimals: enough to reproduce invoices of billions to the toman. */
const percent8 = (value: number): number => Math.round(value * 100_000_000) / 100_000_000;

/**
 * One plan's discount and markup re-expressed against the cash price.
 * Before, prices were cheque prices and cash got `legacyCashDiscount`% off;
 * a plan charged price × (1 − discount + markup). Prices are now that cash
 * price, so the same amount is cash price × factor, factor = old ÷ (1 − cash).
 */
export function cashBasisPercents(
  discountPercent: number,
  markupPercent: number,
  legacyCashDiscount: number,
): { discountPercent: number; markupPercent: number } {
  const factor = (100 - discountPercent + markupPercent) / Math.max(1, 100 - legacyCashDiscount);
  return factor >= 1
    ? { discountPercent: 0, markupPercent: percent8((factor - 1) * 100) }
    : { discountPercent: percent8((1 - factor) * 100), markupPercent: 0 };
}

/** Multiplier from a cheque-era price to the cash price, e.g. 0.9 for a 10% cash discount. */
export function cashPriceFactor(legacyCashDiscount: number): number {
  return (100 - legacyCashDiscount) / 100;
}

/**
 * Turns a config written for cheque prices into one for cash prices, with
 * every plan charging the same amount as before. Configs already on the cash
 * basis are returned unchanged.
 */
export function convertPaymentTermsToCashBasis(config: PaymentTermsConfig): PaymentTermsConfig {
  if (config.pricingBasis === 'cash') return config;
  const legacy = config.accessory.cashDiscountPercent;
  const festivalCash = config.accessory.festivalCashDiscountPercent;
  return {
    ...config,
    pricingBasis: 'cash',
    accessory: {
      ...config.accessory,
      cashDiscountPercent: 0,
      legacyCashDiscountPercent: legacy,
      festivalCashDiscountPercent: festivalCash == null ? undefined : cashBasisPercents(festivalCash, 0, legacy).discountPercent,
      rules: config.accessory.rules.map((rule) => {
        const isCash = rule.group !== 'weekly' && rule.termMonths === 0;
        if (isCash) return { ...rule, discountPercent: 0, installmentProfitPercent: 0, festivalDiscountPercent: undefined, festivalInstallmentProfitPercent: undefined };
        const regular = cashBasisPercents(rule.discountPercent, rule.installmentProfitPercent, legacy);
        const festival = rule.festivalDiscountPercent == null
          ? null
          : cashBasisPercents(rule.festivalDiscountPercent, rule.installmentProfitPercent, legacy);
        return {
          ...rule,
          discountPercent: regular.discountPercent,
          installmentProfitPercent: regular.markupPercent,
          festivalDiscountPercent: festival?.discountPercent,
          festivalInstallmentProfitPercent: festival?.markupPercent,
        };
      }),
    },
  };
}

/** The defaults as they were written, for cheque prices with a 10% cash discount. */
const CHEQUE_BASIS_DEFAULTS: PaymentTermsConfig = {
  version: 1,
  enabled: true,
  mobileCategoryIds: [2],
  accessory: {
    enabled: true,
    weeklyCreditLimit: 300_000_000,
    cashDiscountPercent: 10,
    festivalCashDiscountPercent: 12,
    accountInstructions: 'بانک ملت - به نام حمید قاسم زاده\nشماره کارت: 6104-3311-4877-4871\nشماره شبا: IR980120010000007697585463',
    rules: [
      ...accessoryRules('monthly', [100, 0, 0, 20, 30, 35, 40, 0, 0], [10, 5, 3, 0, 0, 0, 0, 0, 0]).map((rule) => ({
        ...rule,
        festivalEnabled: true,
        ...(rule.termMonths === 1 ? { festivalDiscountPercent: 7 } : {}),
        ...(rule.termMonths >= 2 ? { festivalDiscountPercent: 0, festivalUpfrontPercent: [0, 0, 5, 10, 15, 20, 25, 30, 40][rule.termMonths] } : {}),
      })),
      ...accessoryRules('bimonthly', [100, 0, 20, 0, 35, 0, 50, 0, 0], [10, 5, 0, 0, 0, 0, 0, 0, 0]).map((rule) => ({
        ...rule,
        festivalEnabled: rule.termMonths !== 1 && rule.termMonths !== 3 && rule.termMonths !== 5 && rule.termMonths !== 7,
        ...(rule.termMonths === 2 ? { festivalUpfrontPercent: 3, festivalDiscountPercent: 0 } : {}),
        ...(rule.termMonths === 4 ? { festivalUpfrontPercent: 20 } : {}),
        ...(rule.termMonths === 6 ? { festivalUpfrontPercent: 35 } : {}),
        ...(rule.termMonths === 8 ? { festivalUpfrontPercent: 50 } : {}),
      })),
      ...([4, 8, 10, 12, 16, 18] as const).map((weeks) => ({
        id: `accessory-weekly-${weeks}`,
        label: `سررسید هفتگی ${weeks} هفته‌ای`,
        enabled: true,
        group: 'weekly' as const,
        termMonths: 0,
        termWeeks: weeks,
        upfrontPercent: weeks === 12 ? 15 : weeks === 16 ? 35 : weeks === 18 ? 50 : 0,
        discountPercent: weeks === 4 ? 5 : weeks === 8 ? 2 : 0,
        installmentProfitPercent: 0,
        ...(weeks === 4 ? { festivalDiscountPercent: 7 } : {}),
        ...(weeks === 8 ? { festivalUpfrontPercent: 5, festivalDiscountPercent: 0 } : {}),
        ...(weeks === 10 ? { festivalUpfrontPercent: 2, festivalDiscountPercent: 0 } : {}),
      })),
    ],
  },
  mobile: {
    enabled: true,
    cashAccountInstructions: 'بانک ملت - به نام حمید قاسم زاده\nشماره کارت: 6104-3311-4877-4871\nشماره شبا: IR980120010000007697585463',
    dailyAccountInstructions: 'شماره حساب دریافت سررسیدهای روزانه متغیر است و توسط واحد مالی اعلام می‌شود.',
    rules: [
      {
        id: 'mobile-cash', label: 'نقدی', enabled: true, days: 0, receivedLabel: '۱۰۰٪',
        dailyServicePercent: 0, totalServicePercent: 0, installments: [],
      },
      {
        id: 'mobile-2-days', label: 'تسویه ۲ روزه', enabled: true, days: 2, receivedLabel: 'اختیاری',
        dailyServicePercent: 0, totalServicePercent: 0,
        installments: [{ day: 1, percent: null }, { day: 2, percent: 100 }],
      },
      {
        id: 'mobile-5-days', label: 'تسویه ۵ روزه', enabled: true, days: 5, receivedLabel: 'اختیاری',
        dailyServicePercent: 0.25, totalServicePercent: 1.25,
        installments: [
          { day: 1, percent: null }, { day: 2, percent: 20 }, { day: 3, percent: 20 },
          { day: 4, percent: 20 }, { day: 5, percent: 20 },
        ],
      },
      {
        id: 'mobile-7-days', label: 'تسویه ۷ روزه', enabled: true, days: 7, receivedLabel: 'اختیاری',
        dailyServicePercent: 0.25, totalServicePercent: 1.75,
        installments: [
          { day: 1, percent: null }, { day: 2, percent: 15 }, { day: 3, percent: null },
          { day: 4, percent: 20 }, { day: 5, percent: null }, { day: 6, percent: 25 },
          { day: 7, percent: 40 },
        ],
      },
      {
        id: 'mobile-10-days', label: 'تسویه ۱۰ روزه', enabled: true, days: 10, receivedLabel: 'اختیاری',
        dailyServicePercent: 0.25, totalServicePercent: 2.5,
        installments: [
          { day: 1, percent: null }, { day: 2, percent: 10 }, { day: 3, percent: null },
          { day: 4, percent: 10 }, { day: 5, percent: null }, { day: 6, percent: 20 },
          { day: 7, percent: null }, { day: 8, percent: 30 }, { day: 9, percent: null },
          { day: 10, percent: 30 },
        ],
      },
      {
        id: 'mobile-15-days', label: 'تسویه ۱۵ روزه (به‌زودی)', enabled: false, days: 15,
        receivedLabel: 'اختیاری', dailyServicePercent: 0, totalServicePercent: 0, installments: [],
      },
    ],
  },
};

export const DEFAULT_PAYMENT_TERMS_CONFIG: PaymentTermsConfig = convertPaymentTermsToCashBasis(CHEQUE_BASIS_DEFAULTS);

const numberInRange = (value: unknown, fallback: number, min = 0, max = 100): number => {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? Math.min(max, Math.max(min, parsed)) : fallback;
};
const optionalPercent = (value: unknown): number | undefined =>
  value === null || value === undefined || value === '' ? undefined : numberInRange(value, 0);

const text = (value: unknown, fallback: string): string => typeof value === 'string' ? value : fallback;

/** Parse the admin JSON defensively so an incomplete edit cannot break checkout. */
export function parsePaymentTermsConfig(raw: string | PaymentTermsConfig | null | undefined): PaymentTermsConfig {
  let parsed: Partial<PaymentTermsConfig> | null;
  try {
    parsed = typeof raw === 'string' ? JSON.parse(raw) as Partial<PaymentTermsConfig> : raw ?? null;
  } catch {
    parsed = null;
  }
  if (!parsed || typeof parsed !== 'object') return structuredClone(DEFAULT_PAYMENT_TERMS_CONFIG);

  // A config saved before cash pricing fills its gaps from the cheque-era defaults, then converts.
  const cashBasis = parsed.pricingBasis === 'cash';
  const defaults = cashBasis ? DEFAULT_PAYMENT_TERMS_CONFIG : CHEQUE_BASIS_DEFAULTS;
  const accessory = parsed.accessory ?? defaults.accessory;
  const mobile = parsed.mobile ?? defaults.mobile;
  const parsedAccessoryRules = Array.isArray(accessory.rules) ? accessory.rules : defaults.accessory.rules;
  const parsedMobileRules = Array.isArray(mobile.rules) ? mobile.rules : defaults.mobile.rules;

  const result: PaymentTermsConfig = {
    version: 1,
    ...(cashBasis ? { pricingBasis: 'cash' as const } : {}),
    enabled: parsed.enabled !== false,
    festivalActive: parsed.festivalActive === true,
    mobileCategoryIds: Array.isArray(parsed.mobileCategoryIds)
      ? [...new Set(parsed.mobileCategoryIds.map(Number).filter((id) => Number.isInteger(id) && id > 0))]
      : [...defaults.mobileCategoryIds],
    accessory: {
      enabled: accessory.enabled !== false,
      accountInstructions: text(accessory.accountInstructions, defaults.accessory.accountInstructions),
      weeklyCreditLimit: numberInRange(accessory.weeklyCreditLimit, defaults.accessory.weeklyCreditLimit, 0, 10_000_000_000),
      cashDiscountPercent: numberInRange(accessory.cashDiscountPercent, defaults.accessory.cashDiscountPercent),
      festivalCashDiscountPercent: optionalPercent(accessory.festivalCashDiscountPercent),
      legacyCashDiscountPercent: optionalPercent(accessory.legacyCashDiscountPercent),
      ...(accessory.importedPricesAreCash === true ? { importedPricesAreCash: true } : {}),
      rules: parsedAccessoryRules.map((rule, index) => ({
        id: text(rule?.id, `accessory-rule-${index}`),
        label: text(rule?.label, `شرایط پرداخت ${index + 1}`),
        enabled: rule?.enabled !== false,
        group: rule?.group === 'bimonthly' ? 'bimonthly' : rule?.group === 'weekly' ? 'weekly' : 'monthly',
        termMonths: Math.round(numberInRange(rule?.termMonths, 0, 0, 36)),
        termWeeks: rule?.group === 'weekly' ? Math.round(numberInRange(rule?.termWeeks, 0, 1, 104)) : undefined,
        upfrontPercent: numberInRange(rule?.upfrontPercent, 0),
        discountPercent: numberInRange(rule?.discountPercent, 0),
        installmentProfitPercent: numberInRange(rule?.installmentProfitPercent, 0),
        festivalEnabled: rule?.festivalEnabled === true ? true : rule?.festivalEnabled === false ? false : undefined,
        festivalUpfrontPercent: optionalPercent(rule?.festivalUpfrontPercent),
        festivalDiscountPercent: optionalPercent(rule?.festivalDiscountPercent),
        festivalInstallmentProfitPercent: optionalPercent(rule?.festivalInstallmentProfitPercent),
      })),
    },
    mobile: {
      enabled: mobile.enabled !== false,
      cashAccountInstructions: text(mobile.cashAccountInstructions, defaults.mobile.cashAccountInstructions),
      dailyAccountInstructions: text(mobile.dailyAccountInstructions, defaults.mobile.dailyAccountInstructions),
      rules: parsedMobileRules.map((rule, index) => ({
        id: text(rule?.id, `mobile-rule-${index}`),
        label: text(rule?.label, `تسویه ${index + 1}`),
        enabled: rule?.enabled !== false,
        days: Math.round(numberInRange(rule?.days, 0, 0, 365)),
        receivedLabel: text(rule?.receivedLabel, 'اختیاری'),
        dailyServicePercent: numberInRange(rule?.dailyServicePercent, 0),
        totalServicePercent: numberInRange(rule?.totalServicePercent, 0),
        installments: Array.isArray(rule?.installments)
          ? rule.installments.map((item, itemIndex) => ({
              day: Math.round(numberInRange(item?.day, itemIndex + 1, 1, 365)),
              percent: item?.percent == null ? null : numberInRange(item.percent, 0),
            }))
          : [],
      })),
    },
  };
  return convertPaymentTermsToCashBasis(result);
}

export function paymentAudienceForCategory(categoryId: number | null, config: PaymentTermsConfig): PaymentAudience {
  return categoryId != null && config.mobileCategoryIds.includes(categoryId) ? 'mobile' : 'accessory';
}

/**
 * The site price for a price imported from the price/stock Excel. The file
 * still lists non-mobile items at the cheque price unless the admin says it
 * holds cash prices; mobile prices were always cash prices.
 */
export function importedCashPrice(price: number, categoryId: number | null, config: PaymentTermsConfig): number {
  if (config.accessory.importedPricesAreCash || paymentAudienceForCategory(categoryId, config) === 'mobile') return price;
  return Math.round(price * cashPriceFactor(config.accessory.legacyCashDiscountPercent ?? 0));
}

const normalizeSettlementText = (value: string): string => value
  .toLowerCase()
  .replace(/[۰-۹]/g, (digit) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(digit)))
  .replace(/[٠-٩]/g, (digit) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(digit)))
  .replace(/ي/g, 'ی')
  .replace(/ك/g, 'ک')
  .replace(/\s+/g, ' ')
  .trim();

/** Convert the legacy free-text product sell type into an enforceable settlement policy. */
export function settlementPolicyFromSellType(sellType: string | null | undefined): ProductSettlementPolicy {
  const value = normalizeSettlementText(sellType ?? '');
  if (!value) return 'unrestricted';
  const hasCash = /نقد|cash/.test(value);
  const hasCredit = /چک|اعتبار|credit/.test(value);
  const isTwoMonth = hasCredit && /(?:^|\D)(?:2|دو)\s*ماه/.test(value);
  if (isTwoMonth && !/بدون\s*محدودیت|(?:6|شش)\s*ماه/.test(value)) return 'cheque_2';
  if (hasCash && !hasCredit) return 'cash_only';
  return 'unrestricted';
}

const roundedPercent = (amount: number, percent: number): number => Math.round(amount * percent / 100);
const percentLabel = (value: number): string => `${value.toLocaleString('fa-IR', { maximumFractionDigits: 2 })}٪`;
/** The cash price of a plan's invoice: Tamas Pay earns what a plan charges above it. */
const cashAmountOf = (plan: PaymentPlanQuote): number => plan.cashAmount ?? plan.baseAmount;
const roundedChequeAmount = (amount: number): number => Math.max(0, Math.round(amount / 10_000) * 10_000);

function paymentPlanTotal(baseAmount: number, kind: PaymentPlanQuote['kind'], discountPercent: number, serviceFeePercent: number): number {
  const total = baseAmount - roundedPercent(baseAmount, discountPercent) + roundedPercent(baseAmount, serviceFeePercent);
  return kind === 'cheque' && total !== baseAmount ? roundedChequeAmount(total) : total;
}

function chequeUpfrontAmount(total: number, percent: number): number {
  if (percent === 100) return total;
  return Math.min(total, roundedChequeAmount(roundedPercent(total, percent)));
}

/** Distribute rounded currency units without ever creating money by rounding
 * each cheque independently. The final cheque also owns any small remainder. */
function chequeAmounts(total: number, count: number): number[] {
  if (count <= 0) return [];
  const units = Math.floor(Math.max(0, total) / 10_000);
  const regularUnits = Math.floor(units / count);
  const extraUnits = units % count;
  return Array.from({ length: count }, (_, index) => (
    (regularUnits + (index < extraUnits ? 1 : 0)) * 10_000
    + (index === count - 1 ? Math.max(0, total) % 10_000 : 0)
  ));
}

export function buildPaymentTermsQuote(
  baseAmount: number,
  audiences: PaymentAudience[],
  config: PaymentTermsConfig,
): PaymentTermsQuoteResult {
  const distinct = [...new Set(audiences)];
  if (!config.enabled) return { audience: distinct[0] ?? null, baseAmount, plans: [] };
  if (distinct.length > 1) {
    return {
      audience: 'mixed',
      baseAmount,
      plans: [],
      message: 'برای استفاده از شرایط پرداخت، کالاهای موبایل و جانبی را در دو سفارش جدا ثبت کنید.',
    };
  }
  const audience = distinct[0] ?? null;
  if (!audience) return { audience: null, baseAmount, plans: [] };

  if (audience === 'accessory') {
    if (!config.accessory.enabled) return { audience, baseAmount, plans: [] };
    const cashDiscount = config.festivalActive
      ? config.accessory.festivalCashDiscountPercent ?? config.accessory.cashDiscountPercent
      : config.accessory.cashDiscountPercent;
    const seenCash = new Set<string>();
    const plans = config.accessory.rules.filter((rule) => {
      if (!(config.festivalActive ? rule.festivalEnabled ?? rule.enabled : rule.enabled)) return false;
      if (rule.group === 'weekly' && (!rule.termWeeks || rule.termWeeks < 1)) return false;
      if (rule.group === 'weekly' || rule.termMonths !== 0) return true;
      const signature = `${rule.upfrontPercent}:${cashDiscount}`;
      if (seenCash.has(signature)) return false;
      seenCash.add(signature);
      return true;
    }).map<PaymentPlanQuote>((rule) => {
      const isWeekly = rule.group === 'weekly';
      const isCash = !isWeekly && rule.termMonths === 0;
      const kind = isCash ? 'cash' : 'cheque';
      const upfrontPercent = config.festivalActive ? rule.festivalUpfrontPercent ?? rule.upfrontPercent : rule.upfrontPercent;
      // A festival rate replaces the plan's discount and markup together.
      const festivalTerms = config.festivalActive && rule.festivalDiscountPercent != null;
      const discountPercent = isCash ? cashDiscount : festivalTerms ? rule.festivalDiscountPercent! : rule.discountPercent;
      const serviceFeePercent = isCash ? 0 : festivalTerms ? rule.festivalInstallmentProfitPercent ?? 0 : rule.installmentProfitPercent;
      const finalAmount = paymentPlanTotal(baseAmount, kind, discountPercent, serviceFeePercent);
      const upfrontAmount = isCash
        ? roundedPercent(finalAmount, upfrontPercent)
        : chequeUpfrontAmount(finalAmount, upfrontPercent);
      const remainingPercent = Math.max(0, 100 - upfrontPercent);
      const groupLabel = rule.group === 'monthly' ? 'چک ماه‌به‌ماه' : rule.group === 'bimonthly' ? 'چک دوماه‌به‌دوماه' : 'سررسید هفتگی';
      const dueMonths: number[] = [];
      if (!isWeekly && rule.termMonths > 0 && remainingPercent > 0) {
        const interval = rule.group === 'bimonthly' ? 2 : 1;
        for (let month = interval; month <= rule.termMonths; month += interval) dueMonths.push(month);
        if (dueMonths.length === 0 || dueMonths.at(-1) !== rule.termMonths) dueMonths.push(rule.termMonths);
      }
      const dueLabels = isWeekly && remainingPercent > 0
        ? Array.from({ length: rule.termWeeks ?? 0 }, (_, index) => `هفته ${index + 1}`)
        : dueMonths.map((month) => `ماه ${month}`);
      const remainingAmount = finalAmount - upfrontAmount;
      const amounts = chequeAmounts(remainingAmount, dueLabels.length);
      const schedule = dueLabels.map((dueLabel, index) => {
        const percent = remainingPercent / dueLabels.length;
        return {
          dueLabel,
          dueDate: null,
          percent,
          amount: amounts[index]!,
          optional: false,
        };
      });
      return {
        id: rule.id,
        label: rule.label,
        description: isCash
          ? discountPercent ? `پرداخت نقدی با ${percentLabel(discountPercent)} تخفیف` : 'پرداخت نقدی به قیمت کالا'
          : `${groupLabel}، پیش‌پرداخت ${upfrontAmount.toLocaleString('fa-IR')} تومان${discountPercent ? `، ${percentLabel(discountPercent)} تخفیف شرایط` : ''}${serviceFeePercent ? `، ${percentLabel(serviceFeePercent)} افزایش خرید اعتباری تماس پی` : ''}`,
        audience,
        kind,
        baseAmount,
        finalAmount,
        adjustmentAmount: finalAmount - baseAmount,
        discountPercent,
        serviceFeePercent,
        upfrontPercent,
        upfrontAmount,
        schedule,
        instructions: config.accessory.accountInstructions,
        requiresPaymentInfo: !isCash,
        cashAmount: paymentPlanTotal(baseAmount, 'cash', cashDiscount, 0),
        cashDiscountPercent: cashDiscount,
        termMonths: isWeekly ? null : rule.termMonths,
        installmentIntervalMonths: !isWeekly && rule.termMonths > 0 ? (rule.group === 'bimonthly' ? 2 : 1) : null,
        settlementDays: null,
        termWeeks: isWeekly ? rule.termWeeks ?? null : null,
      };
    });
    return { audience, baseAmount, plans };
  }

  if (!config.mobile.enabled) return { audience, baseAmount, plans: [] };
  const plans = config.mobile.rules.filter((rule) => rule.enabled).map<PaymentPlanQuote>((rule) => {
    const finalAmount = baseAmount + roundedPercent(baseAmount, rule.totalServicePercent);
    const schedule = rule.installments.map<PaymentScheduleItem>((item) => ({
      dueLabel: `روز ${item.day}`,
      dueDate: null,
      percent: item.percent,
      amount: item.percent == null ? null : roundedPercent(finalAmount, item.percent),
      optional: item.percent == null,
    }));
    return {
      id: rule.id,
      label: rule.label,
      description: rule.days === 0
        ? 'پرداخت کامل مبلغ فاکتور'
        : `${rule.receivedLabel} دریافت اولیه، ${rule.totalServicePercent}٪ هزینه خدمات کل`,
      audience,
      kind: rule.days === 0 ? 'cash' : 'daily',
      baseAmount,
      finalAmount,
      adjustmentAmount: finalAmount - baseAmount,
      discountPercent: 0,
      serviceFeePercent: rule.totalServicePercent,
      upfrontPercent: rule.days === 0 ? 100 : null,
      upfrontAmount: rule.days === 0 ? finalAmount : null,
      schedule,
      instructions: rule.days === 0 ? config.mobile.cashAccountInstructions : config.mobile.dailyAccountInstructions,
      requiresPaymentInfo: rule.days === 0,
      cashAmount: baseAmount,
      cashDiscountPercent: 0,
      termMonths: null,
      installmentIntervalMonths: null,
      settlementDays: rule.days,
    };
  });
  return { audience, baseAmount, plans };
}

const chequeMonth = (item: PaymentScheduleItem, index: number, plan: PaymentPlanQuote): number => {
  const parsed = Number(item.dueLabel.match(/\d+/)?.[0]);
  if (Number.isFinite(parsed) && parsed > 0) return parsed;
  return Math.min(plan.termMonths ?? index + 1, (index + 1) * (plan.installmentIntervalMonths ?? 1));
};

function mergeChequeSchedules(components: PaymentPlanQuote[], finalAmount: number): PaymentScheduleItem[] {
  const byMonth = new Map<number, number>();
  for (const component of components) {
    component.schedule.forEach((item, index) => {
      if (item.amount == null || item.amount <= 0) return;
      const month = chequeMonth(item, index, component);
      byMonth.set(month, (byMonth.get(month) ?? 0) + item.amount);
    });
  }
  return [...byMonth.entries()].sort(([a], [b]) => a - b).map(([month, amount]) => ({
    dueLabel: `ماه ${month}`,
    dueDate: null,
    percent: finalAmount > 0 ? amount * 100 / finalAmount : 0,
    amount,
    optional: false,
  }));
}

function compositeAccessoryPlan(baseAmount: number, components: PaymentPlanQuote[], instructions: string): PaymentPlanQuote {
  const finalAmount = components.reduce((sum, plan) => sum + plan.finalAmount, 0);
  const upfrontAmount = components.reduce((sum, plan) => sum + (plan.kind === 'cash' ? plan.finalAmount : plan.upfrontAmount ?? 0), 0);
  const termMonths = Math.max(0, ...components.map((plan) => plan.termMonths ?? 0));
  const schedule = mergeChequeSchedules(components, finalAmount);
  const savings = Math.max(0, baseAmount - finalAmount);
  return {
    id: 'accessory-combined-required',
    label: 'تسویه ترکیبی طبق شرایط کالاها',
    description: `پرداخت نقدی و پیش‌پرداخت ${upfrontAmount.toLocaleString('fa-IR')} تومان، سپس ${schedule.length.toLocaleString('fa-IR')} فقره چک تجمیع‌شده${savings > 0 ? `؛ سود شما ${savings.toLocaleString('fa-IR')} تومان` : ''}`,
    audience: 'accessory',
    kind: 'cheque',
    baseAmount,
    finalAmount,
    adjustmentAmount: finalAmount - baseAmount,
    discountPercent: baseAmount > 0 ? savings * 100 / baseAmount : 0,
    serviceFeePercent: 0,
    upfrontPercent: finalAmount > 0 ? upfrontAmount * 100 / finalAmount : 0,
    upfrontAmount,
    schedule,
    instructions,
    requiresPaymentInfo: true,
    cashAmount: components.reduce((sum, plan) => sum + cashAmountOf(plan), 0),
    termMonths,
    installmentIntervalMonths: 2,
    settlementDays: null,
    components,
  };
}

/** Combine individually priced portions of the same settlement schedule. */
export function combineAlignedPaymentPlans(primary: PaymentPlanQuote, secondary: PaymentPlanQuote): PaymentPlanQuote {
  const baseAmount = primary.baseAmount + secondary.baseAmount;
  const finalAmount = primary.finalAmount + secondary.finalAmount;
  const upfrontAmount = (primary.upfrontAmount ?? 0) + (secondary.upfrontAmount ?? 0);
  const scheduledAmount = finalAmount - upfrontAmount;
  const template = primary.schedule.length >= secondary.schedule.length ? primary.schedule : secondary.schedule;
  return {
    ...primary,
    description: 'شرایط جشنواره روی کالاهای مشمول و شرایط عادی روی بقیهٔ کالاها محاسبه شده است.',
    baseAmount, finalAmount, upfrontAmount,
    adjustmentAmount: finalAmount - baseAmount,
    discountPercent: baseAmount ? (primary.baseAmount * primary.discountPercent + secondary.baseAmount * secondary.discountPercent) / baseAmount : 0,
    serviceFeePercent: baseAmount ? (primary.baseAmount * primary.serviceFeePercent + secondary.baseAmount * secondary.serviceFeePercent) / baseAmount : 0,
    upfrontPercent: finalAmount ? upfrontAmount * 100 / finalAmount : 0,
    cashAmount: cashAmountOf(primary) + cashAmountOf(secondary),
    cashDiscountPercent: undefined,
    schedule: template.map((item, index) => {
      const amount = (primary.schedule[index]?.amount ?? 0) + (secondary.schedule[index]?.amount ?? 0);
      return { ...item, amount, percent: scheduledAmount ? amount * 100 / finalAmount : 0 };
    }),
    components: [primary, secondary],
    alignedComponents: true,
  };
}

/** Quote payment terms while enforcing each product's settlement restriction. */
export function buildRestrictedPaymentTermsQuote(
  lines: PaymentTermsLineQuote[],
  config: PaymentTermsConfig,
): PaymentTermsQuoteResult {
  const baseAmount = lines.reduce((sum, line) => sum + line.amount, 0);
  const audiences = lines.map((line) => line.audience);
  const regular = buildPaymentTermsQuote(baseAmount, audiences, config);
  if (regular.audience === 'mixed' || regular.audience == null || !config.enabled) return regular;

  const policies = lines.map((line) => settlementPolicyFromSellType(line.sellType));
  if (policies.every((policy) => policy === 'unrestricted')) return regular;

  if (regular.audience === 'mobile') {
    if (!policies.some((policy) => policy === 'cash_only')) return regular;
    return {
      ...regular,
      plans: regular.plans.filter((plan) => plan.kind === 'cash'),
      enforcedSettlement: true,
      settlementPolicy: 'cash_only',
      message: 'به‌دلیل وجود کالای فقط نقدی، تسویه این فاکتور فقط به‌صورت نقدی امکان‌پذیر است.',
    };
  }

  if (policies.every((policy) => policy === 'cash_only')) {
    return {
      ...regular,
      plans: regular.plans.filter((plan) => plan.kind === 'cash'),
      enforcedSettlement: true,
      settlementPolicy: 'cash_only',
      message: 'تمام کالاهای این فاکتور فقط به‌صورت نقدی تسویه می‌شوند.',
    };
  }

  const chooseCheque = (plans: PaymentPlanQuote[], months: number) => plans
    .filter((plan) => plan.kind === 'cheque' && plan.termMonths === months)
    .sort((a, b) => (b.installmentIntervalMonths ?? 0) - (a.installmentIntervalMonths ?? 0))[0] ?? null;

  if (policies.every((policy) => policy === 'cheque_2')) {
    const plan = chooseCheque(regular.plans, 2);
    return {
      ...regular,
      plans: plan ? [plan] : [],
      enforcedSettlement: true,
      settlementPolicy: 'cheque_2',
      message: plan ? 'تسویه این فاکتور طبق محدودیت کالا فقط با برنامه چک دوماهه انجام می‌شود.' : 'برنامه چک دوماهه در تنظیمات پرداخت فعال نیست.',
    };
  }

  const amountByPolicy = new Map<ProductSettlementPolicy, number>();
  lines.forEach((line, index) => amountByPolicy.set(policies[index]!, (amountByPolicy.get(policies[index]!) ?? 0) + line.amount));
  const components: PaymentPlanQuote[] = [];
  for (const [policy, amount] of amountByPolicy) {
    const quote = buildPaymentTermsQuote(amount, ['accessory'], config);
    const selected = policy === 'cash_only'
      ? quote.plans.find((plan) => plan.kind === 'cash') ?? null
      : chooseCheque(quote.plans, policy === 'cheque_2' ? 2 : 6);
    if (!selected) {
      return {
        audience: 'accessory',
        baseAmount,
        plans: [],
        enforcedSettlement: true,
        settlementPolicy: 'combined',
        message: policy === 'cash_only' ? 'برنامه پرداخت نقدی فعال نیست.' : `برنامه چک ${policy === 'cheque_2' ? 'دو' : 'شش'}ماهه فعال نیست.`,
      };
    }
    components.push(selected);
  }
  return {
    audience: 'accessory',
    baseAmount,
    plans: [compositeAccessoryPlan(baseAmount, components, config.accessory.accountInstructions)],
    enforcedSettlement: true,
    settlementPolicy: 'combined',
    message: 'شرایط تسویه کالاها ترکیب شد؛ مبالغ هم‌سررسید در یک چک واحد تجمیع شده‌اند.',
  };
}

/** Reprice an already-snapshotted plan after an admin changes order items. */
export function repricePaymentPlan(plan: PaymentPlanQuote, baseAmount: number, firstComponentBase?: number): PaymentPlanQuote {
  if (plan.components?.length) {
    let allocated = 0;
    const components = plan.components.map((component, index) => {
      const componentBase = index === plan.components!.length - 1
        ? Math.max(0, baseAmount - allocated)
        : Math.min(baseAmount - allocated, Math.max(0, index === 0 && firstComponentBase != null ? firstComponentBase
          : Math.round(baseAmount * component.baseAmount / Math.max(1, plan.baseAmount))));
      allocated += componentBase;
      return repricePaymentPlan(component, componentBase);
    });
    if (plan.alignedComponents && components.length === 2) {
      const repriced = combineAlignedPaymentPlans(components[0]!, components[1]!);
      return {
        ...repriced, instructions: plan.instructions, requiresPaymentInfo: plan.requiresPaymentInfo,
        ...(plan.restoredDiscountAmount != null
          ? {
            id: plan.id, label: plan.label, description: plan.description,
            // The removed product discount scales with its lines (the plan may also add a markup on them).
            restoredDiscountAmount: Math.round(plan.restoredDiscountAmount * components[1]!.baseAmount / Math.max(1, plan.components[1]!.baseAmount)),
          }
          : {}),
        schedule: repriced.schedule.map((item, index) => {
          const original = plan.schedule[index];
          return original?.dueDate ? { ...item, dueDate: original.dueDate, dueLabel: original.dueLabel } : item;
        }),
      };
    }
    const repriced = compositeAccessoryPlan(baseAmount, components, plan.instructions);
    return { ...repriced, id: plan.id, label: plan.label };
  }
  const finalAmount = paymentPlanTotal(baseAmount, plan.kind, plan.discountPercent, plan.serviceFeePercent);
  const upfrontAmount = plan.upfrontPercent == null
    ? null
    : plan.kind === 'cheque'
      ? chequeUpfrontAmount(finalAmount, plan.upfrontPercent)
      : roundedPercent(finalAmount, plan.upfrontPercent);
  const payableBySchedule = Math.max(0, finalAmount - (upfrontAmount ?? 0));
  const payableItems = plan.schedule.filter((item) => item.percent != null);
  const amounts = chequeAmounts(payableBySchedule, payableItems.length);
  let pricedItems = 0;
  return {
    ...plan,
    baseAmount,
    finalAmount,
    adjustmentAmount: finalAmount - baseAmount,
    ...(plan.cashDiscountPercent != null
      ? { cashAmount: baseAmount - roundedPercent(baseAmount, plan.cashDiscountPercent) }
      : plan.cashAmount != null ? { cashAmount: undefined } : {}),
    upfrontAmount,
    schedule: plan.schedule.map((item) => ({
      ...item,
      amount: item.percent == null ? null : plan.kind === 'cheque'
        ? amounts[pricedItems++]!
        : roundedPercent(finalAmount, item.percent),
    })),
  };
}
