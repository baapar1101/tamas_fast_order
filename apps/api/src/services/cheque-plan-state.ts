import { and, desc, eq, isNull } from 'drizzle-orm';
import {
  chequePlanMissing,
  type ChequePlanAccess,
  type ChequePlanReadiness,
  type ChequeStatus,
  type OrderStatus,
  type PaymentPlanQuote,
} from '@tamas/shared';
import { db } from '../db/client.js';
import { chequePlanEntries, chequePlanOrders, chequePlanProfiles, creditApplications, creditCheques, orders } from '../db/schema.js';
import { conflict } from '../lib/errors.js';

export type PlanTx = Parameters<Parameters<typeof db.transaction>[0]>[0];
type Reader = Pick<typeof db, 'select'>;
export type ChequePlanOrderRow = typeof chequePlanOrders.$inferSelect;

export interface ChequePlanStanding {
  /** The customer's Tamas Pay credit file is approved. */
  approved: boolean;
  blocked: boolean;
  /** Limit and term set by staff; null until they are. */
  access: ChequePlanAccess | null;
  /** The order whose cheque is not settled yet; a new one waits for it. */
  openOrderCode: string | null;
  /** That order's cash part and fee are paid. */
  openOrderPaid?: boolean;
}

export async function chequePlanStanding(reader: Reader, userId: number): Promise<ChequePlanStanding> {
  const [application] = await reader.select({ status: creditApplications.status }).from(creditApplications)
    .where(eq(creditApplications.userId, userId)).orderBy(desc(creditApplications.createdAt)).limit(1);
  const [profile] = await reader.select().from(chequePlanProfiles).where(eq(chequePlanProfiles.userId, userId)).limit(1);
  const [open] = await reader.select({ orderCode: orders.orderCode, paidAt: chequePlanOrders.upfrontPaidAt }).from(chequePlanOrders)
    .innerJoin(orders, eq(orders.id, chequePlanOrders.orderId))
    .where(and(eq(chequePlanOrders.userId, userId), isNull(chequePlanOrders.releasedAt))).limit(1);
  return {
    approved: application?.status === 'active',
    blocked: profile?.blocked ?? false,
    access: profile && profile.creditLimit > 0 ? { limit: profile.creditLimit, days: profile.allowedDays } : null,
    openOrderCode: open?.orderCode ?? null,
    openOrderPaid: Boolean(open?.paidAt),
  };
}

/** Why this customer may not place a cheque-plan order now, or null. */
export function chequePlanRefusal(standing: ChequePlanStanding): string | null {
  if (!standing.approved) return 'خرید با چک دیجیتال فقط برای مشتریانی است که پروندهٔ اعتباری‌شان در تماس پی تأیید شده است.';
  if (standing.blocked) return 'خرید با چک دیجیتال برای حساب شما بسته شده است. با تماس مارکت هماهنگ کنید.';
  if (!standing.access) return 'سقف چک دیجیتال هنوز برای شما تعیین نشده است. برای تعیین سقف با تماس مارکت هماهنگ کنید.';
  if (standing.openOrderCode && standing.openOrderPaid === false) return `سفارش ${standing.openOrderCode} با چک دیجیتال هنوز پرداخت نشده است؛ همان را از «سفارش‌های من» یا پیشخوان تماس پی کامل کنید یا برای لغو آن با تماس مارکت هماهنگ کنید.`;
  if (standing.openOrderCode) return `چک سفارش ${standing.openOrderCode} هنوز تسویه نشده است؛ پس از وصول آن می‌توانید دوباره با چک دیجیتال خرید کنید.`;
  return null;
}

/** What the order's own payment row covers: the cheque only, since cash and fee have their own payment. */
export function orderLedgerAmount(plan: PaymentPlanQuote | null | undefined, total: number): number {
  return plan?.chequePlan?.principal ?? total;
}

