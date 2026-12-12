import { inArray } from 'drizzle-orm';
import { BLACK_FRIDAY_RIBBON, paymentAudienceForCategory, settlementPolicyFromSellType, type AccessoryPaymentCampaign, type AccessoryPaymentRule, type CatalogQuery, type PaymentPlanQuote, type PaymentTermsConfig } from '@tamas/shared';
import type { db } from '../db/client.js';
import { brands, products } from '../db/schema.js';
import { yaldaNonMobileProducts } from './yalda-reward.js';

type Reader = Pick<typeof db, 'select'>;
type Product = Pick<typeof products.$inferSelect, 'productId' | 'categoryId' | 'brandId' | 'type' | 'bundleItems' | 'deletedAt'>;

// The payment instruction workbook, Sheet1: duration and upfront percent.
// Catalogue prices are cash prices, so no payment term carries a discount; customers
// who need credit buy through Tamas Pay, and savings come only from product discounts.
const MONTHLY = [[1, 0], [2, 0], [3, 0], [4, 10], [5, 25], [6, 30], [7, 35], [8, 40]] as const;
const BIMONTHLY = [[2, 0], [4, 20], [6, 40], [8, 50]] as const;
const WEEKLY = [[1, 0], [2, 0], [4, 0], [8, 0], [12, 0], [14, 0], [18, 20], [22, 25], [26, 30]] as const;

function chequeRules(group: AccessoryPaymentRule['group'], table: ReadonlyArray<readonly [number, number]>): AccessoryPaymentRule[] {
  const weekly = group === 'weekly';
  return table.map(([duration, upfrontPercent]) => ({
    id: `yalda-${group}-${duration}`,
    label: weekly ? `سررسید هفتگی ${duration} هفته‌ای` : `چک ${duration} ماهه - ${group === 'monthly' ? 'ماه‌به‌ماه' : 'دوماه‌به‌دوماه'}`,
    enabled: true, group, termMonths: weekly ? 0 : duration, termWeeks: weekly ? duration : undefined,
    upfrontPercent, discountPercent: 0, installmentProfitPercent: 0,
  }));
}

const WORKBOOK_RULES: AccessoryPaymentRule[] = [
  { id: 'yalda-cash', label: 'نقدی یلدا', enabled: true, group: 'monthly', termMonths: 0, upfrontPercent: 100, discountPercent: 0, installmentProfitPercent: 0 },
  ...chequeRules('monthly', MONTHLY),
  ...chequeRules('bimonthly', BIMONTHLY),
  ...chequeRules('weekly', WEEKLY),
];

const NOT_16_RULES = WORKBOOK_RULES.map((rule) => ({
  ...rule,
  id: rule.id.replace(/^yalda-/, 'not-16-'),
  label: rule.termMonths === 0 && rule.group !== 'weekly' ? 'نقدی هرکی میگه ۱۶ نیست' : rule.label,
}));

export function accessoryPaymentCampaign(config: PaymentTermsConfig, yalda: boolean): AccessoryPaymentCampaign | undefined {
  return config.activeAccessoryFestival ?? (yalda ? 'yalda' : undefined);
}

/** Campaign tables never discount a payment method; see the workbook note above. */
export function campaignPaymentTerms(config: PaymentTermsConfig, campaign: AccessoryPaymentCampaign): PaymentTermsConfig {
  return { ...config, festivalActive: false, accessory: { ...config.accessory, cashDiscountPercent: 0, rules: campaign === 'not-16' ? NOT_16_RULES : WORKBOOK_RULES } };
}

export function isCampaignPaymentPlan(plan: PaymentPlanQuote): boolean {
  return /^(?:yalda|not-16)-/.test(plan.id);
}

/** The workbook offers all three modes unless the product has a mandatory settlement. */
export function matchesFestivalSettlement(product: Pick<typeof products.$inferSelect, 'ribbon' | 'sellType'>, filter: NonNullable<CatalogQuery['festival']>): boolean {
  if (filter === 'all') return true;
  const policy = product.ribbon === BLACK_FRIDAY_RIBBON ? 'cash_only' : settlementPolicyFromSellType(product.sellType);
  switch (filter) {
    case 'cash': return policy !== 'cheque_2';
    case 'cheque': return policy !== 'cash_only';
    case 'weekly': return policy === 'unrestricted';
  }
}

const EXCLUDED_BRANDS = new Set(['anker', 'qcy', 'انکر', 'آنکر', 'کیوسی', 'کیوسیوای']);
const brandKey = (value: string) => value.toLowerCase().replace(/[\s\u200c\u200f_-]+/g, '').replace(/ي/g, 'ی').replace(/ك/g, 'ک');

export async function campaignPaymentEligibleProducts(
  reader: Reader,
  items: ReadonlyMap<string, Product>,
  config: PaymentTermsConfig,
  nonMobile?: ReadonlySet<string>,
): Promise<ReadonlySet<string>> {
  const ids = [...new Set([...items.values()].flatMap((item) => item.brandId == null ? [] : [item.brandId]))];
  const [nonMobileIds, brandRows] = await Promise.all([
    nonMobile ?? yaldaNonMobileProducts(reader, items),
    ids.length ? reader.select({ id: brands.id, name: brands.name, faName: brands.faName })
      .from(brands).where(inArray(brands.id, ids)) : [],
  ]);
  const excluded = new Set(brandRows.filter((brand) =>
    EXCLUDED_BRANDS.has(brandKey(brand.name)) || EXCLUDED_BRANDS.has(brandKey(brand.faName)),
  ).map((brand) => brand.id));
  const eligible = (item: Product) => nonMobileIds.has(item.productId)
    && paymentAudienceForCategory(item.categoryId, config) === 'accessory'
    && (item.brandId == null || !excluded.has(item.brandId));
  return new Set([...items.values()].filter((item) => eligible(item) && (item.type !== 'bundle' ||
    item.bundleItems?.every(({ productId }) => {
      const part = items.get(productId);
      return part != null && eligible(part);
    })
  )).map((item) => item.productId));
}
