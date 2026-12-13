/**
 * Tamas Pay credit terms. Catalogue prices are cash prices; a customer who
 * pays later goes through Tamas Pay, whose terms depend on the product's
 * category, brand and warehouse (the «TamasPay - Plan» sheet). A rule picks a
 * profile — cash only, instalments, or daily settlement — and the profile
 * says what each term costs. Nothing here is a discount: credit only adds a
 * service fee on top of the cash price.
 */
import type {
  PaymentAudience,
  PaymentPlanQuote,
  PaymentTermsConfig,
  PaymentTermsQuoteResult,
} from './payment-terms.js';
import { chequeAmounts, chequeUpfrontAmount, roundedChequeAmount, roundedPercent } from './payment-math.js';

export type TamasPayWarehouse = 'kerman' | 'tehran';

export interface TamasPayInstallmentTerm {
  /** Monthly cheques: one per month. */
  months: number;
  /** The same term as consecutive weekly dues. */
  weeks: number;
  upfrontPercent: number;
  /** Service fee on the cash price. */
  feePercent: number;
}

interface ProfileBase { id: string; label: string }
export type TamasPayProfile =
  | ProfileBase & { kind: 'cash' }
  | ProfileBase & { kind: 'installments'; terms: TamasPayInstallmentTerm[] }
  | ProfileBase & { kind: 'daily'; maxDays: number; dailyPercent: number; freeDays: number; dayOptions: number[] };

export interface TamasPayRule {
  /** Omitted: any category of the audience. */
  categoryId: number | null;
  /** Omitted: any brand (the sheet's «OTHER» rows). */
  brandId: number | null;
  warehouse: TamasPayWarehouse | 'any';
  audience: PaymentAudience;
  profileId: string;
}

export interface TamasPayTerms {
  enabled: boolean;
  /** Used when no rule matches a product. */
  defaultAccessoryProfileId: string;
  defaultMobileProfileId: string;
  profiles: TamasPayProfile[];
  rules: TamasPayRule[];
}

const SIX_MONTHS: TamasPayInstallmentTerm[] = [
  { months: 1, weeks: 4, upfrontPercent: 0, feePercent: 0 },
  { months: 2, weeks: 8, upfrontPercent: 0, feePercent: 0 },
  { months: 3, weeks: 10, upfrontPercent: 0, feePercent: 5 },
  { months: 4, weeks: 14, upfrontPercent: 15, feePercent: 7 },
  { months: 5, weeks: 16, upfrontPercent: 20, feePercent: 15 },
  { months: 6, weeks: 18, upfrontPercent: 25, feePercent: 20 },
];

export const DEFAULT_TAMAS_PAY_TERMS: TamasPayTerms = {
  enabled: false,
  defaultAccessoryProfileId: 'cash',
  defaultMobileProfileId: 'cash',
  profiles: [
    { id: 'cash', label: 'فقط نقدی', kind: 'cash' },
    { id: 'installments-6m', label: 'اقساط تا ۶ ماه', kind: 'installments', terms: SIX_MONTHS },
    {
      id: 'installments-2m', label: 'اقساط تا ۲ ماه', kind: 'installments', terms: [
        { months: 1, weeks: 4, upfrontPercent: 0, feePercent: 3 },
        { months: 2, weeks: 8, upfrontPercent: 0, feePercent: 5 },
      ],
    },
    { id: 'accessory-daily-20', label: 'تا ۲۰ روز، روزانه ۰٫۱۵٪', kind: 'daily', maxDays: 20, dailyPercent: 0.15, freeDays: 0, dayOptions: [5, 10, 15, 20] },
    { id: 'mobile-daily-10', label: 'تا ۱۰ روز، روزانه ۰٫۲۵٪ (۲ روز بدون کارمزد)', kind: 'daily', maxDays: 10, dailyPercent: 0.25, freeDays: 2, dayOptions: [2, 5, 7, 10] },
    { id: 'mobile-daily-20', label: 'تا ۲۰ روز، روزانه ۰٫۱۵٪ (۱۰ روز بدون کارمزد)', kind: 'daily', maxDays: 20, dailyPercent: 0.15, freeDays: 10, dayOptions: [10, 15, 20] },
  ],
  rules: [],
};

