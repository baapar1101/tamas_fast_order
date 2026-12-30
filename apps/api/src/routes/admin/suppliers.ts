import type { FastifyPluginAsync } from 'fastify';
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../../db/client.js';
import { supplierPriceLists, supplierPriceRules, suppliers } from '../../db/schema.js';
import { badRequest, conflict, notFound } from '../../lib/errors.js';
import { logAction } from '../../services/audit.js';
import { openPrivateFile } from '../../services/private-storage.js';
import { invalidateCatalog } from '../../services/catalog.js';
import { AI_PROVIDER_LABELS, getAiConfig } from '../../services/supplier-ai.js';
import { compileFormula, FormulaError } from '../../services/supplier-pricing.js';
import { userClientConfigured } from '../../services/supplier-telegram.js';
import { applyMobileSupplierPrices } from '../../services/mobile-supplier-prices.js';
import {
  applyListPrices,
  approveSuggestions,
  checkAllSupplierChannels,
  createUploadedList,
  listPriceLists,
  listSuppliersWithLatest,
  loadRules,
  recentPriceChanges,
  reviewList,
  searchProductsForMatch,
  setItemMatch,
  startPriceListProcessing,
  testFormula,
} from '../../services/suppliers.js';

const idParam = z.object({ id: z.coerce.number().int().positive().safe() });

const supplierBody = z.object({
  name: z.string().trim().min(1).max(160),
  telegramChannel: z.string().trim().max(64).transform((v) => v.replace(/^https?:\/\/t\.me\/(s\/)?/i, '').replace(/^@/, '').replace(/\/.*$/, ''))
    .refine((v) => v === '' || /^[A-Za-z0-9_]{4,64}$/.test(v), 'نام کانال تلگرام معتبر نیست.').default(''),
  captionKeyword: z.string().trim().max(120).default('لیست قیمت'),
  priceUnit: z.enum(['toman', 'rial']).default('toman'),
  priceMultiplier: z.coerce.number().int().min(1).max(1_000_000).default(1),
  isActive: z.boolean().default(true),
  autoApply: z.boolean().default(false),
});

const ruleBody = z.object({
  supplierId: z.number().int().positive().nullable().default(null),
  name: z.string().trim().min(1).max(160),
  priority: z.coerce.number().int().min(0).max(100_000).default(100),
  matchText: z.string().trim().max(300).default(''),
  minCost: z.coerce.number().int().min(0).nullable().default(null),
  maxCost: z.coerce.number().int().min(0).nullable().default(null),
  formula: z.string().trim().min(1).max(500),
  isActive: z.boolean().default(true),
});

function assertFormula(formula: string): void {
  try {
    compileFormula(formula);
  } catch (error) {
    throw badRequest(error instanceof FormulaError ? error.message : 'فرمول نامعتبر است.');
  }
}

