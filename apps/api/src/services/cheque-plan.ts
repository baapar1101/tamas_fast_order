import { and, desc, eq, gte, ilike, inArray, isNotNull, isNull, lt, ne, or, sql } from 'drizzle-orm';
import {
  CHEQUE_PLAN_CONTRACT_VERSION,
  CHEQUE_PLAN_COSTS,
  chequePlanContract,
  chequePlanMissing,
  chequePlanProfit,
  formatPersianDueDate,
  simpleInterest,
  type AdminChequePlanCustomerDTO,
  type AdminChequePlanOrderDTO,
  type ChequePlanConfig,
  type ChequePlanCost,
  type ChequePlanOrderDTO,
  type ChequeStatus,
  type PaymentPlanQuote,
} from '@tamas/shared';
import { db } from '../db/client.js';
import {
  chequePlanEntries,
  chequePlanOrders,
  chequePlanProfiles,
  creditApplications,
  creditCheques,
  orders,
  payments,
  users,
} from '../db/schema.js';
import { badRequest, conflict, notFound } from '../lib/errors.js';
import { invalidateCatalog } from './catalog.js';
import { holdPaidOrder, transitionOrderStatusInTransaction } from './order-inventory.js';
import {
  addChequePlanEntry,
  chequePlanReadiness,
  lockChequePlanOrder,
  syncChequePlanRelease,
  type ChequePlanOrderRow,
  type PlanTx,
} from './cheque-plan-state.js';

/** Marks the gateway payment of an order's cash part and service fee. */
export const CHEQUE_PLAN_PAYMENT_NOTE = 'cheque_plan_upfront';

const upfrontOf = (row: Pick<ChequePlanOrderRow, 'cashExcess' | 'feeAmount'>) => row.cashExcess + row.feeAmount;
const DAY = 86_400_000;
const todayInTehran = (now = new Date()) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Tehran' }).format(now);
const daysBetween = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / DAY);

/** Freezes the order's terms and writes its contract, in the transaction that places it. */
export async function openChequePlanOrder(tx: PlanTx, order: typeof orders.$inferSelect, plan: PaymentPlanQuote): Promise<void> {
  const terms = plan.chequePlan;
  const dueDate = plan.schedule[0]?.dueDate;
  if (!terms || !dueDate || !order.userId) throw new Error('cheque plan order without its terms');
  if (terms.principal <= 0) throw badRequest('مبلغ چک این سفارش معتبر نیست.');
  const [application] = await tx.select({ nationalId: creditApplications.nationalId }).from(creditApplications)
    .where(eq(creditApplications.userId, order.userId)).orderBy(desc(creditApplications.createdAt)).limit(1);
  await tx.insert(chequePlanOrders).values({
    orderId: order.id,
    userId: order.userId,
    principal: terms.principal,
    cashExcess: terms.cashExcess,
    feePercentDaily: terms.feePercentDaily,
    feeDays: terms.days,
    feeAmount: terms.fee,
    issueDate: todayInTehran(order.createdAt),
    dueDate,
    upfrontPaidAt: terms.cashExcess + terms.fee > 0 ? null : order.createdAt,
    contractVersion: CHEQUE_PLAN_CONTRACT_VERSION,
    contractText: chequePlanContract({
      orderCode: order.orderCode,
      customerName: order.customerName,
      storeName: order.storeName,
      nationalId: application?.nationalId?.trim() || null,
      phone: order.phone,
      issueDate: formatPersianDueDate(order.createdAt),
      dueDate: formatPersianDueDate(dueDate),
      terms,
    }),
  });
  await addChequePlanEntry(tx, { orderId: order.id, kind: 'credit_locked', amount: terms.principal, occurredAt: order.createdAt });
}

/** Confirms the order by itself once payment, cheque and contract are all in place. */
async function finalizeWhenComplete(tx: PlanTx, orderId: number): Promise<boolean> {
  const row = await lockChequePlanOrder(tx, orderId);
  if (!row || chequePlanMissing(chequePlanReadiness(row)).length > 0) return false;
  const [order] = await tx.select({ status: orders.status }).from(orders).where(eq(orders.id, orderId)).limit(1);
  if (order?.status !== 'new') return false;
  await transitionOrderStatusInTransaction(tx, orderId, 'confirmed');
  return true;
}

