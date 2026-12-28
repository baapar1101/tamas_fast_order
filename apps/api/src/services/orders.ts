import { and, desc, eq, gte, inArray, isNull, lt, ne, sql } from 'drizzle-orm';
import type { LoyaltyOrderSnapshot, LoyaltyPricing, OrderAdminEdit, OrderCreate, OrderDTO, OrderItemsReplace, PaymentPlanQuote, Warehouse } from '@tamas/shared';
import { orderInSettlementGroup } from './settlement-groups.js';
import {
  WAREHOUSE_LABELS,
  orderPaymentDueAt,
  orderPaymentWindowApplies,
  planChequeDueDate,
  formatPersianDueDate,
  nextThursdayDueDate,
  paymentAudienceForCategory,
  repricePaymentPlan,
  requiresManualPaymentInstructions,
  tehranWeekWindow,
  describeExtension,
  extendPaymentPlan,
  hasWarehousePriceDifference,
  loyaltyFreeShipping,
  loyaltyPlanExtension,
  loyaltyRegularPrice,
  loyaltyUnitPrice,
  loyaltyWarehouseRegular,
  warehouseUnitPrice,
  weeklyCreditAllowed,
} from '@tamas/shared';
import { db } from '../db/client.js';
import { creditCheques, discountCodes, discountRedemptions, inventoryReservations, orderItems, orderPaymentInstructions, orders, products, users, yaldaWalletRedemptions } from '../db/schema.js';
import { badRequest, conflict, notFound, profileIncomplete } from '../lib/errors.js';
import { invalidateCatalog } from './catalog.js';
import { missingProfileFields, type UserRow } from './auth.js';
import { upsertOrderPayment } from './payments.js';
import { applyWalletTransaction, payWalletOrder } from './wallet.js';
import { quoteCartPaymentTerms } from './cart-quote.js';
import { getSetting, syncKermanPriceRule } from './settings.js';
import { getFestivalState } from './festival.js';
import { getFlashSaleConfig } from './flash-sale.js';
import { checkoutCampaignAt, getPointsCampaignConfig } from './points-campaign.js';
import { yaldaNonMobileProducts } from './yalda-reward.js';
import { allocateInventory, type InventoryQuantities } from './inventory-policy.js';
import {
  blackFridayCashSelectionAllowed,
  cashOnlyDiscountSplit,
  getPaymentTermsConfig,
  isTehranMobileCash,
  lineWarehouse,
  orderLinePrices,
  quotePaymentTerms,
  selectPaymentPlan,
  type PaymentTermsProductLine,
} from './payment-terms.js';
import { assertCodeWithClubPrice, forgetLoyaltyMember, loyaltyBenefitsFor, loyaltyGroups, loyaltyLinePricing } from './loyalty/index.js';
import { issueFirstPurchaseReward, validateCustomerDiscount } from './discounts.js';
import { getPaymentRoutingConfig, securePaymentPlan } from './payment-routing.js';
import { accessoryPaymentCampaign, campaignPaymentEligibleProducts, isCampaignPaymentPlan } from './campaign-payment-terms.js';
import { creditApprovalRequired, creditPart, creditRefusal, creditStanding, planCreditKind } from './credit-standing.js';

type OrderRow = typeof orders.$inferSelect;
type OrderItemRow = typeof orderItems.$inferSelect;
type PaymentInstructionRow = typeof orderPaymentInstructions.$inferSelect;

export function toOrderDTO(row: OrderRow, items: OrderItemRow[], instruction?: PaymentInstructionRow | null): OrderDTO {
  return {
    id: row.id,
    orderCode: row.orderCode,
    userId: row.userId ?? null,
    customerName: row.customerName,
    phone: row.phone,
    storeName: row.storeName,
    address: row.address,
    total: row.total,
    subtotal: row.subtotal,
    quantity: row.quantity,
    status: row.status,
    paymentStatus: row.paymentStatus,
    paymentMethod: row.paymentMethod,
    paymentPlan: row.paymentPlan ?? null,
    discountCode: row.discountCode ?? null,
    discountAmount: row.discountAmount ?? 0,
    freeShipping: row.freeShipping ?? false,
    club: row.club ? {
      tier: row.club.benefits.tier,
      label: row.club.benefits.label,
      discountAmount: row.club.discountAmount,
      extension: row.club.extension ? describeExtension(row.club.extension) : null,
      freeShipping: row.club.freeShipping,
    } : null,
    paymentInstructions: instruction ? {
      status: instruction.status,
      instructions: instruction.instructions,
      sentAt: instruction.sentAt?.toISOString() ?? null,
      channels: instruction.channels,
    } : null,
    note: row.note,
    paymentDueAt: row.status === 'new' && row.paymentStatus === 'unpaid' ? row.paymentDueAt?.toISOString() ?? null : null,
    editedAt: row.editedAt?.toISOString() ?? null,
    acquisitionSource: row.acquisitionSource,
    acquisitionMedium: row.acquisitionMedium,
    acquisitionCampaign: row.acquisitionCampaign,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    items: items.map((i) => ({
      id: i.id,
      productId: i.productId,
      sku: i.sku ?? null,
      title: i.title,
      color: i.color,
      price: i.price,
      qty: i.qty,
      warehouse: i.warehouse,
    })),
  };
}

function orderCode(): string {
  const now = new Date();
  const stamp = [
    now.getFullYear(),
    String(now.getMonth() + 1).padStart(2, '0'),
    String(now.getDate()).padStart(2, '0'),
  ].join('');
  const time = [
    String(now.getHours()).padStart(2, '0'),
    String(now.getMinutes()).padStart(2, '0'),
    String(now.getSeconds()).padStart(2, '0'),
  ].join('');
  return `KP-${stamp}-${time}-${Math.floor(Math.random() * 900 + 100)}`;
}

/** Units available in one warehouse, falling back to the flat count. */
function stockIn(row: typeof products.$inferSelect, warehouse: Warehouse): number {
  const split = row.kermanStock + row.tehranStock;
  if (split > 0) {
    if (warehouse === 'kerman') return row.kermanStock;
    if (warehouse === 'tehran') return row.tehranStock;
    return split;
  }
  return row.stock;
}

const lineKey = (line: { productId: string; warehouse: Warehouse }) => `${line.productId}::${line.warehouse}`;

/** The price of a line staff add to a placed order: the catalogue's, at the club level the order was placed with. */
function addedLinePrice(product: typeof products.$inferSelect, warehouse: Warehouse, club: LoyaltyPricing | null): { price: number; saving: number } {
  const price = warehouseUnitPrice(product.price, product, warehouse);
  const regular = loyaltyWarehouseRegular(loyaltyRegularPrice(product), product.price, product, warehouse);
  const unit = loyaltyUnitPrice({ price, originalPrice: null, regular }, club);
  return { price: unit.price, saving: unit.cashSaving };
}

/** The order's club snapshot after its lines or its plan changed. */
function editedClub(
  order: OrderRow,
  lines: Array<{ productId: string; warehouse?: Warehouse; qty: number }>,
  addedSavings: ReadonlyMap<string, number>,
  goodsAmount: number,
  plan: PaymentPlanQuote | null,
): { club: LoyaltyOrderSnapshot | null; freeShipping: boolean } {
  if (!order.club) return { club: null, freeShipping: order.freeShipping };
  const freeShipping = loyaltyFreeShipping(order.club.benefits, goodsAmount);
  const savings: Record<string, number> = {};
  let discountAmount = 0;
  for (const line of lines) {
    const key = lineKey({ productId: line.productId, warehouse: line.warehouse ?? 'site' });
    const saving = addedSavings.get(key) ?? order.club.savings[key] ?? 0;
    if (saving > 0) savings[key] = saving;
    discountAmount += saving * line.qty;
  }
  return {
    club: { ...order.club, savings, discountAmount, extension: plan?.clubExtension ?? null, freeShipping },
    // Free shipping from a discount code stays.
    freeShipping: freeShipping || (order.freeShipping && !order.club.freeShipping),
  };
}