/** Suppliers' price lists (read by AI from Telegram or uploads) and the consumer-price formulas. */
export const supplierRoutes: FastifyPluginAsync = async (app) => {
  app.addHook('preHandler', app.requirePermission('manage_products'));
  const limited = (max: number) => ({ config: { rateLimit: { max, timeWindow: '1 minute' } } });

  app.post('/admin/suppliers/mobile-prices', limited(6), async (req) => {
    const { apply } = z.object({ apply: z.boolean().default(false) }).parse(req.body ?? {});
    const result = await applyMobileSupplierPrices({ preview: !apply, actorId: req.currentUser!.id });
    if (apply) await logAction(req.currentUser!.id, 'update', 'mobile_supplier_prices', null, {
      eligible: result.eligible, updated: result.changed.length,
    });
    return { ok: true, ...result };
  });

  app.get('/admin/suppliers', async () => {
    const ai = await getAiConfig();
    return {
      ok: true,
      suppliers: await listSuppliersWithLatest(),
      telegramConfigured: await userClientConfigured(),
      ai: { provider: ai?.provider ?? null, label: ai ? AI_PROVIDER_LABELS[ai.provider] : null, model: ai?.model ?? null },
    };
  });

  app.post('/admin/suppliers', async (req) => {
    const body = supplierBody.parse(req.body);
    const [existing] = await db.select({ id: suppliers.id }).from(suppliers).where(eq(suppliers.name, body.name)).limit(1);
    if (existing) throw conflict('تامین‌کننده‌ای با این نام وجود دارد.');
    const [row] = await db.insert(suppliers).values(body).returning();
    await logAction(req.currentUser!.id, 'create', 'supplier', String(row!.id), { name: row!.name });
    return { ok: true, supplier: row };
  });

  app.patch('/admin/suppliers/:id', async (req) => {
    const { id } = idParam.parse(req.params);
    const body = supplierBody.partial().parse(req.body);
    const [row] = await db.update(suppliers).set({ ...body, updatedAt: new Date() }).where(eq(suppliers.id, id)).returning();
    if (!row) throw notFound('تامین‌کننده پیدا نشد.');
    if (body.isActive !== undefined) invalidateCatalog();
    await logAction(req.currentUser!.id, 'update', 'supplier', String(id), body);
    return { ok: true, supplier: row };
  });

  app.delete('/admin/suppliers/:id', async (req) => {
    const { id } = idParam.parse(req.params);
    const [row] = await db.delete(suppliers).where(eq(suppliers.id, id)).returning({ id: suppliers.id, name: suppliers.name });
    if (!row) throw notFound('تامین‌کننده پیدا نشد.');
    invalidateCatalog();
    await logAction(req.currentUser!.id, 'delete', 'supplier', String(id), { name: row.name });
    return { ok: true };
  });

  /** Check the channels now instead of waiting for the scheduler. */
  app.post('/admin/suppliers/check', limited(4), async () => {
    const result = await checkAllSupplierChannels();
    if (result === 'not_configured') return { ok: true, message: 'حساب تلگرام برای خواندن کانال‌ها روی سرور تنظیم نشده است.', reports: [] };
    if (result === 'running') return { ok: true, message: 'بررسی کانال‌ها در حال انجام است.', reports: [] };
    const fresh = result.reduce((n, r) => n + r.newLists.length + r.updatedLists.length, 0);
    const failed = result.filter((r) => r.error);
    return {
      ok: true,
      reports: result,
      message: failed.length
        ? `بررسی ${failed.length.toLocaleString('fa-IR')} کانال ناموفق بود: ${failed[0]!.error}`
        : fresh ? `${fresh.toLocaleString('fa-IR')} لیست تازه دریافت و خوانده شد.` : 'لیست تازه‌ای نیامده است.',
    };
  });

  app.get('/admin/suppliers/lists', async (req) => {
    const q = z.object({
      supplierId: z.coerce.number().int().positive().optional(),
      page: z.coerce.number().int().min(1).max(10_000).default(1),
    }).parse(req.query);
    return { ok: true, ...await listPriceLists(q.supplierId ?? null, q.page) };
  });

  /** Upload a price-list image by hand (also for suppliers without a channel). */
  app.post('/admin/suppliers/:id/lists', limited(10), async (req) => {
    const { id } = idParam.parse(req.params);
    const [supplier] = await db.select({ id: suppliers.id }).from(suppliers).where(eq(suppliers.id, id)).limit(1);
    if (!supplier) throw notFound('تامین‌کننده پیدا نشد.');
    if (!req.isMultipart()) throw badRequest('درخواست باید از نوع multipart باشد.');
    const file = await req.file();
    if (!file) throw badRequest('فایلی دریافت نشد.');
    if (!/^image\/(jpeg|png|webp)$/.test(file.mimetype)) throw badRequest('فقط عکس JPG، PNG یا WebP قبول است.');
    const buffer = await file.toBuffer();
    const list = await createUploadedList(id, buffer, file.mimetype, file.filename ?? '');
    await logAction(req.currentUser!.id, 'upload', 'supplier_price_list', String(list.id), { supplierId: id });
    // Read in the background (minutes for a long list); the panel opens the list and polls it.
    await startPriceListProcessing(list.id, req.currentUser!.id);
    return { ok: true, list: { ...list, status: 'extracting' as const, error: null } };
  });

  app.post('/admin/suppliers/lists/:id/process', limited(10), async (req) => {
    const { id } = idParam.parse(req.params);
    const started = await startPriceListProcessing(id, req.currentUser!.id);
    if (started === null) throw notFound('این لیست پیدا نشد.');
    if (!started) throw conflict('این لیست در حال خوانده شدن است.');
    return { ok: true, message: 'خواندن لیست شروع شد؛ ممکن است چند دقیقه طول بکشد. نتیجه همین‌جا نمایش داده می‌شود.' };
  });

  app.get('/admin/suppliers/lists/:id/image', async (req, reply) => {
    const { id } = idParam.parse(req.params);
    const [list] = await db.select({ imageKey: supplierPriceLists.imageKey }).from(supplierPriceLists).where(eq(supplierPriceLists.id, id)).limit(1);
    if (!list?.imageKey) throw notFound('تصویر این لیست موجود نیست.');
    let opened;
    try { opened = await openPrivateFile(list.imageKey); } catch { throw notFound('تصویر این لیست در دسترس نیست.'); }
    const mime = list.imageKey.endsWith('.png') ? 'image/png' : list.imageKey.endsWith('.webp') ? 'image/webp' : 'image/jpeg';
    reply.type(mime);
    reply.header('cache-control', 'private, no-store');
    reply.header('Content-Length', opened.size);
    return reply.send(opened.stream);
  });

  app.get('/admin/suppliers/lists/:id/review', async (req) => {
    const { id } = idParam.parse(req.params);
    const [list] = await db.select().from(supplierPriceLists).where(eq(supplierPriceLists.id, id)).limit(1);
    if (!list) throw notFound('لیست پیدا نشد.');
    return { ok: true, list, rows: await reviewList(id) };
  });

  app.post('/admin/suppliers/lists/:id/apply', limited(10), async (req) => {
    const { id } = idParam.parse(req.params);
    const { itemIds } = z.object({ itemIds: z.array(z.number().int().positive()).max(5000).optional() }).parse(req.body ?? {});
    const report = await applyListPrices(id, { itemIds, actorId: req.currentUser!.id });
    await logAction(req.currentUser!.id, 'apply_prices', 'supplier_price_list', String(id), { ...report });
    return {
      ok: true,
      ...report,
      message: report.updated ? `قیمت ${report.updated.toLocaleString('fa-IR')} کالا در سایت به‌روز شد.` : 'قیمتی تغییر نکرد.',
    };
  });

  app.post('/admin/suppliers/items/:id/match', async (req) => {
    const { id } = idParam.parse(req.params);
    const { productDbId } = z.object({ productDbId: z.number().int().positive().nullable() }).parse(req.body);
    const { contradicts } = await setItemMatch(id, productDbId, req.currentUser!.id);
    await logAction(req.currentUser!.id, 'match', 'supplier_price_item', String(id), { productDbId, contradicts });
    return { ok: true, contradicts };
  });

  /** Approve suggested phones: their rows set price and stock from now on. */
  app.post('/admin/suppliers/items/approve', limited(20), async (req) => {
    const { itemIds } = z.object({ itemIds: z.array(z.number().int().positive()).min(1).max(1000) }).parse(req.body);
    const report = await approveSuggestions(itemIds, req.currentUser!.id);
    await logAction(req.currentUser!.id, 'approve_matches', 'supplier_price_item', null, { itemIds, ...report });
    const fa = (n: number) => n.toLocaleString('fa-IR');
    return {
      ok: true, ...report,
      message: !report.approved ? 'پیشنهادی برای تأیید نمانده است.'
        : `${fa(report.approved)} تطبیق تأیید شد و قیمت ${fa(report.repriced)} گوشی به‌روز شد.${report.held ? ` قیمت ${fa(report.held)} گوشی غیرعادی بود و دست نخورد.` : ''}`,
    };
  });

  app.get('/admin/suppliers/products', async (req) => {
    const { q } = z.object({ q: z.string().trim().min(1).max(80) }).parse(req.query);
    return { ok: true, items: await searchProductsForMatch(q) };
  });

  /* ------------------------------ Formulas ------------------------------ */

  app.get('/admin/suppliers/rules', async () => ({ ok: true, rules: await loadRules() }));

  app.post('/admin/suppliers/rules', async (req) => {
    const body = ruleBody.parse(req.body);
    assertFormula(body.formula);
    const [row] = await db.insert(supplierPriceRules).values(body).returning();
    await logAction(req.currentUser!.id, 'create', 'supplier_price_rule', String(row!.id), body);
    return { ok: true, rule: row };
  });

  app.patch('/admin/suppliers/rules/:id', async (req) => {
    const { id } = idParam.parse(req.params);
    const body = ruleBody.partial().parse(req.body);
    if (body.formula !== undefined) assertFormula(body.formula);
    const [row] = await db.update(supplierPriceRules).set({ ...body, updatedAt: new Date() }).where(eq(supplierPriceRules.id, id)).returning();
    if (!row) throw notFound('فرمول پیدا نشد.');
    await logAction(req.currentUser!.id, 'update', 'supplier_price_rule', String(id), body);
    return { ok: true, rule: row };
  });

  app.delete('/admin/suppliers/rules/:id', async (req) => {
    const { id } = idParam.parse(req.params);
    const [row] = await db.delete(supplierPriceRules).where(eq(supplierPriceRules.id, id)).returning({ id: supplierPriceRules.id });
    if (!row) throw notFound('فرمول پیدا نشد.');
    await logAction(req.currentUser!.id, 'delete', 'supplier_price_rule', String(id));
    return { ok: true };
  });

  app.post('/admin/suppliers/rules/test', async (req) => {
    const { formula, cost } = z.object({ formula: z.string().max(500), cost: z.coerce.number().int().min(0).max(1e13) }).parse(req.body);
    return testFormula(formula, cost);
  });

  app.get('/admin/suppliers/changes', async () => ({ ok: true, changes: await recentPriceChanges(100) }));
};

export default supplierRoutes;