async function planOrder(tx: PlanTx, orderId: number): Promise<{ row: ChequePlanOrderRow; order: typeof orders.$inferSelect }> {
  // Order row first, as every other path that touches both does.
  const [order] = await tx.select().from(orders).where(and(eq(orders.id, orderId), isNull(orders.deletedAt))).for('update').limit(1);
  const row = order ? await lockChequePlanOrder(tx, orderId) : null;
  if (!order || !row) throw notFound('سفارش چک دیجیتال پیدا نشد.');
  return { row, order };
}

/**
 * Money for the cash part and the fee arrived. A second payment, or one that
 * lands after the order was cancelled, is kept in the ledger for a refund and
 * changes nothing else. The goods are held from here until the order is final;
 * returns what is short, if they sold out meanwhile.
 */
export async function confirmChequePlanUpfront(
  tx: PlanTx,
  orderId: number,
  payment: { paymentId: number; amount: number; method: string; reference: string; actorId?: number | null },
): Promise<string | null> {
  const { row, order } = await planOrder(tx, orderId);
  const entry = { orderId, amount: payment.amount, document: payment.reference, actorId: payment.actorId ?? null };
  if (row.upfrontPaidAt || order.status === 'cancelled') {
    await addChequePlanEntry(tx, { ...entry, kind: row.upfrontPaidAt ? 'duplicate_payment' : 'late_payment' });
    return null;
  }
  const now = new Date();
  await tx.update(chequePlanOrders).set({
    upfrontPaidAt: now, upfrontPaymentId: payment.paymentId, upfrontMethod: payment.method, upfrontReference: payment.reference.slice(0, 200), updatedAt: now,
  }).where(eq(chequePlanOrders.orderId, orderId));
  await addChequePlanEntry(tx, { ...entry, kind: 'upfront_paid' });
  const shortage = order.status === 'new' ? await holdPaidOrder(tx, order) : null;
  if (!shortage) await finalizeWhenComplete(tx, orderId);
  return shortage;
}

/** The cash part and fee of an unpaid plan order, for the bank gateway. */
export async function chequePlanUpfrontDue(orderId: number): Promise<number> {
  const [row] = await db.select().from(chequePlanOrders).where(eq(chequePlanOrders.orderId, orderId)).limit(1);
  if (!row) throw notFound('شرایط چک دیجیتال این سفارش پیدا نشد.');
  if (row.upfrontPaidAt) throw badRequest('هزینهٔ خدمات و مبلغ نقدی این سفارش قبلاً پرداخت شده است.');
  return upfrontOf(row);
}

/** Before a plan order's cheque is stored: the cash part and fee come first. */
export async function assertChequePlanReadyForCheque(tx: PlanTx, orderId: number): Promise<void> {
  const row = await lockChequePlanOrder(tx, orderId);
  if (row && !row.upfrontPaidAt) throw badRequest('اول هزینهٔ خدمات و مبلغ نقدی سفارش را بپردازید، بعد چک را ثبت کنید.');
}

export async function attachChequePlanCheque(tx: PlanTx, orderId: number, cheque: typeof creditCheques.$inferSelect): Promise<void> {
  const row = await lockChequePlanOrder(tx, orderId);
  if (!row) return;
  await tx.update(chequePlanOrders).set({ chequeId: cheque.id, updatedAt: new Date() }).where(eq(chequePlanOrders.orderId, orderId));
  await addChequePlanEntry(tx, { orderId, kind: 'cheque_registered', amount: cheque.amount, document: cheque.chequeNumber });
}

/** After staff changed a cheque's status: the ledger, the credit lock and the order's payment status follow. */
export async function applyChequePlanChequeStatus(tx: PlanTx, cheque: typeof creditCheques.$inferSelect, actorId: number, note?: string): Promise<{ paidOrderId: number | null }> {
  if (!cheque.orderId) return { paidOrderId: null };
  const [exists] = await tx.select({ orderId: chequePlanOrders.orderId }).from(chequePlanOrders).where(eq(chequePlanOrders.orderId, cheque.orderId)).limit(1);
  if (!exists) return { paidOrderId: null };
  const { row, order } = await planOrder(tx, cheque.orderId);
  await addChequePlanEntry(tx, { orderId: row.orderId, kind: `cheque_${cheque.status}`, amount: cheque.amount, note: note ?? null, actorId });
  await syncChequePlanRelease(tx, row.orderId);
  const paid = cheque.status === 'passed';
  if (order.status === 'cancelled' || paid === (order.paymentStatus === 'paid')) return { paidOrderId: null };
  const now = new Date();
  await tx.update(orders).set({ paymentStatus: paid ? 'paid' : 'unpaid', updatedAt: now }).where(eq(orders.id, row.orderId));
  await tx.update(payments).set({ status: paid ? 'success' : 'pending', updatedAt: now })
    .where(and(eq(payments.orderId, row.orderId), or(isNull(payments.note), ne(payments.note, CHEQUE_PLAN_PAYMENT_NOTE))));
  return { paidOrderId: paid ? row.orderId : null };
}

