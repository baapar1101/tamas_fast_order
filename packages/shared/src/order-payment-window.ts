import type { PaymentPlanQuote } from './payment-terms.js';

/**
 * Minutes a customer has to pay an invoice placed on the site, the app or the
 * bot, phones and accessories alike. The invoice holds its stock in the
 * meantime; an invoice with no payment step by then is cancelled and its
 * stock returned. Carts themselves hold nothing and never expire.
 */
export const ORDER_PAYMENT_MINUTES = 10;

/**
 * Whether a new invoice gets the payment deadline: cash invoices and cheque
 * invoices do; plans paid later by agreement (day-based or weekly) and wallet
 * invoices (already paid) do not.
 */
export function orderPaymentWindowApplies(
  plan: Pick<PaymentPlanQuote, 'kind'> & { termWeeks?: number | null } | null,
  walletPayment = false,
): boolean {
  if (walletPayment) return false;
  if (!plan || plan.kind === 'cash') return true;
  return plan.kind === 'cheque' && !plan.termWeeks;
}

export function orderPaymentDueAt(from: Date): Date {
  return new Date(from.getTime() + ORDER_PAYMENT_MINUTES * 60_000);
}

/** Whole minutes left to pay, rounded up so the last minute reads «۱» rather than «۰». */
export function orderPaymentMinutesLeft(dueAt: string | number | Date, now: number): number {
  return Math.max(0, Math.ceil((new Date(dueAt).getTime() - now) / 60_000));
}
