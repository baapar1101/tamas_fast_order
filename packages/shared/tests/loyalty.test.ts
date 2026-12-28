import assert from 'node:assert/strict';
import test from 'node:test';
import {
  DEFAULT_LOYALTY_CONFIG,
  fillLoyaltyTemplate,
  isNearLoyaltyTier,
  loyaltyBenefitLines,
  loyaltyBenefits,
  loyaltyConditionLines,
  loyaltyConfigSchema,
  loyaltyDiscounted,
  loyaltyFreeShipping,
  loyaltyLevelFor,
  loyaltyMobileDiscountWindow,
  loyaltyPeriodLabel,
  loyaltyPhase,
  loyaltyPlanExtension,
  loyaltyProgress,
  loyaltySeasonKey,
  loyaltyUnitPrice,
  parseLoyaltyConfig,
  withLoyaltyPrice,
  type LoyaltyConfig,
  type LoyaltyLevel,
} from '../src/loyalty.js';
import { DEFAULT_PAYMENT_TERMS_CONFIG, buildPaymentTermsQuote, extendPaymentPlan, repricePaymentPlan } from '../src/payment-terms.js';
import { formatPersianDueDate, planChequeDueDate } from '../src/payment-dates.js';
import { buildTamasPayQuote, DEFAULT_TAMAS_PAY_TERMS } from '../src/tamas-pay-terms.js';
import { warehouseUnitPrice } from '../src/warehouse-pricing.js';

const M = 1_000_000;
const B = 1_000 * M;
const running = new Date('2026-12-29T09:00:00+03:30');
const config: LoyaltyConfig = { ...DEFAULT_LOYALTY_CONFIG, enabled: true };
const member = (level: LoyaltyLevel, from: string | null = null, to: string | null = null) => ({ level, mobileDiscountStartsAt: from, mobileDiscountEndsAt: to });
const benefitsOf = (level: LoyaltyLevel, over: Partial<LoyaltyConfig> = {}) =>
  loyaltyBenefits(member(level, '2026-12-25T00:00:00Z', '2027-01-24T00:00:00Z'), { ...config, ...over }, running)!;

test('a level needs both thresholds, strictly passed', () => {
  assert.equal(loyaltyLevelFor({ mobile: 6 * B, accessory: 1.2 * B }, config), 'vip');
  assert.equal(loyaltyLevelFor({ mobile: 9 * B, accessory: 0 }, config), 'regular');
  assert.equal(loyaltyLevelFor({ mobile: 0, accessory: 9 * B }, config), 'regular');
  // The weaker group decides the level.
  assert.equal(loyaltyLevelFor({ mobile: 9 * B, accessory: 350 * M }, config), 'bronze');
  assert.equal(loyaltyLevelFor({ mobile: 3 * B + 1, accessory: 700 * M + 1 }, config), 'gold');
  assert.equal(loyaltyLevelFor({ mobile: 3 * B, accessory: 700 * M }, config), 'silver');
  assert.equal(loyaltyLevelFor({ mobile: 3 * B, accessory: 700 * M }, { ...config, thresholdInclusive: true }), 'gold');
  assert.equal(loyaltyLevelFor({ mobile: B, accessory: 300 * M }, config), 'regular');
});

test('progress shows each group towards the next level, as in the page example', () => {
  const progress = loyaltyProgress({ mobile: 2.5 * B, accessory: 550 * M }, 'silver', config)!;
  assert.equal(progress.next, 'gold');
  assert.equal(progress.mobile.remaining, 500 * M);
  assert.equal(progress.accessory.remaining, 150 * M);
  assert.equal(progress.mobile.percent, 83);
  assert.equal(progress.accessory.percent, 78);
  const half = loyaltyProgress({ mobile: 2 * B, accessory: 10 * M }, 'regular', config)!;
  assert.deepEqual([half.next, half.mobile.done, half.mobile.percent, half.mobile.remaining, half.accessory.done], ['bronze', true, 100, 0, false]);
  const exact = loyaltyProgress({ mobile: B, accessory: 0 }, 'regular', config)!;
  assert.deepEqual([exact.mobile.done, exact.mobile.percent, exact.mobile.remaining], [false, 99, 1]);
  assert.equal(loyaltyProgress({ mobile: 9 * B, accessory: 9 * B }, 'vip', config), null);
  assert.equal(isNearLoyaltyTier(progress, 75), true);
  assert.equal(isNearLoyaltyTier(progress, 80), false);
});

