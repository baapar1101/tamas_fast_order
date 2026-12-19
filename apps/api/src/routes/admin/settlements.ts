import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import { forbidden } from '../../lib/errors.js';
import { logAction } from '../../services/audit.js';
import {
  SETTLEMENT_RULES,
  approveSettlement,
  extendSettlementDeadline,
  liftSettlementBan,
  listSettlementBans,
  listSettlementGroups,
  recordManualSettlementPayment,
  settlementGroupDetail,
} from '../../services/settlement-groups.js';

const idParam = z.object({ id: z.coerce.number().int().positive() });

/** Consolidated reservation baskets: follow-up, manual payments, approval, extension and bans. */
export const settlementRoutes: FastifyPluginAsync = async (app) => {
  app.addHook('preHandler', app.requirePermission('manage_orders'));

  /** Extending a deadline and lifting a ban are for senior managers only. */
  const requireSenior = (role: string | undefined) => {
    if (role !== 'admin') throw forbidden('فقط مدیر ارشد می‌تواند این کار را انجام دهد.');
  };

  app.get('/admin/settlements', async (req) => {
    const { status } = z.object({ status: z.enum(['open', 'settled', 'expired', 'cancelled', 'all']).default('open') }).parse(req.query);
    return { ok: true, rules: SETTLEMENT_RULES, groups: await listSettlementGroups(status) };
  });

  app.get('/admin/settlements/bans', async () => {
    return { ok: true, bans: await listSettlementBans() };
  });

  app.get('/admin/settlements/:id', async (req) => {
    const { id } = idParam.parse(req.params);
    return { ok: true, group: await settlementGroupDetail(id) };
  });

  app.post('/admin/settlements/:id/payments', async (req) => {
    const { id } = idParam.parse(req.params);
    const body = z.object({
      method: z.enum(['cash', 'card_to_card']),
      amount: z.coerce.number().int().positive().max(100_000_000_000),
      reference: z.string().trim().max(200).optional(),
      note: z.string().trim().max(500).optional(),
    }).parse(req.body);
    const group = await recordManualSettlementPayment(req.currentUser!.id, id, body);
    await logAction(req.currentUser!.id, 'create', 'settlement_payment', String(id), { method: body.method, amount: body.amount, reference: body.reference ?? null });
    return { ok: true, group };
  });

  app.post('/admin/settlements/:id/approve', async (req) => {
    const { id } = idParam.parse(req.params);
    const group = await approveSettlement(req.currentUser!.id, id);
    await logAction(req.currentUser!.id, 'update', 'settlement_group', String(id), { action: 'approve', upfront: group.upfrontDue, cheques: group.schedule.length });
    return { ok: true, group };
  });

  app.post('/admin/settlements/:id/extend', async (req) => {
    requireSenior(req.currentUser?.role);
    const { id } = idParam.parse(req.params);
    const body = z.object({
      hours: z.coerce.number().int().min(1).max(SETTLEMENT_RULES.maxExtensionHours),
      reason: z.string().trim().min(3, 'دلیل تمدید را بنویسید.').max(500),
    }).parse(req.body);
    const result = await extendSettlementDeadline(req.currentUser!.id, id, body.hours, body.reason);
    await logAction(req.currentUser!.id, 'update', 'settlement_group', String(id), { action: 'extend', hours: body.hours, reason: body.reason, ...result });
    return { ok: true, ...result };
  });

  app.post('/admin/settlements/bans/:id/lift', async (req) => {
    requireSenior(req.currentUser?.role);
    const { id } = idParam.parse(req.params);
    const { reason } = z.object({ reason: z.string().trim().min(3, 'دلیل رفع محرومیت را بنویسید.').max(500) }).parse(req.body);
    await liftSettlementBan(req.currentUser!.id, id, reason);
    await logAction(req.currentUser!.id, 'update', 'settlement_ban', String(id), { action: 'lift', reason });
    return { ok: true };
  });
};
