import type { FastifyPluginAsync } from 'fastify';
import { desc, eq } from 'drizzle-orm';
import { z } from 'zod';
import { catalogQuerySchema, festivalSlides } from '@tamas/shared';
import { db } from '../db/client.js';
import { slides } from '../db/schema.js';
import { forbidden, notFound } from '../lib/errors.js';
import { canViewPrices, flashSaleWithoutPrices, groupWithoutPrices, setViewerCaching, withoutPrices } from '../lib/price-visibility.js';
import { findProductByPublicId, listBrands, listCategories, listColors, queryProducts } from '../services/catalog.js';
import { getPaymentTermsConfig } from '../services/payment-terms.js';
import { getPublicSettings } from '../services/settings.js';
import { flashSaleShowcase } from '../services/flash-sale.js';
import { getFestivalState } from '../services/festival.js';
import { loyaltyPricerFor } from '../services/loyalty/index.js';
import { pointsCampaignShowcase, releasePointsCampaignWaiters, waitForPointsCampaignChange } from '../services/points-campaign.js';
import { priceList, priceListSummaries } from '../services/price-lists.js';
import { priceListImagePageCount, priceListThemeAt, renderPriceListImages } from '../services/price-list-image.js';
import { paySiteUrl, shopSiteUrl } from '../lib/sites.js';

const liveQuerySchema = z.object({ rev: z.string().regex(/^[0-9a-f]{0,64}$/).default('') });

const GOLDEN_CAMPAIGN_IMAGE_URL = '/assets/slides/golden-days-2026-10.webp';
// Midnight at the start of 21 Mehr 1405 in Tehran.
const GOLDEN_CAMPAIGN_END_AT = Date.parse('2026-10-12T20:30:00.000Z');

/**
 * Guests' catalogue answers are the same for everyone (no prices), so a CDN
 * may hold them briefly; a signed-in viewer's answer is never shared.
 */
const GUEST_CATALOG_CACHE = 'public, max-age=15, s-maxage=60, stale-while-revalidate=120';

export interface CatalogRouteDeps {
  queryProducts: typeof queryProducts;
  findProductByPublicId: typeof findProductByPublicId;
  flashSaleShowcase: typeof flashSaleShowcase;
  /** The viewer's customer-club prices, applied to copies of the shared answers. */
  loyaltyPricerFor: typeof loyaltyPricerFor;
}

const defaultDeps: CatalogRouteDeps = { queryProducts, findProductByPublicId, flashSaleShowcase, loyaltyPricerFor };

/**
 * Everything a shopper's first paint needs. Guest responses carry a short
 * `s-maxage` so a CDN or reverse proxy in front of the API can absorb the
 * traffic spike of a promotion.
 */
