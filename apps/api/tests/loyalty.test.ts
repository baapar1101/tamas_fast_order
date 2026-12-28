import assert from 'node:assert/strict';
import test from 'node:test';
import {
  DEFAULT_LOYALTY_CONFIG, extendPaymentPlan, loyaltyBenefits, loyaltyPlanExtension,
  type LoyaltyConfig, type LoyaltyLevel, type PaymentPlanQuote, type ProductDTO,
} from '@tamas/shared';
import { inStoreSpend, siteOrderInvoices, type InStoreInvoice, type SiteOrderForMatch } from '../src/services/loyalty/in-store.js';
import { loyaltyGroupOf, type LoyaltyGroupMap } from '../src/services/loyalty/groups.js';
import { emptyMember, resolveMember } from '../src/services/loyalty/members.js';
import { assertCodeWithClubPrice, createLoyaltyPricer } from '../src/services/loyalty/pricing.js';
import { planLoyaltySms, type LoyaltySmsCustomer } from '../src/services/loyalty/sms.js';
import { mergedChequeSchedule } from '../src/services/settlement-groups.js';

const M = 1_000_000;
const now = new Date('2027-01-10T09:00:00Z');
const config: LoyaltyConfig = { ...DEFAULT_LOYALTY_CONFIG, enabled: true };
const later = (days: number) => new Date(now.getTime() + days * 86_400_000);
const benefitsOf = (level: LoyaltyLevel, at = now) => loyaltyBenefits({
  level, mobileDiscountStartsAt: now.toISOString(), mobileDiscountEndsAt: later(30).toISOString(),
}, config, at);

/* --- Level --- */

test('a level needs both groups, and one group alone changes only the totals', () => {
  const phonesOnly = resolveMember(emptyMember('1405', 1), { mobile: 9_000 * M, accessory: 0 }, config, now);
  assert.equal(phonesOnly.next.level, 'regular');
  assert.deepEqual(phonesOnly.events.map((event) => event.kind), ['purchase']);

  const both = resolveMember(phonesOnly.next, { mobile: 9_000 * M, accessory: 701 * M }, config, now);
  assert.equal(both.next.level, 'gold');
  assert.equal(both.next.levelSince, now);
  assert.deepEqual(both.events.map((event) => [event.kind, event.fromLevel ?? null, event.toLevel ?? null]), [['purchase', null, null], ['level', 'regular', 'gold']]);
});

test('the same purchases write nothing the second time', () => {
  const spend = { mobile: 1_100 * M, accessory: 400 * M };
  const first = resolveMember(emptyMember('1405', 1), spend, config, now);
  assert.equal(first.next.level, 'bronze');
  assert.deepEqual(resolveMember(first.next, spend, config, later(1)).events, []);
});

test('the VIP phone discount runs one month from the first entry and does not restart', () => {
  const spend = { mobile: 5_001 * M, accessory: 1_001 * M };
  const entered = resolveMember(emptyMember('1405', 1), spend, config, now);
  assert.equal(entered.next.mobileDiscountStartsAt?.getTime(), now.getTime());
  assert.equal(entered.next.mobileDiscountEndsAt?.getTime(), later(30).getTime());
  assert.ok(entered.events.some((event) => event.kind === 'discount' && event.note?.includes('۰٫۵٪')));

  const dropped = resolveMember(entered.next, { mobile: 4_000 * M, accessory: 1_001 * M }, config, later(5));
  assert.equal(dropped.next.level, 'gold');
  const back = resolveMember(dropped.next, spend, config, later(20));
  assert.equal(back.next.level, 'vip');
  assert.equal(back.next.mobileDiscountStartsAt?.getTime(), now.getTime());
  assert.ok(!back.events.some((event) => event.kind === 'discount'));
});

test('a cancelled order lowers the level, unless the club is set to keep it', () => {
  const gold = resolveMember(emptyMember('1405', 1), { mobile: 3_100 * M, accessory: 710 * M }, config, now).next;
  const less = { mobile: 1_500 * M, accessory: 710 * M };
  assert.equal(resolveMember(gold, less, config, later(1)).next.level, 'bronze');
  const keep = { ...config, downgrade: 'keep' as const };
  assert.equal(resolveMember(gold, less, keep, later(1)).next.level, 'gold');
  // A staff correction still may.
  assert.equal(resolveMember(gold, less, keep, later(1), { allowDowngrade: true }).next.level, 'bronze');
});

test('corrections add to the purchases, and a level set by hand wins', () => {
  const adjusted = { ...emptyMember('1405', 1), mobileAdjustment: 200 * M, accessoryAdjustment: -50 * M };
  const { next } = resolveMember(adjusted, { mobile: 900 * M, accessory: 360 * M }, config, now);
  assert.deepEqual([next.mobileSpend, next.accessorySpend, next.level], [1_100 * M, 310 * M, 'bronze']);
  assert.equal(resolveMember({ ...adjusted, manualLevel: 'silver' }, { mobile: 0, accessory: 0 }, config, now).next.level, 'silver');
});

/* --- In-store purchases --- */