/**
 * Prices and titles are read from the database, never from the request body —
 * the browser only ever says *which* product and how many. Stock is decremented
 * in the same transaction that writes the order, so two shoppers racing for the
 * last unit cannot both win.
 */
export async function createOrder(user: UserRow, input: OrderCreate): Promise<OrderDTO> {
  await syncKermanPriceRule();
  const missing = missingProfileFields(user);
  if (missing.length > 0) throw profileIncomplete(missing);

  // Collapse duplicate lines before touching the database.
  const wanted = new Map<string, { productId: string; warehouse: Warehouse; qty: number }>();
  for (const item of input.items) {
    const key = `${item.productId}::${item.warehouse}`;
    const existing = wanted.get(key);
    if (existing) existing.qty += item.qty;
    else wanted.set(key, { ...item });
  }
  const lines = [...wanted.values()];
  const productIds = [...new Set(lines.map((l) => l.productId))];
  // The daily timed sale is priced here, on the server, at the moment of ordering.
  const flashSale = await getFlashSaleConfig();
  const pricedAt = new Date();

  const walletPayment = input.paymentMethod?.trim() === 'wallet';
  if (walletPayment && input.paymentPlanId) {
    throw badRequest('پرداخت با کیف پول و شرایط مدت‌دار را نمی‌توان هم‌زمان انتخاب کرد.');
  }
  if (walletPayment) {
    const [walletEnabled, orderPaymentEnabled] = await Promise.all([
      getSetting('WALLET_ENABLED'),
      getSetting('WALLET_ORDER_PAYMENT_ENABLED'),
    ]);
    if (walletEnabled === 'false' || orderPaymentEnabled === 'false') {
      throw badRequest('پرداخت با کیف پول موقتاً غیرفعال است.');
    }
  }

  const [paymentRouting, paymentTermsConfig] = await Promise.all([getPaymentRoutingConfig(), getPaymentTermsConfig()]);
  const campaignActive = (await getFestivalState()).onlyFestivalProducts;
  const campaignConfig = await getPointsCampaignConfig();
  // The customer's club level is worked out here, at the moment of ordering, never taken from the page.
  const club = await loyaltyBenefitsFor(user.id);
  const clubPricing = loyaltyLinePricing(club, await loyaltyGroups());
  const created = await db.transaction(async (tx) => {
    let rows = await tx
      .select()
      .from(products)
      .where(and(inArray(products.productId, productIds), isNull(products.deletedAt)))
      .for('update');

    const byId = new Map(rows.map((r) => [r.productId, r]));
    const additionalIds = new Set<string>();

    for (const row of rows) {
      if (row.type === 'bundle' && row.bundleItems && Array.isArray(row.bundleItems)) {
        for (const item of row.bundleItems) {
          if (!byId.has(item.productId)) additionalIds.add(item.productId);
        }
      }
    }

    if (additionalIds.size > 0) {
      const extraRows = await tx
        .select()
        .from(products)
        .where(and(inArray(products.productId, [...additionalIds]), isNull(products.deletedAt)))
        .for('update');
      for (const r of extraRows) {
        byId.set(r.productId, r);
      }
    }

    const placedAt = new Date();
    const { yalda, pointsFor } = checkoutCampaignAt(campaignConfig, placedAt);
    const paymentCampaign = accessoryPaymentCampaign(paymentTermsConfig, yalda);
    const nonMobile = paymentCampaign || walletPayment ? await yaldaNonMobileProducts(tx, byId) : new Set<string>();
    const campaignPaymentProducts = paymentCampaign ? await campaignPaymentEligibleProducts(tx, byId, paymentTermsConfig, nonMobile) : undefined;
    let subtotal = 0;
    const paymentLines: PaymentTermsProductLine[] = [];
    const toInsert: Array<typeof orderItems.$inferInsert> = [];
    const stockUpdates: Array<{ id: number; warehouse: Warehouse; qty: number }> = [];

    for (const line of lines) {
      const product = byId.get(line.productId);
      if (!product) throw badRequest(`محصول «${line.productId}» دیگر موجود نیست.`);
      if (product.status !== 'active') throw conflict(`«${product.title}» در حال حاضر قابل سفارش نیست.`);
      if (campaignActive && !product.promotion) throw conflict(`«${product.title}» در فهرست فروش جشنواره نیست.`);
      const prices = orderLinePrices(product, line.warehouse, flashSale, pricedAt, clubPricing(product));
      paymentLines.push({ categoryId: product.categoryId, ...prices, qty: line.qty, sellType: product.sellType, ribbon: product.ribbon,
        tehranMobileCash: isTehranMobileCash(product, line.warehouse, paymentTermsConfig),
        brandId: product.brandId, warehouse: lineWarehouse(product, line.warehouse),
        campaignEligible: campaignPaymentProducts?.has(product.productId) });
      subtotal += prices.price * line.qty;

      if (product.type === 'bundle' && product.bundleItems && Array.isArray(product.bundleItems)) {
        // Bundle stock validation
        for (const bItem of product.bundleItems) {
          const part = byId.get(bItem.productId);
          if (!part) throw badRequest(`جزء «${bItem.productId}» از باندل پیدا نشد.`);
          const requiredQty = line.qty * bItem.qty;
          const available = stockIn(part, line.warehouse);
          if (available < requiredQty) {
            throw conflict(
              `موجودی جزء «${part.title}» در ${WAREHOUSE_LABELS[line.warehouse]} برای این باندل کافی نیست (فقط ${available} عدد).`,
              { productId: part.productId, available },
            );
          }
          stockUpdates.push({ id: part.id, warehouse: line.warehouse, qty: requiredQty });
        }
        // Add bundle itself to order line items (but stockUpdates only has parts)
        toInsert.push({
          orderId: 0,
          productId: product.productId,
          sku: product.sku,
          title: product.title,
          color: product.color,
          price: prices.price,
          costPrice: product.costPrice,
          qty: line.qty,
          warehouse: line.warehouse,
          campaignPoints: pointsFor(product.campaignPoints),
          yaldaNonMobile: yalda && nonMobile.has(product.productId),
        });
      } else {
        // Normal product stock validation
        const available = stockIn(product, line.warehouse);
        if (available < line.qty) {
          throw conflict(
            `موجودی «${product.title}» در ${WAREHOUSE_LABELS[line.warehouse]} فقط ${available} عدد است.`,
            { productId: product.productId, available },
          );
        }

        toInsert.push({
          orderId: 0,
          productId: product.productId,
          sku: product.sku,
          title: product.title,
          color: product.color,
          price: prices.price,
          costPrice: product.costPrice,
          qty: line.qty,
          warehouse: line.warehouse,
          campaignPoints: pointsFor(product.campaignPoints),
          yaldaNonMobile: yalda && nonMobile.has(product.productId),
        });
        stockUpdates.push({ id: product.id, warehouse: line.warehouse, qty: line.qty });
      }
    }

    const appliedDiscount = input.discountCode
      ? await validateCustomerDiscount(tx, user.id, input.discountCode, subtotal)
      : null;
    const discountedSubtotal = Math.max(0, subtotal - (appliedDiscount?.amount ?? 0));
    let paymentPlan: PaymentPlanQuote | null = null;
    let total = discountedSubtotal;
    let paymentInstructionsPending = false;
    const quoted = quotePaymentTerms(paymentLines, paymentTermsConfig, paymentCampaign);
    const paymentQuote = { ...quoted, plans: quoted.plans.map((plan) => extendPaymentPlan(plan, loyaltyPlanExtension(club, quoted.audience))) };
    if (paymentLines.some((line) => line.tehranMobileCash) && (
      selectPaymentPlan(paymentQuote, input.paymentPlanId)?.kind !== 'cash'
      || (input.paymentMethod && input.paymentMethod !== input.paymentPlanId && input.paymentMethod !== 'cash')
    )) {
      throw badRequest('موبایل‌های انبار تهران فقط نقدی تسویه می‌شوند.');
    }
    if (!blackFridayCashSelectionAllowed(paymentLines, paymentQuote, input.paymentPlanId, input.paymentMethod)) {
      throw badRequest('این سفارش فقط با برنامهٔ نقدی ثبت می‌شود.');
    }
    if (paymentQuote.enforcedSettlement && !input.paymentPlanId) {
      throw badRequest(paymentQuote.message ?? 'روش تسویه این فاکتور باید مطابق محدودیت کالاها انتخاب شود.');
    }
    if (input.paymentPlanId) {
      if (paymentQuote.audience === 'mixed') throw badRequest(paymentQuote.message ?? 'شرایط پرداخت برای سبد ترکیبی قابل اعمال نیست.');
      paymentPlan = selectPaymentPlan(paymentQuote, input.paymentPlanId);
      if (!paymentPlan) throw badRequest('شرایط پرداخت انتخاب‌شده معتبر یا فعال نیست.');
      paymentPlan = repricePaymentPlan(paymentPlan, discountedSubtotal);
      const secured = securePaymentPlan(paymentPlan, paymentRouting);
      paymentPlan = secured.plan;
      paymentInstructionsPending = secured.pending;
      total = paymentPlan.finalAmount;
    }
    if (!paymentPlan && input.paymentMethod?.trim() === 'credit_weekly') {
      const audiences = new Set(lines.map((line) => paymentAudienceForCategory(byId.get(line.productId)!.categoryId, paymentTermsConfig)));
      if (audiences.size !== 1 || !audiences.has('accessory')) throw badRequest('اعتبار هفتگی فقط برای کالاهای جانبی قابل استفاده است.');
      if (!weeklyCreditAllowed(paymentQuote)) throw badRequest('اعتبار هفتگی برای این کالاها نیست؛ از تسویهٔ مدت‌دار یا پرداخت نقدی استفاده کنید.');
      await tx.select({ id: users.id }).from(users).where(eq(users.id, user.id)).for('update').limit(1);
      const week = tehranWeekWindow(new Date());
      const [weeklyUsage] = await tx
        .select({ amount: sql<number>`COALESCE(SUM(${orders.subtotal}), 0)::bigint` })
        .from(orders)
        .where(and(
          eq(orders.userId, user.id),
          eq(orders.paymentMethod, 'credit_weekly'),
          ne(orders.status, 'cancelled'),
          isNull(orders.deletedAt),
          gte(orders.createdAt, week.start),
          lt(orders.createdAt, week.end),
        ));
      const usedThisWeek = Number(weeklyUsage?.amount ?? 0);
      if (usedThisWeek + subtotal > paymentTermsConfig.accessory.weeklyCreditLimit) {
        const remaining = Math.max(0, paymentTermsConfig.accessory.weeklyCreditLimit - usedThisWeek);
        throw badRequest(`سقف خرید اعتباری هفتگی کالاهای جانبی ${paymentTermsConfig.accessory.weeklyCreditLimit.toLocaleString('fa-IR')} تومان است؛ اعتبار باقی‌مانده این هفته ${remaining.toLocaleString('fa-IR')} تومان است.`);
      }
      const dueDate = nextThursdayDueDate(new Date());
      // Product discounts are cash-only: weekly credit pays their original price.
      const { discountedBase, originalTotal } = cashOnlyDiscountSplit(paymentLines);
      const restoredDiscountAmount = Math.max(0, originalTotal - discountedBase);
      const weeklyTotal = discountedSubtotal + restoredDiscountAmount;
      paymentPlan = {
        id: 'credit_weekly', label: 'اعتباری هفتگی', description: `تسویه کامل در پنجشنبه ${formatPersianDueDate(dueDate)}`,
        audience: 'accessory', kind: 'daily', baseAmount: discountedSubtotal, finalAmount: weeklyTotal,
        adjustmentAmount: restoredDiscountAmount, discountPercent: 0,
        serviceFeePercent: restoredDiscountAmount && discountedSubtotal ? restoredDiscountAmount * 100 / discountedSubtotal : 0,
        upfrontPercent: null, upfrontAmount: null,
        schedule: [{ dueLabel: formatPersianDueDate(dueDate), dueDate, percent: 100, amount: weeklyTotal, optional: false }],
        instructions: paymentTermsConfig.accessory.accountInstructions, requiresPaymentInfo: false,
        termMonths: null, installmentIntervalMonths: null, settlementDays: null,
        ...(restoredDiscountAmount ? { restoredDiscountAmount } : {}),
      };
      const secured = securePaymentPlan(paymentPlan, paymentRouting);
      paymentPlan = secured.plan;
      paymentInstructionsPending = secured.pending;
      total = paymentPlan.finalAmount;
    }
    // Credit (Tamas Pay) is for approved credit files, within their limit.
    const creditAmount = creditPart(paymentPlan);
    if (creditAmount > 0 && creditApprovalRequired(paymentTermsConfig)) {
      // One credit order at a time per customer, so two cannot both fit the same remaining credit.
      await tx.select({ id: users.id }).from(users).where(eq(users.id, user.id)).for('update').limit(1);
      const refusal = creditRefusal(await creditStanding(tx, user.id), creditAmount, planCreditKind(paymentPlan));
      if (refusal) throw badRequest(refusal);
    }
    if (paymentPlan?.kind === 'cheque') {
      const anchor = new Date();
      paymentPlan = {
        ...paymentPlan,
        schedule: paymentPlan.schedule.map((item, index) => {
          const dueDate = planChequeDueDate(anchor, index, paymentPlan!);
          return { ...item, dueDate, dueLabel: formatPersianDueDate(dueDate) };
        }),
      };
    }
    if (!paymentPlan && !walletPayment && requiresManualPaymentInstructions(total, paymentRouting)) {
      paymentInstructionsPending = true;
    }

    const onCredit = Boolean(paymentPlan && paymentPlan.kind !== 'cash');
    const clubLineSavings = Object.fromEntries(lines.flatMap((line, index) => {
      const saving = paymentLines[index]!.clubSaving?.[onCredit ? 'credit' : 'cash'] ?? 0;
      return saving > 0 ? [[lineKey(line), saving]] : [];
    }));
    const clubSaving = lines.reduce((sum, line) => sum + (clubLineSavings[lineKey(line)] ?? 0) * line.qty, 0);
    assertCodeWithClubPrice(club, clubSaving, appliedDiscount?.amount ?? 0);
    const clubSnapshot: LoyaltyOrderSnapshot | null = club ? {
      benefits: club,
      savings: clubLineSavings,
      discountAmount: clubSaving,
      extension: paymentPlan?.clubExtension ?? null,
      freeShipping: loyaltyFreeShipping(club, discountedSubtotal),
    } : null;

    const customerName = [user.name, user.lastName].filter(Boolean).join(' ').trim() || user.phone;

    const [order] = await tx
      .insert(orders)
      .values({
        orderCode: orderCode(),
        createdAt: placedAt,
        userId: user.id,
        customerName,
        phone: user.phone,
        storeName: user.storeName || null,
        address: (input.address || user.address).trim(),
        subtotal,
        total,
        quantity: lines.reduce((acc, l) => acc + l.qty, 0),
        status: walletPayment ? 'confirmed' : 'new',
        paymentStatus: walletPayment ? 'paid' : 'unpaid',
        paymentMethod: paymentPlan?.id ?? (input.paymentMethod?.trim() || null),
        paymentPlan,
        discountCode: appliedDiscount?.code ?? null,
        discountAmount: appliedDiscount?.amount ?? 0,
        freeShipping: (appliedDiscount?.freeShipping ?? false) || (clubSnapshot?.freeShipping ?? false),
        club: clubSnapshot,
        note: input.note?.trim() || null,
        // Staff-sent payment details start the clock when they are sent instead.
        paymentDueAt: !paymentInstructionsPending && orderPaymentWindowApplies(paymentPlan, walletPayment) ? orderPaymentDueAt(placedAt) : null,
        acquisitionSource: input.attribution?.source?.trim().toLowerCase() || null,
        acquisitionMedium: input.attribution?.medium?.trim().toLowerCase() || null,
        acquisitionCampaign: input.attribution?.campaign?.trim() || null,
        acquisitionReferrer: input.attribution?.referrer?.trim() || null,
        acquisitionLandingPage: input.attribution?.landingPage?.trim() || null,
      })
      .returning();
    if (!order) throw new Error('order insert failed');

    if (appliedDiscount) {
      await tx.update(discountCodes).set({ usedCount: sql`${discountCodes.usedCount} + 1`, updatedAt: new Date() })
        .where(eq(discountCodes.id, appliedDiscount.id));
      await tx.insert(discountRedemptions).values({
        discountCodeId: appliedDiscount.id,
        userId: user.id,
        orderId: order.id,
        discountAmount: appliedDiscount.amount,
        freeShipping: appliedDiscount.freeShipping,
      });
    }

    let instructionDto: OrderDTO['paymentInstructions'] = null;
    if (paymentInstructionsPending) {
      const [instruction] = await tx.insert(orderPaymentInstructions).values({
        orderId: order.id,
        status: 'pending',
        instructions: paymentRouting.pendingMessage,
      }).returning();
      instructionDto = instruction ? { status: 'pending', instructions: instruction.instructions, sentAt: null, channels: [] } : null;
    }

    const items = await tx
      .insert(orderItems)
      .values(toInsert.map((i) => ({ ...i, orderId: order.id })))
      .returning();

    if (walletPayment) {
      await payWalletOrder(tx, order, user.id, lines.every((line) => nonMobile.has(line.productId)));
    }
    await upsertOrderPayment(tx, order.id, user.id, total, order.paymentStatus, walletPayment ? 'wallet' : undefined);

    if (stockUpdates.length > 0) {
      const deductions = new Map<
        number,
        { product: typeof products.$inferSelect; kerman: number; tehran: number; default: number }
      >();

      const productsByDbId = new Map([...byId.values()].map((product) => [product.id, product]));
      for (const update of stockUpdates) {
        const product = productsByDbId.get(update.id);
        if (!product) throw new Error(`product ${update.id} disappeared while creating the order`);

        const deduction = deductions.get(update.id) ?? { product, kerman: 0, tehran: 0, default: 0 };
        if (update.warehouse === 'kerman') deduction.kerman += update.qty;
        else if (update.warehouse === 'tehran') deduction.tehran += update.qty;
        else deduction.default += update.qty;
        deductions.set(update.id, deduction);
      }

      const reservationStatus = order.status === 'new' ? 'reserved' as const : 'committed' as const;
      const reservationRows: Array<typeof inventoryReservations.$inferInsert> = [];
      const now = new Date();
      for (const [productId, { product, kerman, tehran, default: defaultQty }] of deductions) {
        const requested: InventoryQuantities = { kerman, tehran, site: defaultQty };
        const { allocation } = allocateInventory(product, requested);
        const splitStock = product.kermanStock + product.tehranStock > 0;
        const physicalAvailable: InventoryQuantities = {
          kerman: product.kermanStock,
          tehran: product.tehranStock,
          site: product.stock,
        };
        for (const warehouse of ['kerman', 'tehran', 'site'] as const) {
          if (allocation[warehouse] > physicalAvailable[warehouse]) {
            throw conflict(
              `موجودی «${product.title}» در ${WAREHOUSE_LABELS[warehouse]} فقط ${physicalAvailable[warehouse]} عدد است.`,
              { productId: product.productId, available: physicalAvailable[warehouse] },
            );
          }
        }

        const nextKerman = product.kermanStock - allocation.kerman;
        const nextTehran = product.tehranStock - allocation.tehran;
        await tx.update(products).set({
          kermanStock: nextKerman,
          tehranStock: nextTehran,
          stock: splitStock ? nextKerman + nextTehran : product.stock - allocation.site,
          updatedAt: now,
        }).where(eq(products.id, productId));

        for (const warehouse of ['kerman', 'tehran', 'site'] as const) {
          if (allocation[warehouse] <= 0) continue;
          reservationRows.push({
            orderId: order.id,
            productId,
            warehouse,
            quantity: allocation[warehouse],
            status: reservationStatus,
            committedAt: reservationStatus === 'committed' ? now : null,
          });
        }
      }
      if (reservationRows.length > 0) await tx.insert(inventoryReservations).values(reservationRows);
    }

    invalidateCatalog();

    // Fire-and-forget CRM sync — failures are logged, never block the order.
    const { crmClient } = await import('../lib/crm.js');
    const { getCrmConfig } = await import('./settings.js');
    getCrmConfig().then(config => crmClient.pushOrder(toOrderDTO(order, items), config)).catch((err: unknown) => {
      // app.log?.warn?.({ err }, 'CRM pushOrder failed (non-blocking)');
    });

    // Fire-and-forget SMS notification
    if (user.phone) {
      import('./sms.js').then(({ sendTemplatedSms }) => {
        sendTemplatedSms(user.phone, 'sms_template_order_new', {
          order_code: order.orderCode,
          name: customerName,
        }).catch((err) => {
          console.error('[SMS] Failed to send new order sms:', err);
        });
      });
    }

    Promise.all([import('./telegram.js'), import('./telegram-operations.js')]).then(([{ sendTelegramNotification }, { telegramActionButtons }]) => {
      void sendTelegramNotification('order.created', {
        title: '🛒 سفارش جدید',
        fields: [
          { label: 'شماره سفارش', value: order.orderCode },
          { label: 'مشتری', value: customerName },
          { label: 'فروشگاه', value: order.storeName },
          { label: 'تلفن', value: order.phone },
          { label: 'مبلغ', value: `${order.total.toLocaleString('fa-IR')} تومان` },
          { label: 'تعداد', value: order.quantity },
          { label: 'روش پرداخت', value: paymentPlan?.label ?? order.paymentMethod },
        ],
        keyboard: telegramActionButtons.order(order.id),
      }).then((result) => {
        if (result.errors.length) console.error('[Telegram] order.created:', result.errors.join('; '));
      }).catch((err) => console.error('[Telegram] order.created failed:', err));
    });

    return { ...toOrderDTO(order, items), paymentInstructions: instructionDto };
  });
  void import('./customer-messaging.js').then(({ sendCustomerNotification }) => {
    void sendCustomerNotification(
      user.id,
      'order.created',
      '🛒 سفارش شما ثبت شد',
      `سفارش ${created.orderCode} به مبلغ ${created.total.toLocaleString('fa-IR')} تومان ثبت شد و از همین ربات می‌توانید وضعیت آن را پیگیری کنید.`,
      ).catch((err) => console.error('[Customer messaging] order.created failed:', err));
    if (walletPayment) {
      void sendCustomerNotification(
        user.id,
        'wallet.changed',
        '💳 پرداخت از کیف پول',
        `${created.total.toLocaleString('fa-IR')} تومان بابت سفارش ${created.orderCode} از کیف پول شما کسر شد.`,
      ).catch((err) => console.error('[Customer messaging] wallet.changed failed:', err));
    }
  });
  forgetLoyaltyMember(user.id);
  if (walletPayment) {
    void issueFirstPurchaseReward(created.id).catch((err) => console.error('[first purchase reward] wallet order failed:', err));
  }
  return created;
}

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
type ProductRow = typeof products.$inferSelect;
type ReservationRow = typeof inventoryReservations.$inferSelect;

