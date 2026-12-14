import { asc, count, eq } from 'drizzle-orm';
import type { FastifyPluginAsync } from 'fastify';
import { idSchema, patchSchema, trackingSiteWriteSchema } from '@tamas/shared';
import { db } from '../../db/client.js';
import { productTrackingLinks, trackingSites } from '../../db/schema.js';
import { badRequest, conflict, notFound } from '../../lib/errors.js';
import { logAction } from '../../services/audit.js';
import { invalidateCatalog } from '../../services/catalog.js';
import { syncAllTrackedProducts, syncTrackedProduct } from '../../services/product-tracking-sync.js';

const routes: FastifyPluginAsync = async (app) => {
  app.addHook('preHandler', app.requirePermission('manage_products'));

  app.get('/admin/tracking-sites', async () => {
    const rows = await db
      .select({ site: trackingSites, linkCount: count(productTrackingLinks.id) })
      .from(trackingSites)
      .leftJoin(productTrackingLinks, eq(productTrackingLinks.siteId, trackingSites.id))
      .groupBy(trackingSites.id)
      .orderBy(asc(trackingSites.name));
    return {
      ok: true,
      items: rows.map(({ site, linkCount }) => ({
        ...site,
        linkCount: Number(linkCount),
        createdAt: site.createdAt.toISOString(),
        updatedAt: site.updatedAt.toISOString(),
      })),
    };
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
    const { total, results, errors } = report;
    await logAction(req.currentUser!.id, 'sync_all', 'product_tracking', null, { total, failed: errors.length });
    return { ok: errors.length === 0, results, errors, message: `${results.length} محصول بررسی شد.` };
  });
};

export default routes;