const invoice = (id: number, overrides: Partial<InStoreInvoice> = {}): InStoreInvoice => ({
  id, userId: 7, kind: 'invoice', date: now, netRial: 50_000_000, saleType: 'لوازم جانبی', description: '',
  lines: [{ code: 'A1', quantity: 5, netRial: 50_000_000 }], ...overrides,
});
const order = (id: number, overrides: Partial<SiteOrderForMatch> = {}): SiteOrderForMatch => ({
  id, orderCode: `TM-${id}`, userId: 7, createdAt: later(-1), amounts: [5 * M], lines: [{ sku: 'A1', qty: 5 }], ...overrides,
});

test('a site order invoiced in Sepidar is not counted twice', () => {
  assert.deepEqual([...siteOrderInvoices([invoice(1)], [order(10)])], [1]);
  // One order explains one invoice: a second identical in-store purchase still counts.
  assert.equal(siteOrderInvoices([invoice(1), invoice(2, { date: later(1) })], [order(10)]).size, 1);
  // Another customer's order, or one long before, explains nothing.
  assert.equal(siteOrderInvoices([invoice(1)], [order(10, { userId: 8 })]).size, 0);
  assert.equal(siteOrderInvoices([invoice(1)], [order(10, { createdAt: later(-40) })]).size, 0);
  // The order code in the description settles it whatever the amount.
  assert.equal(siteOrderInvoices([invoice(1, { netRial: 1, description: 'سفارش TM-10' })], [order(10, { lines: [] })]).size, 1);
});

test('in-store purchases are split by product, or by sale type for unknown codes, less returns', () => {
  const spend = inStoreSpend([
    invoice(1, { lines: [{ code: 'A1', quantity: 1, netRial: 30_000_000 }, { code: 'P1', quantity: 1, netRial: 900_000_000 }] }),
    invoice(2, { saleType: 'تلفن همراه', lines: [{ code: '?', quantity: 1, netRial: 100_000_000 }] }),
    invoice(3, { kind: 'return', lines: [{ code: 'A1', quantity: 1, netRial: 10_000_000 }] }),
    invoice(4),
  ], new Set([4]), new Map([['A1', 'accessory'], ['P1', 'mobile']]));
  assert.deepEqual(spend.get(7), { mobile: 100 * M, accessory: 2 * M });
});

/* --- Prices --- */

const groups: LoyaltyGroupMap = { mobileCategoryIds: new Set([1]), mobileCategoryNames: new Set(['Mobile Phones']), mobileBundleIds: new Set(['B1']) };
const product = (overrides: Partial<ProductDTO>) => ({
  productId: 'X', categoryName: 'Chargers', price: 1_000_000, oldPrice: null, discount: 0, kermanStock: 5, tehranStock: 0, ...overrides,
}) as ProductDTO;

test('phones are told apart by category, and bundles with a phone count as phones', () => {
  assert.equal(loyaltyGroupOf({ productId: 'X', categoryId: 1 }, groups), 'mobile');
  assert.equal(loyaltyGroupOf({ productId: 'B1', categoryId: 2 }, groups), 'mobile');
  assert.equal(loyaltyGroupOf({ productId: 'X', categoryId: 2 }, groups), 'accessory');
  assert.equal(loyaltyGroupOf({ productId: 'X', categoryId: null }, groups), null);
});

test('a member sees their own price without touching the shared catalogue answer', () => {
  const shared = product({});
  const vip = createLoyaltyPricer(benefitsOf('vip')!, groups);
  const seen = vip.product(shared);
  assert.equal(seen.price, 970_000);
  assert.equal(seen.club?.saving, 30_000);
  assert.equal(shared.price, 1_000_000);
  assert.equal(vip.product(product({ categoryName: 'Mobile Phones' })).price, 995_000);
  // The phone discount ends after its month; the other one stays.
  const month2 = createLoyaltyPricer(benefitsOf('vip', later(31))!, groups);
  assert.equal(month2.product(product({ categoryName: 'Mobile Phones' })).price, 1_000_000);
  assert.equal(month2.product(product({})).price, 970_000);
});

test('group cards show the cheapest member price', () => {
  const pricer = createLoyaltyPricer(benefitsOf('gold')!, groups);
  const card = pricer.group({ key: 'k', title: 't', imageUrl: null, promotion: false, minPrice: 1_000_000, variants: [product({}), product({ price: 2_000_000 })] });
  assert.equal(card.minPrice, 980_000);
});

test('a discount code is refused only where the club price already took something off', () => {
  const vip = benefitsOf('vip');
  assert.throws(() => assertCodeWithClubPrice(vip, 30_000, 50_000), /باشگاه مشتریان/);
  assert.doesNotThrow(() => assertCodeWithClubPrice(vip, 0, 50_000));
  assert.doesNotThrow(() => assertCodeWithClubPrice(vip, 30_000, 0));
  assert.doesNotThrow(() => assertCodeWithClubPrice({ ...vip!, stacking: 'all' }, 30_000, 50_000));
  assert.doesNotThrow(() => assertCodeWithClubPrice(null, 0, 50_000));
});