/**
 * Moves an order's stock from its previous lines to the desired ones: what
 * the old lines held goes back, the new lines take from the warehouses, and
 * the reservation ledger is rewritten (reserved for a new order, committed
 * once confirmed). Throws when a warehouse does not have enough.
 */
async function rebalanceOrderStock(
  tx: Tx,
  order: OrderRow,
  previousItems: OrderItemRow[],
  previousReservations: ReservationRow[],
  desired: Iterable<{ productId: string; warehouse: Warehouse; qty: number }>,
  productById: Map<string, ProductRow>,
): Promise<void> {
  const orderId = order.id;
  type Need = { product: typeof products.$inferSelect; kerman: number; tehran: number; site: number };
  const inventoryNeeds = (lines: Array<{ productId: string; warehouse: Warehouse; qty: number }>) => {
    const needs = new Map<number, Need>();
    const add = (product: typeof products.$inferSelect, warehouse: Warehouse, qty: number) => {
      const need = needs.get(product.id) ?? { product, kerman: 0, tehran: 0, site: 0 };
      need[warehouse] += qty;
      needs.set(product.id, need);
    };
    for (const line of lines) {
      const product = productById.get(line.productId);
      if (!product) throw badRequest(`محصول «${line.productId}» پیدا نشد.`);
      if (product.type === 'bundle' && (product.bundleItems?.length ?? 0) > 0) {
        for (const bundleItem of product.bundleItems) {
          const component = productById.get(bundleItem.productId);
          if (!component) throw badRequest(`جزء «${bundleItem.productId}» از سبد پیدا نشد.`);
          add(component, line.warehouse, line.qty * bundleItem.qty);
        }
      } else {
        add(product, line.warehouse, line.qty);
      }
    }
    return needs;
  };

  const beforeNeeds = inventoryNeeds(previousItems);
  const afterNeeds = inventoryNeeds([...desired]);
  const beforePhysical = new Map<number, InventoryQuantities>();
  for (const reservation of previousReservations) {
    const quantities = beforePhysical.get(reservation.productId) ?? { kerman: 0, tehran: 0, site: 0 };
    quantities[reservation.warehouse] += reservation.quantity;
    beforePhysical.set(reservation.productId, quantities);
  }
  // Compatibility for an order created before the reservation ledger existed.
  if (previousReservations.length === 0) {
    for (const [productId, need] of beforeNeeds) {
      const splitStock = need.product.kermanStock + need.product.tehranStock > 0;
      beforePhysical.set(productId, splitStock
        ? { kerman: need.kerman, tehran: need.tehran, site: need.site }
        : { kerman: 0, tehran: 0, site: need.kerman + need.tehran + need.site });
    }
  }

  const affectedProductIds = new Set([...beforePhysical.keys(), ...afterNeeds.keys()]);
  const nextReservations: Array<typeof inventoryReservations.$inferInsert> = [];
  const reservationStatus = order.status === 'new' ? 'reserved' as const : 'committed' as const;
  const now = new Date();
  for (const productDbId of affectedProductIds) {
    const before = beforePhysical.get(productDbId) ?? { kerman: 0, tehran: 0, site: 0 };
    const after = afterNeeds.get(productDbId);
    const product = after?.product ?? [...productById.values()].find((row) => row.id === productDbId);
    if (!product) throw conflict('یکی از کالاهای رزروشده دیگر در انبار پیدا نشد.');
    const restoredLevels = {
      kermanStock: product.kermanStock + before.kerman,
      tehranStock: product.tehranStock + before.tehran,
      stock: product.stock + before.site,
    };
    const requested: InventoryQuantities = {
      kerman: after?.kerman ?? 0,
      tehran: after?.tehran ?? 0,
      site: after?.site ?? 0,
    };
    const { allocation } = allocateInventory(restoredLevels, requested);
    const available: InventoryQuantities = {
      kerman: restoredLevels.kermanStock,
      tehran: restoredLevels.tehranStock,
      site: restoredLevels.stock,
    };
    for (const warehouse of ['kerman', 'tehran', 'site'] as const) {
      if (allocation[warehouse] > available[warehouse]) {
        throw conflict(
          `موجودی «${product.title}» در ${WAREHOUSE_LABELS[warehouse]} فقط ${available[warehouse]} عدد است.`,
          { productId: product.productId, available: available[warehouse] },
        );
      }
    }
    const nextKerman = restoredLevels.kermanStock - allocation.kerman;
    const nextTehran = restoredLevels.tehranStock - allocation.tehran;
    const usesSplitStock = restoredLevels.kermanStock + restoredLevels.tehranStock > 0;
    await tx
      .update(products)
      .set({
        kermanStock: nextKerman,
        tehranStock: nextTehran,
        stock: usesSplitStock ? nextKerman + nextTehran : restoredLevels.stock - allocation.site,
        updatedAt: now,
      })
      .where(eq(products.id, productDbId));

    for (const warehouse of ['kerman', 'tehran', 'site'] as const) {
      if (allocation[warehouse] <= 0) continue;
      nextReservations.push({
        orderId,
        productId: productDbId,
        warehouse,
        quantity: allocation[warehouse],
        status: reservationStatus,
        committedAt: reservationStatus === 'committed' ? now : null,
      });
    }
  }

  await tx.delete(inventoryReservations).where(eq(inventoryReservations.orderId, orderId));
  if (nextReservations.length > 0) await tx.insert(inventoryReservations).values(nextReservations);
}