/* ------------------------------------------------------------------ *
 * Staff steps
 * ------------------------------------------------------------------ */

const assertOpen = (order: typeof orders.$inferSelect) => {
  if (order.status === 'cancelled') throw conflict('این سفارش لغو شده است.');
};

/** Returns what is short when the goods sold out before the money was recorded. */
export async function recordManualUpfront(orderId: number, input: { method: 'card_to_card' | 'cash'; reference: string }, actorId: number): Promise<string | null> {
  const shortage = await db.transaction(async (tx) => {
    const { row, order } = await planOrder(tx, orderId);
    assertOpen(order);
    if (row.upfrontPaidAt) throw conflict('هزینهٔ خدمات و مبلغ نقدی این سفارش قبلاً ثبت شده است.');
    const [payment] = await tx.insert(payments).values({
      orderId, userId: row.userId, amount: upfrontOf(row), gateway: 'card_to_card', status: 'success',
      trackingCode: input.reference.slice(0, 200), note: CHEQUE_PLAN_PAYMENT_NOTE,
    }).returning({ id: payments.id });
    return confirmChequePlanUpfront(tx, orderId, { paymentId: payment!.id, amount: upfrontOf(row), method: input.method, reference: input.reference, actorId });
  });
  invalidateCatalog();
  return shortage;
}

export async function verifyChequePlanCheque(orderId: number, actorId: number): Promise<void> {
  await db.transaction(async (tx) => {
    const { row, order } = await planOrder(tx, orderId);
    assertOpen(order);
    if (!row.chequeId) throw conflict('هنوز چکی برای این سفارش ثبت نشده است.');
    if (row.chequeVerifiedAt) return;
    const [cheque] = await tx.select({ status: creditCheques.status }).from(creditCheques).where(eq(creditCheques.id, row.chequeId)).limit(1);
    if (cheque?.status !== 'pending') throw conflict('این چک در انتظار وصول نیست و قابل تأیید نیست.');
    const now = new Date();
    await tx.update(chequePlanOrders).set({ chequeVerifiedAt: now, updatedAt: now }).where(eq(chequePlanOrders.orderId, orderId));
    await addChequePlanEntry(tx, { orderId, kind: 'cheque_verified', amount: row.principal, actorId });
    await finalizeWhenComplete(tx, orderId);
  });
  invalidateCatalog();
}

/** The e-signature provider is not chosen yet: staff record the evidence of the signed contract. */
export async function signChequePlanContract(orderId: number, evidence: string, actorId: number): Promise<void> {
  await db.transaction(async (tx) => {
    const { row, order } = await planOrder(tx, orderId);
    assertOpen(order);
    if (row.contractSignedAt) throw conflict('امضای این قرارداد قبلاً ثبت شده است.');
    const now = new Date();
    await tx.update(chequePlanOrders).set({ contractSignedAt: now, signatureEvidence: evidence, updatedAt: now }).where(eq(chequePlanOrders.orderId, orderId));
    await addChequePlanEntry(tx, { orderId, kind: 'contract_signed', document: evidence, actorId });
    await finalizeWhenComplete(tx, orderId);
  });
  invalidateCatalog();
}

export async function assignChequeToBank(
  orderId: number,
  input: { bank: string; assignedAt: Date; netFunded: number; document: string },
  config: ChequePlanConfig,
  actorId: number,
): Promise<void> {
  await db.transaction(async (tx) => {
    const { row, order } = await planOrder(tx, orderId);
    assertOpen(order);
    if (order.status === 'new') throw conflict('سفارش هنوز نهایی نشده است؛ چک آن را نمی‌توان به بانک واگذار کرد.');
    if (row.assignedAt) throw conflict('واگذاری این چک قبلاً ثبت شده است.');
    if (row.releasedAt) throw conflict('چک این سفارش تسویه یا عودت داده شده است.');
    if (input.netFunded > row.principal) throw badRequest('خالص دریافتی از بانک نمی‌تواند بیشتر از مبلغ چک باشد.');
    await tx.update(chequePlanOrders).set({
      assignedAt: input.assignedAt, assignedBank: input.bank, netFunded: input.netFunded,
      fundingPercentAnnual: config.fundingAnnualPercent, updatedAt: new Date(),
    }).where(eq(chequePlanOrders.orderId, orderId));
    const shared = { orderId, occurredAt: input.assignedAt, document: input.document, actorId };
    await addChequePlanEntry(tx, { ...shared, kind: 'cheque_assigned', amount: input.netFunded, note: input.bank });
    // The real cost of the bank's money: what it kept from the face value.
    await addChequePlanEntry(tx, { ...shared, kind: 'bank_cost', amount: row.principal - input.netFunded });
  });
}

