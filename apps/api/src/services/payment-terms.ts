import {
  BLACK_FRIDAY_RIBBON,
  DEFAULT_PAYMENT_TERMS_CONFIG,
  DEFAULT_TAMAS_PAY_TERMS,
  PAYMENT_TERMS_SETTING_KEY,
  buildPaymentTermsQuote,
  buildRestrictedPaymentTermsQuote,
  buildChequePlanQuote,
  buildTamasPayQuote,
  combineAlignedPaymentPlans,
  flashSalePrice,
  hasWarehousePriceDifference,
  loyaltyRegularPrice,
  loyaltyUnitPrice,
  loyaltyWarehouseRegular,
  parsePaymentTermsConfig,
  paymentAudienceForCategory,
  repricePaymentPlan,
  settlementPolicyFromSellType,
  tamasPayCreditLabel,
  tamasPayProfileFor,
  warehouseUnitPrice,
  type AccessoryPaymentCampaign,
  type ChequePlanAccess,
  type FlashSaleConfig,
  type LoyaltyPricing,
  type PaymentPlanQuote,
  type PaymentTermsConfig,
  type PaymentTermsQuoteResult,
  type ProductDTO,
  type TamasPayWarehouse,
  type Warehouse,
} from '@tamas/shared';
import { getSetting } from './settings.js';
import { getChequePlanConfig } from './cheque-plan-config.js';
import { getFestivalState } from './festival.js';
import { campaignPaymentTerms } from './campaign-payment-terms.js';
import { badRequest } from '../lib/errors.js';

export interface PaymentTermsProductLine {
  categoryId: number | null;
  price: number;
  qty: number;
  sellType: string | null;
  ribbon?: string | null;
  campaignEligible?: boolean;
  tehranMobileCash?: boolean;
  /** Tamas Pay terms depend on the brand and the warehouse the line ships from. */
  brandId?: number | null;
  warehouse?: TamasPayWarehouse;
  /**
   * The product's price before its own discount (its struck-out price). That
   * discount is for cash only: other plans charge this price for the line.
   */
  originalPrice?: number | null;
  /** What a customer-club price took off one unit, on cash and on credit plans; unset without one. */
  clubSaving?: { cash: number; credit: number };
}

/** The warehouse a line ships from; «site» lines go from Kerman while it has stock. */
export function lineWarehouse(
  product: { kermanStock: number; tehranStock: number },
  warehouse: Warehouse | undefined,
): TamasPayWarehouse {
  if (warehouse === 'kerman' || warehouse === 'tehran') return warehouse;
  return product.kermanStock > 0 || product.tehranStock <= 0 ? 'kerman' : 'tehran';
}

export function isTehranMobileCash(
  product: { categoryId: number | null; tehranStock: number },
  warehouse: Warehouse | undefined,
  config: PaymentTermsConfig,
): boolean {
  return paymentAudienceForCategory(product.categoryId, config) === 'mobile'
    && (warehouse === 'tehran' || ((warehouse === 'site' || warehouse === undefined) && product.tehranStock > 0));
}

/** The phone cheque plan while it is switched on. */
function chequePlanOf(config: PaymentTermsConfig) {
  return config.enabled && config.chequePlan?.enabled ? config.chequePlan : null;
}

const chequePlanBrand = (product: { brandId?: number | null }, config: PaymentTermsConfig): boolean =>
  product.brandId != null && Boolean(config.chequePlan?.brandIds?.includes(product.brandId));

/** The card's payment tag per warehouse, from the Tamas Pay table; undefined while the table is off. */
export function productCreditTerms(
  product: { categoryId: number | null; brandId: number | null; sellType: string | null; ribbon: string | null },
  config: PaymentTermsConfig,
): ProductDTO['creditTerms'] {
  const terms = config.tamasPay;
  const audience = paymentAudienceForCategory(product.categoryId, config);
  if (audience === 'mobile' && chequePlanOf(config)) {
    // Phones are on the cheque plan or cash only; Tehran phones are always cash.
    const eligible = chequePlanBrand(product, config) && product.ribbon !== BLACK_FRIDAY_RIBBON
      && settlementPolicyFromSellType(product.sellType) !== 'cash_only';
    return { kerman: eligible ? 'چک دیجیتال کوتاه‌مدت' : null, tehran: null };
  }
  if (!config.enabled || !terms?.enabled) return undefined;
  const cashOnly = product.ribbon === BLACK_FRIDAY_RIBBON || settlementPolicyFromSellType(product.sellType) === 'cash_only';
  const label = (warehouse: TamasPayWarehouse) => cashOnly || (audience === 'mobile' && warehouse === 'tehran')
    ? null
    : tamasPayCreditLabel(tamasPayProfileFor({ categoryId: product.categoryId, brandId: product.brandId, warehouse, audience }, terms));
  return { kerman: label('kerman'), tehran: label('tehran') };
}

