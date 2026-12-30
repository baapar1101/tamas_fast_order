import { and, inArray, isNull } from 'drizzle-orm';
import { extendPaymentPlan, loyaltyPlanExtension, paymentAudienceForCategory, type ChequePlanAccess, type LoyaltyBenefits, type PaymentPlanQuote, type PaymentTermsQuoteResult, type Warehouse } from '@tamas/shared';
import { db } from '../db/client.js';
import { products } from '../db/schema.js';
import { badRequest } from '../lib/errors.js';
import { syncKermanPriceRule } from './settings.js';
import { clubSavings, getPaymentTermsConfig, isTehranMobileCash, lineWarehouse, orderLinePrices, quotePaymentTerms } from './payment-terms.js';
import { getPaymentRoutingConfig, securePaymentPlan } from './payment-routing.js';
import { getFlashSaleConfig } from './flash-sale.js';
import { checkoutCampaignAt, getPointsCampaignConfig } from './points-campaign.js';
import { loyaltyGroups, loyaltyLinePricing } from './loyalty/index.js';
import { accessoryPaymentCampaign, campaignPaymentEligibleProducts } from './campaign-payment-terms.js';

export interface CartQuoteItem {
  productId: string;
  qty: number;
  warehouse?: Warehouse;
}

/**
 * A cart that is cash only because of some of its lines. Checkout offers the
 * credit plans of the other lines and places those lines and the cash-only
 * ones as two invoices in one step.
 */
export interface CartCreditSplit {
  /** Indexes into the quoted items. */
  cashItems: number[];
  creditItems: number[];
  cashBaseAmount: number;
  creditBaseAmount: number;
  /** Credit plans for the credit items only (never the cash plan). */
  plans: PaymentPlanQuote[];
}

export type CartPaymentQuote = PaymentTermsQuoteResult & {
  plans: PaymentPlanQuote[];
  partitions: Array<PaymentTermsQuoteResult & { productIds: string[] }>;
  creditSplit?: CartCreditSplit;
  /** The customer-club benefits these prices and plans already include. */
  club?: CartClubBenefits;
};

export interface CartClubBenefits extends Pick<LoyaltyBenefits, 'tier' | 'label' | 'freeShipping' | 'freeShippingMinimum' | 'stacking'> {
  /** What the club price takes off the goods, paid in cash and on a credit plan. */
  cashSaving: number;
  creditSaving: number;
}

type QuotedLine = Parameters<typeof quotePaymentTerms>[0][number];

/** Splits a cash-only quote into its cash-only lines and lines that could go on credit. */
export function creditSplitFor(
  quote: PaymentTermsQuoteResult,
  lines: QuotedLine[],
  quoteLines: (lines: QuotedLine[]) => PaymentTermsQuoteResult,
): CartCreditSplit | undefined {
  if (quote.audience === 'mixed' || lines.length < 2) return undefined;
  if (quote.plans.some((plan) => plan.kind !== 'cash')) return undefined;
  const creditItems: number[] = [];
  const cashItems: number[] = [];
  lines.forEach((line, index) => {
    (quoteLines([line]).plans.some((plan) => plan.kind !== 'cash') ? creditItems : cashItems).push(index);
  });
  if (creditItems.length === 0 || cashItems.length === 0) return undefined;
  const creditQuote = quoteLines(creditItems.map((index) => lines[index]!));
  const plans = creditQuote.plans.filter((plan) => plan.kind !== 'cash');
  if (plans.length === 0) return undefined;
  const cashQuote = quoteLines(cashItems.map((index) => lines[index]!));
  return { cashItems, creditItems, cashBaseAmount: cashQuote.baseAmount, creditBaseAmount: creditQuote.baseAmount, plans };
}

/**
 * The settlement options of a cart, priced from the database. The storefront
 * checkout (`POST /payment/terms/quote`) and the customer bot both call this,
 * so the cash-only Black Friday rule and the category audiences apply alike.
 * `club` is the buyer's customer-club benefits, or the ones an order was placed with.
 * `chequeAccess` offers the phone cheque plan at that limit and term; without it the plan is left out.
 */
