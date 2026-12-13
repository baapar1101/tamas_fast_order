import { and, asc, count, eq, isNull, lte, or, sum } from 'drizzle-orm';
import type { FastifyPluginAsync } from 'fastify';
import { idSchema, patchSchema, trackingSiteWriteSchema } from '@tamas/shared';
import { db } from '../../db/client.js';
import { inventoryReservations, productTrackingLinks, products, trackingSites } from '../../db/schema.js';
import { badRequest, conflict, notFound } from '../../lib/errors.js';
import { logAction } from '../../services/audit.js';
import { invalidateCatalog } from '../../services/catalog.js';
import { fetchTargetSiteSnapshot } from '../../services/target-tracking.js';
import { isPhoneCategory } from '../../services/product-create.js';
import { applyMobileSupplierPrices, supplierVariantKey } from '../../services/mobile-supplier-prices.js';

async function syncProduct(productDbId: number) {
  const [product] = await db.select().from(products).where(and(eq(products.id, productDbId), isNull(products.deletedAt))).limit(1);
  if (!product) throw notFound('محصول پیدا نشد.');
  const phone = await isPhoneCategory(product.categoryId) ? product : undefined;

  const links = await db
    .select({ link: productTrackingLinks, site: trackingSites })
    .from(productTrackingLinks)
    .innerJoin(trackingSites, eq(trackingSites.id, productTrackingLinks.siteId))
    .where(and(eq(productTrackingLinks.productDbId, productDbId), eq(trackingSites.isActive, true)))
    .orderBy(asc(trackingSites.name));
  if (links.length === 0) throw badRequest('برای این محصول لینک رهگیری فعالی ثبت نشده است.');

  const now = new Date();
  const observations = await Promise.all(links.map(async (row) => ({
    ...row, snapshot: await fetchTargetSiteSnapshot(row.link.url, phone),
  })));
  const { results, tehranStock } = await db.transaction(async (tx) => {
    const [current] = await tx.select().from(products).where(and(eq(products.id, productDbId), isNull(products.deletedAt))).for('update');
    if (!current) throw notFound('محصول پیدا نشد.');
    if (phone && (phone.categoryId !== current.categoryId || supplierVariantKey(phone) !== supplierVariantKey(current))) {
      throw conflict('مشخصات واریانت تغییر کرده است. دوباره بررسی کنید.');
    }
    const results = [];
    for (const { site, link, snapshot } of observations) {
      const unit = snapshot.priceUnit ?? site.priceUnit;
      const price = snapshot.price == null ? null : unit === 'rial' ? Math.round(snapshot.price / 10) : snapshot.price;
      const [saved] = await tx.update(productTrackingLinks).set({
        lastPrice: price, inStock: snapshot.inStock, quantity: snapshot.quantity,
        statusText: snapshot.statusText, lastError: snapshot.error,
        verifiedVariantKey: phone && !snapshot.error ? supplierVariantKey(phone) : null,
        checkedAt: now, updatedAt: now,
      }).where(and(eq(productTrackingLinks.id, link.id), eq(productTrackingLinks.url, link.url),
        or(isNull(productTrackingLinks.checkedAt), lte(productTrackingLinks.checkedAt, now))))
        .returning({ id: productTrackingLinks.id });
      if (saved) results.push({ siteId: site.id, siteName: site.name, ...snapshot, price });
    }
    const successful = results.filter((result) => !result.error);
    const verifiedStock = Math.max(0, ...successful.filter((result) => result.inStock).map((result) => result.quantity));
    if (successful.length === 0 || (phone && verifiedStock === 0 && successful.length !== links.length)) {
      return { results, tehranStock: current.tehranStock };
    }
    const [reserved] = phone && verifiedStock > 0 ? await tx.select({ quantity: sum(inventoryReservations.quantity) })
      .from(inventoryReservations).where(and(eq(inventoryReservations.productId, productDbId),
        eq(inventoryReservations.warehouse, 'tehran'), eq(inventoryReservations.status, 'reserved'))) : [];
    const tehranStock = Math.max(0, verifiedStock - Number(reserved?.quantity ?? 0));
    await tx.update(products).set({ tehranStock, stock: current.kermanStock + tehranStock, updatedAt: new Date() })
      .where(eq(products.id, productDbId));
    return { results, tehranStock };
  });
  if (results.length) invalidateCatalog();
  if (phone && results.some((result) => !result.error)) await applyMobileSupplierPrices({ ids: [productDbId] });
  return { productId: product.productId, title: product.title, tehranStock, results };
}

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
    const result = await syncProduct(id);
    await logAction(req.currentUser!.id, 'sync', 'product_tracking', result.productId, { sites: result.results.length });
    return { ok: true, result, message: 'قیمت و موجودی سایت‌های محصول بررسی شد.' };
  });

  app.post('/admin/tracking/sync', async (req) => {
    const productRows = await db
      .selectDistinct({ id: productTrackingLinks.productDbId })
      .from(productTrackingLinks)
      .innerJoin(products, eq(products.id, productTrackingLinks.productDbId))
      .innerJoin(trackingSites, eq(trackingSites.id, productTrackingLinks.siteId))
      .where(and(isNull(products.deletedAt), eq(trackingSites.isActive, true)));
    const results = [];
    const errors: Array<{ id: number; error: string }> = [];
    for (const row of productRows) {
      try {
        results.push(await syncProduct(row.id));
      } catch (error) {
        errors.push({ id: row.id, error: error instanceof Error ? error.message : 'خطای نامشخص' });
      }
    }
    await logAction(req.currentUser!.id, 'sync_all', 'product_tracking', null, { total: productRows.length, failed: errors.length });
    return { ok: errors.length === 0, results, errors, message: `${results.length} محصول بررسی شد.` };
  });
};

export default routes;
