import { and, asc, desc, eq, inArray, isNull, lte } from 'drizzle-orm';
// @ts-ignore
import paymentGateway from '@tamas/payment';
import {
  formatPersianDueDate,
  paymentAudienceForCategory,
  planChequeDueDate,
  type PaymentPlanQuote,
} from '@tamas/shared';
import { db } from '../db/client.js';
import {
  creditApplications,
  creditCheques,
  orderItems,
  orders,
  payments,
  products,
  settlementBans,
  settlementExtensions,
  settlementGroupOrders,
  settlementGroups,
  settlementPayments,
  users,
} from '../db/schema.js';
import { env } from '../env.js';
import { badRequest, conflict, notFound } from '../lib/errors.js';
import { invalidateCatalog } from './catalog.js';
import { StockShortageError, assertOrderInStock, takeOrderStock, transitionOrderStatusInTransaction } from './order-inventory.js';
import { getPaymentTermsConfig } from './payment-terms.js';
import { upsertOrderPayment } from './payments.js';
import { claimPrivateFile } from './private-files.js';
import { applyWalletTransaction } from './wallet.js';

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
type OrderRow = typeof orders.$inferSelect;
type GroupRow = typeof settlementGroups.$inferSelect;
type SettlementPaymentRow = typeof settlementPayments.$inferSelect;

/* ------------------------------------------------------------------ *
 * Rules
 * ------------------------------------------------------------------ */

export const SETTLEMENT_RULES = {
  depositPercent: 10,
  reservationHours: 72,
  joinMinRemainingHours: 12,
  refundDelayDays: 7,
  maxExtensionHours: 48,
  termsVersion: 'v1',
} as const;

export const SETTLEMENT_TERMS_TEXT = [
  'با پرداخت بیعانه (حداقل ۱۰٪ مبلغ پیش‌پرداخت هر فاکتور)، کالاهای فاکتور تا ۷۲ ساعت برای شما رزرو می‌شود.',
  'فاکتورهای دیگر را تا وقتی حداقل ۱۲ ساعت از مهلت مانده می‌توانید به همین سبد اضافه کنید؛ افزودن فاکتور مهلت را تمدید نمی‌کند.',
  'پس از پرداخت بیعانه، فاکتور قفل می‌شود و قابل ویرایش نیست.',
  'همهٔ فاکتورهای سبد با هم تسویه می‌شوند: پیش‌پرداخت تجمیعی و یک دسته چک برای کل مانده. بیعانه از پیش‌پرداخت کم می‌شود.',
  'اگر تا پایان مهلت تسویه نکنید، همهٔ فاکتورهای سبد لغو و کالاها آزاد می‌شوند، مبلغ پرداختی ۷ روز بعد به کیف پول شما برمی‌گردد و دیگر از تسویهٔ تجمیعی نمی‌توانید استفاده کنید.',
];

const HOUR = 3_600_000;

/** Ten percent of the invoice's upfront (its total when it has none), rounded up to 1,000 toman. */
export function minimumDepositFor(upfrontDue: number, total: number): number {
  const base = upfrontDue > 0 ? upfrontDue : total;
  return Math.ceil((base * SETTLEMENT_RULES.depositPercent) / 100 / 1000) * 1000;
}

/** What must be paid in cash before the cheques: the plan's upfront, or the whole total for cash orders. */
export function invoiceUpfrontDue(order: Pick<OrderRow, 'total' | 'paymentPlan'>): number {
  const plan = order.paymentPlan;
  if (plan && plan.kind !== 'cash') return Math.max(0, Math.round(plan.upfrontAmount ?? 0));
  return order.total;
}

export interface MergedCheque {
  index: number;
  amount: number;
  dueDate: string;
  dueLabel: string;
  parts: { orderId: number; amount: number }[];
}

function chequeKey(plan: PaymentPlanQuote, index: number, label: string): string {
  // Customer-club time moves every due date, so a shifted cheque belongs with a later month's.
  const shift = plan.clubExtension?.mode === 'shift' ? plan.clubExtension : null;
  if (plan.termWeeks) return `w:${index + (shift?.weeks ?? 0)}`;
  const parsed = Number(label.match(/\d+/)?.[0]);
  if (Number.isFinite(parsed) && parsed > 0) return `m:${parsed}`;
  const interval = Math.max(1, plan.installmentIntervalMonths ?? 1);
  const months = interval * (index + 1);
  return `m:${(plan.termMonths && plan.termMonths > 0 ? Math.min(months, plan.termMonths) : months) + (shift?.months ?? 0)}`;
}

/**
 * One cheque per due month for the whole basket: each invoice keeps its own
 * terms, and cheques that fall in the same month are added together. The
 * merged cheque is due on the earliest of the dates it replaces.
 */
export function mergedChequeSchedule(
  invoices: { id: number; createdAt: Date; paymentPlan: PaymentPlanQuote | null }[],
): MergedCheque[] {
  const buckets = new Map<string, MergedCheque & { sort: number }>();
  for (const invoice of invoices) {
    const plan = invoice.paymentPlan;
    if (!plan || plan.kind !== 'cheque') continue;
    plan.schedule.forEach((item, index) => {
      const amount = item.amount ?? 0;
      if (amount <= 0) return;
      const dueDate = item.dueDate ?? planChequeDueDate(invoice.createdAt, index, plan);
      const key = chequeKey(plan, index, item.dueLabel);
      const bucket = buckets.get(key) ?? { index: 0, amount: 0, dueDate, dueLabel: '', parts: [], sort: Number(key.slice(2)) + (key.startsWith('w') ? 0 : 1000) };
      bucket.amount += amount;
      if (dueDate < bucket.dueDate) bucket.dueDate = dueDate;
      bucket.parts.push({ orderId: invoice.id, amount });
      buckets.set(key, bucket);
    });
  }
  return [...buckets.values()]
    .sort((a, b) => a.dueDate.localeCompare(b.dueDate) || a.sort - b.sort)
    .map(({ sort: _sort, ...bucket }, index) => ({ ...bucket, index, dueLabel: formatPersianDueDate(bucket.dueDate) }));
}

