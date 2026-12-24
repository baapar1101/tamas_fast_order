import type { FastifyPluginAsync } from 'fastify';
import { and, eq, isNull } from 'drizzle-orm';
import { isValidPhone, normalizePhone } from '@tamas/shared';
import { z } from 'zod';
import { db } from '../../db/client.js';
import { users } from '../../db/schema.js';
import { badRequest, forbidden } from '../../lib/errors.js';
import { logAction } from '../../services/audit.js';
import {
  inStoreDocument,
  inStoreDocuments,
  inStoreSummary,
  sepidarPartyById,
  sepidarPartyList,
  sepidarPartyRow,
  sepidarStatus,
  setPartyLink,
} from '../../services/sepidar/read.js';
import { startSepidarSync } from '../../services/sepidar/sync.js';
import {
  clearSepidarConnection,
  resolveConnectionFields,
  saveSepidarSettings,
  sepidarConfig,
  sepidarSettingsView,
  splitServer,
  type SepidarConnection,
} from '../../services/sepidar/config.js';
import { discoverSources, safeSepidarError } from '../../services/sepidar/source.js';

const idParam = z.object({ id: z.coerce.number().int().positive() });

const connectionSchema = z.object({
  host: z.string().trim().max(255).default(''),
  port: z.coerce.number().int().min(0).max(65535).nullable().default(null),
  user: z.string().trim().max(128).default(''),
  password: z.string().max(256).default(''),
  encrypt: z.boolean().default(false),
  databases: z.string().trim().max(1000).default('').refine(
    (v) => v.split(',').map((s) => s.trim()).filter(Boolean).every((s) => /^[\w.-]{1,128}$/.test(s)),
    'نام دیتابیس فقط می‌تواند حروف انگلیسی، عدد، نقطه، خط تیره و زیرخط داشته باشد.',
  ),
});
const settingsSchema = connectionSchema.extend({
  syncMinutes: z.coerce.number().int().min(0).max(1440).default(15),
  enabled: z.boolean().default(true),
});

/** The Sepidar login can read the shop's books: only senior managers see or change it. */
function requireSenior(role: string | undefined) {
  if (role !== 'admin') throw forbidden('فقط مدیر ارشد به تنظیمات اتصال سپیدار دسترسی دارد.');
}