export async function quoteCartPaymentTerms(items: CartQuoteItem[], club: LoyaltyBenefits | null = null, chequeAccess?: ChequePlanAccess): Promise<CartPaymentQuote> {
  await syncKermanPriceRule();
  const ids = [...new Set(items.map((item) => item.productId))];
  const rows = await db.select({
    productId: products.productId,
    categoryId: products.categoryId,
    brandId: products.brandId,
    type: products.type,
    bundleItems: products.bundleItems,
    deletedAt: products.deletedAt,
    price: products.price,
    oldPrice: products.oldPrice,
    sellType: products.sellType,
    ribbon: products.ribbon,
    status: products.status,
    kermanStock: products.kermanStock,
    tehranStock: products.tehranStock,
  }).from(products).where(and(inArray(products.productId, ids), isNull(products.deletedAt)));
  if (rows.length !== ids.length || rows.some((row) => row.status !== 'active')) {
    throw badRequest('یکی از کالاهای سبد دیگر قابل سفارش نیست. سبد خرید را تازه‌سازی کنید.');
  }
  const [config, routing, campaign, flashSale] = await Promise.all([
    getPaymentTermsConfig(), getPaymentRoutingConfig(), getPointsCampaignConfig(), getFlashSaleConfig(),
  ]);
  const now = new Date();
  const paymentCampaign = accessoryPaymentCampaign(config, checkoutCampaignAt(campaign, now).yalda);
  let campaignEligible: ReadonlySet<string> | undefined;
  if (paymentCampaign) {
    const productMap = new Map(rows.map((row) => [row.productId, row]));
    const missingParts = [...new Set(rows.flatMap((row) => row.type === 'bundle'
      ? (row.bundleItems ?? []).map((item) => item.productId) : []))].filter((id) => !productMap.has(id));
    if (missingParts.length) {
      const parts = await db.select().from(products).where(inArray(products.productId, missingParts));
      for (const part of parts) productMap.set(part.productId, part);
    }
    campaignEligible = await campaignPaymentEligibleProducts(db, productMap, config);
  }
  const byId = new Map(rows.map((row) => [row.productId, row]));
  const clubPricing = loyaltyLinePricing(club, await loyaltyGroups());
  const paymentLines = items.map((item) => {
    const row = byId.get(item.productId)!;
    return {
      productId: row.productId,
      categoryId: row.categoryId,
      ...orderLinePrices(row, item.warehouse, flashSale, now, clubPricing(row)),
      qty: item.qty,
      sellType: row.sellType,
      ribbon: row.ribbon,
      campaignEligible: campaignEligible?.has(row.productId),
      tehranMobileCash: isTehranMobileCash(row, item.warehouse, config),
      brandId: row.brandId,
      warehouse: lineWarehouse(row, item.warehouse),
    };
  });
  const quote = quotePaymentTerms(paymentLines, config, paymentCampaign, chequeAccess);
  const finishPlans = (plans: PaymentPlanQuote[], audience: PaymentTermsQuoteResult['audience']) => plans
    .map((plan) => securePaymentPlan(extendPaymentPlan(plan, loyaltyPlanExtension(club, audience)), routing).plan);
  // Additive metadata for native checkout: mixed carts become separate invoices.
  // The server, not a category-name heuristic on the phone, owns this decision.
  const partitions = (['mobile', 'accessory'] as const).flatMap((audience) => {
    const partitionRows = paymentLines.filter((row) => paymentAudienceForCategory(row.categoryId, config) === audience);
    if (partitionRows.length === 0) return [];
    const partitionQuote = quotePaymentTerms(partitionRows, config, paymentCampaign, chequeAccess);
    return [{ ...partitionQuote, productIds: [...new Set(partitionRows.map((row) => row.productId))],
      plans: finishPlans(partitionQuote.plans, audience) }];
  });
  const split = creditSplitFor(quote, paymentLines, (subset) => quotePaymentTerms(subset, config, paymentCampaign, chequeAccess));
  const creditSplit = split && { ...split, plans: finishPlans(split.plans, quote.audience) };
  const savings = clubSavings(paymentLines);
  return {
    ...quote, plans: finishPlans(quote.plans, quote.audience), partitions, ...(creditSplit ? { creditSplit } : {}),
    ...(club ? { club: {
      tier: club.tier, label: club.label, stacking: club.stacking,
      freeShipping: club.freeShipping, freeShippingMinimum: club.freeShippingMinimum,
      cashSaving: savings.cash, creditSaving: savings.credit,
    } } : {}),
  };
}