test('the window runs from the first moment of 1 Dey to the last of 25 Bahman 1405 in Tehran', () => {
  assert.equal(loyaltyPeriodLabel(config), '۱ دی تا ۲۵ بهمن');
  assert.equal(loyaltySeasonKey(config), '1405');
  assert.equal(loyaltyPhase(DEFAULT_LOYALTY_CONFIG, running), 'off');
  assert.equal(loyaltyPhase(config, new Date('2026-12-21T23:59:59+03:30')), 'upcoming');
  assert.equal(loyaltyPhase(config, new Date('2026-12-22T00:00:00+03:30')), 'running');
  assert.equal(loyaltyPhase(config, new Date('2027-02-14T23:59:59+03:30')), 'running');
  assert.equal(loyaltyPhase(config, new Date('2027-02-15T00:00:00+03:30')), 'benefits');
  assert.equal(formatPersianDueDate(new Date(Date.parse(config.benefitsEndAt!) - 1)), '۲۹ اسفند ۱۴۰۵');
  assert.equal(loyaltyPhase(config, new Date('2027-03-21T00:00:00+03:30')), 'ended');
});

test('benefits follow the phase and the activation setting', () => {
  assert.equal(benefitsOf('gold').accessoryDiscountPercent, 2);
  assert.equal(loyaltyBenefits(member('regular'), config, running), null);
  assert.equal(loyaltyBenefits(member('gold'), DEFAULT_LOYALTY_CONFIG, running), null);
  const later = { ...config, activation: 'after_period' as const };
  assert.equal(loyaltyBenefits(member('gold'), later, running), null);
  assert.equal(loyaltyBenefits(member('gold'), later, new Date('2027-02-20T00:00:00Z'))?.tier, 'gold');
  assert.equal(loyaltyBenefits(member('gold'), config, new Date('2027-03-25T00:00:00Z')), null);
});

test('the VIP phone discount lasts 30 days from entering the level', () => {
  const entered = new Date('2027-01-05T10:00:00Z');
  const window = loyaltyMobileDiscountWindow('vip', entered, config)!;
  assert.equal(window.endsAt.getTime() - window.startsAt.getTime(), 30 * 86_400_000);
  const vip = member('vip', window.startsAt.toISOString(), window.endsAt.toISOString());
  assert.equal(loyaltyBenefits(vip, config, new Date('2027-02-04T09:59:59Z'))?.mobileDiscountPercent, 0.5);
  const after = loyaltyBenefits(vip, config, new Date('2027-02-04T10:00:00Z'))!;
  assert.deepEqual([after.mobileDiscountPercent, after.accessoryDiscountPercent, after.mobileExtraDays], [0, 3, 3]);
  assert.equal(loyaltyMobileDiscountWindow('gold', entered, config), null);
  const shared = { ...config, mobileDiscountStart: 'shared' as const, mobileDiscountStartsAt: '2027-01-20T00:00:00.000Z' };
  assert.equal(loyaltyBenefits(member('vip'), shared, new Date('2027-01-19T00:00:00Z'))?.mobileDiscountPercent, 0);
  assert.equal(loyaltyBenefits(member('vip'), shared, new Date('2027-01-21T00:00:00Z'))?.mobileDiscountPercent, 0.5);
});

test('percentages are exact and rounded down to whole hundreds', () => {
  assert.equal(loyaltyDiscounted(100_000_000, 0.5), 99_500_000);
  assert.equal(loyaltyDiscounted(1_299_000, 3), 1_260_000);
  assert.equal(loyaltyDiscounted(2_000_000, 2), 1_960_000);
  assert.equal(loyaltyDiscounted(50_000, 3), 48_500);
  assert.equal(loyaltyDiscounted(0, 3), 0);
});