/* --- Settlement --- */

const cheque = (months: number): PaymentPlanQuote => ({
  id: 'cheque', label: 'چک', description: '', audience: 'accessory', kind: 'cheque',
  baseAmount: 10 * M, finalAmount: 10 * M, adjustmentAmount: 0, discountPercent: 0, serviceFeePercent: 0,
  upfrontPercent: 0, upfrontAmount: 0,
  schedule: Array.from({ length: months }, (_, index) => ({ dueLabel: `ماه ${index + 1}`, dueDate: null, percent: 100 / months, amount: 10 * M / months, optional: false })),
  instructions: '', requiresPaymentInfo: true, termMonths: months, installmentIntervalMonths: 1, settlementDays: null,
}) as unknown as PaymentPlanQuote;

test('moved cheques merge with the other invoice that is due the same month', () => {
  const day = new Date('2027-01-10T08:00:00Z');
  const moved = extendPaymentPlan(cheque(2), loyaltyPlanExtension(benefitsOf('gold'), 'accessory'));
  assert.equal(moved.finalAmount, 10 * M);
  assert.equal(moved.schedule.length, 2);
  const merged = mergedChequeSchedule([{ id: 1, createdAt: day, paymentPlan: moved }, { id: 2, createdAt: day, paymentPlan: cheque(3) }]);
  assert.deepEqual(merged.map((item) => item.parts.map((part) => part.orderId)), [[2], [1, 2], [1, 2]]);
  // Dated schedules, as orders store them, merge the same way.
  const dated = (plan: PaymentPlanQuote) => ({ ...plan, schedule: plan.schedule.map((item) => ({ ...item, dueLabel: '۱۲ اسفند ۱۴۰۵' })) });
  const again = mergedChequeSchedule([{ id: 1, createdAt: day, paymentPlan: dated(moved) }, { id: 2, createdAt: day, paymentPlan: dated(cheque(3)) }]);
  assert.deepEqual(again.map((item) => item.parts.map((part) => part.orderId)), [[2], [1, 2], [1, 2]]);
});

/* --- SMS --- */

const smsConfig = (enabled: Partial<Record<keyof LoyaltyConfig['sms']['messages'], boolean>> = {}): LoyaltyConfig => ({
  ...config,
  sms: {
    ...config.sms, enabled: true,
    messages: Object.fromEntries(Object.entries(config.sms.messages).map(([kind, message]) => [kind, { ...message, enabled: enabled[kind as 'near'] ?? message.enabled }])) as LoyaltyConfig['sms']['messages'],
  },
});
const customer = (overrides: Partial<LoyaltySmsCustomer> = {}): LoyaltySmsCustomer => ({
  userId: 1, name: 'نمونه', phone: '09120000001', level: 'regular', spend: { mobile: 0, accessory: 0 }, sent: new Set(), lastSentAt: null, ...overrides,
});

test('each message goes once, and never two in a day', () => {
  const silver = customer({ level: 'silver', spend: { mobile: 2_100 * M, accessory: 510 * M } });
  const upgrade = planLoyaltySms(silver, smsConfig(), now);
  assert.equal(upgrade?.kind, 'upgrade');
  assert.ok(upgrade?.body.includes('نقره‌ای'));
  const told = { ...silver, sent: new Set(['upgrade:silver']) };
  assert.equal(planLoyaltySms({ ...told, lastSentAt: now }, smsConfig(), later(0.5)), null);
  assert.equal(planLoyaltySms({ ...told, lastSentAt: now }, smsConfig(), later(2)), null);
  // Falling to a lower level is not congratulated.
  assert.equal(planLoyaltySms({ ...told, level: 'bronze', spend: { mobile: 1_100 * M, accessory: 310 * M } }, smsConfig(), later(2)), null);
});

test('near and one-group messages carry the right figures', () => {
  const near = planLoyaltySms(customer({ spend: { mobile: 900 * M, accessory: 250 * M } }), smsConfig(), now);
  assert.equal(near?.kind, 'near');
  assert.ok(!near?.body.includes('{'));
  const oneGroup = planLoyaltySms(customer({ spend: { mobile: 1_200 * M, accessory: 10 * M } }), smsConfig(), now);
  assert.equal(oneGroup?.kind, 'oneGroup');
  assert.ok(!oneGroup?.body.includes('{'));
});

test('mass messages stay off by default, and nothing goes out while the club is off', () => {
  assert.equal(planLoyaltySms(customer(), smsConfig(), now), null);
  assert.equal(planLoyaltySms(customer(), smsConfig({ start: true }), now)?.kind, 'start');
  const lastDays = new Date(Date.parse(config.endsAt) - 2 * 86_400_000);
  const buyer = customer({ spend: { mobile: 100 * M, accessory: 0 } });
  assert.equal(planLoyaltySms(buyer, smsConfig({ ending: true }), lastDays)?.kind, 'ending');
  assert.equal(planLoyaltySms(buyer, { ...smsConfig({ start: true }), enabled: false }, now), null);
});
