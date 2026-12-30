import { and, asc, desc, eq, ilike, inArray, isNull, or, sql } from 'drizzle-orm';
import type { TrackingComparisonRowDTO, TrackingGap, TrackingOverviewDTO, TrackingReviewDTO, TrackingSiteDTO, TrackingSiteItemDTO } from '@tamas/shared';
import { db, type Db } from '../../db/client.js';
import {
  brands, productTrackingLinks, products, trackingMatchDecisions, trackingMatchSuggestions,
  trackingPricePoints, trackingSiteItems, trackingSites,
} from '../../db/schema.js';
import { badRequest, notFound } from '../../lib/errors.js';
import { mobileSupplierSellPrice, normaliseText } from '../supplier-pricing.js';
import { trackingAiState } from './ai-match.js';
import type { MatchSource } from './plan-link.js';
import { catalogReaderFor } from './site-catalog.js';
import { matchSite, relinkSite, trackedPhones } from './sync.js';

const colorText = (labels: string[] | null) => (labels ?? []).join(' / ');

export async function listTrackingSites(): Promise<TrackingSiteDTO[]> {
  const rows = await db
    .select({ site: trackingSites, linkCount: sql<number>`count(${productTrackingLinks.id})::int` })
    .from(trackingSites)
    .leftJoin(productTrackingLinks, eq(productTrackingLinks.siteId, trackingSites.id))
    .groupBy(trackingSites.id)
    .orderBy(asc(trackingSites.name));
  return rows.map(({ site, linkCount }) => ({
    id: site.id, name: site.name, baseUrl: site.baseUrl, priceUnit: site.priceUnit === 'rial' ? 'rial' : 'toman',
    isActive: site.isActive, linkCount, automatic: catalogReaderFor(site) !== null,
    lastAttemptAt: site.lastAttemptAt?.toISOString() ?? null,
    lastSuccessAt: site.lastSuccessAt?.toISOString() ?? null,
    lastError: site.lastError,
    createdAt: site.createdAt.toISOString(), updatedAt: site.updatedAt.toISOString(),
  }));
}

/** Everything the tracking page shows: our phones next to each site's price, and what still needs a person. */
export async function trackingOverview(): Promise<TrackingOverviewDTO> {
  const sites = await listTrackingSites();
  const readable = sites.filter((site) => site.isActive && site.automatic);
  const phoneIds = (await trackedPhones()).map(({ id }) => id);
  const [phones, links, suggestions, ai, matches] = await Promise.all([
    phoneIds.length ? db.select({ product: products, brand: sql<string | null>`coalesce(${brands.faName}, ${brands.name})` }).from(products)
      .leftJoin(brands, eq(brands.id, products.brandId))
      .where(inArray(products.id, phoneIds)).orderBy(asc(products.title), asc(products.id)) : [],
    db.select({ link: productTrackingLinks, title: trackingSiteItems.title, colors: trackingSiteItems.colorLabels }).from(productTrackingLinks)
      .innerJoin(trackingSites, and(eq(trackingSites.id, productTrackingLinks.siteId), eq(trackingSites.isActive, true)))
      .leftJoin(trackingSiteItems, eq(trackingSiteItems.id, productTrackingLinks.itemId)),
    db.select({ suggestion: trackingMatchSuggestions, item: trackingSiteItems }).from(trackingMatchSuggestions)
      .innerJoin(trackingSiteItems, eq(trackingSiteItems.id, trackingMatchSuggestions.itemId))
      .orderBy(desc(sql`coalesce(${trackingMatchSuggestions.aiConfidence}, 0)`), desc(trackingMatchSuggestions.confidence), asc(trackingMatchSuggestions.id)),
    trackingAiState(),
    Promise.all(readable.map(async (site) => [site.id, site.lastSuccessAt ? await matchSite(site.id, new Date(site.lastSuccessAt)) : null] as const)),
  ]);
  const matchBySite = new Map(matches);
  const linksByProduct = new Map<number, typeof links>();
  for (const row of links) linksByProduct.set(row.link.productDbId, [...(linksByProduct.get(row.link.productDbId) ?? []), row]);
  const underReview = new Set(suggestions.map(({ suggestion }) => `${suggestion.productDbId}:${suggestion.siteId}`));

  const rows = phones.map(({ product, brand }): TrackingComparisonRowDTO => {
    const own = linksByProduct.get(product.id) ?? [];
    return {
      id: product.id, productId: product.productId, title: product.title, color: product.color, colorEn: product.colorEn,
      brand, active: product.status === 'active', price: product.price, tehranStock: product.tehranStock,
      offers: own.map(({ link, title, colors }) => ({
        linkId: link.id, siteId: link.siteId, itemId: link.itemId, url: link.url,
        siteTitle: title, siteColor: colors ? colorText(colors) : null,
        price: link.lastPrice, sellPrice: link.lastPrice ? mobileSupplierSellPrice(link.lastPrice) : null,
        inStock: link.inStock, quantity: link.quantity, checkedAt: link.checkedAt?.toISOString() ?? null, error: link.lastError,
        source: link.matchSource as MatchSource, confidence: link.matchConfidence, reason: link.matchReason, drivesPrice: link.drivesPrice,
      })),
      gaps: readable.flatMap((site) => {
        const link = own.find((row) => row.link.siteId === site.id)?.link;
        if (link?.itemId) return [];
        const outcome = matchBySite.get(site.id)?.outcomes.get(product.id);
        const gap: TrackingGap = underReview.has(`${product.id}:${site.id}`) ? 'review' : outcome?.gap ?? 'not_read';
        return [{ siteId: site.id, gap }];
      }),
    };
  });

  const byId = new Map(phones.map(({ product }) => [product.id, product]));
  const siteNames = new Map(sites.map((site) => [site.id, site.name]));
  const reviews = new Map<string, TrackingReviewDTO>();
  for (const { suggestion, item } of suggestions) {
    const product = byId.get(suggestion.productDbId);
    if (!product) continue;
    const key = `${product.id}:${suggestion.siteId}`;
    const entry = reviews.get(key) ?? {
      id: product.id, productId: product.productId, title: product.title, color: product.color, colorEn: product.colorEn, price: product.price,
      siteId: suggestion.siteId, siteName: siteNames.get(suggestion.siteId) ?? '', candidates: [],
    };
    entry.candidates.push({
      itemId: item.id, siteTitle: item.title, siteColor: colorText(item.colorLabels), url: item.url, price: item.price, inStock: item.inStock,
      confidence: suggestion.confidence, reason: suggestion.reason, aiConfidence: suggestion.aiConfidence, aiReason: suggestion.aiReason,
    });
    reviews.set(key, entry);
  }
  return { sites, rows, reviews: [...reviews.values()], ai };
}

