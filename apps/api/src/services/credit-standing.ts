import { desc, eq, sql } from 'drizzle-orm';
import type { PaymentPlanQuote, PaymentTermsConfig } from '@tamas/shared';
import { db } from '../db/client.js';
import { creditApplications } from '../db/schema.js';

type Reader = Pick<typeof db, 'select' | 'execute'>;

/**
 * Who may buy on credit (Tamas Pay) and how much is left.
 *
 * Cheque, weekly and day-based plans are credit: only a customer whose credit
 * file is approved (status «active») with a limit set may use them, and what
 * is still owed plus the new order's credit part may not pass that limit.
 * Owed = cheques not yet cleared (pending or bounced) + the credit part of
 * unpaid credit orders whose cheques are not registered yet.
 *
 * A credit file can also allow only some kinds of credit: cheque plans, and
 * plans without a cheque (weekly and day-based, incl. weekly credit), e.g. a
 * customer without a guarantee cheque may buy by cheque but not weekly.
 *
 * The phone cheque plan has its own limit (see cheque-plan-state.ts); its
 * orders and cheques count neither way here.
 */
export interface CreditStanding {
  status: string | null;
  approved: boolean;
  limit: number;
  used: number;
  remaining: number;
  allowCheque: boolean;
  allowWeekly: boolean;
}

/** The kinds of credit a credit file can allow separately. */
export type CreditKind = 'cheque' | 'weekly';

type PlanShape = Pick<PaymentPlanQuote, 'kind' | 'finalAmount' | 'upfrontAmount'> & { termWeeks?: number | null };

/** Cheque plans are paid by cheques; weekly (cheque plans counted in weeks) and day-based plans need no cheque. */
export function planCreditKind(plan: PlanShape | null): CreditKind | null {
  if (!plan || plan.kind === 'cash') return null;
  if (plan.kind === 'cheque' && !plan.termWeeks) return 'cheque';
  return 'weekly';
}

/** Credit approval is on unless an admin turned it off in payment terms. */
export function creditApprovalRequired(config: Pick<PaymentTermsConfig, 'creditApprovalRequired'>): boolean {
  return config.creditApprovalRequired !== false;
}

/** The part of a plan paid later: everything but the upfront part. Cash plans have none. */
export function creditPart(plan: Pick<PaymentPlanQuote, 'kind' | 'finalAmount' | 'upfrontAmount'> | null): number {
  if (!plan || plan.kind === 'cash') return 0;
  return Math.max(0, plan.finalAmount - (plan.kind === 'cheque' ? plan.upfrontAmount ?? 0 : 0));
}

export async function creditStanding(reader: Reader, userId: number): Promise<CreditStanding> {
  const [application] = await reader.select({
    status: creditApplications.status,
    limit: creditApplications.assignedCreditLimit,
    allowCheque: creditApplications.allowCheque,
    allowWeekly: creditApplications.allowWeekly,
  })
    .from(creditApplications).where(eq(creditApplications.userId, userId))
    .orderBy(desc(creditApplications.createdAt)).limit(1);
  const [owed] = await reader.execute<{ cheques: string; orders: string }>(sql`
    SELECT
      COALESCE((SELECT SUM(c.amount) FROM credit_cheques c
                WHERE c.user_id = ${userId} AND c.status IN ('pending', 'bounced')
                  AND NOT EXISTS (SELECT 1 FROM cheque_plan_orders p WHERE p.order_id = c.order_id)), 0) AS cheques,
      COALESCE((SELECT SUM(GREATEST(0,
                  (o.payment_plan ->> 'finalAmount')::numeric
                  - CASE WHEN o.payment_plan ->> 'kind' = 'cheque' THEN COALESCE((o.payment_plan ->> 'upfrontAmount')::numeric, 0) ELSE 0 END))
                FROM orders o
                WHERE o.user_id = ${userId}
                  AND o.deleted_at IS NULL
                  AND o.status <> 'cancelled'
                  AND o.payment_status <> 'paid'
                  AND o.payment_plan ->> 'kind' IN ('cheque', 'daily')
                  AND NOT EXISTS (SELECT 1 FROM cheque_plan_orders p WHERE p.order_id = o.id)
                  AND NOT EXISTS (SELECT 1 FROM credit_cheques c WHERE c.order_id = o.id)), 0) AS orders
  `);
  const limit = application?.status === 'active' ? Number(application.limit) : 0;
  const used = Number(owed?.cheques ?? 0) + Number(owed?.orders ?? 0);
  return {
    status: application?.status ?? null,
    approved: application?.status === 'active' && limit > 0,
    limit,
    used,
    remaining: Math.max(0, limit - used),
    allowCheque: application?.allowCheque ?? true,
    allowWeekly: application?.allowWeekly ?? true,
  };
}

/** Why a credit purchase of `amount` is refused, or null when it may go ahead. With `kind`, also whether that kind of credit is allowed. */
export function creditRefusal(standing: CreditStanding, amount: number, kind: CreditKind | null = null): string | null {
  if (amount <= 0) return null;
  if (!standing.approved) {
    return standing.status === 'active'
      ? 'هنوز سقف اعتباری برای شما تعیین نشده است. خرید اعتباری پس از تعیین سقف در تماس پی فعال می‌شود.'
      : 'خرید اعتباری (چکی، هفتگی و مدت‌دار) فقط برای مشتریانی است که پروندهٔ اعتباری‌شان در تماس پی تأیید شده است. پرداخت نقدی برای همه باز است.';
  }
  if (kind === 'cheque' && !standing.allowCheque) {
    return 'خرید چکی برای حساب تماس پی شما فعال نیست. از روش دیگری استفاده کنید یا با تماس مارکت هماهنگ کنید.';
  }
  if (kind === 'weekly' && !standing.allowWeekly) {
    return 'خرید هفتگی و مدت‌دار (بدون چک) برای حساب تماس پی شما فعال نیست؛ برای فعال شدن، چک ضمانت به تماس مارکت تحویل دهید. خرید چکی و نقدی برایتان باز است.';
  }
  if (amount > standing.remaining) {
    return `اعتبار باقی‌ماندهٔ شما ${standing.remaining.toLocaleString('fa-IR')} تومان است و بخش اعتباری این سفارش ${amount.toLocaleString('fa-IR')} تومان؛ مبلغ را کمتر کنید یا بخشی را نقدی بپردازید.`;
  }
  return null;
}

/** For a plan list: which plans this customer may pick, so checkout can disable the rest. */
export function planAllowed(standing: CreditStanding | null, plan: PlanShape): boolean {
  return !standing || creditRefusal(standing, creditPart(plan), planCreditKind(plan)) === null;
}
