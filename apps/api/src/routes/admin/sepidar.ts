import type { FastifyPluginAsync } from 'fastify';
import { and, eq, isNull } from 'drizzle-orm';
import { isValidPhone, normalizePhone } from '@tamas/shared';
import { z } from 'zod';
import { db } from '../../db/client.js';
import { users } from '../../db/schema.js';
import { badRequest } from '../../lib/errors.js';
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

const idParam = z.object({ id: z.coerce.number().int().positive() });

/** In-store sales from Sepidar: sync status, the manual sync button and customer matching. */
export const adminSepidarRoutes: FastifyPluginAsync = async (app) => {
  app.addHook('preHandler', app.requirePermission('manage_orders'));

  app.get('/admin/sepidar/status', async () => ({ ok: true, status: await sepidarStatus() }));

  app.post('/admin/sepidar/sync', { config: { rateLimit: { max: 6, timeWindow: '1 minute' } } }, async (req) => {
    const result = await startSepidarSync('manual', req.currentUser!.id);
    if (result.started) await logAction(req.currentUser!.id, 'update', 'sepidar_sync', String(result.runId), { trigger: 'manual' });
    return { ok: true, ...result };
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