const clamp = (value: unknown, fallback: number, min: number, max: number): number => {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? Math.min(max, Math.max(min, parsed)) : fallback;
};
const nullableId = (value: unknown): number | null => {
  const parsed = Number(value);
  return value != null && value !== '' && Number.isInteger(parsed) && parsed > 0 ? parsed : null;
};

function parseProfile(raw: unknown, index: number): TamasPayProfile | null {
  if (!raw || typeof raw !== 'object') return null;
  const value = raw as Record<string, unknown>;
  const id = typeof value.id === 'string' && value.id.trim() ? value.id.trim() : `profile-${index}`;
  const label = typeof value.label === 'string' ? value.label : id;
  if (value.kind === 'installments') {
    const terms = (Array.isArray(value.terms) ? value.terms : []).map((term: Record<string, unknown> | null) => ({
      months: Math.round(clamp(term?.months, 1, 1, 36)),
      weeks: Math.round(clamp(term?.weeks, 4, 1, 156)),
      upfrontPercent: clamp(term?.upfrontPercent, 0, 0, 100),
      feePercent: clamp(term?.feePercent, 0, 0, 100),
    })).sort((a, b) => a.months - b.months);
    return { id, label, kind: 'installments', terms };
  }
  if (value.kind === 'daily') {
    const maxDays = Math.round(clamp(value.maxDays, 10, 1, 365));
    const options = (Array.isArray(value.dayOptions) ? value.dayOptions : [maxDays])
      .map((day) => Math.round(clamp(day, maxDays, 1, maxDays)));
    return {
      id, label, kind: 'daily', maxDays,
      dailyPercent: clamp(value.dailyPercent, 0, 0, 100),
      freeDays: Math.round(clamp(value.freeDays, 0, 0, maxDays)),
      dayOptions: [...new Set(options)].sort((a, b) => a - b),
    };
  }
  return { id, label, kind: 'cash' };
}

/**
 * Rules are stored one per line, «category|brand|warehouse|audience|profile»
 * (empty = any): a few hundred rules then fit in one setting value.
 */
const compactRule = (rule: TamasPayRule): string =>
  [rule.categoryId ?? '', rule.brandId ?? '', rule.warehouse, rule.audience, rule.profileId].join('|');

function expandRule(line: string): Record<string, unknown> {
  const [categoryId, brandId, warehouse, audience, profileId] = line.split('|');
  return { categoryId, brandId, warehouse, audience, profileId };
}

/** The payment terms config as stored: Tamas Pay rules in their compact form. */
export function storablePaymentTerms<T extends { tamasPay?: TamasPayTerms }>(config: T): T | (Omit<T, 'tamasPay'> & { tamasPay: Omit<TamasPayTerms, 'rules'> & { rules: string[] } }) {
  if (!config.tamasPay) return config;
  return { ...config, tamasPay: { ...config.tamasPay, rules: config.tamasPay.rules.map(compactRule) } };
}

/** Defensive parse: a broken edit falls back to the defaults, never to free credit. */
export function parseTamasPayTerms(raw: unknown): TamasPayTerms {
  const defaults = DEFAULT_TAMAS_PAY_TERMS;
  if (!raw || typeof raw !== 'object') return structuredClone(defaults);
  const value = raw as Record<string, unknown>;
  const parsedProfiles = (Array.isArray(value.profiles) ? value.profiles : defaults.profiles)
    .map(parseProfile).filter((profile): profile is TamasPayProfile => profile !== null);
  const profiles = parsedProfiles.some((profile) => profile.id === 'cash')
    ? parsedProfiles
    : [{ id: 'cash', label: 'فقط نقدی', kind: 'cash' as const }, ...parsedProfiles];
  const known = new Set(profiles.map((profile) => profile.id));
  const profileId = (id: unknown, fallback: string) => typeof id === 'string' && known.has(id) ? id : fallback;
  const rules = (Array.isArray(value.rules) ? value.rules : []).flatMap((stored: Record<string, unknown> | string | null) => {
    const rule = typeof stored === 'string' ? expandRule(stored) : stored;
    if (!rule || typeof rule.profileId !== 'string' || !known.has(rule.profileId)) return [];
    const warehouse = rule.warehouse === 'kerman' || rule.warehouse === 'tehran' ? rule.warehouse : 'any';
    return [{
      categoryId: nullableId(rule.categoryId),
      brandId: nullableId(rule.brandId),
      warehouse,
      audience: rule.audience === 'mobile' ? 'mobile' : 'accessory',
      profileId: rule.profileId,
    } satisfies TamasPayRule];
  });
  return {
    enabled: value.enabled === true,
    defaultAccessoryProfileId: profileId(value.defaultAccessoryProfileId, 'cash'),
    defaultMobileProfileId: profileId(value.defaultMobileProfileId, 'cash'),
    profiles,
    rules,
  };
}