test('the larger of the product discount and the club discount applies, never both', () => {
  const pricing = { percent: 3, stacking: 'best' as const, discountOnCredit: 'both' as const };
  // No product discount.
  assert.deepEqual(loyaltyUnitPrice({ price: M, originalPrice: null, regular: M }, pricing), { price: 970_000, originalPrice: null, cashSaving: 30_000, creditSaving: 30_000 });
  // 10% product discount: cash keeps it; credit, which loses it, gets the club price.
  assert.deepEqual(loyaltyUnitPrice({ price: 900_000, originalPrice: M, regular: M }, pricing), { price: 900_000, originalPrice: 970_000, cashSaving: 0, creditSaving: 30_000 });
  // 1% product discount: the club wins, from the regular price.
  assert.equal(loyaltyUnitPrice({ price: 990_000, originalPrice: M, regular: M }, pricing).price, 970_000);
  assert.equal(loyaltyUnitPrice({ price: 900_000, originalPrice: M, regular: M }, { ...pricing, stacking: 'all' }).price, 873_000);
  const cashOnly = loyaltyUnitPrice({ price: M, originalPrice: null, regular: M }, { ...pricing, discountOnCredit: 'cash' });
  assert.deepEqual([cashOnly.price, cashOnly.originalPrice, cashOnly.creditSaving], [970_000, M, 0]);
  assert.equal(loyaltyUnitPrice({ price: M, originalPrice: null, regular: M }, null).price, M);
});

test('a product shows the club price per warehouse, and the cart reads the same one', () => {
  const product = { price: 1_000_000, oldPrice: null, discount: 0, kermanStock: 3, tehranStock: 2 };
  const kerman = warehouseUnitPrice(product.price, product, 'kerman');
  const gold = withLoyaltyPrice(product, benefitsOf('gold'), 'accessory');
  assert.deepEqual([gold.price, gold.oldPrice, gold.discount], [980_000, 1_000_000, 2]);
  assert.equal(warehouseUnitPrice(gold.price, gold, 'tehran'), 980_000);
  assert.equal(warehouseUnitPrice(gold.price, gold, 'kerman'), loyaltyDiscounted(kerman, 2));
  assert.equal(product.price, 1_000_000);
  assert.equal(withLoyaltyPrice(product, benefitsOf('silver'), 'accessory'), product);
  assert.equal(withLoyaltyPrice(product, benefitsOf('gold'), 'mobile'), product);
  assert.equal(withLoyaltyPrice(product, benefitsOf('gold'), null), product);
  // The legacy «482,000,000» old price must not hide the member's discount.
  assert.equal(withLoyaltyPrice({ ...product, oldPrice: 482_000_000 }, benefitsOf('gold'), 'accessory').oldPrice, 1_000_000);
});

test('free shipping: every order, or only above the minimum', () => {
  assert.equal(loyaltyFreeShipping(benefitsOf('silver'), 1), true);
  assert.equal(loyaltyFreeShipping(benefitsOf('bronze'), 10 * M), false);
  assert.equal(loyaltyFreeShipping(benefitsOf('bronze'), 10 * M + 1), true);
  assert.equal(loyaltyFreeShipping(null, 50 * M), false);
});

const orderDate = new Date('2026-12-29T12:00:00+03:30'); // ۸ دی ۱۴۰۵
const tamasPay = (kind: 'mobile' | 'accessory') => buildTamasPayQuote([
  { amount: 100 * M, categoryId: 1, brandId: null, warehouse: 'kerman', audience: kind },
], DEFAULT_PAYMENT_TERMS_CONFIG, { ...DEFAULT_TAMAS_PAY_TERMS, defaultMobileProfileId: 'mobile-daily-10', defaultAccessoryProfileId: 'installments-6m' });