export function chequePlanReadiness(row: Pick<ChequePlanOrderRow, 'upfrontPaidAt' | 'chequeId' | 'chequeVerifiedAt' | 'contractSignedAt'>): ChequePlanReadiness {
  return {
    upfrontPaid: row.upfrontPaidAt !== null,
    chequeRegistered: row.chequeId !== null,
    chequeVerified: row.chequeVerifiedAt !== null,
    contractSigned: row.contractSignedAt !== null,
  };
}

export async function lockChequePlanOrder(tx: PlanTx, orderId: number): Promise<ChequePlanOrderRow | null> {
  const [row] = await tx.select().from(chequePlanOrders).where(eq(chequePlanOrders.orderId, orderId)).for('update').limit(1);
  return row ?? null;
}

export async function addChequePlanEntry(tx: PlanTx, entry: typeof chequePlanEntries.$inferInsert): Promise<void> {
  await tx.insert(chequePlanEntries).values(entry);
}

/** An order on the plan is final, and may leave «new», only once it is paid, its cheque is verified and its contract signed. */
export async function assertChequePlanFinal(tx: PlanTx, orderId: number, nextStatus: OrderStatus): Promise<void> {
  if (nextStatus === 'new' || nextStatus === 'cancelled') return;
  const [row] = await tx.select().from(chequePlanOrders).where(eq(chequePlanOrders.orderId, orderId)).limit(1);
  if (!row) return;
  const missing = chequePlanMissing(chequePlanReadiness(row));
  if (missing.length > 0) throw conflict(`این سفارش چک دیجیتال هنوز نهایی نیست. باقی‌مانده: ${missing.join('، ')}.`);
}

/** Whether the customer's cheque credit is free again. A cheque still out keeps it locked, even on a cancelled order. */
export function chequePlanReleased(chequeStatus: ChequeStatus | null, orderStatus: OrderStatus): boolean {
  if (chequeStatus) return chequeStatus === 'passed' || chequeStatus === 'returned';
  return orderStatus === 'cancelled';
}

/** Recomputes the lock after the order's status or its cheque's status changed. */
export async function syncChequePlanRelease(tx: PlanTx, orderId: number): Promise<void> {
  const row = await lockChequePlanOrder(tx, orderId);
  if (!row) return;
  const [order] = await tx.select({ status: orders.status }).from(orders).where(eq(orders.id, orderId)).limit(1);
  const [cheque] = row.chequeId
    ? await tx.select({ status: creditCheques.status }).from(creditCheques).where(eq(creditCheques.id, row.chequeId)).limit(1)
    : [];
  const released = chequePlanReleased(cheque?.status ?? null, order!.status);
  if (released === (row.releasedAt !== null)) return;
  if (!released) {
    const [other] = await tx.select({ orderId: chequePlanOrders.orderId }).from(chequePlanOrders)
      .where(and(eq(chequePlanOrders.userId, row.userId), isNull(chequePlanOrders.releasedAt))).limit(1);
    if (other) throw conflict('مشتری پس از تسویهٔ این چک، سفارش چکی تازه‌ای ثبت کرده است؛ وضعیت این چک دیگر قابل بازگشت نیست.');
  }
  const now = new Date();
  await tx.update(chequePlanOrders).set({ releasedAt: released ? now : null, updatedAt: now }).where(eq(chequePlanOrders.orderId, orderId));
  await addChequePlanEntry(tx, { orderId, kind: released ? 'credit_released' : 'credit_locked', amount: row.principal });
}

/** Staff mark such an order paid through its cheque, not by hand. */
export async function assertChequePlanPaymentStatus(orderId: number, status: string | undefined): Promise<void> {
  if (status !== 'paid') return;
  const [row] = await db.select({ releasedAt: chequePlanOrders.releasedAt }).from(chequePlanOrders).where(eq(chequePlanOrders.orderId, orderId)).limit(1);
  if (row && !row.releasedAt) throw conflict('این سفارش با چک دیجیتال است و پس از وصول چک، خودکار تسویه‌شده می‌شود.');
}
