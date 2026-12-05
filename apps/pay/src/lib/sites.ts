import { useBootstrap } from '@web/storefront/hooks';

export interface PaySites {
  /** The shop (PUBLIC_SITE_URL), where shoppers sign in and come back to. */
  shop: string;
  /** Tamas Pay's own public address, when the API knows it. */
  pay: string | null;
  ready: boolean;
}

/**
 * Used only until the API answers: pay.example.com → example.com, and the
 * local dev server (5174) → the shop's (5173). Never a production guess locally.
 */
function fallbackShop(): string {
  const { protocol, hostname } = window.location;
  if (hostname === 'localhost' || hostname === '127.0.0.1') return `${protocol}//${hostname}:5173`;
  if (hostname.startsWith('pay.')) return `${protocol}//${hostname.slice(4)}`;
  return 'https://tamasmarket.com';
}

/** Both addresses come from the API at runtime, so a new domain needs no rebuild. */
export function useSites(): PaySites {
  const bootstrap = useBootstrap();
  const sites = bootstrap.data?.sites;
  return {
    shop: (sites?.shop ?? fallbackShop()).replace(/\/+$/, ''),
    pay: sites?.pay ?? null,
    ready: !bootstrap.isLoading,
  };
}

export function shopLink(shop: string, path: string): string {
  return `${shop}${path.startsWith('/') ? path : `/${path}`}`;
}