/** Spread an amount over invoices in proportion to what each still owes upfront. */
export function allocate(amount: number, owed: { orderId: number; amount: number }[]): { orderId: number; amount: number }[] {
  const positive = owed.filter((item) => item.amount > 0);
  const total = positive.reduce((sum, item) => sum + item.amount, 0);
  if (amount <= 0 || total <= 0) return [];
  let left = amount;
  return positive.map((item, index) => {
    const share = index === positive.length - 1 ? left : Math.min(left, Math.floor((amount * item.amount) / total));
    left -= share;
    return { orderId: item.orderId, amount: share };
  }).filter((item) => item.amount > 0);
}

/* ------------------------------------------------------------------ *
 * Summary
 * ------------------------------------------------------------------ */

export interface SettlementInvoice {
  orderId: number;
  orderCode: string;
  status: OrderRow['status'];
  total: number;
  upfrontDue: number;
  minimumDeposit: number;
  depositPaid: number;
  planLabel: string;
  createdAt: string;
  addedAt: string;
}

export interface SettlementSummary {
  id: number;
  userId: number;
  status: string;
  firstReservedAt: string;
  deadline: string;
  lastInvoiceAddedAt: string;
  termsVersion: string;
  termsAcceptedAt: string;
  settledAt: string | null;
  closedAt: string | null;
  closeReason: string | null;
  refundDueAt: string | null;
  refundedAt: string | null;
  refundAmount: number;
  invoices: SettlementInvoice[];
  invoiceTotal: number;
  upfrontDue: number;
  paid: number;
  remainingUpfront: number;
  excessPaid: number;
  chequeTotal: number;
  schedule: (MergedCheque & { registered: { id: number; chequeNumber: string; bankName: string; status: string } | null })[];
  chequesRegistered: number;
  /** Upfront paid and every cheque registered: waiting for finance to approve. */
  readyForApproval: boolean;
  canJoin: boolean;
  msLeft: number;
}

async function loadSummary(client: Tx | typeof db, group: GroupRow, now = new Date()): Promise<SettlementSummary> {
  const memberships = await client.select().from(settlementGroupOrders)
    .where(eq(settlementGroupOrders.groupId, group.id)).orderBy(asc(settlementGroupOrders.addedAt));
  const orderIds = memberships.map((row) => row.orderId);
  const [orderRows, paymentRows, chequeRows] = await Promise.all([
    orderIds.length ? client.select().from(orders).where(inArray(orders.id, orderIds)) : Promise.resolve([] as OrderRow[]),
    client.select().from(settlementPayments).where(eq(settlementPayments.groupId, group.id)),
    client.select().from(creditCheques).where(eq(creditCheques.settlementGroupId, group.id)).orderBy(asc(creditCheques.dueDate), asc(creditCheques.id)),
  ]);
  const byId = new Map(orderRows.map((row) => [row.id, row]));
  const success = paymentRows.filter((row) => row.status === 'success');
  const depositByOrder = new Map<number, number>();
  for (const row of success.filter((item) => item.kind === 'deposit')) {
    for (const part of row.allocations) depositByOrder.set(part.orderId, (depositByOrder.get(part.orderId) ?? 0) + part.amount);
  }
  const invoices: SettlementInvoice[] = memberships.flatMap((membership) => {
    const order = byId.get(membership.orderId);
    if (!order) return [];
    return [{
      orderId: order.id,
      orderCode: order.orderCode,
      status: order.status,
      total: order.total,
      upfrontDue: membership.upfrontDue,
      minimumDeposit: membership.minimumDeposit,
      depositPaid: depositByOrder.get(order.id) ?? 0,
      planLabel: planLabelOf(order),
      createdAt: order.createdAt.toISOString(),
      addedAt: membership.addedAt.toISOString(),
    }];
  });
  const active = invoices.filter((invoice) => invoice.status !== 'cancelled');
  const activeOrders = active.map((invoice) => byId.get(invoice.orderId)!);
  const paid = success.filter((row) => row.kind !== 'refund').reduce((sum, row) => sum + row.amount, 0)
    - success.filter((row) => row.kind === 'refund').reduce((sum, row) => sum + row.amount, 0);
  const upfrontDue = active.reduce((sum, invoice) => sum + invoice.upfrontDue, 0);
  const merged = mergedChequeSchedule(activeOrders.map((order) => ({ id: order.id, createdAt: order.createdAt, paymentPlan: order.paymentPlan ?? null })));
  const liveCheques = chequeRows.filter((row) => row.status !== 'returned' && row.status !== 'bounced');
  const schedule = merged.map((item, index) => {
    const cheque = liveCheques[index];
    return { ...item, registered: cheque ? { id: cheque.id, chequeNumber: cheque.chequeNumber, bankName: cheque.bankName, status: cheque.status } : null };
  });
  const remainingUpfront = Math.max(0, upfrontDue - paid);
  const chequesRegistered = Math.min(liveCheques.length, merged.length);
  return {
    id: group.id,
    userId: group.userId,
    status: group.status,
    firstReservedAt: group.firstReservedAt.toISOString(),
    deadline: group.deadline.toISOString(),
    lastInvoiceAddedAt: group.lastInvoiceAddedAt.toISOString(),
    termsVersion: group.termsVersion,
    termsAcceptedAt: group.termsAcceptedAt.toISOString(),
    settledAt: group.settledAt?.toISOString() ?? null,
    closedAt: group.closedAt?.toISOString() ?? null,
    closeReason: group.closeReason,
    refundDueAt: group.refundDueAt?.toISOString() ?? null,
    refundedAt: group.refundedAt?.toISOString() ?? null,
    refundAmount: group.refundAmount,
    invoices,
    invoiceTotal: active.reduce((sum, invoice) => sum + invoice.total, 0),
    upfrontDue,
    paid,
    remainingUpfront,
    excessPaid: Math.max(0, paid - upfrontDue),
    chequeTotal: merged.reduce((sum, item) => sum + item.amount, 0),
    schedule,
    chequesRegistered,
    readyForApproval: group.status === 'open' && active.length > 0 && remainingUpfront === 0 && chequesRegistered === merged.length,
    canJoin: group.status === 'open' && group.deadline.getTime() - now.getTime() >= SETTLEMENT_RULES.joinMinRemainingHours * HOUR,
    msLeft: Math.max(0, group.deadline.getTime() - now.getTime()),
  };
}

/* ------------------------------------------------------------------ *
 * Eligibility
 * ------------------------------------------------------------------ */