export async function recordChequePlanCost(
  input: { orderId: number | null; kind: ChequePlanCost; amount: number; occurredAt: Date; document: string; note: string | null },
  actorId: number,
): Promise<void> {
  await db.transaction(async (tx) => {
    if (input.orderId) await planOrder(tx, input.orderId);
    else if (input.kind !== 'direct_cost' && input.kind !== 'reserve') throw badRequest('این هزینه باید به یک سفارش وصل شود.');
    await addChequePlanEntry(tx, { ...input, actorId });
  });
}

export async function saveChequePlanProfile(
  userId: number,
  input: { creditLimit: number; allowedDays: number; blocked: boolean; note: string | null },
  actorId: number,
) {
  return db.transaction(async (tx) => {
    const [user] = await tx.select({ id: users.id }).from(users).where(eq(users.id, userId)).for('update').limit(1);
    if (!user) throw notFound('مشتری پیدا نشد.');
    const [previous] = await tx.select().from(chequePlanProfiles).where(eq(chequePlanProfiles.userId, userId)).limit(1);
    const values = { ...input, updatedBy: actorId, updatedAt: new Date() };
    const [saved] = await tx.insert(chequePlanProfiles).values({ userId, ...values })
      .onConflictDoUpdate({ target: chequePlanProfiles.userId, set: values }).returning();
    return { previous: previous ?? null, saved: saved! };
  });
}

/* ------------------------------------------------------------------ *
 * Reads
 * ------------------------------------------------------------------ */

type JoinedRow = {
  plan: ChequePlanOrderRow;
  order: Pick<typeof orders.$inferSelect, 'id' | 'orderCode' | 'customerName' | 'storeName' | 'phone' | 'status' | 'paymentStatus' | 'total' | 'createdAt'>;
  cheque: typeof creditCheques.$inferSelect | null;
};

const orderColumns = {
  id: orders.id, orderCode: orders.orderCode, customerName: orders.customerName, storeName: orders.storeName, phone: orders.phone,
  status: orders.status, paymentStatus: orders.paymentStatus, total: orders.total, createdAt: orders.createdAt,
};

function joined() {
  return db.select({ plan: chequePlanOrders, order: orderColumns, cheque: creditCheques }).from(chequePlanOrders)
    .innerJoin(orders, eq(orders.id, chequePlanOrders.orderId))
    .leftJoin(creditCheques, eq(creditCheques.id, chequePlanOrders.chequeId));
}

function toPlanOrderDTO({ plan, order, cheque }: JoinedRow): ChequePlanOrderDTO {
  return {
    orderId: order.id,
    orderCode: order.orderCode,
    orderStatus: order.status,
    createdAt: order.createdAt.toISOString(),
    total: order.total,
    principal: plan.principal,
    cashExcess: plan.cashExcess,
    fee: plan.feeAmount,
    feePercentDaily: plan.feePercentDaily,
    days: plan.feeDays,
    upfront: upfrontOf(plan),
    issueDate: plan.issueDate,
    dueDate: plan.dueDate,
    dueLabel: formatPersianDueDate(plan.dueDate),
    readiness: chequePlanReadiness(plan),
    missing: chequePlanMissing(chequePlanReadiness(plan)),
    cheque: cheque ? { id: cheque.id, number: cheque.chequeNumber, bank: cheque.bankName, holder: cheque.accountHolder, status: cheque.status, imageUrl: cheque.imageUrl } : null,
    contract: { version: plan.contractVersion, lines: plan.contractText, signedAt: plan.contractSignedAt?.toISOString() ?? null },
    released: plan.releasedAt !== null,
  };
}