/**
 * Which warehouses the card tags as credit («اعتباری …») rather than «فقط نقدی».
 * While the Tamas Pay table is off, the free-text sell type decides, as the old
 * credit filter did.
 */
export function productCreditWarehouses(
  product: Parameters<typeof productCreditTerms>[0],
  config: PaymentTermsConfig,
): { kerman: boolean; tehran: boolean } {
  const terms = productCreditTerms(product, config);
  if (terms) return { kerman: terms.kerman != null, tehran: terms.tehran != null };
  const credit = /اعتبار|چک/.test(product.sellType ?? '');
  return { kerman: credit, tehran: credit };
}

/** The product's struck-out price when its discount applies to this line's price, else null. */
export function cashOnlyOriginalPrice(product: { price: number; oldPrice: number | null }, linePrice: number): number | null {
  return product.oldPrice != null && product.oldPrice > product.price && linePrice === product.price ? product.oldPrice : null;
}

export function orderLinePrices(
  product: { productId: string; price: number; oldPrice: number | null; kermanStock: number; tehranStock: number },
  warehouse: Warehouse | undefined,
  flashSale: FlashSaleConfig,
  now: Date,
  club: LoyaltyPricing | null = null,
): Pick<PaymentTermsProductLine, 'clubSaving'> & { price: number; originalPrice: number | null } {
  if (warehouse === 'site' && hasWarehousePriceDifference(product)) {
    throw badRequest('این کالا در هر دو انبار موجود است. لطفاً انبار تهران یا کرمان را برای آن انتخاب کنید.');
  }
  const base = flashSalePrice(flashSale, product.productId, product.price, now) ?? product.price;
  const original = cashOnlyOriginalPrice(product, base);
  const price = warehouseUnitPrice(base, product, warehouse);
  const warehouseOriginal = original === null ? null : warehouseUnitPrice(original, product, warehouse);
  const originalPrice = original !== null && warehouseOriginal !== null && warehouseOriginal <= price
    ? price + (original - base) : warehouseOriginal;
  if (!club) return { price, originalPrice };
  // The daily sale is measured from the product's own price, its struck-out price from the older one.
  const regular = base === product.price ? loyaltyRegularPrice(product) : product.price;
  const unit = loyaltyUnitPrice({ price, originalPrice, regular: loyaltyWarehouseRegular(regular, base, product, warehouse) }, club);
  return {
    price: unit.price,
    originalPrice: unit.originalPrice,
    ...(unit.cashSaving > 0 || unit.creditSaving > 0 ? { clubSaving: { cash: unit.cashSaving, credit: unit.creditSaving } } : {}),
  };
}

/** What the club price saves over these lines when they are paid in cash or on a credit plan. */
export function clubSavings(lines: PaymentTermsProductLine[]): { cash: number; credit: number } {
  return lines.reduce((sum, line) => ({
    cash: sum.cash + (line.clubSaving?.cash ?? 0) * line.qty,
    credit: sum.credit + (line.clubSaving?.credit ?? 0) * line.qty,
  }), { cash: 0, credit: 0 });
}

export interface CashOnlyDiscountSplit {
  /** Lines without a cash-only product discount, at their price. */
  regularBase: number;
  /** Discounted lines at their (discounted) price. */
  discountedBase: number;
  /** The same discounted lines at their original price. */
  originalTotal: number;
}

export function cashOnlyDiscountSplit(lines: PaymentTermsProductLine[]): CashOnlyDiscountSplit {
  const split = { regularBase: 0, discountedBase: 0, originalTotal: 0 };
  for (const line of lines) {
    const amount = line.price * line.qty;
    if (line.originalPrice != null && line.originalPrice > line.price) {
      split.discountedBase += amount;
      split.originalTotal += line.originalPrice * line.qty;
    } else {
      split.regularBase += amount;
    }
  }
  return split;
}