export async function activeBan(client: Tx | typeof db, userId: number) {
  const [ban] = await client.select().from(settlementBans)
    .where(and(eq(settlementBans.userId, userId), isNull(settlementBans.liftedAt))).limit(1);
  return ban ?? null;
}

async function openGroupFor(client: Tx | typeof db, userId: number, lock = false) {
  const query = client.select().from(settlementGroups)
    .where(and(eq(settlementGroups.userId, userId), eq(settlementGroups.status, 'open'))).limit(1);
  const [group] = lock ? await query.for('update') : await query;
  return group ?? null;
}

/** Mobile orders are settled on their own terms and never join a basket. */
async function mobileOrderIds(client: Tx | typeof db, orderRows: OrderRow[]): Promise<Set<number>> {
  const mobile = new Set(orderRows.filter((order) => order.paymentPlan?.audience === 'mobile' || order.paymentMethod?.startsWith('mobile')).map((order) => order.id));
  const rest = orderRows.filter((order) => !mobile.has(order.id)).map((order) => order.id);
  if (!rest.length) return mobile;
  const config = await getPaymentTermsConfig();
  if (!config.mobileCategoryIds.length) return mobile;
  const lines = await client.select({ orderId: orderItems.orderId, categoryId: products.categoryId })
    .from(orderItems)
    .leftJoin(products, eq(products.productId, orderItems.productId))
    .where(inArray(orderItems.orderId, rest));
  for (const line of lines) {
    if (paymentAudienceForCategory(line.categoryId ?? null, config) === 'mobile') mobile.add(line.orderId);
  }
  return mobile;
}

/** Why an order cannot be reserved, or null when it can. */
function ineligibility(order: OrderRow, mobile: Set<number>, grouped: Set<number>, withCheques: Set<number>): string | null {
  if (order.deletedAt || order.status === 'cancelled') return 'فاکتور لغو شده است.';
  if (order.status !== 'new' && order.status !== 'confirmed') return 'فاکتور در حال ارسال یا تحویل‌شده است.';
  if (order.paymentStatus !== 'unpaid') return 'برای این فاکتور پرداخت ثبت شده است.';
  if (order.paymentMethod === 'wallet') return 'فاکتور با کیف پول پرداخت شده است.';
  if (mobile.has(order.id)) return 'فاکتورهای موبایل در تسویهٔ تجمیعی نیستند.';
  if (grouped.has(order.id)) return 'فاکتور قبلاً به سبد رزرو اضافه شده است.';
  if (withCheques.has(order.id)) return 'برای این فاکتور چک جداگانه ثبت شده است.';
  return null;
}

async function eligibleOrders(client: Tx | typeof db, userId: number, onlyIds?: number[], lock = false) {
  const where = and(eq(orders.userId, userId), isNull(orders.deletedAt), inArray(orders.status, ['new', 'confirmed']),
    ...(onlyIds ? [inArray(orders.id, onlyIds)] : []));
  const query = client.select().from(orders).where(where).orderBy(desc(orders.createdAt)).limit(100);
  const rows = lock ? await query.for('update') : await query;
  if (!rows.length) return { rows, reasons: new Map<number, string | null>(), grouped: new Set<number>() };
  const ids = rows.map((row) => row.id);
  const [mobile, groupedRows, chequeRows] = await Promise.all([
    mobileOrderIds(client, rows),
    client.select({ orderId: settlementGroupOrders.orderId }).from(settlementGroupOrders).where(inArray(settlementGroupOrders.orderId, ids)),
    client.select({ orderId: creditCheques.orderId }).from(creditCheques).where(inArray(creditCheques.orderId, ids)),
  ]);
  const grouped = new Set(groupedRows.map((row) => row.orderId));
  const withCheques = new Set(chequeRows.map((row) => row.orderId).filter((id): id is number => id != null));
  return { rows, grouped, reasons: new Map(rows.map((row) => [row.id, ineligibility(row, mobile, grouped, withCheques)])) };
}

/** The basket an order belongs to while that basket is still open, if any. */
export async function openGroupOfOrder(client: Tx | typeof db, orderId: number) {
  const [row] = await client.select({ id: settlementGroups.id }).from(settlementGroupOrders)
    .innerJoin(settlementGroups, eq(settlementGroups.id, settlementGroupOrders.groupId))
    .where(and(eq(settlementGroupOrders.orderId, orderId), eq(settlementGroups.status, 'open'))).limit(1);
  return row ?? null;
}

/** True once the order is (or was) settled through a basket: per-order payment steps no longer apply. */
export async function orderInSettlementGroup(client: Tx | typeof db, orderId: number): Promise<boolean> {
  const [row] = await client.select({ id: settlementGroupOrders.groupId }).from(settlementGroupOrders)
    .where(eq(settlementGroupOrders.orderId, orderId)).limit(1);
  return Boolean(row);
}

/* ------------------------------------------------------------------ *
 * Customer view
 * ------------------------------------------------------------------ */

export async function customerSettlementView(userId: number) {
  const now = new Date();
  const [ban, group, eligible, history] = await Promise.all([
    activeBan(db, userId),
    openGroupFor(db, userId),
    eligibleOrders(db, userId),
    db.select().from(settlementGroups).where(eq(settlementGroups.userId, userId)).orderBy(desc(settlementGroups.createdAt)).limit(6),
  ]);
  const summary = group ? await loadSummary(db, group, now) : null;
  const pendingDeposits = await db.select({ orderIds: settlementPayments.orderIds }).from(settlementPayments)
    .where(and(eq(settlementPayments.userId, userId), eq(settlementPayments.kind, 'deposit'), eq(settlementPayments.status, 'pending')));
  const pending = new Set(pendingDeposits.flatMap((row) => row.orderIds));
  return {
    rules: SETTLEMENT_RULES,
    terms: SETTLEMENT_TERMS_TEXT,
    banned: ban ? { reason: ban.reason, bannedAt: ban.bannedAt.toISOString() } : null,
    group: summary,
    // Paid invoices and ones already in a basket are not candidates at all.
    eligibleOrders: eligible.rows
      .filter((order) => order.status !== 'cancelled' && order.paymentStatus !== 'paid' && !eligible.grouped.has(order.id))
      .map((order) => {
        const upfrontDue = invoiceUpfrontDue(order);
        return {
          id: order.id,
          orderCode: order.orderCode,
          total: order.total,
          upfrontDue,
          minimumDeposit: minimumDepositFor(upfrontDue, order.total),
          planLabel: planLabelOf(order),
          createdAt: order.createdAt.toISOString(),
          blockedReason: eligible.reasons.get(order.id) ?? null,
          depositPending: pending.has(order.id),
        };
      }),
    history: history.filter((row) => row.id !== group?.id).map((row) => ({
      id: row.id,
      status: row.status,
      firstReservedAt: row.firstReservedAt.toISOString(),
      deadline: row.deadline.toISOString(),
      settledAt: row.settledAt?.toISOString() ?? null,
      closedAt: row.closedAt?.toISOString() ?? null,
      refundDueAt: row.refundDueAt?.toISOString() ?? null,
      refundedAt: row.refundedAt?.toISOString() ?? null,
      refundAmount: row.refundAmount,
    })),
  };
}