/** In-store sales from Sepidar: sync status, the manual sync button and customer matching. */
export const adminSepidarRoutes: FastifyPluginAsync = async (app) => {
  app.addHook('preHandler', app.requirePermission('manage_orders'));

  app.get('/admin/sepidar/status', async () => ({ ok: true, status: await sepidarStatus() }));

  app.post('/admin/sepidar/sync', { config: { rateLimit: { max: 6, timeWindow: '1 minute' } } }, async (req) => {
    const result = await startSepidarSync('manual', req.currentUser!.id);
    if (result.started) await logAction(req.currentUser!.id, 'update', 'sepidar_sync', String(result.runId), { trigger: 'manual' });
    return { ok: true, ...result };
  });

  app.get('/admin/sepidar/settings', async (req) => {
    requireSenior(req.currentUser?.role);
    return { ok: true, settings: await sepidarSettingsView() };
  });

  app.put('/admin/sepidar/settings', async (req) => {
    requireSenior(req.currentUser?.role);
    const body = settingsSchema.parse(req.body);
    const server = splitServer(body.host, body.port);
    const current = await sepidarSettingsView();
    if (server.host) {
      if (!body.user) throw badRequest('نام کاربری SQL Server را وارد کنید.');
      if (!body.password && !(current.source === 'settings' && current.hasPassword)) throw badRequest('رمز عبور را وارد کنید.');
    } else if (current.source !== 'settings' && !current.env) {
      throw badRequest('آدرس سرور سپیدار را وارد کنید.');
    }
    await saveSepidarSettings({ ...body, host: server.host, port: server.port });
    await logAction(req.currentUser!.id, 'update', 'sepidar_settings', 'connection', {
      host: server.host || null,
      port: server.port,
      user: body.user || null,
      passwordChanged: Boolean(body.password),
      encrypt: body.encrypt,
      databases: body.databases,
      syncMinutes: body.syncMinutes,
      enabled: body.enabled,
    });
    return { ok: true, settings: await sepidarSettingsView(), message: 'تنظیمات سپیدار ذخیره شد.' };
  });

  /** Forget the saved connection; the server variable (if set) takes over. */
  app.delete('/admin/sepidar/settings/connection', async (req) => {
    requireSenior(req.currentUser?.role);
    await clearSepidarConnection();
    await logAction(req.currentUser!.id, 'delete', 'sepidar_settings', 'connection', {});
    return { ok: true, settings: await sepidarSettingsView(), message: 'اتصال ذخیره‌شده حذف شد.' };
  });

  /** Connects with the given (or saved) details and lists the Sepidar databases the sync would read. */
  app.post('/admin/sepidar/settings/test', { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }, async (req) => {
    requireSenior(req.currentUser?.role);
    const body = connectionSchema.parse(req.body);
    const server = splitServer(body.host, body.port);
    let connection: SepidarConnection | null;
    if (server.host) {
      const fields = await resolveConnectionFields({ ...body, host: server.host, port: server.port });
      if (!fields.user || !fields.password) throw badRequest('برای تست، نام کاربری و رمز عبور لازم است.');
      connection = { kind: 'fields', fields };
    } else {
      connection = (await sepidarConfig()).connection;
      if (!connection) throw badRequest('آدرس سرور سپیدار را وارد کنید.');
    }
    const started = Date.now();
    const databases = body.databases.split(',').map((s) => s.trim()).filter(Boolean);
    try {
      const sources = await discoverSources(connection, databases, 10);
      const elapsedMs = Date.now() - started;
      if (!sources.length) {
        return { ok: true, test: { ok: false, elapsedMs, databases: [], message: 'اتصال برقرار شد، اما دیتابیسی با جدول‌های فروش سپیدار پیدا نشد.' } };
      }
      return {
        ok: true,
        test: {
          ok: true,
          elapsedMs,
          message: `اتصال برقرار شد؛ ${sources.length.toLocaleString('fa-IR')} دیتابیس سپیدار پیدا شد.`,
          databases: sources.map((src, i) => ({
            name: src.name,
            role: i === sources.length - 1 ? 'current' : 'archive',
            fiscalYears: src.fiscalYears.map((y) => y.title),
            firstDocumentAt: src.firstDocumentAt,
            lastDocumentAt: src.lastDocumentAt,
          })),
        },
      };
    } catch (err) {
      return { ok: true, test: { ok: false, elapsedMs: Date.now() - started, databases: [], message: `اتصال برقرار نشد: ${safeSepidarError(err)}` } };
    }
  });

  app.get('/admin/sepidar/parties', async (req) => {
    const q = z.object({
      filter: z.enum(['all', 'linked', 'waiting', 'no_mobile', 'shared', 'blocked']).default('all'),
      search: z.string().trim().max(100).default(''),
      page: z.coerce.number().int().min(1).default(1),
      perPage: z.coerce.number().int().min(1).max(200).default(50),
    }).parse(req.query);
    const result = await sepidarPartyList(q.filter, q.search, q.page, q.perPage);
    return { ok: true, ...result, page: q.page, perPage: q.perPage };
  });

  app.post('/admin/sepidar/parties/:id/link', async (req) => {
    const { id } = idParam.parse(req.params);
    const { phone } = z.object({ phone: z.string().trim().min(1).max(20) }).parse(req.body);
    const mobile = normalizePhone(phone);
    if (!isValidPhone(mobile)) throw badRequest('شمارهٔ موبایل معتبر نیست.');
    const [user] = await db.select({ id: users.id }).from(users).where(and(eq(users.phone, mobile), isNull(users.deletedAt))).limit(1);
    if (!user) throw badRequest('حسابی با این شماره در سایت ثبت نشده است. مشتری اول باید یک‌بار با این شماره وارد سایت شود.');
    await sepidarPartyRow(id);
    await setPartyLink(id, 'manual', req.currentUser!.id, user.id);
    await logAction(req.currentUser!.id, 'update', 'sepidar_party', String(id), { action: 'link', userId: user.id });
    return { ok: true, party: await sepidarPartyById(id) };
  });

  app.post('/admin/sepidar/parties/:id/block', async (req) => {
    const { id } = idParam.parse(req.params);
    await sepidarPartyRow(id);
    await setPartyLink(id, 'blocked', req.currentUser!.id);
    await logAction(req.currentUser!.id, 'update', 'sepidar_party', String(id), { action: 'block' });
    return { ok: true, party: await sepidarPartyById(id) };
  });

  app.post('/admin/sepidar/parties/:id/auto', async (req) => {
    const { id } = idParam.parse(req.params);
    await sepidarPartyRow(id);
    await setPartyLink(id, 'auto', req.currentUser!.id);
    await logAction(req.currentUser!.id, 'update', 'sepidar_party', String(id), { action: 'auto' });
    return { ok: true, party: await sepidarPartyById(id) };
  });

  app.get('/admin/sepidar/parties/:id/summary', async (req) => {
    const { id } = idParam.parse(req.params);
    return { ok: true, summary: await inStoreSummary([await sepidarPartyRow(id)]) };
  });

  app.get('/admin/sepidar/parties/:id/documents', async (req) => {
    const { id } = idParam.parse(req.params);
    const q = z.object({
      kind: z.enum(['invoice', 'return', 'receipt']).default('invoice'),
      page: z.coerce.number().int().min(1).default(1),
      perPage: z.coerce.number().int().min(1).max(100).default(20),
    }).parse(req.query);
    const result = await inStoreDocuments([await sepidarPartyRow(id)], q.kind, q.page, q.perPage);
    return { ok: true, ...result, page: q.page, perPage: q.perPage };
  });

  app.get('/admin/sepidar/documents/:id', async (req) => {
    const { id } = idParam.parse(req.params);
    return { ok: true, document: await inStoreDocument('any', id) };
  });
};
