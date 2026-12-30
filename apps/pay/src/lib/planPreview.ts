import { chequeDueDate, chequePlanFee, formatPersianDueDate, weeklyChequeDueDate, type ChequePlanPublic } from '@tamas/shared';

/** The three ways to buy on credit, as the landing page presents them. */
export type PlanKey = 'cheque' | 'weekly' | 'phone';

export const PLAN_TABS: Array<{ key: PlanKey; label: string; short: string }> = [
  { key: 'phone', label: 'گوشی با چک دیجیتال', short: 'چک گوشی' },
  { key: 'cheque', label: 'چکی تا ۶ ماه', short: 'چکی ۶ ماهه' },
  { key: 'weekly', label: 'هفتگی بدون چک', short: 'هفتگی' },
];

export const PLAN_LIMITS = { months: 6, weeks: 16 } as const;
export const INVOICE = { min: 50_000_000, max: 500_000_000, step: 10_000_000 } as const;

/** A slider's value on its way between two points, eased and kept on the slider's steps. */
export function glideValue(from: number, to: number, progress: number, step: number): number {
  const t = Math.min(1, Math.max(0, progress));
  if (t === 1) return to;
  return Math.round((from + (to - from) * (1 - (1 - t) ** 3)) / step) * step;
}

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