export interface TamasPayProductKey {
  categoryId: number | null;
  brandId: number | null;
  warehouse: TamasPayWarehouse;
  audience: PaymentAudience;
}

/** The most specific matching rule wins: category, then brand, then warehouse. */
export function tamasPayProfileFor(product: TamasPayProductKey, terms: TamasPayTerms): TamasPayProfile {
  let best: { rule: TamasPayRule; score: number } | null = null;
  for (const rule of terms.rules) {
    if (rule.audience !== product.audience) continue;
    if (rule.categoryId != null && rule.categoryId !== product.categoryId) continue;
    if (rule.brandId != null && rule.brandId !== product.brandId) continue;
    if (rule.warehouse !== 'any' && rule.warehouse !== product.warehouse) continue;
    const score = (rule.categoryId != null ? 4 : 0) + (rule.brandId != null ? 2 : 0) + (rule.warehouse !== 'any' ? 1 : 0);
    if (!best || score > best.score) best = { rule, score };
  }
  const id = best?.rule.profileId
    ?? (product.audience === 'mobile' ? terms.defaultMobileProfileId : terms.defaultAccessoryProfileId);
  return terms.profiles.find((profile) => profile.id === id)
    ?? terms.profiles.find((profile) => profile.kind === 'cash')
    ?? { id: 'cash', label: 'فقط نقدی', kind: 'cash' };
}

/** The product-card label for a profile; null when it is cash only. */
export function tamasPayCreditLabel(profile: TamasPayProfile): string | null {
  if (profile.kind === 'installments') {
    const months = Math.max(0, ...profile.terms.map((term) => term.months));
    return months > 0 ? `اعتباری تا ${months.toLocaleString('fa-IR')} ماه` : null;
  }
  if (profile.kind === 'daily') return profile.maxDays > 0 ? `اعتباری تا ${profile.maxDays.toLocaleString('fa-IR')} روز` : null;
  return null;
}

export interface TamasPayQuoteLine extends TamasPayProductKey {
  amount: number;
  /** A product-level cash-only restriction (sell type, Black Friday). */
  cashOnly?: boolean;
}

const fa = (value: number) => value.toLocaleString('fa-IR');

interface PricedPortion { amount: number; final: number; upfrontPercent: number }

/**
 * Sum per-line prices. A total with a fee is a whole 10,000-toman amount,
 * rounded up when the nearest one would fall below the cash price.
 */
function totals(portions: PricedPortion[]) {
  const base = portions.reduce((sum, portion) => sum + portion.amount, 0);
  const raw = portions.reduce((sum, portion) => sum + portion.final, 0);
  const nearest = roundedChequeAmount(raw);
  const finalAmount = raw === base ? raw : nearest >= base ? nearest : Math.ceil(raw / 10_000) * 10_000;
  const upfrontPercent = raw > 0 ? portions.reduce((sum, portion) => sum + portion.final * portion.upfrontPercent, 0) / raw : 0;
  return { base, finalAmount, upfrontPercent };
}

function cashPlan(baseAmount: number, audience: PaymentAudience, config: PaymentTermsConfig): PaymentPlanQuote {
  return {
    id: 'tp-cash', label: 'نقدی', description: 'پرداخت کامل مبلغ فاکتور به قیمت نقدی',
    audience, kind: 'cash', baseAmount, finalAmount: baseAmount, adjustmentAmount: 0,
    discountPercent: 0, serviceFeePercent: 0, upfrontPercent: 100, upfrontAmount: baseAmount, schedule: [],
    instructions: audience === 'mobile' ? config.mobile.cashAccountInstructions : config.accessory.accountInstructions,
    requiresPaymentInfo: audience === 'mobile', termMonths: null, installmentIntervalMonths: null, settlementDays: null,
  };
}