/**
 * A product's own discount (struck-out price) is a cash price. On any other
 * plan — cheque, weekly, daily — those lines simply lose the discount and are
 * charged their original price, with no plan fee added on top; the rest of
 * the invoice is priced by the plan as before. Cash plans are unchanged.
 */
export function withCashOnlyProductDiscounts(plan: PaymentPlanQuote, split: CashOnlyDiscountSplit): PaymentPlanQuote {
  if (plan.kind === 'cash' || plan.components?.length) return plan;
  if (split.discountedBase <= 0 || split.originalTotal <= split.discountedBase) return plan;
  const restoredDiscountAmount = split.originalTotal - split.discountedBase;
  // Kept as a percentage so later repricing (discount codes, admin edits) keeps restoring the discount.
  const restorePercent = (split.originalTotal / split.discountedBase - 1) * 100;
  const flat = repricePaymentPlan(
    { ...plan, discountPercent: 0, serviceFeePercent: restorePercent, components: undefined, alignedComponents: undefined },
    split.discountedBase,
  );
  const keep = {
    id: plan.id,
    label: plan.label,
    description: plan.description,
    instructions: plan.instructions,
    requiresPaymentInfo: plan.requiresPaymentInfo,
    restoredDiscountAmount,
  };
  if (split.regularBase <= 0) return { ...flat, ...keep };
  const regular = repricePaymentPlan(plan, split.regularBase);
  const combined = combineAlignedPaymentPlans(regular, flat);
  return {
    ...combined,
    ...keep,
    // Optional (unpriced) instalments stay unpriced.
    schedule: combined.schedule.map((item, index) => (
      regular.schedule[index]?.amount == null && flat.schedule[index]?.amount == null
        ? { ...item, amount: null, percent: regular.schedule[index]?.percent ?? null }
        : item
    )),
  };
}

export async function getPaymentTermsConfig(): Promise<PaymentTermsConfig> {
  const [raw, festival, chequePlan] = await Promise.all([
    getSetting(PAYMENT_TERMS_SETTING_KEY),
    getFestivalState(),
    getChequePlanConfig(),
  ]);
  return {
    ...parsePaymentTermsConfig(raw),
    festivalActive: festival.festivalPaymentTerms && !festival.paymentProfile,
    activeAccessoryFestival: festival.paymentProfile,
    ...(chequePlan.enabled ? { chequePlan } : {}),
  };
}

function quoteForLines(
  lines: PaymentTermsProductLine[],
  config: PaymentTermsConfig,
  cashOnly = lines.some((line) => line.ribbon === BLACK_FRIDAY_RIBBON),
): PaymentTermsQuoteResult {
  if (cashOnly) {
    const regular = buildPaymentTermsQuote(
      lines.reduce((sum, line) => sum + line.price * line.qty, 0),
      lines.map((line) => paymentAudienceForCategory(line.categoryId, config)),
      config,
    );
    return {
      ...regular,
      plans: regular.plans.filter((plan) => plan.kind === 'cash'),
      enforcedSettlement: true,
      settlementPolicy: 'cash_only',
      message: 'این سفارش فقط نقدی تسویه می‌شود.',
    };
  }
  return buildRestrictedPaymentTermsQuote(lines.map((line) => ({
    amount: line.price * line.qty,
    audience: paymentAudienceForCategory(line.categoryId, config),
    sellType: line.sellType,
  })), config);
}

function sameSettlementSchedule(a: PaymentPlanQuote, b: PaymentPlanQuote): boolean {
  if (a.kind === 'cash' || b.kind === 'cash') return a.kind === b.kind;
  return a.kind === 'cheque' && b.kind === 'cheque' && !a.components && !b.components
    && a.termMonths === b.termMonths && (a.termWeeks ?? null) === (b.termWeeks ?? null)
    && a.installmentIntervalMonths === b.installmentIntervalMonths;
}

/**
 * With Tamas Pay a product discount (or special-sale price) is a cash price:
 * credit plans charge those lines their regular price plus the Tamas Pay fee.
 */