export async function customerChequePlanOrders(userId: number) {
  const rows = await joined().where(and(eq(chequePlanOrders.userId, userId), isNull(orders.deletedAt)))
    .orderBy(desc(chequePlanOrders.createdAt)).limit(30);
  return rows.map(toPlanOrderDTO);
}

/** Money that does not add up, for staff to settle. Pure, so the rules are tested. */
export function chequePlanDiscrepancies(row: {
  principal: number; upfront: number; cancelled: boolean; upfrontPaidAmount: number | null; chequeAmount: number | null;
  chequeStatus: ChequeStatus | null; entries: Array<{ kind: string; amount: number }>;
}): string[] {
  const sum = (kind: string) => row.entries.filter((entry) => entry.kind === kind).reduce((total, entry) => total + entry.amount, 0);
  const issues: string[] = [];
  const fa = (value: number) => value.toLocaleString('fa-IR');
  if (row.upfrontPaidAmount !== null && row.upfrontPaidAmount !== row.upfront) issues.push(`پرداخت هنگام سفارش ${fa(row.upfrontPaidAmount)} تومان است، نه ${fa(row.upfront)}`);
  if (row.chequeAmount !== null && row.chequeAmount !== row.principal) issues.push(`مبلغ چک ${fa(row.chequeAmount)} تومان است، نه ${fa(row.principal)}`);
  if (row.cancelled && row.upfrontPaidAmount) issues.push(`سفارش لغو شده ولی ${fa(row.upfrontPaidAmount)} تومان دریافت شده است`);
  if (row.cancelled && (row.chequeStatus === 'pending' || row.chequeStatus === 'bounced')) issues.push('سفارش لغو شده ولی چک عودت داده نشده است');
  if (sum('duplicate_payment') > 0) issues.push(`${fa(sum('duplicate_payment'))} تومان پرداخت تکراری`);
  if (sum('late_payment') > 0) issues.push(`${fa(sum('late_payment'))} تومان پس از لغو سفارش دریافت شده است`);
  const advances = sum('bank_penalty') + sum('collection_cost') - sum('recovery');
  if (advances > 0) issues.push(`${fa(advances)} تومان جریمه و هزینهٔ وصول هنوز از مشتری دریافت نشده است`);
  if (advances < 0) issues.push(`وصولی از مشتری ${fa(-advances)} تومان بیشتر از جریمه و هزینه‌هاست`);
  return issues;
}

export async function adminChequePlanOrders(config: ChequePlanConfig, limit = 200): Promise<AdminChequePlanOrderDTO[]> {
  const rows = await joined().where(isNull(orders.deletedAt)).orderBy(desc(chequePlanOrders.createdAt)).limit(limit);
  const ids = rows.map((row) => row.order.id);
  const entries = ids.length
    ? await db.select().from(chequePlanEntries).where(inArray(chequePlanEntries.orderId, ids)).orderBy(chequePlanEntries.occurredAt, chequePlanEntries.id)
    : [];
  const today = todayInTehran();
  return rows.map((row) => {
    const own = entries.filter((entry) => entry.orderId === row.order.id);
    const { plan, order, cheque } = row;
    const overdueDays = cheque?.status === 'bounced' ? Math.max(0, daysBetween(plan.dueDate, today)) : 0;
    const assignedDay = plan.assignedAt ? todayInTehran(plan.assignedAt) : today;
    return {
      ...toPlanOrderDTO(row),
      customerName: order.customerName,
      storeName: order.storeName,
      phone: order.phone,
      paymentStatus: order.paymentStatus,
      signatureEvidence: plan.signatureEvidence,
      upfrontPaidAt: plan.upfrontPaidAt?.toISOString() ?? null,
      upfrontMethod: plan.upfrontMethod,
      upfrontReference: plan.upfrontReference,
      assignment: plan.assignedAt ? { at: plan.assignedAt.toISOString(), bank: plan.assignedBank, netFunded: plan.netFunded } : null,
      /** Estimate only; the recorded bank cost is the real one. */
      estimatedBankCost: simpleInterest(plan.principal, plan.fundingPercentAnnual ?? config.fundingAnnualPercent, daysBetween(assignedDay, plan.dueDate)),
      lateDays: overdueDays,
      estimatedLateCharge: config.lateAnnualPercent != null && overdueDays > 0 ? simpleInterest(plan.principal, config.lateAnnualPercent, overdueDays) : null,
      entries: own.map((entry) => ({ id: entry.id, kind: entry.kind, amount: entry.amount, occurredAt: entry.occurredAt.toISOString(), document: entry.document, note: entry.note })),
      issues: chequePlanDiscrepancies({
        principal: plan.principal,
        upfront: upfrontOf(plan),
        cancelled: order.status === 'cancelled',
        upfrontPaidAmount: own.find((entry) => entry.kind === 'upfront_paid')?.amount ?? null,
        chequeAmount: cheque?.amount ?? null,
        chequeStatus: cheque?.status ?? null,
        entries: own,
      }),
    };
  });
}