/* ------------------------------------------------------------------ *
 * Payments
 * ------------------------------------------------------------------ */

interface PaymentLog { error: (obj: unknown, msg?: string) => void }

async function openGateway(userId: number, phone: string, row: SettlementPaymentRow, description: string, log?: PaymentLog): Promise<string> {
  try {
    const response = await paymentGateway.Create({
      amount: row.amount,
      callback: `${env.PUBLIC_SITE_URL.replace(/\/$/, '')}/api/payment/callback`,
      invoice_id: `settlement-${row.id}`,
      mobile: phone,
      description,
    });
    const data = response.data;
    if (!data || data.status !== 'success' || !data.transid) throw new Error(data?.code || 'gateway_error');
    const [payment] = await db.insert(payments).values({
      orderId: null,
      userId,
      amount: row.amount,
      gateway: 'aqayepardakht',
      refId: String(data.transid),
      status: 'pending',
      note: `settlement:${row.id}`,
    }).returning({ id: payments.id });
    await db.update(settlementPayments).set({ paymentId: payment?.id ?? null, updatedAt: new Date() }).where(eq(settlementPayments.id, row.id));
    return paymentGateway.StartPay(data.transid) as string;
  } catch (err: any) {
    log?.error({ err: err.response?.data || err.message }, 'settlement gateway create failed');
    await db.update(settlementPayments).set({ status: 'failed', updatedAt: new Date() }).where(eq(settlementPayments.id, row.id));
    const bankError = err.response?.data?.code || err.response?.data?.message || err.message;
    throw badRequest(`خطا در ایجاد تراکنش بانکی (${bankError}).`);
  }
}

/**
 * Pay the deposit that reserves the chosen invoices. The first confirmed
 * deposit opens the basket and starts its 72-hour clock.
 */
export async function startDeposit(
  user: { id: number; phone: string },
  input: { orderIds: number[]; method: 'gateway' | 'wallet'; acceptTerms: boolean },
  log?: PaymentLog,
): Promise<{ url: string | null; summary: SettlementSummary | null }> {
  if (!input.acceptTerms) throw badRequest('برای رزرو، قوانین تسویهٔ تجمیعی را بپذیرید.');
  const ids = [...new Set(input.orderIds)];
  if (!ids.length) throw badRequest('حداقل یک فاکتور انتخاب کنید.');

  const prepared = await db.transaction(async (tx) => {
    if (await activeBan(tx, user.id)) throw badRequest('امکان تسویهٔ تجمیعی برای حساب شما غیرفعال شده است.');
    const group = await openGroupFor(tx, user.id, true);
    if (group && group.deadline.getTime() - Date.now() < SETTLEMENT_RULES.joinMinRemainingHours * HOUR) {
      throw badRequest('کمتر از ۱۲ ساعت از مهلت سبد فعلی مانده است؛ فاکتور تازه را بعد از تسویهٔ این سبد رزرو کنید.');
    }
    const { rows, reasons } = await eligibleOrders(tx, user.id, ids, true);
    if (rows.length !== ids.length) throw notFound('یکی از فاکتورهای انتخاب‌شده پیدا نشد.');
    for (const order of rows) {
      const reason = reasons.get(order.id);
      if (reason) throw badRequest(`فاکتور ${order.orderCode}: ${reason}`);
      await assertOrderInStock(tx, order);
    }
    const allocations = rows.map((order) => ({ orderId: order.id, amount: minimumDepositFor(invoiceUpfrontDue(order), order.total) }));
    const amount = allocations.reduce((sum, item) => sum + item.amount, 0);
    if (amount <= 0) throw badRequest('مبلغ بیعانه نامعتبر است.');
    const [row] = await tx.insert(settlementPayments).values({
      groupId: group?.id ?? null,
      userId: user.id,
      kind: 'deposit',
      method: input.method,
      amount,
      status: 'pending',
      orderIds: ids,
      allocations,
      termsVersion: SETTLEMENT_RULES.termsVersion,
      note: rows.map((order) => order.orderCode).join('، '),
    }).returning();
    if (!row) throw new Error('settlement payment insert failed');
    if (input.method === 'wallet') {
      await applyWalletTransaction(tx, {
        userId: user.id,
        direction: 'debit',
        type: 'purchase',
        amount,
        description: `بیعانهٔ رزرو فاکتور ${row.note}`,
        idempotencyKey: `settlement-pay:${row.id}`,
      });
      await confirmSettlementPaymentInTx(tx, row.id, `wallet-${row.id}`);
    }
    return { row, codes: row.note ?? '' };
  });

  if (input.method === 'wallet') {
    invalidateCatalog();
    const group = await openGroupFor(db, user.id);
    return { url: null, summary: group ? await loadSummary(db, group) : null };
  }
  const url = await openGateway(user.id, user.phone, prepared.row, `بیعانهٔ رزرو فاکتور ${prepared.codes}`, log);
  return { url, summary: null };
}

