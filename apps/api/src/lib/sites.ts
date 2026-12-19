/**
 * The customer-facing sites served by this API: the shop (PUBLIC_SITE_URL) and
 * Tamas Pay (PAY_SITE_URL, optional). Both proxy /api to this server, so each
 * one is "same origin" for its own pages.
 */
import { corsOrigins, env, isProd } from '../env.js';

export { safeSitePath } from '@tamas/shared';

function trimUrl(value: string): string | null {
  const trimmed = value.trim().replace(/\/+$/, '');
  return trimmed || null;
}

function originOf(value: string | null): string | null {
  if (!value) return null;
  try {
    return new URL(value).origin;
  } catch {
    return null;
  }
}

export function shopSiteUrl(): string {
  return trimUrl(env.PUBLIC_SITE_URL) ?? 'https://tamasmarket.com';
}

/** Null while Tamas Pay has no domain yet: the shop then keeps its own pages. */
export function paySiteUrl(): string | null {
  return trimUrl(env.PAY_SITE_URL);
}

export interface TrustedOriginConfig {
  publicSiteUrl: string;
  paySiteUrl: string | null;
  corsOrigins: readonly string[];
  isProd: boolean;
}

/**
 * Origins whose pages may send cookie-authenticated writes. Outside production
 * the dev servers listed in CORS_ORIGINS count too.
 */
export function isTrustedBrowserOrigin(origin: string | undefined, config: TrustedOriginConfig): boolean {
  if (typeof origin !== 'string' || !origin) return false;
  const trusted = [originOf(config.publicSiteUrl), originOf(config.paySiteUrl)];
  if (trusted.includes(origin)) return true;
  return !config.isProd && config.corsOrigins.includes(origin);
}

export function currentTrustedOriginConfig(): TrustedOriginConfig {
  return { publicSiteUrl: env.PUBLIC_SITE_URL, paySiteUrl: paySiteUrl(), corsOrigins, isProd };
}

/**
 * Where the bank's callback sends the customer afterwards. With Tamas Pay
 * configured that is its result or wallet page; otherwise the shop's own
 * relative paths, exactly as before.
 */
export function paymentReturnUrl(
  kind: 'order' | 'wallet' | 'reservation',
  query: Record<string, string | number | null | undefined>,
  payBase: string | null = paySiteUrl(),
): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) params.set(key, value == null ? '' : String(value));
  const search = params.toString();
  // The reservation basket lives in the shop's account area, never on Tamas Pay.
  if (kind === 'reservation') return search ? `/account/reservations?${search}` : '/account/reservations';
  const path = payBase
    ? `${payBase}${kind === 'wallet' ? '/wallet' : '/result'}`
    : kind === 'wallet' ? '/wallet' : '/payment/result';
  return search ? `${path}?${search}` : path;
}