/**
 * Locks and loads every product an order edit touches: the old and new lines,
 * bundle components, and products still holding stock for the order.
 */
async function loadOrderEditProducts(
  tx: Tx,
  previousItems: OrderItemRow[],
  previousReservations: ReservationRow[],
  desiredProductIds: string[],
): Promise<Map<string, ProductRow>> {
  const requestedProductIds = [...new Set([
    ...previousItems.map((item) => item.productId),
    ...desiredProductIds,
  ])];
  const productRows = await tx
    .select()
    .from(products)
    .where(inArray(products.productId, requestedProductIds))
    .for('update');
  const productById = new Map(productRows.map((product) => [product.productId, product]));

  const componentIds = new Set<string>();
  for (const product of productRows) {
    if (product.type !== 'bundle') continue;
    for (const item of product.bundleItems ?? []) componentIds.add(item.productId);
  }
  const missingComponentIds = [...componentIds].filter((id) => !productById.has(id));
  if (missingComponentIds.length > 0) {
    const components = await tx
      .select()
      .from(products)
      .where(inArray(products.productId, missingComponentIds))
      .for('update');
    for (const product of components) productById.set(product.productId, product);
  }
  const knownProductDbIds = new Set([...productById.values()].map((product) => product.id));
  const missingReservedProductDbIds = [...new Set(previousReservations.map((row) => row.productId))]
    .filter((id) => !knownProductDbIds.has(id));
  if (missingReservedProductDbIds.length > 0) {
    const reservedProducts = await tx.select().from(products)
      .where(inArray(products.id, missingReservedProductDbIds))
      .for('update');
    for (const product of reservedProducts) productById.set(product.productId, product);
  }
  return productById;
}