function tamasPayQuote(lines: PaymentTermsProductLine[], config: PaymentTermsConfig): PaymentTermsQuoteResult {
  const split = cashOnlyDiscountSplit(lines);
  const regularPriced = lines.map((line) => (
    line.originalPrice != null && line.originalPrice > line.price ? { ...line, price: line.originalPrice } : line
  ));
  const quote = quoteBeforeProductDiscounts(regularPriced, config);
  if (split.discountedBase <= 0) return quote;
  const cashBase = split.regularBase + split.discountedBase;
  const restoredDiscountAmount = split.originalTotal - split.discountedBase;
  return {
    ...quote,
    baseAmount: cashBase,
    plans: quote.plans.map((plan) => plan.kind === 'cash'
      ? { ...plan, baseAmount: cashBase, finalAmount: cashBase, adjustmentAmount: 0, upfrontAmount: cashBase }
      : {
        ...plan,
        baseAmount: cashBase,
        adjustmentAmount: plan.finalAmount - cashBase,
        // Relative to the cash total, so repricing an order keeps the same amount.
        serviceFeePercent: cashBase > 0 ? (plan.finalAmount - cashBase) * 100 / cashBase : 0,
        restoredDiscountAmount,
      }),
  };
}

/**
 * While the phone cheque plan is on, phones have it or cash and nothing else:
 * eligible brands may use it, every other phone is cash only. `access` is the
 * buyer's own limit and term; callers that cannot place such an order (the
 * bot, a staff edit) leave it out and get the cash plan alone.
 */
function phoneChequeQuote(lines: PaymentTermsProductLine[], config: PaymentTermsConfig, access: ChequePlanAccess | undefined): PaymentTermsQuoteResult | null {
  const plan = chequePlanOf(config);
  if (!plan || lines.length === 0 || lines.some((line) => paymentAudienceForCategory(line.categoryId, config) !== 'mobile')) return null;
  const cash = buildTamasPayQuote(lines.map((line) => ({
    amount: line.price * line.qty, categoryId: line.categoryId, brandId: line.brandId ?? null,
    warehouse: line.warehouse ?? 'kerman', audience: 'mobile', cashOnly: true,
  })), config, DEFAULT_TAMAS_PAY_TERMS);
  const eligible = lines.map((line) => chequePlanBrand(line, config) && line.ribbon !== BLACK_FRIDAY_RIBBON
    && !line.tehranMobileCash && settlementPolicyFromSellType(line.sellType) !== 'cash_only');
  if (!eligible.every(Boolean)) {
    return eligible.some(Boolean)
      ? { ...cash, message: 'این فاکتور گوشی فقط نقدی دارد؛ چک دیجیتال فقط برای گوشی‌های سامسونگ و شیائومی مشمول طرح است.' }
      : cash;
  }
  const { audience, baseAmount, plans } = cash;
  if (!access) return { audience, baseAmount, plans };
  const split = cashOnlyDiscountSplit(lines);
  return {
    audience, baseAmount,
    plans: [...plans, buildChequePlanQuote(
      baseAmount,
      { limit: access.limit, days: access.days, feePercentDaily: plan.dailyFeePercent },
      'چک دیجیتال را پس از پرداخت هزینهٔ خدمات و مبلغ نقدی در تماس پی ثبت کنید. سفارش پس از تأیید چک و امضای قرارداد نهایی می‌شود.',
      Math.max(0, split.originalTotal - split.discountedBase),
    )],
  };
}

export function quotePaymentTerms(
  lines: PaymentTermsProductLine[],
  config: PaymentTermsConfig,
  campaign?: AccessoryPaymentCampaign,
  chequeAccess?: ChequePlanAccess,
): PaymentTermsQuoteResult {
  const phones = phoneChequeQuote(lines, config, chequeAccess);
  if (phones) return phones;
  if (config.enabled && config.tamasPay?.enabled) return tamasPayQuote(lines, config);
  const quote = quoteBeforeProductDiscounts(lines, config, campaign);
  const split = cashOnlyDiscountSplit(lines);
  if (split.discountedBase <= 0) return quote;
  return { ...quote, plans: quote.plans.map((plan) => withCashOnlyProductDiscounts(plan, split)) };
}