/** Pay what is left of the basket's combined upfront. */
export async function startSettlementPayment(
  user: { id: number; phone: string },
  method: 'gateway' | 'wallet',
  log?: PaymentLog,
): Promise<{ url: string | null; summary: SettlementSummary | null }> {
  const prepared = await db.transaction(async (tx) => {
    const group = await openGroupFor(tx, user.id, true);
    if (!group) throw notFound('سبد رزرو فعالی ندارید.');
    if (group.deadline.getTime() <= Date.now()) throw badRequest('مهلت تسویهٔ این سبد تمام شده است.');
    const summary = await loadSummary(tx, group);
    if (summary.remainingUpfront <= 0) throw badRequest('پیش‌پرداخت این سبد کامل پرداخت شده است.');
    const owed = summary.invoices.filter((invoice) => invoice.status !== 'cancelled')
      .map((invoice) => ({ orderId: invoice.orderId, amount: Math.max(0, invoice.upfrontDue - invoice.depositPaid) }));
    const [row] = await tx.insert(settlementPayments).values({
      groupId: group.id,
      userId: user.id,
      kind: 'settlement',
      method,
      amount: summary.remainingUpfront,
      status: 'pending',
      orderIds: owed.map((item) => item.orderId),
      allocations: allocate(summary.remainingUpfront, owed),
      note: 'پیش‌پرداخت تجمیعی',
    }).returning();
    if (!row) throw new Error('settlement payment insert failed');
    if (method === 'wallet') {
      await applyWalletTransaction(tx, {
        userId: user.id,
        direction: 'debit',
        type: 'purchase',
        amount: row.amount,
        description: `پیش‌پرداخت تجمیعی سبد رزرو ${group.id}`,
        idempotencyKey: `settlement-pay:${row.id}`,
      });
      await confirmSettlementPaymentInTx(tx, row.id, `wallet-${row.id}`);
    }
    return { row, groupId: group.id };
  });
  if (method === 'wallet') {
    const [group] = await db.select().from(settlementGroups).where(eq(settlementGroups.id, prepared.groupId)).limit(1);
    return { url: null, summary: group ? await loadSummary(db, group) : null };
  }
  const url = await openGateway(user.id, user.phone, prepared.row, `پیش‌پرداخت تجمیعی سبد رزرو ${prepared.groupId}`, log);
  return { url, summary: null };
}

/** Finance records cash or a card transfer against an open basket. */
export async function recordManualSettlementPayment(
  adminId: number,
  groupId: number,
  input: { method: 'cash' | 'card_to_card'; amount: number; reference?: string; note?: string },
) {
  return db.transaction(async (tx) => {
    const [group] = await tx.select().from(settlementGroups).where(eq(settlementGroups.id, groupId)).for('update').limit(1);
    if (!group) throw notFound('سبد رزرو پیدا نشد.');
    if (group.status !== 'open') throw badRequest('این سبد باز نیست.');
    const summary = await loadSummary(tx, group);
    const owed = summary.invoices.filter((invoice) => invoice.status !== 'cancelled')
      .map((invoice) => ({ orderId: invoice.orderId, amount: Math.max(0, invoice.upfrontDue - invoice.depositPaid) }));
    const [row] = await tx.insert(settlementPayments).values({
      groupId,
      userId: group.userId,
      kind: 'settlement',
      method: input.method,
      amount: input.amount,
      status: 'pending',
      orderIds: owed.map((item) => item.orderId),
      allocations: allocate(input.amount, owed),
      reference: input.reference?.trim() || null,
      note: input.note?.trim() || null,
      createdBy: adminId,
    }).returning();
    if (!row) throw new Error('settlement payment insert failed');
    await confirmSettlementPaymentInTx(tx, row.id, input.reference?.trim() || `manual-${row.id}`);
    return loadSummary(tx, (await tx.select().from(settlementGroups).where(eq(settlementGroups.id, groupId)).limit(1))[0]!);
  });
}

/**
 * Mark a basket payment as received. Deposits open or join the customer's
 * basket; a customer barred in the meantime gets the deposit straight back
 * to the wallet. Idempotent.
 */
export async function confirmSettlementPaymentInTx(tx: Tx, settlementPaymentId: number, reference: string): Promise<void> {
  const [row] = await tx.select().from(settlementPayments).where(eq(settlementPayments.id, settlementPaymentId)).for('update').limit(1);
  if (!row || row.status === 'success' || row.status === 'refunded') return;
  const now = new Date();
  await tx.update(settlementPayments).set({ status: 'success', reference: row.reference ?? reference, confirmedAt: now, updatedAt: now })
    .where(eq(settlementPayments.id, row.id));

  const refundNow = async (why: string) => {
    await applyWalletTransaction(tx, {
      userId: row.userId,
      direction: 'credit',
      type: 'refund',
      amount: row.amount,
      description: why,
      idempotencyKey: `settlement-payment-refund:${row.id}`,
    });
    await tx.update(settlementPayments).set({ status: 'refunded', updatedAt: now }).where(eq(settlementPayments.id, row.id));
  };

  if (row.kind === 'deposit') {
    if (await activeBan(tx, row.userId)) return refundNow('بازگشت بیعانه؛ تسویهٔ تجمیعی برای حساب غیرفعال است');
    // The invoices must still be open and outside any basket.
    const { rows, reasons } = await eligibleOrders(tx, row.userId, row.orderIds, true);
    const usable = rows.filter((order) => !reasons.get(order.id));
    if (usable.length !== row.orderIds.length) return refundNow('بازگشت بیعانه؛ فاکتور دیگر قابل رزرو نبود');
    // The deposit pays for a reservation, so the goods of invoices still waiting for approval are held now.
    try {
      await tx.transaction(async (savepoint) => {
        for (const order of usable) if (order.status === 'new') await takeOrderStock(savepoint, order, 'reserved');
      });
    } catch (err) {
      if (err instanceof StockShortageError) return refundNow('بازگشت بیعانه؛ موجودی کالا برای رزرو کافی نبود');
      throw err;
    }
    let group = await openGroupFor(tx, row.userId, true);
    if (!group) {
      const [created] = await tx.insert(settlementGroups).values({
        userId: row.userId,
        status: 'open',
        firstReservedAt: now,
        deadline: new Date(now.getTime() + SETTLEMENT_RULES.reservationHours * HOUR),
        lastInvoiceAddedAt: now,
        termsVersion: row.termsVersion ?? SETTLEMENT_RULES.termsVersion,
        termsAcceptedAt: row.createdAt,
      }).returning();
      group = created!;
    } else {
      await tx.update(settlementGroups).set({ lastInvoiceAddedAt: now, updatedAt: now }).where(eq(settlementGroups.id, group.id));
    }
    await tx.insert(settlementGroupOrders).values(usable.map((order) => {
      const upfrontDue = invoiceUpfrontDue(order);
      return { groupId: group!.id, orderId: order.id, upfrontDue, minimumDeposit: minimumDepositFor(upfrontDue, order.total), addedAt: now };
    }));
    await tx.update(settlementPayments).set({ groupId: group.id }).where(eq(settlementPayments.id, row.id));
    notify(row.userId, '🔒 فاکتور رزرو شد',
      `بیعانهٔ ${fa(row.amount)} تومان دریافت شد و فاکتور ${row.note ?? ''} تا ${faDateTime(group.deadline)} برای شما رزرو است. برای تسویه به «سبد رزروهای من» بروید.`);
    return;
  }

  if (row.kind === 'settlement' && row.groupId) {
    const [group] = await tx.select().from(settlementGroups).where(eq(settlementGroups.id, row.groupId)).for('update').limit(1);
    if (!group) return;
    if (group.status === 'expired' && group.refundedAt) {
      // Arrived after the basket's refund was already paid out.
      return refundNow('بازگشت وجه پرداختی سبد رزرو منقضی‌شده');
    }
    if (group.status === 'open') await settleIfComplete(tx, group, null);
  }
}