export async function replaceOrderItems(orderId: number, input: OrderItemsReplace): Promise<{
  order: OrderDTO;
  previousTotal: number;
  previousItems: OrderItemRow[];
}> {
  await syncKermanPriceRule();
  const [campaignConfig, paymentTermsConfig, clubGroups] = await Promise.all([getPointsCampaignConfig(), getPaymentTermsConfig(), loyaltyGroups()]);
  const result = await db.transaction(async (tx) => {
    const [order] = await tx
      .select()
      .from(orders)
      .where(and(eq(orders.id, orderId), isNull(orders.deletedAt)))
      .for('update')
      .limit(1);
    if (!order) throw notFound('سفارش پیدا نشد.');
    if (!['new', 'confirmed'].includes(order.status)) {
      throw conflict('فقط اقلام سفارش جدید یا تأییدشده قابل ویرایش است.');
    }
    if (order.paymentStatus === 'paid') {
      throw conflict('اقلام سفارش پرداخت‌شده قابل ویرایش نیست. ابتدا وضعیت پرداخت را اصلاح کنید.');
    }
    // After the reservation deposit the proforma is locked.
    if (await orderInSettlementGroup(tx, order.id)) {
      throw conflict('این فاکتور با بیعانه رزرو شده و قفل است؛ اقلام آن قابل ویرایش نیست.');
    }
    if (order.paymentMethod === 'wallet') {
      const [creditUsed] = await tx.select({ orderId: yaldaWalletRedemptions.orderId }).from(yaldaWalletRedemptions)
        .where(eq(yaldaWalletRedemptions.orderId, orderId)).limit(1);
      if (creditUsed) throw conflict('اقلام سفارش پرداخت‌شده با اعتبار یلدا قابل ویرایش نیست.');
    }
    const { yalda, pointsFor } = checkoutCampaignAt(campaignConfig, order.createdAt);

    const previousItems = await tx
      .select()
      .from(orderItems)
      .where(eq(orderItems.orderId, orderId))
      .for('update');
    const previousReservations = await tx
      .select()
      .from(inventoryReservations)
      .where(and(
        eq(inventoryReservations.orderId, orderId),
        inArray(inventoryReservations.status, ['reserved', 'committed']),
      ))
      .for('update');

    const desired = new Map<string, { productId: string; warehouse: Warehouse; qty: number }>();
    for (const item of input.items) {
      const key = `${item.productId}::${item.warehouse}`;
      const current = desired.get(key);
      if (current) current.qty += item.qty;
      else desired.set(key, { productId: item.productId, warehouse: item.warehouse, qty: item.qty });
    }

    const productById = await loadOrderEditProducts(tx, previousItems, previousReservations, [...desired.values()].map((item) => item.productId));

    const previousByKey = new Map<string, OrderItemRow>();
    const previousQtyByKey = new Map<string, number>();
    for (const item of previousItems) {
      const key = `${item.productId}::${item.warehouse}`;
      if (!previousByKey.has(key)) previousByKey.set(key, item);
      previousQtyByKey.set(key, (previousQtyByKey.get(key) ?? 0) + item.qty);
    }

    const originalPlan = order.paymentPlan;
    const usesCampaignTerms = originalPlan && isCampaignPaymentPlan(originalPlan);
    const nonMobile = yalda || usesCampaignTerms ? await yaldaNonMobileProducts(tx, productById) : new Set<string>();
    const campaignPaymentProducts = usesCampaignTerms ? await campaignPaymentEligibleProducts(tx, productById, paymentTermsConfig, nonMobile) : undefined;
    const replacementRows: Array<typeof orderItems.$inferInsert & { qty: number }> = [];
    const clubPricing = loyaltyLinePricing(order.club?.benefits ?? null, clubGroups);
    const addedSavings = new Map<string, number>();
    for (const [key, item] of desired) {
      const product = productById.get(item.productId);
      if (!product) throw badRequest(`محصول «${item.productId}» پیدا نشد.`);
      const previous = previousByKey.get(key);
      const addsUnits = item.qty > (previousQtyByKey.get(key) ?? 0);
      if ((!previous || addsUnits) && (product.deletedAt || product.status !== 'active')) {
        throw conflict(`محصول «${product.title}» در حال حاضر قابل افزودن به سفارش نیست.`);
      }
      if (addsUnits && item.warehouse === 'site' && hasWarehousePriceDifference(product)) {
        throw badRequest('این کالا در هر دو انبار موجود است. لطفاً انبار تهران یا کرمان را برای آن انتخاب کنید.');
      }
      if (addsUnits && isTehranMobileCash(product, item.warehouse, paymentTermsConfig)
        && originalPlan?.kind !== 'cash' && !['cash', 'mobile-cash'].includes(order.paymentMethod ?? '')) {
        throw conflict('موبایل انبار تهران را در فاکتور نقدی جدا ثبت کنید.');
      }
      const added = previous ? null : addedLinePrice(product, item.warehouse, clubPricing(product));
      if (added?.saving) addedSavings.set(key, added.saving);
      replacementRows.push({
        orderId,
        productId: product.productId,
        sku: previous?.sku ?? product.sku,
        title: previous?.title ?? product.title,
        color: previous?.color ?? product.color,
        price: previous?.price ?? added!.price,
        costPrice: previous?.costPrice ?? product.costPrice,
        qty: item.qty,
        warehouse: item.warehouse,
        campaignPoints: previous?.campaignPoints ?? pointsFor(product.campaignPoints),
        yaldaNonMobile: previous?.yaldaNonMobile ?? (yalda && nonMobile.has(product.productId)),
      });
    }
    if (campaignPaymentProducts) {
      const incompatible = replacementRows.some(({ productId }) => originalPlan?.alignedComponents
        ? !nonMobile.has(productId) || paymentAudienceForCategory(productById.get(productId)!.categoryId, paymentTermsConfig) !== 'accessory'
        : !campaignPaymentProducts.has(productId));
      if (incompatible || !replacementRows.some(({ productId }) => campaignPaymentProducts.has(productId))) {
        throw conflict('اقلام جدید با شرایط پرداخت جشنوارهٔ این سفارش سازگار نیستند. آن‌ها را در فاکتور جدا ثبت کنید.');
      }
    }

    await rebalanceOrderStock(tx, order, previousItems, previousReservations, desired.values(), productById);

    const subtotal = replacementRows.reduce((sum, item) => sum + Number(item.price) * Number(item.qty), 0);
    const discountedSubtotal = Math.max(0, subtotal - order.discountAmount);
    const campaignSubtotal = originalPlan?.alignedComponents ? replacementRows.reduce((sum, item) =>
      sum + (campaignPaymentProducts?.has(item.productId) ? Number(item.price) * item.qty : 0), 0) : undefined;
    const campaignBase = campaignSubtotal == null ? undefined : Math.round(discountedSubtotal * campaignSubtotal / Math.max(1, subtotal));
    const paymentPlan = originalPlan ? repricePaymentPlan(originalPlan, discountedSubtotal, campaignBase) : null;
    const total = paymentPlan?.finalAmount ?? discountedSubtotal;
    const quantity = replacementRows.reduce((sum, item) => sum + Number(item.qty), 0);
    if (!Number.isSafeInteger(total) || total < 0) throw badRequest('مبلغ نهایی سفارش معتبر نیست.');

    await tx.delete(orderItems).where(eq(orderItems.orderId, orderId));
    const inserted = await tx.insert(orderItems).values(replacementRows).returning();
    const [updated] = await tx
      .update(orders)
      .set({ subtotal, total, paymentPlan, quantity, ...editedClub(order, replacementRows, addedSavings, discountedSubtotal, paymentPlan), editedAt: new Date(), paymentDueAt: null, updatedAt: new Date() })
      .where(eq(orders.id, orderId))
      .returning();
    if (!updated) throw notFound('سفارش پیدا نشد.');
    await upsertOrderPayment(tx, updated.id, updated.userId ?? null, total, updated.paymentStatus);

    return {
      order: toOrderDTO(updated, inserted),
      previousTotal: order.total,
      previousItems,
    };
  });
  invalidateCatalog();
  void import('./customer-messaging.js').then(({ sendCustomerNotification }) => sendCustomerNotification(
    result.order.userId,
    'order.items_changed',
    '✏️ اقلام سفارش تغییر کرد',
    `اقلام سفارش ${result.order.orderCode} به‌روزرسانی شد. مبلغ جدید: ${result.order.total.toLocaleString('fa-IR')} تومان.`,
  )).catch((err) => console.error('[Customer Telegram] order.items_changed failed:', err));
  return result;
}

