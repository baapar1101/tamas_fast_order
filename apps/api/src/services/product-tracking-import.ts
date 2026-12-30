import { eq, sql } from 'drizzle-orm';
import { PRODUCT_IMPORT_TRACKING_SITES, normalizeHeader } from '@tamas/shared';
import type { Db } from '../db/client.js';
import { products, productTrackingLinks, type trackingSites } from '../db/schema.js';
import { badRequest } from '../lib/errors.js';
import { typedLink } from './tracking/product-links.js';
import { clearDecisions } from './tracking/review.js';

type TrackingSite = Pick<typeof trackingSites.$inferSelect, 'id' | 'name' | 'baseUrl' | 'isActive'>;
type TrackingLink = { siteId: number; url: string };

export function resolveImportedTrackingLinks(values: Record<string, unknown>, sites: TrackingSite[]): TrackingLink[] {
  return PRODUCT_IMPORT_TRACKING_SITES.flatMap(({ key, name, aliases, host }) => {
    const value = values[key];
    if (value === undefined) return [];

    const site = sites.find((item) => normalizeHeader(item.name) === normalizeHeader(name))
      ?? sites.find((item) => aliases.some((alias) => normalizeHeader(item.name) === normalizeHeader(alias)));
    if (!site?.isActive) throw badRequest(`سایت «${name}» در بخش سایت‌های رهگیری فعال نیست.`);

    const url = typeof value === 'string' ? URL.parse(value) : null;
    const siteHost = (site.baseUrl ? URL.parse(site.baseUrl)?.hostname : host)?.replace(/^www\./, '');
    if (!url || !['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.href.length > 1000) {
      throw badRequest(`ستون «لینک رهگیری ${name}»: آدرس کامل و معتبر صفحهٔ کالا را وارد کنید.`);
    }
    if (!siteHost || (url.hostname !== siteHost && !url.hostname.endsWith(`.${siteHost}`))) {
      throw badRequest(`ستون «لینک رهگیری ${name}»: آدرس باید متعلق به همین سایت باشد.`);
    }
    return [{ siteId: site.id, url: url.href }];
  });
}

/** Merge populated cells after updating the product row within the same transaction. */
export async function saveImportedTrackingLinks(
  tx: Pick<Db, 'select' | 'insert' | 'update' | 'delete'>,
  product: { id: number; targetSiteUrl: string | null },
  links: TrackingLink[],
): Promise<void> {
  const current = await tx.select({ siteId: productTrackingLinks.siteId, url: productTrackingLinks.url })
    .from(productTrackingLinks).where(eq(productTrackingLinks.productDbId, product.id));
  if (new Set([...current, ...links].map((link) => link.siteId)).size > 3) {
    throw badRequest('برای هر محصول حداکثر سه سایت قابل رهگیری است. ابتدا لینک اضافی را در ویرایش محصول بردارید.');
  }

  const existingPrimary = current.find((link) => link.url === product.targetSiteUrl);
  const replacement = links.find((link) => link.siteId === existingPrimary?.siteId);
  const primary = replacement?.url ?? (product.targetSiteUrl || links[0]?.url);
  if (primary && primary !== product.targetSiteUrl) {
    await tx.update(products).set({ targetSiteUrl: primary }).where(eq(products.id, product.id));
  }

  for (const link of links) {
    // A newly typed address is the latest word on this site.
    if (current.find(({ siteId }) => siteId === link.siteId)?.url !== link.url) await clearDecisions(tx, product.id, link.siteId);
  }
  await tx.insert(productTrackingLinks).values(links.map((link) => ({ ...link, productDbId: product.id })))
    .onConflictDoUpdate({
      target: [productTrackingLinks.productDbId, productTrackingLinks.siteId],
      set: {
        ...typedLink,
        url: sql`excluded.url`,
        updatedAt: new Date(),
      },
      setWhere: sql`${productTrackingLinks.url} is distinct from excluded.url`,
    });
}