export async function markSettlementPaymentFailed(settlementPaymentId: number): Promise<void> {
  await db.update(settlementPayments).set({ status: 'failed', updatedAt: new Date() })
    .where(and(eq(settlementPayments.id, settlementPaymentId), eq(settlementPayments.status, 'pending')));
}

/* ------------------------------------------------------------------ *
 * Cheques
 * ------------------------------------------------------------------ */

export async function registerSettlementCheque(
  userId: number,
  input: { chequeNumber: string; bankName: string; accountHolder: string; imageUrl?: string | null; notes?: string | null },
) {
  const imageUrl = input.imageUrl ? await claimPrivateFile(input.imageUrl, userId, 'credit') : null;
  return db.transaction(async (tx) => {
    const group = await openGroupFor(tx, userId, true);
    if (!group) throw notFound('سبد رزرو فعالی ندارید.');
    if (group.deadline.getTime() <= Date.now()) throw badRequest('مهلت تسویهٔ این سبد تمام شده است.');
    const summary = await loadSummary(tx, group);
    const next = summary.schedule.find((item) => !item.registered);
    if (!next) throw badRequest('همهٔ چک‌های این سبد ثبت شده‌اند.');
    if (summary.schedule.some((item) => item.registered?.chequeNumber === input.chequeNumber)) {
      throw badRequest('این شماره چک قبلاً برای این سبد ثبت شده است.');
    }
    const [application] = await tx.select({ id: creditApplications.id }).from(creditApplications)
      .where(eq(creditApplications.userId, userId)).orderBy(asc(creditApplications.createdAt)).limit(1);
    await tx.insert(creditCheques).values({
      userId,
      ...(application ? { creditApplicationId: application.id } : {}),
      orderId: null,
      settlementGroupId: group.id,
      chequeNumber: input.chequeNumber,
      bankName: input.bankName,
      accountHolder: input.accountHolder,
      amount: next.amount,
      dueDate: next.dueDate,
      imageUrl,
      notes: input.notes || `سبد رزرو ${group.id}: ${next.parts.map((part) => summary.invoices.find((invoice) => invoice.orderId === part.orderId)?.orderCode).filter(Boolean).join('، ')}`,
      status: 'pending',
    });
    return loadSummary(tx, group);
  });
}

/* ------------------------------------------------------------------ *
 * Settle, expire, refund
 * ------------------------------------------------------------------ */

/**
 * Close the basket as settled: invoices become confirmed (stock committed),
 * cash invoices are marked paid, and any deposit beyond what was owed
 * upfront goes back to the wallet. Without cheques this happens as soon as
 * the upfront is paid; with cheques finance approves (`adminId`).
 */
async function settleIfComplete(tx: Tx, group: GroupRow, adminId: number | null): Promise<boolean> {
  const summary = await loadSummary(tx, group);
  if (!summary.readyForApproval) return false;
  if (summary.schedule.length > 0 && adminId == null) return false;
  const now = new Date();
  const active = summary.invoices.filter((invoice) => invoice.status !== 'cancelled');
  for (const invoice of active) {
    await transitionOrderStatusInTransaction(tx, invoice.orderId, invoice.status === 'new' ? 'confirmed' : invoice.status);
    const [order] = await tx.select().from(orders).where(eq(orders.id, invoice.orderId)).limit(1);
    if (order && invoiceUpfrontDue(order) >= order.total) {
      await tx.update(orders).set({ paymentStatus: 'paid', updatedAt: now }).where(eq(orders.id, order.id));
      await upsertOrderPayment(tx, order.id, order.userId, order.total, 'paid');
    }
  }
  if (summary.excessPaid > 0) {
    await applyWalletTransaction(tx, {
      userId: group.userId,
      direction: 'credit',
      type: 'refund',
      amount: summary.excessPaid,
      description: `مازاد بیعانهٔ سبد رزرو ${group.id}`,
      idempotencyKey: `settlement-excess:${group.id}`,
    });
    await tx.insert(settlementPayments).values({
      groupId: group.id, userId: group.userId, kind: 'refund', method: 'wallet', amount: summary.excessPaid,
      status: 'success', confirmedAt: now, note: 'مازاد بیعانه پس از تسویه',
    });
  }
  await tx.update(settlementGroups).set({ status: 'settled', settledAt: now, settledBy: adminId, closedAt: now, updatedAt: now })
    .where(eq(settlementGroups.id, group.id));
  notify(group.userId, '✅ سبد رزرو تسویه شد',
    `سبد رزرو شما (${active.map((invoice) => invoice.orderCode).join('، ')}) تسویه و فاکتورها تأیید شد.`);
  return true;
}