export interface AdminOrderEditResult {
  order: OrderDTO;
  previous: { total: number; paymentMethod: string | null; planLabel: string | null; items: Array<{ productId: string; warehouse: Warehouse; qty: number; price: number }> };
  /** Things the admin should know: a paid order whose amount moved, registered cheques, a wallet adjustment. */
  warnings: string[];
}

/**
 * A staff member's (order manager's) full edit of a placed order (see `orderAdminEditSchema`).
 * Unlike `replaceOrderItems` it also works on paid and later-stage orders,
 * takes price overrides, edits the customer details and discount, and can
 * switch the payment method. In one transaction: stock moves between the old
 * and new lines, totals and the payment plan are recalculated, a wallet
 * payment is topped up or refunded by the difference, and the 10-minute
 * payment deadline is cleared (staff now handle the invoice).
 */
export async function editOrderAsAdmin(orderId: number, input: OrderAdminEdit): Promise<AdminOrderEditResult> {
  await syncKermanPriceRule();
  const desired = new Map<string, { productId: string; warehouse: Warehouse; qty: number; price?: number }>();
  for (const item of input.items) {
    const key = `${item.productId}::${item.warehouse}`;
    const current = desired.get(key);
    if (current) {
      current.qty += item.qty;
      if (item.price != null) current.price = item.price;
    } else desired.set(key, { productId: item.productId, warehouse: item.warehouse, qty: item.qty, ...(item.price != null ? { price: item.price } : {}) });
  }
  const clubGroups = await loyaltyGroups();
  // A new payment plan is quoted for the new lines, as checkout would.
  const quote = input.payment.mode === 'plan'
    ? await quoteCartPaymentTerms([...desired.values()].map(({ productId, warehouse, qty }) => ({ productId, warehouse, qty })), await orderClubBenefits(orderId))
    : null;

  const result = await db.transaction(async (tx) => {
    const [order] = await tx.select().from(orders)
      .where(and(eq(orders.id, orderId), isNull(orders.deletedAt))).for('update').limit(1);
    if (!order) throw notFound('سفارش پیدا نشد.');
    if (order.status === 'cancelled') throw conflict('سفارش لغوشده قابل ویرایش نیست.');
    if (await orderInSettlementGroup(tx, order.id)) {
      throw conflict('این فاکتور در سبد رزرو تسویهٔ تجمیعی است؛ اول آن را از سبد خارج یا سبد را ببندید.');
    }
    const walletPaid = order.paymentMethod === 'wallet' && order.paymentStatus === 'paid' && order.userId != null;
    if (order.paymentMethod === 'wallet') {
      const [creditUsed] = await tx.select({ orderId: yaldaWalletRedemptions.orderId }).from(yaldaWalletRedemptions)
        .where(eq(yaldaWalletRedemptions.orderId, orderId)).limit(1);
      if (creditUsed) throw conflict('سفارشی که با اعتبار یلدا پرداخت شده قابل ویرایش نیست.');
      if (input.payment.mode !== 'keep') throw conflict('روش پرداخت سفارش کیف پولی قابل تغییر نیست؛ آن را لغو و سفارش تازه ثبت کنید.');
    }
    if (input.payment.mode === 'method' && input.payment.method === 'wallet') {
      throw badRequest('پرداخت از کیف پول را نمی‌توان برای سفارش ثبت‌شده انتخاب کرد.');
    }

    const previousItems = await tx.select().from(orderItems).where(eq(orderItems.orderId, orderId)).for('update');
    const previousReservations = await tx.select().from(inventoryReservations)
      .where(and(eq(inventoryReservations.orderId, orderId), inArray(inventoryReservations.status, ['reserved', 'committed'])))
      .for('update');
    const productById = await loadOrderEditProducts(tx, previousItems, previousReservations, [...desired.values()].map((item) => item.productId));

    const previousByKey = new Map(previousItems.map((item) => [`${item.productId}::${item.warehouse}`, item]));
    const replacementRows: Array<typeof orderItems.$inferInsert & { qty: number; price: number }> = [];
    const clubPricing = loyaltyLinePricing(order.club?.benefits ?? null, clubGroups);
    const addedSavings = new Map<string, number>();
    for (const [key, line] of desired) {
      const product = productById.get(line.productId);
      if (!product) throw badRequest(`محصول «${line.productId}» پیدا نشد.`);
      const previous = previousByKey.get(key);
      if (!previous && product.deletedAt) throw conflict(`محصول «${product.title}» حذف شده و قابل افزودن نیست.`);
      const added = previous || line.price != null ? null : addedLinePrice(product, line.warehouse, clubPricing(product));
      if (added?.saving) addedSavings.set(key, added.saving);
      // A price staff typed is their own, not the club's.
      if (line.price != null && line.price !== previous?.price) addedSavings.set(key, 0);
      replacementRows.push({
        orderId,
        productId: product.productId,
        sku: previous?.sku ?? product.sku,
        title: previous?.title ?? product.title,
        color: previous?.color ?? product.color,
        price: line.price ?? previous?.price ?? added!.price,
        costPrice: previous?.costPrice ?? product.costPrice,
        qty: line.qty,
        warehouse: line.warehouse,
        campaignPoints: previous?.campaignPoints ?? 0,
        yaldaNonMobile: previous?.yaldaNonMobile ?? false,
      });
    }

    await rebalanceOrderStock(tx, order, previousItems, previousReservations, desired.values(), productById);

    const subtotal = replacementRows.reduce((sum, item) => sum + item.price * item.qty, 0);
    const discountAmount = Math.min(input.discountAmount, subtotal);
    const discountedSubtotal = subtotal - discountAmount;
    let paymentPlan: PaymentPlanQuote | null = order.paymentPlan ?? null;
    let paymentMethod = order.paymentMethod;
    if (input.payment.mode === 'keep') {
      paymentPlan = paymentPlan ? repricePaymentPlan(paymentPlan, discountedSubtotal) : null;
    } else if (input.payment.mode === 'plan') {
      const selected = quote ? selectPaymentPlan(quote, input.payment.planId) : null;
      if (!selected) throw badRequest('این شرایط پرداخت برای اقلام جدید فاکتور فعال نیست.');
      paymentPlan = repricePaymentPlan(selected, discountedSubtotal);
      if (paymentPlan.kind === 'cheque') {
        const plan = paymentPlan;
        paymentPlan = {
          ...plan,
          schedule: plan.schedule.map((item, index) => {
            const dueDate = planChequeDueDate(order.createdAt, index, plan);
            return { ...item, dueDate, dueLabel: formatPersianDueDate(dueDate) };
          }),
        };
      }
      paymentMethod = paymentPlan.id;
    } else {
      paymentPlan = null;
      paymentMethod = input.payment.method;
    }
    const total = paymentPlan?.finalAmount ?? discountedSubtotal;
    if (!Number.isSafeInteger(total) || total < 0) throw badRequest('مبلغ نهایی سفارش معتبر نیست.');

    const warnings: string[] = [];
    const difference = total - order.total;
    if (walletPaid && difference !== 0) {
      const stamp = `${Date.now()}`;
      await applyWalletTransaction(tx, {
        userId: order.userId!,
        direction: difference > 0 ? 'debit' : 'credit',
        type: difference > 0 ? 'purchase' : 'refund',
        amount: Math.abs(difference),
        orderId: order.id,
        description: difference > 0 ? `مابه‌التفاوت ویرایش سفارش ${order.orderCode}` : `بازگشت مابه‌التفاوت ویرایش سفارش ${order.orderCode}`,
        idempotencyKey: `order-edit:${order.id}:${stamp}`,
      });
      warnings.push(difference > 0
        ? `${Math.abs(difference).toLocaleString('fa-IR')} تومان از کیف پول مشتری کسر شد.`
        : `${Math.abs(difference).toLocaleString('fa-IR')} تومان به کیف پول مشتری برگشت.`);
    } else if (order.paymentStatus === 'paid' && difference !== 0) {
      warnings.push(difference > 0
        ? `سفارش پرداخت‌شده است و ${difference.toLocaleString('fa-IR')} تومان گران‌تر شد؛ مابه‌التفاوت را از مشتری بگیرید.`
        : `سفارش پرداخت‌شده است و ${Math.abs(difference).toLocaleString('fa-IR')} تومان ارزان‌تر شد؛ مابه‌التفاوت را به مشتری برگردانید.`);
    }
    const [chequeRow] = await tx.select({ id: creditCheques.id }).from(creditCheques).where(eq(creditCheques.orderId, order.id)).limit(1);
    if (chequeRow && difference !== 0) warnings.push('برای این سفارش چک ثبت شده است؛ مبلغ چک‌ها را با برنامهٔ جدید تطبیق دهید.');

    await tx.delete(orderItems).where(eq(orderItems.orderId, orderId));
    const inserted = await tx.insert(orderItems).values(replacementRows).returning();
    const [updated] = await tx.update(orders).set({
      customerName: input.customerName,
      phone: input.phone,
      storeName: input.storeName?.trim() || null,
      address: input.address,
      note: input.note?.trim() || null,
      discountAmount,
      subtotal,
      total,
      quantity: replacementRows.reduce((sum, item) => sum + item.qty, 0),
      paymentPlan,
      paymentMethod,
      ...editedClub(order, replacementRows, addedSavings, discountedSubtotal, paymentPlan),
      paymentDueAt: null,
      editedAt: new Date(),
      updatedAt: new Date(),
    }).where(eq(orders.id, orderId)).returning();
    if (!updated) throw notFound('سفارش پیدا نشد.');
    await upsertOrderPayment(tx, updated.id, updated.userId ?? null, total, updated.paymentStatus, walletPaid ? 'wallet' : undefined);
    const [instruction] = await tx.select().from(orderPaymentInstructions).where(eq(orderPaymentInstructions.orderId, orderId)).limit(1);

    return {
      order: toOrderDTO(updated, inserted, instruction ?? null),
      previous: {
        total: order.total,
        paymentMethod: order.paymentMethod,
        planLabel: order.paymentPlan?.label ?? null,
        items: previousItems.map((item) => ({ productId: item.productId, warehouse: item.warehouse, qty: item.qty, price: item.price })),
      },
      warnings,
    };
  });
  invalidateCatalog();
  void import('./customer-messaging.js').then(({ sendCustomerNotification }) => sendCustomerNotification(
    result.order.userId,
    'order.items_changed',
    '✏️ سفارش شما ویرایش شد',
    `سفارش ${result.order.orderCode} توسط تماس مارکت به‌روزرسانی شد. مبلغ جدید: ${result.order.total.toLocaleString('fa-IR')} تومان.`,
  )).catch((err) => console.error('[Customer Telegram] order edit notice failed:', err));
  return result;
}

