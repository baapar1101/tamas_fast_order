/**
 * Tamas Pay (the separate wallet, credit and payment site). Its address comes
 * from the API's bootstrap at runtime: while PAY_SITE_URL is empty the shop
 * keeps its own wallet, credit and checkout pages exactly as before.
 */
import { safeSitePath, serializePayCheckoutDraft, type PayCheckoutLine } from '@tamas/shared';
import { useBootstrap } from '../storefront/hooks';
import { readAttribution } from './attribution';

export function usePaySite(): { pay: string | null; ready: boolean } {
  const bootstrap = useBootstrap();
  const pay = bootstrap.data?.sites?.pay ?? null;
  return { pay: pay ? pay.replace(/\/+$/, '') : null, ready: !bootstrap.isLoading };
}

/** Opens a Tamas Pay page, signing the shopper in there with their shop account. */
export function paySiteLink(pay: string, next: string): string {
  return `${pay}/auth/start?${new URLSearchParams({ next: safeSitePath(next) }).toString()}`;
}

// Set when a cart is handed to Tamas Pay; /pay-return only empties the cart then.
const HANDOFF_MARK_KEY = 'tamas_pay_checkout_handoff';
const HANDOFF_MARK_MAX_AGE_MS = 24 * 60 * 60 * 1000;

/** The Tamas Pay checkout URL carrying this cart; the fragment never reaches a server. */
export function payCheckoutUrl(pay: string, lines: PayCheckoutLine[], note: string): string {
  const draft = serializePayCheckoutDraft({
    lines,
    note,
    createdAt: Date.now(),
    attribution: readAttribution() as Record<string, unknown> | undefined,
  });
  try { localStorage.setItem(HANDOFF_MARK_KEY, String(Date.now())); } catch { /* optional */ }
  return `${pay}/checkout#${new URLSearchParams({ cart: draft }).toString()}`;
}

/** True once per handoff: the cart went to Tamas Pay within the last day. */
export function consumeCheckoutHandoffMark(now = Date.now()): boolean {
  try {
    const at = Number(localStorage.getItem(HANDOFF_MARK_KEY));
    localStorage.removeItem(HANDOFF_MARK_KEY);
    return Number.isFinite(at) && at > 0 && now - at <= HANDOFF_MARK_MAX_AGE_MS;
  } catch {
    return false;
  }
}