function installmentPlans(
  lines: TamasPayQuoteLine[],
  profiles: Array<Extract<TamasPayProfile, { kind: 'installments' }>>,
  audience: PaymentAudience,
  config: PaymentTermsConfig,
): PaymentPlanQuote[] {
  const common = profiles[0]!.terms.map((term) => term.months)
    .filter((months) => profiles.every((profile) => profile.terms.some((term) => term.months === months)));
  return common.flatMap((months) => {
    const termFor = (index: number) => profiles[index]!.terms.find((term) => term.months === months)!;
    const portions = lines.map((line, index) => {
      const term = termFor(index);
      return { amount: line.amount, final: line.amount + roundedPercent(line.amount, term.feePercent), upfrontPercent: term.upfrontPercent };
    });
    const { base, finalAmount, upfrontPercent } = totals(portions);
    const upfrontAmount = upfrontPercent > 0 ? chequeUpfrontAmount(finalAmount, upfrontPercent) : 0;
    const feePercent = base > 0 ? (finalAmount - base) * 100 / base : 0;
    // Different products can mean different terms; weeks follow the first line's profile.
    const weeks = termFor(0).weeks;
    const build = (weekly: boolean): PaymentPlanQuote => {
      const count = weekly ? weeks : months;
      const remaining = finalAmount - upfrontAmount;
      const amounts = chequeAmounts(remaining, remaining > 0 ? count : 0);
      const remainingPercent = finalAmount > 0 ? remaining * 100 / finalAmount : 0;
      const parts = [
        upfrontAmount > 0 ? `پیش‌پرداخت ${fa(upfrontAmount)} تومان` : 'بدون پیش‌پرداخت',
        finalAmount > base ? `${fa(finalAmount - base)} تومان هزینهٔ خدمات تماس پی` : 'بدون هزینهٔ خدمات',
      ];
      return {
        id: weekly ? `tp-w${weeks}` : `tp-m${months}`,
        label: weekly ? `سررسید هفتگی ${fa(weeks)} هفته‌ای` : `چک ${fa(months)} ماهه`,
        description: `${weekly ? 'سررسید هفتگی' : 'چک ماه‌به‌ماه'}، ${parts.join('، ')}`,
        audience, kind: 'cheque', baseAmount: base, finalAmount, adjustmentAmount: finalAmount - base,
        discountPercent: 0, serviceFeePercent: feePercent, upfrontPercent, upfrontAmount,
        schedule: amounts.map((amount, index) => ({
          dueLabel: weekly ? `هفته ${index + 1}` : `ماه ${index + 1}`,
          dueDate: null, percent: remainingPercent / count, amount, optional: false,
        })),
        instructions: config.accessory.accountInstructions,
        requiresPaymentInfo: true,
        termMonths: weekly ? null : months,
        installmentIntervalMonths: weekly ? null : 1,
        settlementDays: null,
        termWeeks: weekly ? weeks : null,
      };
    };
    return [build(false), build(true)];
  });
}

function dailyPlans(
  lines: TamasPayQuoteLine[],
  profiles: Array<Extract<TamasPayProfile, { kind: 'daily' }>>,
  audience: PaymentAudience,
  config: PaymentTermsConfig,
): PaymentPlanQuote[] {
  const maxDays = Math.min(...profiles.map((profile) => profile.maxDays));
  const days = profiles[0]!.dayOptions
    .filter((day) => day <= maxDays && profiles.every((profile) => profile.dayOptions.includes(day)));
  return days.map((settlementDays) => {
    const portions = lines.map((line, index) => {
      const profile = profiles[index]!;
      const fee = Math.max(0, settlementDays - profile.freeDays) * profile.dailyPercent;
      return { amount: line.amount, final: line.amount + roundedPercent(line.amount, fee), upfrontPercent: 0 };
    });
    const { base, finalAmount } = totals(portions);
    const feePercent = base > 0 ? (finalAmount - base) * 100 / base : 0;
    return {
      id: `tp-d${settlementDays}`,
      label: `تسویه ${fa(settlementDays)} روزه`,
      description: feePercent > 0
        ? `تسویه تا ${fa(settlementDays)} روز پس از ثبت سفارش، ${fa(finalAmount - base)} تومان هزینهٔ خدمات تماس پی`
        : `تسویه تا ${fa(settlementDays)} روز پس از ثبت سفارش، بدون هزینهٔ خدمات`,
      audience, kind: 'daily', baseAmount: base, finalAmount, adjustmentAmount: finalAmount - base,
      discountPercent: 0, serviceFeePercent: feePercent, upfrontPercent: null, upfrontAmount: null,
      schedule: [{ dueLabel: `روز ${settlementDays}`, dueDate: null, percent: 100, amount: finalAmount, optional: false }],
      instructions: audience === 'mobile' ? config.mobile.dailyAccountInstructions : config.accessory.accountInstructions,
      requiresPaymentInfo: false,
      termMonths: null, installmentIntervalMonths: null, settlementDays,
    };
  });
}