export async function approveSettlement(adminId: number, groupId: number) {
  return db.transaction(async (tx) => {
    const [group] = await tx.select().from(settlementGroups).where(eq(settlementGroups.id, groupId)).for('update').limit(1);
    if (!group) throw notFound('سبد رزرو پیدا نشد.');
    if (group.status !== 'open') throw badRequest('این سبد باز نیست.');
    const summary = await loadSummary(tx, group);
    if (summary.remainingUpfront > 0) throw badRequest(`هنوز ${fa(summary.remainingUpfront)} تومان از پیش‌پرداخت مانده است.`);
    if (summary.chequesRegistered < summary.schedule.length) {
      throw badRequest(`${fa(summary.schedule.length - summary.chequesRegistered)} چک هنوز ثبت نشده است.`);
    }
    if (!(await settleIfComplete(tx, group, adminId))) throw conflict('سبد آمادهٔ تسویه نیست.');
    const [after] = await tx.select().from(settlementGroups).where(eq(settlementGroups.id, groupId)).limit(1);
    return loadSummary(tx, after!);
  });
}

export async function extendSettlementDeadline(adminId: number, groupId: number, hours: number, reason: string) {
  if (!(hours > 0 && hours <= SETTLEMENT_RULES.maxExtensionHours)) throw badRequest(`تمدید باید بین ۱ تا ${fa(SETTLEMENT_RULES.maxExtensionHours)} ساعت باشد.`);
  if (!reason.trim()) throw badRequest('دلیل تمدید را بنویسید.');
  return db.transaction(async (tx) => {
    const [group] = await tx.select().from(settlementGroups).where(eq(settlementGroups.id, groupId)).for('update').limit(1);
    if (!group) throw notFound('سبد رزرو پیدا نشد.');
    if (group.status !== 'open') throw badRequest('فقط سبد باز تمدید می‌شود.');
    const base = Math.max(group.deadline.getTime(), Date.now());
    const newDeadline = new Date(base + hours * HOUR);
    await tx.insert(settlementExtensions).values({ groupId, adminId, oldDeadline: group.deadline, newDeadline, reason: reason.trim() });
    await tx.update(settlementGroups).set({ deadline: newDeadline, updatedAt: new Date() }).where(eq(settlementGroups.id, groupId));
    notify(group.userId, '⏳ مهلت سبد رزرو تمدید شد', `مهلت تسویهٔ سبد رزرو شما تا ${faDateTime(newDeadline)} تمدید شد.`);
    return { oldDeadline: group.deadline.toISOString(), newDeadline: newDeadline.toISOString() };
  });
}

export async function liftSettlementBan(adminId: number, userId: number, reason: string) {
  if (!reason.trim()) throw badRequest('دلیل رفع محرومیت را بنویسید.');
  const [row] = await db.update(settlementBans).set({ liftedAt: new Date(), liftedBy: adminId, liftReason: reason.trim() })
    .where(and(eq(settlementBans.userId, userId), isNull(settlementBans.liftedAt))).returning();
  if (!row) throw notFound('این مشتری محروم نیست.');
  return row;
}

/**
 * Baskets past their deadline: cancel every invoice, release stock, return
 * registered cheques, schedule the refund and bar the customer from this
 * feature. A basket waiting only for finance approval is left alone, and one
 * whose invoices were all cancelled by staff closes without a ban.
 */
export async function expireSettlementGroups(now = new Date()): Promise<{ expired: number; cancelled: number }> {
  const due = await db.select({ id: settlementGroups.id }).from(settlementGroups)
    .where(and(eq(settlementGroups.status, 'open'), lte(settlementGroups.deadline, now))).limit(50);
  let expired = 0;
  let cancelled = 0;
  for (const { id } of due) {
    const outcome = await db.transaction(async (tx) => {
      const [group] = await tx.select().from(settlementGroups).where(eq(settlementGroups.id, id)).for('update').limit(1);
      if (!group || group.status !== 'open' || group.deadline > now) return null;
      const summary = await loadSummary(tx, group, now);
      if (summary.readyForApproval) return null;
      const active = summary.invoices.filter((invoice) => invoice.status !== 'cancelled');
      const staffClosed = active.length === 0;
      for (const invoice of active) {
        if (invoice.status === 'new' || invoice.status === 'confirmed') {
          await transitionOrderStatusInTransaction(tx, invoice.orderId, 'cancelled');
        }
      }
      await tx.update(creditCheques).set({ status: 'returned', updatedAt: now })
        .where(and(eq(creditCheques.settlementGroupId, group.id), eq(creditCheques.status, 'pending')));
      await tx.update(settlementGroups).set({
        status: staffClosed ? 'cancelled' : 'expired',
        closedAt: now,
        closeReason: staffClosed ? 'همهٔ فاکتورها توسط فروشگاه لغو شد' : 'تسویه در مهلت انجام نشد',
        // Staff cancellations refund at once; a missed deadline waits seven days.
        refundDueAt: staffClosed ? now : new Date(now.getTime() + SETTLEMENT_RULES.refundDelayDays * 24 * HOUR),
        updatedAt: now,
      }).where(eq(settlementGroups.id, group.id));
      if (!staffClosed) {
        await tx.insert(settlementBans).values({ userId: group.userId, groupId: group.id, reason: `سبد رزرو ${group.id} در مهلت تسویه نشد`, bannedAt: now })
          .onConflictDoUpdate({ target: settlementBans.userId, set: { groupId: group.id, reason: `سبد رزرو ${group.id} در مهلت تسویه نشد`, bannedAt: now, liftedAt: null, liftedBy: null, liftReason: null } });
      }
      return { group, staffClosed, codes: active.map((invoice) => invoice.orderCode), paid: summary.paid };
    });
    if (!outcome) continue;
    if (outcome.staffClosed) cancelled += 1;
    else {
      expired += 1;
      notify(outcome.group.userId, '⌛ مهلت سبد رزرو تمام شد',
        `سبد رزرو شما در مهلت تسویه نشد و فاکتورهای ${outcome.codes.join('، ')} لغو شد.${outcome.paid > 0 ? ` مبلغ ${fa(outcome.paid)} تومان ۷ روز دیگر به کیف پول شما برمی‌گردد.` : ''}`);
    }
  }
  if (expired + cancelled > 0) invalidateCatalog();
  return { expired, cancelled };
}