test('phones settle later at the same fee', () => {
  const plan = tamasPay('mobile').plans.find((item) => item.id === 'tp-d5')!;
  const vip = extendPaymentPlan(plan, loyaltyPlanExtension(benefitsOf('vip'), 'mobile'));
  assert.equal(vip.id, plan.id);
  assert.equal(vip.finalAmount, plan.finalAmount);
  assert.equal(vip.settlementDays, 8);
  assert.equal(vip.schedule[0]!.dueLabel, 'روز 8');
  assert.match(vip.label, /تسویه ۸ روزه \(۳ روز بیشتر، باشگاه VIP\)/);
  assert.match(vip.description, /تا ۸ روز پس از ثبت سفارش/);
  assert.equal(extendPaymentPlan(plan, loyaltyPlanExtension(benefitsOf('bronze'), 'mobile')), plan);
  const cash = tamasPay('mobile').plans[0]!;
  assert.equal(extendPaymentPlan(cash, loyaltyPlanExtension(benefitsOf('vip'), 'mobile')), cash);
  // The older rules settle in several parts: each one moves.
  const parts = buildPaymentTermsQuote(100 * M, ['mobile'], DEFAULT_PAYMENT_TERMS_CONFIG).plans.find((item) => item.settlementDays === 5)!;
  assert.deepEqual(extendPaymentPlan(parts, loyaltyPlanExtension(benefitsOf('silver'), 'mobile')).schedule.map((item) => item.dueLabel), ['روز 2', 'روز 3', 'روز 4', 'روز 5', 'روز 6']);
});

test('every cheque moves by the level\'s months, weekly dues by its weeks', () => {
  const plans = tamasPay('accessory').plans;
  const cheque = plans.find((item) => item.id === 'tp-m2')!;
  const vip = extendPaymentPlan(cheque, loyaltyPlanExtension(benefitsOf('vip'), 'accessory'));
  assert.deepEqual(vip.schedule.map((item) => item.dueLabel), ['ماه 3', 'ماه 4']);
  assert.deepEqual(vip.schedule.map((item) => item.amount), cheque.schedule.map((item) => item.amount));
  assert.equal(vip.termMonths, 2);
  assert.equal(formatPersianDueDate(planChequeDueDate(orderDate, 0, cheque)), '۱۳ بهمن ۱۴۰۵');
  assert.equal(formatPersianDueDate(planChequeDueDate(orderDate, 0, vip)), '۱۳ فروردین ۱۴۰۶');
  assert.equal(formatPersianDueDate(planChequeDueDate(orderDate, 1, vip)), '۱۳ اردیبهشت ۱۴۰۶');

  const weekly = plans.find((item) => item.id === 'tp-w8')!;
  const vipWeekly = extendPaymentPlan(weekly, loyaltyPlanExtension(benefitsOf('vip'), 'accessory'));
  assert.equal(planChequeDueDate(orderDate, 0, vipWeekly), planChequeDueDate(orderDate, 4, weekly));
  assert.equal(vipWeekly.schedule.length, 8);

  // Repricing (discount code, staff edit) keeps the extra time; extending twice does nothing.
  const repriced = repricePaymentPlan(vip, 50 * M);
  assert.deepEqual([repriced.clubExtension?.months, repriced.finalAmount, repriced.schedule[0]!.dueLabel], [2, 50 * M, 'ماه 3']);
  assert.equal(extendPaymentPlan(vip, loyaltyPlanExtension(benefitsOf('vip'), 'accessory')), vip);
});

test('extra cheques spread the same amount over a longer term', () => {
  const cheque = tamasPay('accessory').plans.find((item) => item.id === 'tp-m2')!;
  const vip = extendPaymentPlan(cheque, loyaltyPlanExtension(benefitsOf('vip', { accessoryExtraMode: 'extra_cheque' }), 'accessory'));
  assert.equal(vip.termMonths, 4);
  assert.equal(vip.schedule.length, 4);
  assert.equal(vip.schedule.reduce((sum, item) => sum + item.amount!, 0), 100 * M);
  assert.equal(formatPersianDueDate(planChequeDueDate(orderDate, 0, vip)), '۱۳ بهمن ۱۴۰۵');
  assert.equal(formatPersianDueDate(planChequeDueDate(orderDate, 3, vip)), '۱۳ اردیبهشت ۱۴۰۶');
});

