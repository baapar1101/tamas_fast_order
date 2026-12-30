import { chequeDueDate, chequePlanFee, formatPersianDueDate, weeklyChequeDueDate, type ChequePlanPublic } from '@tamas/shared';

/** The three ways to buy on credit, as the landing page presents them. */
export type PlanKey = 'cheque' | 'weekly' | 'phone';

export const PLAN_LIMITS = { months: 6, weeks: 16 } as const;
export const INVOICE = { min: 50_000_000, max: 500_000_000, step: 10_000_000 } as const;

/** Due dates only: what an accessory plan costs depends on the goods, so no amount is shown for it. */
export function lastDueLabel(kind: 'cheque' | 'weekly', term: number, today = new Date()): string {
  return formatPersianDueDate(kind === 'cheque' ? chequeDueDate(today, term - 1, 1, term) : weeklyChequeDueDate(today, term - 1));
}

/** The phone plan worked out for an invoice, with the highest limit a customer can be given. */
export function phonePreview(plan: ChequePlanPublic, invoice: number, days: number, today = new Date()) {
  const cheque = Math.min(invoice, plan.maxLimit);
  const cash = invoice - cheque;
  const fee = chequePlanFee(cheque, plan.dailyFeePercent, days);
  return { cheque, cash, fee, now: cash + fee, dueLabel: formatPersianDueDate(new Date(today.getTime() + days * 86_400_000)) };
}
