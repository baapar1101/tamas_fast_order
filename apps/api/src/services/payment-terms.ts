import {
  BLACK_FRIDAY_RIBBON,
  PAYMENT_TERMS_SETTING_KEY,
  buildPaymentTermsQuote,
  buildRestrictedPaymentTermsQuote,
  combineAlignedPaymentPlans,
  parsePaymentTermsConfig,
  paymentAudienceForCategory,
  type AccessoryPaymentCampaign,
  type PaymentPlanQuote,
  type PaymentTermsConfig,
  type PaymentTermsQuoteResult,
} from '@tamas/shared';
import { getSetting } from './settings.js';
import { getFestivalState } from './festival.js';
import { campaignPaymentTerms } from './campaign-payment-terms.js';

export interface PaymentTermsProductLine {
  categoryId: number | null;
  price: number;
  qty: number;
  sellType: string | null;
  ribbon?: string | null;
  campaignEligible?: boolean;
}

export async function getPaymentTermsConfig(): Promise<PaymentTermsConfig> {
  const [raw, festival] = await Promise.all([
    getSetting(PAYMENT_TERMS_SETTING_KEY),
    getFestivalState(),
  ]);
  return {
    ...parsePaymentTermsConfig(raw),
    festivalActive: festival.festivalPaymentTerms && !festival.paymentProfile,
    activeAccessoryFestival: festival.paymentProfile,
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

export function quotePaymentTerms(lines: PaymentTermsProductLine[], config: PaymentTermsConfig, campaign?: AccessoryPaymentCampaign): PaymentTermsQuoteResult {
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