/** Customers with an approved credit file, with their cheque limit; those already set up come first. */
export async function chequePlanCustomers(search: string, limit = 50): Promise<AdminChequePlanCustomerDTO[]> {
  const term = `%${search}%`;
  const rows = await db.select({
    id: users.id, name: users.name, lastName: users.lastName, phone: users.phone, storeName: users.storeName, profile: chequePlanProfiles,
    creditStatus: sql<string | null>`(select ca.status::text from credit_applications ca where ca.user_id = ${users.id} order by ca.created_at desc limit 1)`,
  }).from(users).leftJoin(chequePlanProfiles, eq(chequePlanProfiles.userId, users.id))
    .where(search
      ? or(ilike(users.name, term), ilike(users.lastName, term), ilike(users.phone, term), ilike(users.storeName, term))
      : or(isNotNull(chequePlanProfiles.userId), sql`exists (select 1 from credit_applications ca where ca.user_id = ${users.id} and ca.status = 'active')`))
    .orderBy(sql`${chequePlanProfiles.updatedAt} desc nulls last`, desc(users.id)).limit(limit);
  const open = rows.length
    ? await db.select({ userId: chequePlanOrders.userId, principal: chequePlanOrders.principal, orderCode: orders.orderCode }).from(chequePlanOrders)
      .innerJoin(orders, eq(orders.id, chequePlanOrders.orderId))
      .where(and(inArray(chequePlanOrders.userId, rows.map((row) => row.id)), isNull(chequePlanOrders.releasedAt)))
    : [];
  return rows.map((row) => {
    const used = open.find((item) => item.userId === row.id);
    return {
      userId: row.id,
      name: [row.name, row.lastName].filter(Boolean).join(' ').trim() || row.phone,
      phone: row.phone,
      storeName: row.storeName,
      creditApproved: row.creditStatus === 'active',
      profile: row.profile ? { creditLimit: row.profile.creditLimit, allowedDays: row.profile.allowedDays, blocked: row.profile.blocked, note: row.profile.note } : null,
      used: used?.principal ?? 0,
      openOrderCode: used?.orderCode ?? null,
    };
  });
}

/** Profit and loss of a period (a week for the investor settlement), from recorded amounts only. */
export async function chequePlanReport(from: Date, to: Date) {
  const [fees] = await db.select({
    orders: sql<number>`count(*)::int`,
    fees: sql<string>`coalesce(sum(${chequePlanOrders.feeAmount}), 0)`,
    principal: sql<string>`coalesce(sum(${chequePlanOrders.principal}), 0)`,
    cash: sql<string>`coalesce(sum(${chequePlanOrders.cashExcess}), 0)`,
  }).from(chequePlanOrders).innerJoin(orders, eq(orders.id, chequePlanOrders.orderId))
    // A cancelled order's fee is not income; it shows as a discrepancy until it is settled.
    .where(and(gte(chequePlanOrders.upfrontPaidAt, from), lt(chequePlanOrders.upfrontPaidAt, to), ne(orders.status, 'cancelled')));
  const rows = await db.select({ kind: chequePlanEntries.kind, amount: sql<string>`sum(${chequePlanEntries.amount})` }).from(chequePlanEntries)
    .where(and(inArray(chequePlanEntries.kind, [...CHEQUE_PLAN_COSTS]), gte(chequePlanEntries.occurredAt, from), lt(chequePlanEntries.occurredAt, to)))
    .groupBy(chequePlanEntries.kind);
  const costs = Object.fromEntries(rows.map((row) => [row.kind, Number(row.amount)])) as Partial<Record<ChequePlanCost, number>>;
  const serviceFees = Number(fees?.fees ?? 0);
  return {
    from: from.toISOString(), to: to.toISOString(),
    orders: Number(fees?.orders ?? 0), principal: Number(fees?.principal ?? 0), cashExcess: Number(fees?.cash ?? 0),
    serviceFees, costs, ...chequePlanProfit({ serviceFees, costs }),
  };
}
