import { eq } from 'drizzle-orm';
import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import { idSchema, patchSchema, trackingSiteWriteSchema } from '@tamas/shared';
import { db } from '../../db/client.js';
import { trackingSites } from '../../db/schema.js';
import { badRequest, conflict, notFound } from '../../lib/errors.js';
import { logAction } from '../../services/audit.js';
import { invalidateCatalog } from '../../services/catalog.js';
import { applyMobileSupplierPrices } from '../../services/mobile-supplier-prices.js';
import { syncAllTrackedProducts, syncTrackedProduct } from '../../services/product-tracking-sync.js';
import { setSettings } from '../../services/settings.js';
import { TRACKING_AI_SETTING } from '../../services/tracking/ai-match.js';
import { decideMatch, listTrackingSites, priceHistory, searchSiteItems, setDrivesPrice, trackingOverview } from '../../services/tracking/review.js';

const decisionSchema = z.object({
  productDbId: idSchema,
  itemId: idSchema,
  decision: z.enum(['confirmed', 'rejected', 'cleared']),
});
const drivesPriceSchema = z.object({ linkIds: z.array(idSchema).min(1).max(1000), drivesPrice: z.boolean() });
const itemSearchSchema = z.object({ siteId: z.coerce.number().int().positive(), q: z.string().trim().max(120).default('') });

const routes: FastifyPluginAsync = async (app) => {
  app.addHook('preHandler', app.requirePermission('manage_products'));

  app.get('/admin/tracking-sites', async () => ({ ok: true, items: await listTrackingSites() }));

  app.get('/admin/tracking/overview', async () => ({ ok: true, ...await trackingOverview() }));

  app.get('/admin/tracking/items', async (req) => {
    const { siteId, q } = itemSearchSchema.parse(req.query);
    return { ok: true, items: await searchSiteItems(siteId, q) };
  });

  app.get('/admin/tracking/items/:id/history', async (req) => {
    const id = idSchema.parse((req.params as { id: string }).id);
    return { ok: true, points: await priceHistory(id) };
  });

  app.post('/admin/tracking/decisions', async (req) => {
    const body = decisionSchema.parse(req.body);
    await decideMatch(body.productDbId, body.itemId, body.decision, req.currentUser!.id);
    await logAction(req.currentUser!.id, 'tracking_match', 'product_tracking', String(body.productDbId), { itemId: body.itemId, decision: body.decision });
    return { ok: true, message: { confirmed: 'تطبیق تأیید شد.', rejected: 'این گزینه رد شد و دیگر پیشنهاد نمی‌شود.', cleared: 'تصمیم قبلی برداشته شد.' }[body.decision] };
  });

  /** Prices and Tehran stock follow at once, so the admin sees the effect of the switch. */
  app.post('/admin/tracking/drives-price', async (req) => {
    const { linkIds, drivesPrice } = drivesPriceSchema.parse(req.body);
    const ids = await setDrivesPrice(linkIds, drivesPrice);
    await logAction(req.currentUser!.id, 'tracking_drives_price', 'product_tracking', null, { linkIds, drivesPrice });
    if (!drivesPrice) return { ok: true, changed: 0, skipped: 0, message: 'قیمت و موجودی این کالاها دیگر از این لینک‌ها گرفته نمی‌شود.' };
    const { changed, skipped } = await applyMobileSupplierPrices({ ids, actorId: req.currentUser!.id });
    return {
      ok: true, changed: changed.length, skipped: skipped.length,
      message: `قیمت ${changed.length.toLocaleString('fa-IR')} کالا به‌روز شد.${skipped.length ? ` قیمت ${skipped.length.toLocaleString('fa-IR')} کالا به‌خاطر اختلاف غیرعادی تغییر نکرد.` : ''}`,
    };
  });

  app.patch('/admin/tracking/ai', async (req) => {
    const { enabled } = z.object({ enabled: z.boolean() }).parse(req.body);
    await setSettings({ [TRACKING_AI_SETTING]: String(enabled) });
    await logAction(req.currentUser!.id, 'update', 'tracking_ai', null, { enabled });
    return { ok: true, message: enabled ? 'کمک هوش مصنوعی روشن شد.' : 'کمک هوش مصنوعی خاموش شد.' };
  });

  app.post('/admin/tracking-sites', async (req) => {
    const body = trackingSiteWriteSchema.parse(req.body);
    const [existing] = await db.select({ id: trackingSites.id }).from(trackingSites).where(eq(trackingSites.name, body.name)).limit(1);
    if (existing) throw conflict('سایتی با این نام قبلاً ثبت شده است.');
    const [created] = await db.insert(trackingSites).values(body).returning();
    if (!created) throw badRequest('ثبت سایت ناموفق بود.');
    await logAction(req.currentUser!.id, 'create', 'tracking_site', String(created.id), { name: created.name });
    return { ok: true, site: created, message: 'سایت رهگیری اضافه شد.' };
  });

  app.patch('/admin/tracking-sites/:id', async (req) => {
    const id = idSchema.parse((req.params as { id: string }).id);
    const body = patchSchema(trackingSiteWriteSchema).parse(req.body);
    const [updated] = await db.update(trackingSites).set({ ...body, updatedAt: new Date() }).where(eq(trackingSites.id, id)).returning();
    if (!updated) throw notFound('سایت پیدا نشد.');
    if (body.isActive !== undefined) invalidateCatalog();
    await logAction(req.currentUser!.id, 'update', 'tracking_site', String(id), body);
    return { ok: true, site: updated, message: 'تنظیمات سایت ذخیره شد.' };
  });

  app.delete('/admin/tracking-sites/:id', async (req) => {
    const id = idSchema.parse((req.params as { id: string }).id);
    const [site] = await db.delete(trackingSites).where(eq(trackingSites.id, id)).returning();
    if (!site) throw notFound('سایت پیدا نشد.');
    invalidateCatalog();
    await logAction(req.currentUser!.id, 'delete', 'tracking_site', String(id), { name: site.name });
    return { ok: true, message: 'سایت و لینک‌های وابسته حذف شدند.' };
  });

  app.post('/admin/tracking/products/:id/sync', async (req) => {
    const id = idSchema.parse((req.params as { id: string }).id);
    const result = await syncTrackedProduct(id);
    await logAction(req.currentUser!.id, 'sync', 'product_tracking', result.productId, { sites: result.results.length });
    return { ok: true, result, message: 'قیمت و موجودی سایت‌های محصول بررسی شد.' };
  });

  app.post('/admin/tracking/sync', async (req) => {
    const report = await syncAllTrackedProducts();
    if (!report) throw conflict('همگام‌سازی سایت‌های رهگیری همین حالا در حال اجراست؛ چند دقیقهٔ دیگر دوباره امتحان کنید.');
    const { sites, pages, errors } = report;
    const failed = sites.filter((site) => site.error);
    await logAction(req.currentUser!.id, 'sync_all', 'product_tracking', null, { sites: sites.length, failedSites: failed.length, pages, failed: errors.length });
    return {
      ok: failed.length === 0 && errors.length === 0, sites, errors,
      message: failed.length
        ? `خواندن ${failed.map((site) => `«${site.siteName}»`).join(' و ')} انجام نشد؛ دلیل در کارت همان سایت آمده است.`
        : 'کاتالوگ سایت‌ها خوانده و تطبیق‌ها به‌روز شد.',
    };
  });
};

export default routes;
