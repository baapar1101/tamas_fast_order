import { z } from 'zod';
import { sameSupplierColor, sameSupplierPhone } from './supplier-matching.js';
import type { TargetSiteSnapshot, TrackedPhone } from './target-tracking.js';

export const HAMRAH_PRODUCTS_API = 'https://core-api.hamrahtel.com/graphql/';
export const HAMRAH_PRODUCT_QUERY = `query TamasTracking($slug: String!) {
  product(slug: $slug) {
    name slug isAvailable isAvailableForPurchase
    variants {
      name quantityAvailable
      attributes { attribute { slug } values { name } }
      pricing { price { gross { amount currency } } }
    }
  }
}`;

const responseSchema = z.object({
  errors: z.array(z.unknown()).optional(),
  data: z.object({
    product: z.object({
      name: z.string(),
      slug: z.string(),
      isAvailable: z.boolean(),
      isAvailableForPurchase: z.boolean(),
      variants: z.array(z.object({
        name: z.string(),
        quantityAvailable: z.number().int().nonnegative(),
        attributes: z.array(z.object({
          attribute: z.object({ slug: z.string() }),
          values: z.array(z.object({ name: z.string() })),
        })),
        pricing: z.object({
          price: z.object({
            gross: z.object({ amount: z.number().nonnegative(), currency: z.string() }),
          }).nullish(),
        }).nullish(),
      })),
    }).nullable(),
  }),
});

export function hamrahProductSlug(url: URL): string | null {
  if (!['https://hamrahtel.com', 'https://www.hamrahtel.com'].includes(url.origin) || url.username || url.password) return null;
  return /^\/products\/([a-z0-9][a-z0-9-]*)\/?$/i.exec(url.pathname)?.[1] ?? null;
}

export function verifiedHamrahSnapshot(raw: unknown, slug: string, phone: TrackedPhone): TargetSiteSnapshot | null {
  const parsed = responseSchema.safeParse(raw);
  if (!parsed.success || parsed.data.errors?.length) return null;
  const { product } = parsed.data.data;
  if (!product || product.slug !== slug || !sameSupplierPhone(product.name, phone.title)) return null;

  const matching = product.variants.filter((variant) => {
    const colors = variant.attributes.filter(({ attribute }) => attribute.slug === 'color')
      .flatMap(({ values }) => values.map(({ name }) => name.trim()).filter(Boolean));
    return (colors.length ? colors : [variant.name]).some((color) => sameSupplierColor(color, phone));
  });
  if (!matching.length) return null;

  const stocked = product.isAvailable && product.isAvailableForPurchase
    ? matching.filter((variant) => variant.quantityAvailable > 0)
    : [];
  if (!stocked.length) return { inStock: false, quantity: 0, statusText: 'ناموجود', price: null, error: null };

  const offers = stocked.flatMap((variant) => {
    const money = variant.pricing?.price?.gross;
    if (!money || (money.currency !== 'IRT' && money.currency !== 'IRR')) return [];
    const price = Math.round(money.currency === 'IRR' ? money.amount / 10 : money.amount);
    return Number.isSafeInteger(price) && price > 0 ? [{ price, quantity: variant.quantityAvailable }] : [];
  });
  offers.sort((a, b) => a.price - b.price || b.quantity - a.quantity);
  const best = offers[0];
  if (!best) return null;

  return { ...best, inStock: true, statusText: 'موجود', priceUnit: 'toman', error: null };
}