test('the default rules read exactly like the club page', () => {
  const { vip, gold, silver, bronze } = DEFAULT_LOYALTY_CONFIG.tiers;
  assert.deepEqual(loyaltyConditionLines(vip), ['بیش از ۵ میلیارد تومان خرید موبایل', 'بیش از ۱ میلیارد تومان خرید کالاهای غیرموبایلی']);
  assert.deepEqual(loyaltyConditionLines(gold), ['بیش از ۳ میلیارد تومان خرید موبایل', 'بیش از ۷۰۰ میلیون تومان خرید کالاهای غیرموبایلی']);
  assert.deepEqual(loyaltyConditionLines(silver), ['بیش از ۲ میلیارد تومان خرید موبایل', 'بیش از ۵۰۰ میلیون تومان خرید کالاهای غیرموبایلی']);
  assert.deepEqual(loyaltyConditionLines(bronze), ['بیش از ۱ میلیارد تومان خرید موبایل', 'بیش از ۳۰۰ میلیون تومان خرید کالاهای غیرموبایلی']);
  assert.deepEqual(loyaltyBenefitLines(vip), [
    '۳ روز مهلت تسویه بیشتر برای خرید موبایل نسبت به کاربران عادی، بدون کارمزد اضافه',
    '۰٫۵٪ تخفیف اختصاصی گروه موبایل به مدت یک ماه',
    '۳٪ تخفیف کالاهای غیرموبایلی',
    '۲ ماه مهلت تسویه بیشتر کالاهای غیرموبایلی به‌صورت چکی',
    'یا ۴ هفته مهلت بیشتر برای سررسیدهای هفتگی کالاهای غیرموبایلی',
    'ارسال رایگان تمام سفارش‌ها از طریق ماهکس',
  ]);
  assert.deepEqual(loyaltyBenefitLines(gold), [
    '۲ روز مهلت تسویه بیشتر برای خرید موبایل نسبت به کاربران عادی، بدون کارمزد اضافه',
    'یک ماه مهلت تسویه بیشتر کالاهای غیرموبایلی',
    '۲٪ تخفیف کالاهای غیرموبایلی',
    'ارسال رایگان تمام سفارش‌ها از طریق ماهکس',
  ]);
  assert.deepEqual(loyaltyBenefitLines(silver), [
    'یک روز مهلت تسویه بیشتر برای خرید موبایل نسبت به کاربران عادی، بدون کارمزد اضافه',
    'یک ماه مهلت تسویه بیشتر کالاهای غیرموبایلی',
    'ارسال رایگان تمام سفارش‌ها از طریق ماهکس',
  ]);
  assert.deepEqual(loyaltyBenefitLines(bronze), [
    'یک ماه مهلت تسویه بیشتر کالاهای غیرموبایلی',
    'ارسال رایگان سفارش‌های بالای ۱۰ میلیون تومان از طریق ماهکس',
  ]);
});

test('the saved settings are validated and a broken value never switches the club on', () => {
  assert.equal(loyaltyConfigSchema.safeParse(DEFAULT_LOYALTY_CONFIG).success, true);
  assert.equal(parseLoyaltyConfig('{broken').enabled, false);
  assert.equal(parseLoyaltyConfig(JSON.stringify({ enabled: true, orderBasis: 'whatever' })).enabled, false);
  assert.equal(parseLoyaltyConfig(JSON.stringify({ ...config, includeSepidar: true })).includeSepidar, true);
  const upsideDown = structuredClone(config);
  upsideDown.tiers.bronze.mobileThreshold = 9 * B;
  assert.equal(loyaltyConfigSchema.safeParse(upsideDown).success, false);
  assert.equal(loyaltyConfigSchema.safeParse({ ...config, endsAt: config.startsAt }).success, false);
  assert.equal(loyaltyConfigSchema.safeParse({ ...config, mobileDiscountStart: 'shared' }).success, false);
});

test('SMS texts are filled in Persian', () => {
  assert.equal(
    fillLoyaltyTemplate(config.sms.messages.near.body, { next: 'طلایی', remainingMobile: 500 * M, remainingAccessory: 150 * M }),
    '🔥 فقط یک قدم تا سطح طلایی! برای تکمیل شرایط، ۵۰۰٬۰۰۰٬۰۰۰ تومان خرید موبایل و ۱۵۰٬۰۰۰٬۰۰۰ تومان خرید کالای غیرموبایلی نیاز دارید. وضعیت شما: TamasMarket.com',
  );
});