/** Site items a person can pick by hand; every word of the search must appear in the title or colour. */
export async function searchSiteItems(siteId: number, query: string): Promise<TrackingSiteItemDTO[]> {
  const words = normaliseText(query).split(' ').filter(Boolean).slice(0, 8);
  const rows = await db.select().from(trackingSiteItems)
    .where(and(eq(trackingSiteItems.siteId, siteId), isNull(trackingSiteItems.missingSince),
      ...words.map((word) => {
        const pattern = `%${word.replace(/[\\%_]/g, '\\$&')}%`;
        return or(ilike(trackingSiteItems.title, pattern), sql`${trackingSiteItems.colorLabels}::text ilike ${pattern}`);
      })))
    .orderBy(asc(trackingSiteItems.title), asc(trackingSiteItems.id)).limit(40);
  return rows.map((item) => ({ itemId: item.id, siteTitle: item.title, siteColor: colorText(item.colorLabels), url: item.url, price: item.price, inStock: item.inStock }));
}

/**
 * Records a person's answer and rebuilds that site's links. «confirmed» ties
 * the phone to this item for good, «rejected» never offers it again, and
 * «cleared» hands the pair back to the rules.
 */
export async function decideMatch(productDbId: number, itemId: number, decision: 'confirmed' | 'rejected' | 'cleared', actorId: number) {
  const [item] = await db.select().from(trackingSiteItems).where(eq(trackingSiteItems.id, itemId)).limit(1);
  if (!item) throw notFound('این کالا در کاتالوگ سایت پیدا نشد.');
  const phone = (await trackedPhones()).find(({ id }) => id === productDbId);
  if (!phone) throw badRequest('تطبیق خودکار فقط برای گوشی‌هاست.');
  await db.transaction(async (tx) => {
    const pair = and(eq(trackingMatchDecisions.productDbId, productDbId), eq(trackingMatchDecisions.itemId, itemId));
    if (decision !== 'rejected') {
      // One confirmed item per site: the newest answer replaces the older one.
      await clearDecisions(tx, productDbId, item.siteId, 'confirmed');
    }
    await tx.delete(trackingMatchDecisions).where(pair);
    if (decision !== 'cleared') await tx.insert(trackingMatchDecisions).values({ productDbId, itemId, decision, decidedBy: actorId });
    // The answer replaces what the link was; the rules or the decision fill it again below.
    await tx.update(productTrackingLinks).set({ matchSource: 'auto' }).where(and(
      eq(productTrackingLinks.productDbId, productDbId), eq(productTrackingLinks.siteId, item.siteId), eq(productTrackingLinks.matchSource, 'confirmed')));
  });
  await relinkSite(item.siteId);
  return { siteId: item.siteId };
}

export async function clearDecisions(tx: Pick<Db, 'delete' | 'select'>, productDbId: number, siteId: number, decision?: 'confirmed' | 'rejected') {
  await tx.delete(trackingMatchDecisions).where(and(eq(trackingMatchDecisions.productDbId, productDbId),
    decision ? eq(trackingMatchDecisions.decision, decision) : undefined,
    inArray(trackingMatchDecisions.itemId, tx.select({ id: trackingSiteItems.id }).from(trackingSiteItems).where(eq(trackingSiteItems.siteId, siteId)))));
}

/** Lets links set our price and Tehran stock, or makes them watch-only. Returns the products concerned. */
export async function setDrivesPrice(linkIds: number[], drivesPrice: boolean): Promise<number[]> {
  const rows = await db.update(productTrackingLinks).set({ drivesPrice, updatedAt: new Date() })
    .where(and(inArray(productTrackingLinks.id, linkIds), drivesPrice ? sql`${productTrackingLinks.itemId} is not null` : undefined))
    .returning({ id: productTrackingLinks.productDbId });
  if (!rows.length) throw badRequest(drivesPrice ? 'فقط لینک‌هایی که مدل و رنگشان تأیید شده می‌توانند قیمت را تعیین کنند.' : 'لینکی پیدا نشد.');
  return [...new Set(rows.map(({ id }) => id))];
}

export async function priceHistory(itemId: number) {
  const rows = await db.select().from(trackingPricePoints).where(eq(trackingPricePoints.itemId, itemId))
    .orderBy(desc(trackingPricePoints.observedAt), desc(trackingPricePoints.id)).limit(200);
  return rows.map(({ price, inStock, observedAt }) => ({ price, inStock, observedAt: observedAt.toISOString() }));
}