function quoteBeforeProductDiscounts(lines: PaymentTermsProductLine[], config: PaymentTermsConfig, campaign?: AccessoryPaymentCampaign): PaymentTermsQuoteResult {
  if (config.enabled && config.tamasPay?.enabled) {
    // Prices are cash prices; credit is priced from the Tamas Pay table, never discounted.
    return buildTamasPayQuote(lines.map((line) => ({
      amount: line.price * line.qty,
      categoryId: line.categoryId,
      brandId: line.brandId ?? null,
      warehouse: line.warehouse ?? 'kerman',
      audience: paymentAudienceForCategory(line.categoryId, config),
      cashOnly: line.ribbon === BLACK_FRIDAY_RIBBON || line.tehranMobileCash
        || settlementPolicyFromSellType(line.sellType) === 'cash_only',
    })), config, config.tamasPay);
  }
  if (lines.some((line) => line.tehranMobileCash)) {
    const configuredCash = config.mobile.rules.find((rule) => rule.days === 0)
      ?? DEFAULT_PAYMENT_TERMS_CONFIG.mobile.rules[0]!;
    const quote = buildPaymentTermsQuote(
      lines.reduce((sum, line) => sum + line.price * line.qty, 0),
      lines.map((line) => paymentAudienceForCategory(line.categoryId, config)),
      { ...config, enabled: true, mobile: { ...config.mobile, enabled: true, rules: [{
        ...configuredCash, enabled: true, label: 'نقدی', totalServicePercent: 0, installments: [],
      }] } },
    );
    return quote.audience === 'mobile' ? {
      ...quote, enforcedSettlement: true, settlementPolicy: 'cash_only',
      message: 'موبایل‌های انبار تهران فقط نقدی تسویه می‌شوند.',
    } : quote;
  }
  if (!campaign) return quoteForLines(lines, config);
  const eligible = lines.filter((line) => line.campaignEligible && paymentAudienceForCategory(line.categoryId, config) === 'accessory');
  if (eligible.length === 0) return quoteForLines(lines, config);

  const specialConfig = campaignPaymentTerms(config, campaign);
  if (eligible.length === lines.length) {
    const quote = quoteForLines(lines, specialConfig);
    return { ...quote, plans: quote.plans.map((plan) => plan.components ? { ...plan, id: `${campaign}-${plan.id}` } : plan) };
  }

  const regular = quoteForLines(lines, config);
  if (regular.audience !== 'accessory' || !config.enabled || !config.accessory.enabled) return regular;
  const standardLines = lines.filter((line) => !line.campaignEligible);
  const cashOnly = lines.some((line) => line.ribbon === BLACK_FRIDAY_RIBBON);
  const standardQuote = quoteForLines(standardLines, config, cashOnly);
  const specialQuote = quoteForLines(eligible, specialConfig, cashOnly);
  const plans = specialQuote.plans.flatMap((plan) => {
    const standardPlan = standardQuote.plans.find((candidate) => sameSettlementSchedule(plan, candidate));
    return standardPlan ? [combineAlignedPaymentPlans(plan, standardPlan)] : [];
  });
  const message = 'برای دسترسی به همهٔ طرح‌های جشنواره، کالاهای مشمول را در فاکتور جدا ثبت کنید.';
  if (!plans.length) return { ...regular, message: [regular.message, message].filter(Boolean).join(' ') };
  return { ...regular, plans, message: [regular.message, message].filter(Boolean).join(' ') };
}

export function blackFridayCashSelectionAllowed(
  lines: Pick<PaymentTermsProductLine, 'ribbon'>[],
  quote: PaymentTermsQuoteResult,
  paymentPlanId: string | undefined,
  paymentMethod: string | undefined,
): boolean {
  if (!lines.some((line) => line.ribbon === BLACK_FRIDAY_RIBBON)) return true;
  if (paymentMethod === 'wallet' || paymentMethod === 'credit_weekly') return false;
  return Boolean(paymentPlanId && quote.plans.some((plan) => plan.id === paymentPlanId && plan.kind === 'cash'));
}

export function selectPaymentPlan(
  quote: PaymentTermsQuoteResult,
  paymentPlanId: string | undefined,
): PaymentPlanQuote | null {
  if (!paymentPlanId) return null;
  return quote.plans.find((plan) => plan.id === paymentPlanId) ?? null;
}