export function createCatalogRoutes(overrides: Partial<CatalogRouteDeps> = {}): FastifyPluginAsync {
  const deps = { ...defaultDeps, ...overrides };
  return async (app) => {
    app.addHook('preClose', async () => releasePointsCampaignWaiters());

    /**
     * Prices only for approved partners (the services return them for every
     * caller and cache them; masking happens here, on copies). Price sorting
     * still works for guests: it orders the page but reveals no amount.
     */
    app.get('/catalog/products', async (req, reply) => {
      const q = catalogQuerySchema.parse(req.query);
      const result = await deps.queryProducts(q);
      setViewerCaching(req, reply, GUEST_CATALOG_CACHE);
      if (!canViewPrices(req)) return { ok: true, ...result, groups: result.groups.map(groupWithoutPrices) };
      const club = await deps.loyaltyPricerFor(req.currentUser?.id);
      const groups = club ? result.groups.map(club.group) : result.groups;
      return { ok: true, ...result, groups };
    });

    app.get('/catalog/products/:productId', async (req, reply) => {
      const { productId } = req.params as { productId: string };
      const result = await deps.findProductByPublicId(productId);
      if (!result) throw notFound('این محصول پیدا نشد.');
      setViewerCaching(req, reply, GUEST_CATALOG_CACHE);
      const showPrices = canViewPrices(req);
      const club = showPrices ? await deps.loyaltyPricerFor(req.currentUser?.id) : null;
      const shown = (product: typeof result.product) => showPrices ? club?.product(product) ?? product : withoutPrices(product);
      const response: { ok: true } & NonNullable<Awaited<ReturnType<typeof findProductByPublicId>>> = {
        ok: true,
        ...result,
        product: shown(result.product),
        variants: result.variants.map(shown),
      };
      return response;
    });

    /** Public price lists built from current site prices; prices only for approved partners. */
    app.get('/catalog/price-lists', async (_req, reply) => {
      reply.header('cache-control', 'public, max-age=30, s-maxage=60');
      return { ok: true, lists: await priceListSummaries() };
    });

    app.get('/catalog/price-lists/:id', async (req, reply) => {
      const { id } = req.params as { id: string };
      const showPrices = Boolean(req.currentUser?.isActive);
      // Never shared caches: the same address answers with or without prices depending on who asks.
      reply.header('cache-control', 'private, no-store');
      reply.header('vary', 'cookie, authorization');
      const list = await priceList(id, { showPrices });
      if (!list) throw notFound('این لیست قیمت پیدا نشد.');
      return { ok: true, list };
    });

    /**
     * The list as the designer's image (day theme until 16:00, night after), for
     * approved partners only: the image shows prices. First the page count, then
     * each page.
     */
    app.get('/catalog/price-lists/:id/images', async (req, reply) => {
      if (!req.currentUser?.isActive) throw forbidden('تصویر لیست قیمت فقط برای همکاران تأییدشده است.');
      const { id } = req.params as { id: string };
      const list = await priceList(id, { showPrices: true });
      if (!list) throw notFound('این لیست قیمت پیدا نشد.');
      reply.header('cache-control', 'private, no-store');
      return { ok: true, pages: priceListImagePageCount(list), theme: priceListThemeAt() };
    });

    app.get('/catalog/price-lists/:id/image', {
      config: { rateLimit: { max: 40, timeWindow: '10 minutes' } },
    }, async (req, reply) => {
      if (!req.currentUser?.isActive) throw forbidden('تصویر لیست قیمت فقط برای همکاران تأییدشده است.');
      const { id } = req.params as { id: string };
      const { page } = z.object({ page: z.coerce.number().int().min(1).max(50).default(1) }).parse(req.query);
      const list = await priceList(id, { showPrices: true });
      if (!list) throw notFound('این لیست قیمت پیدا نشد.');
      const image = (await renderPriceListImages(list))[page - 1];
      if (!image) throw notFound('در این لیست کالای موجودی با قیمت نیست.');
      reply.header('cache-control', 'private, no-store');
      reply.header('content-disposition', `inline; filename="${image.fileName}"`);
      return reply.type(image.mimeType).send(image.buffer);
    });

    /** The points campaign with its live leaderboard, plus the signed-in customer's own standing. */
    app.get('/catalog/points-campaign', async (req, reply) => {
      reply.header('cache-control', 'private, no-store');
      return { ok: true, campaign: await pointsCampaignShowcase(req.currentUser?.id ?? null) };
    });

    /**
     * Live leaderboard as a long poll: send the last revision seen (empty at
     * first); the answer comes as soon as the standings change, or after about
     * 25 s with the same revision. Unlike a stream, it passes through the CDN.
     */
    app.get('/catalog/points-campaign/live', async (req, reply) => {
      const { rev } = liveQuerySchema.parse(req.query);
      const closed = new AbortController();
      reply.raw.once('close', () => closed.abort());
      const next = await waitForPointsCampaignChange(rev, closed.signal);
      reply.header('cache-control', 'no-store');
      if (next === null) return reply.code(503).send({ ok: false });
      return { ok: true, rev: next };
    });

    app.get('/catalog/flash-sale', async (req, reply) => {
      reply.header('cache-control', 'no-store');
      const sale = await deps.flashSaleShowcase();
      if (!sale) return { ok: true, sale };
      if (!canViewPrices(req)) return { ok: true, sale: flashSaleWithoutPrices(sale) };
      return { ok: true, sale: (await deps.loyaltyPricerFor(req.currentUser?.id))?.flashSale(sale) ?? sale };
    });

    app.get('/catalog/categories', async (_req, reply) => {
      reply.header('cache-control', 'public, max-age=60, s-maxage=300');
      return { ok: true, categories: await listCategories() };
    });

    app.get('/catalog/brands', async (_req, reply) => {
      reply.header('cache-control', 'public, max-age=60, s-maxage=300');
      return { ok: true, brands: await listBrands() };
    });

    app.get('/catalog/colors', async (_req, reply) => {
      reply.header('cache-control', 'public, max-age=300, s-maxage=900');
      return { ok: true, colors: await listColors() };
    });

    /** One round trip for the whole first render: taxonomy + settings together. */
    app.get('/catalog/bootstrap', async (_req, reply) => {
      const [categories, brands, colors, settings, festival, activeSlides, paymentTerms] = await Promise.all([
        listCategories(),
        listBrands(),
        listColors(),
        getPublicSettings(),
        getFestivalState(),
        db.select({
          id: slides.id,
          title: slides.title,
          imageUrl: slides.imageUrl,
          mobileImageUrl: slides.mobileImageUrl,
          linkUrl: slides.linkUrl,
        }).from(slides).where(eq(slides.isActive, true)).orderBy(desc(slides.sortOrder), desc(slides.id)),
        getPaymentTermsConfig(),
      ]);
      // Store configuration changes must not leave an old public projection in caches.
      reply.header('cache-control', 'no-store');
      const campaignSlides = Date.now() >= GOLDEN_CAMPAIGN_END_AT
        ? activeSlides.filter((slide) => slide.imageUrl !== GOLDEN_CAMPAIGN_IMAGE_URL)
        : activeSlides;
      // Festival banners show only while the festival runs (and may hide the rest).
      const visibleSlides = festivalSlides(campaignSlides, festival);
      // Tamas Pay is linked only once PAY_SITE_URL is set; the shop reads this at runtime.
      const sites = { shop: shopSiteUrl(), pay: paySiteUrl() };
      const festivalOffer = paymentTerms.enabled && paymentTerms.accessory.enabled && paymentTerms.activeAccessoryFestival === 'not-16'
        ? { slideIds: festival.activeSlideIds } : null;
      return { ok: true, categories, brands, colors, settings, slides: visibleSlides, sites, festivalOffer };
    });
  };
}

export default createCatalogRoutes();