/** Cash is always offered; credit plans are those every line of the invoice allows. */
export function buildTamasPayQuote(lines: TamasPayQuoteLine[], config: PaymentTermsConfig, terms: TamasPayTerms): PaymentTermsQuoteResult {
  const baseAmount = lines.reduce((sum, line) => sum + line.amount, 0);
  const audiences = [...new Set(lines.map((line) => line.audience))];
  if (audiences.length > 1) {
    return {
      audience: 'mixed', baseAmount, plans: [],
      message: 'برای استفاده از شرایط پرداخت، کالاهای موبایل و جانبی را در دو سفارش جدا ثبت کنید.',
    };
  }
  const audience = audiences[0] ?? null;
  if (!audience) return { audience: null, baseAmount, plans: [] };
  const cash = cashPlan(baseAmount, audience, config);
  const profiles = lines.map((line) => line.cashOnly ? null : tamasPayProfileFor(line, terms));

  if (profiles.some((profile) => !profile || profile.kind === 'cash')) {
    const all = profiles.every((profile) => !profile || profile.kind === 'cash');
    return {
      audience, baseAmount, plans: [cash], enforcedSettlement: true, settlementPolicy: 'cash_only',
      message: all
        ? 'کالاهای این فاکتور فقط به‌صورت نقدی تسویه می‌شوند.'
        : 'این فاکتور کالای فقط نقدی دارد؛ برای خرید اعتباری بقیهٔ کالاها، آن‌ها را در فاکتور جدا ثبت کنید.',
    };
  }
  const installments = profiles.filter((profile) => profile!.kind === 'installments') as Array<Extract<TamasPayProfile, { kind: 'installments' }>>;
  const daily = profiles.filter((profile) => profile!.kind === 'daily') as Array<Extract<TamasPayProfile, { kind: 'daily' }>>;
  if (installments.length === lines.length) {
    return { audience, baseAmount, plans: [cash, ...installmentPlans(lines, installments, audience, config)] };
  }
  if (daily.length === lines.length) {
    return { audience, baseAmount, plans: [cash, ...dailyPlans(lines, daily, audience, config)] };
  }
  return {
    audience, baseAmount, plans: [cash],
    message: 'شرایط اعتباری کالاهای این فاکتور یکسان نیست؛ برای خرید اعتباری، کالاهای اقساطی و روزانه را در فاکتورهای جدا ثبت کنید.',
  };
}

/* ------------------------------------------------------------------ *
 * Importing the «TamasPay - Plan» sheet
 * ------------------------------------------------------------------ */

export interface TamasPayNamed { id: number; name: string; faName?: string | null }

const persianKey = (value: string) => value
  .replace(/ي/g, 'ی').replace(/ك/g, 'ک')
  .replace(/[\s‌‏‎]+/g, '')
  .toLowerCase();
const latinKey = (value: string) => value.toUpperCase().replace(/[^A-Z0-9]/g, '');

/** Sheet spellings that differ from the catalogue's. */
const CATEGORY_ALIASES: Record<string, string> = {
  [persianKey('گیمینگ')]: persianKey('لوازم جانبی گیمینگ'),
  [persianKey('میکروفون تولید محتوا')]: persianKey('میکروفون محتوا'),
};
const BRAND_ALIASES: Record<string, string> = {
  OXYGEN: 'OXIGEN',
  HANOOFER: 'HANOFER',
  SUPERX: 'OGSUPERX',
  OVOGSUPERX: 'OGSUPERX',
  OG: 'OGOVOG',
};

export interface TamasPaySheetImport {
  rules: TamasPayRule[];
  /** Rows that could not be mapped, for the admin to review. */
  warnings: string[];
}

