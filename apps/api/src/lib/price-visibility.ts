import type { FastifyReply, FastifyRequest } from 'fastify';
import type { FlashSaleShowcase, ProductDTO, ProductGroupDTO } from '@tamas/shared';
import { forbidden, unauthorized } from './errors.js';

/**
 * Wholesale prices are for approved partners only: guests and accounts still
 * waiting for approval get the catalogue without them. The storefront only
 * blurs prices, so the API must not send them at all (crawlers and DevTools
 * read the JSON, not the blur).
 */
export function canViewPrices(req: Pick<FastifyRequest, 'currentUser'>): boolean {
  return Boolean(req.currentUser?.isActive);
}

/**
 * For answers computed from prices (cart quotes): a quote of one item is its
 * price, so only approved partners may ask. Checkout is theirs alone anyway.
 */
export function assertCanViewPrices(req: Pick<FastifyRequest, 'currentUser'>): void {
  if (!req.currentUser) throw unauthorized('برای مشاهدهٔ قیمت‌ها وارد حساب همکاری شوید.');
  if (!req.currentUser.isActive) throw forbidden('قیمت‌ها پس از تأیید حساب همکاری نمایش داده می‌شوند.');
}

/**
 * A copy without the price fields. `priced` stays, so the page can tell a
 * withheld price from a product that has no price. Never mutates: the input
 * may be a shared entry of the catalogue cache.
 */
export function withoutPrices(product: ProductDTO): ProductDTO {
  const { costPrice: _cost, inventoryValue: _value, ...rest } = product;
  return { ...rest, price: 0, oldPrice: null, discount: 0 };
}

export function groupWithoutPrices(group: ProductGroupDTO): ProductGroupDTO {
  return { ...group, minPrice: 0, variants: group.variants.map(withoutPrices) };
}

/**
 * The daily sale without prices. The percentage stays: it is the sale's
 * headline and gives away no amount.
 */
export function flashSaleWithoutPrices(sale: FlashSaleShowcase): FlashSaleShowcase {
  return {
    ...sale,
    items: sale.items.map((item) => ({ ...item, product: withoutPrices(item.product), regularPrice: 0, salePrice: 0 })),
  };
}

/**
 * Query parameter the storefront adds to catalogue requests while someone is
 * signed in. It keeps a signed-in viewer off the guests' cached URL even if a
 * CDN ignores `Vary`; the server only reads it to refuse shared caching.
 */
export const VIEWER_QUERY_PARAM = 'viewer';

/** The request may be answered for one person: a session, a bearer token or the storefront's marker. */
export function isPersonalRequest(req: FastifyRequest): boolean {
  if (req.currentUser) return true;
  if (req.headers.authorization) return true;
  if (/(?:^|;\s*)tamas_session=/.test(req.headers.cookie ?? '')) return true;
  const query = req.query as Record<string, unknown> | undefined;
  return Boolean(query && VIEWER_QUERY_PARAM in query);
}

/**
 * Caching for an address whose answer depends on who asks. Guests share one
 * answer (no prices), so it may sit in the CDN; anything that may carry a
 * person's prices is never stored by a shared cache.
 */
export function setViewerCaching(req: FastifyRequest, reply: FastifyReply, guestPolicy: string): void {
  reply.header('vary', 'Cookie, Authorization');
  reply.header('cache-control', isPersonalRequest(req) ? 'private, no-store' : guestPolicy);
}