/** The club benefits an order was placed with, for quoting its edited lines. */
export async function orderClubBenefits(orderId: number) {
  const [row] = await db.select({ club: orders.club }).from(orders).where(eq(orders.id, orderId)).limit(1);
  return row?.club?.benefits ?? null;
}

export async function listOrdersForUser(userId: number, limit = 50): Promise<OrderDTO[]> {
  const rows = await db
    .select()
    .from(orders)
    .where(and(eq(orders.userId, userId), isNull(orders.deletedAt)))
    .orderBy(desc(orders.createdAt))
    .limit(limit);
  if (rows.length === 0) return [];

  const [items, instructions] = await Promise.all([
    db.select().from(orderItems).where(inArray(orderItems.orderId, rows.map((r) => r.id))),
    db.select().from(orderPaymentInstructions).where(inArray(orderPaymentInstructions.orderId, rows.map((r) => r.id))),
  ]);

  const byOrder = new Map<number, OrderItemRow[]>();
  for (const it of items) {
    const list = byOrder.get(it.orderId) ?? [];
    list.push(it);
    byOrder.set(it.orderId, list);
  }
  const instructionByOrder = new Map(instructions.map((item) => [item.orderId, item]));
  return rows.map((r) => toOrderDTO(r, byOrder.get(r.id) ?? [], instructionByOrder.get(r.id)));
}

/** Fetch an order by its orderCode (used for CRM manual sync). */
export async function getOrderByCode(orderCode: string): Promise<OrderDTO | null> {
  const [row] = await db
    .select()
    .from(orders)
    .where(and(eq(orders.orderCode, orderCode), isNull(orders.deletedAt)))
    .limit(1);
  if (!row) return null;

  const [items, [instruction]] = await Promise.all([
    db.select().from(orderItems).where(eq(orderItems.orderId, row.id)),
    db.select().from(orderPaymentInstructions).where(eq(orderPaymentInstructions.orderId, row.id)).limit(1),
  ]);

  return toOrderDTO(row, items, instruction);
}