/** Which profile a sheet row describes, from its settlement and fee wording. */
export function tamasPaySheetProfile(settlement: string, fees: string[], audience: PaymentAudience): string | null {
  const text = [settlement, ...fees].join(' ').replace(/[۰-۹]/g, (digit) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(digit)));
  if (/روزانه/.test(text)) {
    if (/0?\.25/.test(text)) return 'mobile-daily-10';
    return audience === 'mobile' ? 'mobile-daily-20' : 'accessory-daily-20';
  }
  if (/تا\s*2\s*ماه/.test(settlement)) return 'installments-2m';
  if (/تا\s*6\s*ماه|پیش\s*پرداخت/.test(text)) return 'installments-6m';
  if (/فقط\s*نقدی/.test(text) || settlement.trim() === '-' || settlement.trim() === '') return 'cash';
  return null;
}

/**
 * Read one tab of the sheet. The non-mobile tab has a title row per category
 * followed by its own header; the phone tab is a single table.
 */
export function parseTamasPaySheet(
  rows: string[][],
  context: { audience: PaymentAudience; categories: TamasPayNamed[]; brands: TamasPayNamed[] },
): TamasPaySheetImport {
  const categories = new Map(context.categories.map((category) => [persianKey(category.faName ?? category.name), category.id]));
  const brands = new Map<string, number>();
  for (const brand of context.brands) {
    brands.set(latinKey(brand.name), brand.id);
    if (brand.faName) brands.set(persianKey(brand.faName), brand.id);
  }
  const rules: TamasPayRule[] = [];
  const warnings: string[] = [];
  const seen = new Map<string, string>();
  let categoryId: number | null = null;
  let categoryName = '';
  let columns: { brand: number; warehouse: number; settlement: number; fees: number } | null = null;

  rows.forEach((raw, index) => {
    const row = raw.map((cell) => String(cell ?? '').trim());
    const filled = row.filter(Boolean);
    if (filled.length === 0) return;
    const header = row.findIndex((cell) => /^برند/.test(cell));
    if (header >= 0) {
      const at = (pattern: RegExp) => row.findIndex((cell) => pattern.test(cell));
      columns = { brand: header, warehouse: at(/^انبار/), settlement: at(/^تسویه/), fees: at(/^هزینه خدمات/) };
      return;
    }
    if (context.audience === 'accessory' && filled.length === 1 && row[0]) {
      const key = persianKey(row[0]);
      categoryName = row[0];
      categoryId = categories.get(CATEGORY_ALIASES[key] ?? key) ?? null;
      if (categoryId == null) warnings.push(`دستهٔ «${row[0]}» در سایت پیدا نشد؛ ردیف‌هایش وارد نشدند.`);
      return;
    }
    if (!columns || !row[columns.brand]) return;
    if (context.audience === 'accessory' && categoryId == null) return;
    const brandName = row[columns.brand]!;
    const latin = latinKey(brandName);
    const brandId = latin === 'OTHER' || brandName === 'متفرقه'
      ? null
      : brands.get(BRAND_ALIASES[latin] ?? latin) ?? brands.get(persianKey(brandName)) ?? undefined;
    if (brandId === undefined) {
      warnings.push(`ردیف ${index + 1}: برند «${brandName}»${categoryName ? ` در «${categoryName}»` : ''} در سایت پیدا نشد.`);
      return;
    }
    const warehouseText = columns.warehouse >= 0 ? row[columns.warehouse] ?? '' : '';
    const warehouse: TamasPayRule['warehouse'] = /کرمان/.test(warehouseText) ? 'kerman' : /تهران/.test(warehouseText) ? 'tehran' : 'any';
    const settlement = columns.settlement >= 0 ? row[columns.settlement] ?? '' : '';
    const fees = columns.fees >= 0 ? row.slice(columns.fees) : [];
    const profileId = tamasPaySheetProfile(settlement, fees, context.audience);
    if (!profileId) {
      warnings.push(`ردیف ${index + 1}: شرایط «${settlement}» برای «${brandName}» شناخته نشد.`);
      return;
    }
    const key = `${categoryId}|${brandId}|${warehouse}`;
    const earlier = seen.get(key);
    if (earlier) {
      if (earlier !== profileId) warnings.push(`ردیف ${index + 1}: «${brandName}»${categoryName ? ` در «${categoryName}»` : ''} دو بار با شرایط متفاوت آمده؛ ردیف اول ملاک است.`);
      return;
    }
    seen.set(key, profileId);
    rules.push({ categoryId, brandId, warehouse, audience: context.audience, profileId });
  });
  return { rules, warnings };
}