/** Pay back what a closed, unsettled basket received, once its refund date has come. */
export async function refundClosedSettlementGroups(now = new Date()): Promise<{ refunded: number }> {
  const due = await db.select({ id: settlementGroups.id }).from(settlementGroups)
    .where(and(inArray(settlementGroups.status, ['expired', 'cancelled']), isNull(settlementGroups.refundedAt), lte(settlementGroups.refundDueAt, now))).limit(50);
  let refunded = 0;
  for (const { id } of due) {
    const result = await db.transaction(async (tx) => {
      const [group] = await tx.select().from(settlementGroups).where(eq(settlementGroups.id, id)).for('update').limit(1);
      if (!group || group.refundedAt || !group.refundDueAt || group.refundDueAt > now) return null;
      const summary = await loadSummary(tx, group, now);
      const amount = Math.max(0, summary.paid);
      if (amount > 0) {
        await applyWalletTransaction(tx, {
          userId: group.userId,
          direction: 'credit',
          type: 'refund',
          amount,
          description: `بازگشت بیعانهٔ سبد رزرو ${group.id}`,
          idempotencyKey: `settlement-refund:${group.id}`,
        });
        await tx.insert(settlementPayments).values({
          groupId: group.id, userId: group.userId, kind: 'refund', method: 'wallet', amount,
          status: 'success', confirmedAt: now, note: 'بازگشت وجه سبد تسویه‌نشده',
        });
      }
      await tx.update(settlementGroups).set({ refundedAt: now, refundAmount: amount, updatedAt: now }).where(eq(settlementGroups.id, group.id));
      return { userId: group.userId, amount };
    });
    if (!result) continue;
    refunded += 1;
    if (result.amount > 0) notify(result.userId, '↩️ بازگشت بیعانه', `${fa(result.amount)} تومان بیعانهٔ سبد رزرو به کیف پول شما برگشت.`);
  }
  return { refunded };
}

/* ------------------------------------------------------------------ *
 * Admin views
 * ------------------------------------------------------------------ */

export async function listSettlementGroups(status: 'open' | 'settled' | 'expired' | 'cancelled' | 'all') {
  const rows = await db.select({ group: settlementGroups, name: users.name, lastName: users.lastName, phone: users.phone, storeName: users.storeName })
    .from(settlementGroups)
    .innerJoin(users, eq(users.id, settlementGroups.userId))
    .where(status === 'all' ? undefined : eq(settlementGroups.status, status))
    .orderBy(status === 'open' ? asc(settlementGroups.deadline) : desc(settlementGroups.createdAt))
    .limit(200);
  const now = new Date();
  return Promise.all(rows.map(async (row) => ({
    ...(await loadSummary(db, row.group, now)),
    customer: { name: [row.name, row.lastName].filter(Boolean).join(' ').trim(), phone: row.phone, storeName: row.storeName },
  })));
}

export async function settlementGroupDetail(groupId: number) {
  const [row] = await db.select({ group: settlementGroups, name: users.name, lastName: users.lastName, phone: users.phone, storeName: users.storeName })
    .from(settlementGroups).innerJoin(users, eq(users.id, settlementGroups.userId))
    .where(eq(settlementGroups.id, groupId)).limit(1);
  if (!row) throw notFound('سبد رزرو پیدا نشد.');
  const [summary, paymentRows, extensions, cheques] = await Promise.all([
    loadSummary(db, row.group),
    db.select().from(settlementPayments).where(eq(settlementPayments.groupId, groupId)).orderBy(asc(settlementPayments.createdAt)),
    db.select().from(settlementExtensions).where(eq(settlementExtensions.groupId, groupId)).orderBy(asc(settlementExtensions.createdAt)),
    db.select().from(creditCheques).where(eq(creditCheques.settlementGroupId, groupId)).orderBy(asc(creditCheques.dueDate)),
  ]);
  return {
    ...summary,
    customer: { name: [row.name, row.lastName].filter(Boolean).join(' ').trim(), phone: row.phone, storeName: row.storeName },
    payments: paymentRows.map((item) => ({
      id: item.id, kind: item.kind, method: item.method, amount: item.amount, status: item.status,
      reference: item.reference, note: item.note, allocations: item.allocations,
      createdBy: item.createdBy, createdAt: item.createdAt.toISOString(), confirmedAt: item.confirmedAt?.toISOString() ?? null,
    })),
    extensions: extensions.map((item) => ({
      id: item.id, adminId: item.adminId, reason: item.reason,
      oldDeadline: item.oldDeadline.toISOString(), newDeadline: item.newDeadline.toISOString(), createdAt: item.createdAt.toISOString(),
    })),
    cheques: cheques.map((item) => ({
      id: item.id, chequeNumber: item.chequeNumber, bankName: item.bankName, accountHolder: item.accountHolder,
      amount: item.amount, dueDate: item.dueDate, status: item.status, imageUrl: item.imageUrl,
    })),
  };
}

export async function listSettlementBans() {
  const rows = await db.select({ ban: settlementBans, name: users.name, lastName: users.lastName, phone: users.phone })
    .from(settlementBans).innerJoin(users, eq(users.id, settlementBans.userId))
    .orderBy(desc(settlementBans.bannedAt)).limit(300);
  return rows.map(({ ban, ...user }) => ({
    userId: ban.userId,
    name: [user.name, user.lastName].filter(Boolean).join(' ').trim(),
    phone: user.phone,
    groupId: ban.groupId,
    reason: ban.reason,
    bannedAt: ban.bannedAt.toISOString(),
    liftedAt: ban.liftedAt?.toISOString() ?? null,
    liftReason: ban.liftReason,
    active: ban.liftedAt == null,
  }));
}

/* ------------------------------------------------------------------ *
 * Helpers
 * ------------------------------------------------------------------ */

const fa = (value: number) => value.toLocaleString('fa-IR');

const METHOD_LABELS: Record<string, string> = { cash: 'نقدی', online: 'پرداخت آنلاین', aqayepardakht: 'پرداخت آنلاین', credit_weekly: 'اعتبار هفتگی' };

function planLabelOf(order: Pick<OrderRow, 'paymentPlan' | 'paymentMethod'>): string {
  return order.paymentPlan?.label ?? METHOD_LABELS[order.paymentMethod ?? ''] ?? (order.paymentMethod || 'نقدی');
}

function faDateTime(value: Date): string {
  return new Intl.DateTimeFormat('fa-IR-u-ca-persian', {
    timeZone: 'Asia/Tehran', month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit',
  }).format(value);
}

function notify(userId: number, title: string, text: string): void {
  void import('./customer-messaging.js')
    .then(({ sendCustomerNotification }) => sendCustomerNotification(userId, 'order.status_changed', title, text))
    .catch((err) => console.error('[settlement] customer notification failed:', err));
}

