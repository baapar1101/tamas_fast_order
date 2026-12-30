import type { FastifyPluginAsync } from 'fastify';
import { desc, eq } from 'drizzle-orm';
import { z } from 'zod';
import {
  CHEQUE_PLAN_COSTS,
  CHEQUE_PLAN_COST_LABELS,
  CHEQUE_PLAN_MAX_DAYS,
  CHEQUE_PLAN_MAX_LIMIT,
  CHEQUE_PLAN_OPEN_DECISIONS,
  tehranWeekWindow,
} from '@tamas/shared';
import { db } from '../../db/client.js';
import { auditLog, users } from '../../db/schema.js';
import { badRequest } from '../../lib/errors.js';
import { logAction } from '../../services/audit.js';
import { invalidateCatalog } from '../../services/catalog.js';
import {
  adminChequePlanOrders,
  assignChequeToBank,
  chequePlanCustomers,
  chequePlanReport,
  recordChequePlanCost,
  recordManualUpfront,
  saveChequePlanProfile,
  signChequePlanContract,
  verifyChequePlanCheque,
} from '../../services/cheque-plan.js';
import { getChequePlanConfig, listPlanBrands, saveChequePlanConfig } from '../../services/cheque-plan-config.js';

const orderParam = z.object({ orderId: z.coerce.number().int().positive() });
const toman = z.coerce.number().int('مبلغ را به تومان و بدون اعشار وارد کنید');
const documentText = z.string().trim().min(3, 'شماره یا مشخصات سند را وارد کنید').max(1000);
const pastDate = z.coerce.date().refine((value) => value.getTime() <= Date.now() + 60_000, 'تاریخ نمی‌تواند در آینده باشد');

const configSchema = z.object({
  enabled: z.boolean(),
  brandIds: z.array(z.coerce.number().int().positive()).max(100),
  dailyFeePercent: z.coerce.number().min(0).max(5),
  defaultDays: z.coerce.number().int().min(1).max(CHEQUE_PLAN_MAX_DAYS),
  fundingAnnualPercent: z.coerce.number().min(0).max(200),
  lateAnnualPercent: z.coerce.number().positive().max(200).nullable(),
});
const profileSchema = z.object({
  creditLimit: toman.min(0).max(CHEQUE_PLAN_MAX_LIMIT, 'سقف چک هر مشتری حداکثر ۳۰۰ میلیون تومان است'),
  allowedDays: z.coerce.number().int().min(1).max(CHEQUE_PLAN_MAX_DAYS, 'مهلت چک حداکثر ۲۰ روز است'),
  blocked: z.boolean().default(false),
  note: z.string().trim().max(1000).nullable().default(null),
});

/** The phone cheque plan: its switch and rates, each customer's limit and term, every order's steps, and the weekly result. */
const routes: FastifyPluginAsync = async (app) => {
  app.addHook('preHandler', app.requirePermission('manage_users'));

  const audit = (actorId: number, action: string, key: string, detail: Record<string, unknown>) =>
    logAction(actorId, action, 'cheque_plan', key, detail);

  app.get('/admin/cheque-plan', async () => {
    const config = await getChequePlanConfig();
    const [brands, orders] = await Promise.all([listPlanBrands(), adminChequePlanOrders(config)]);
    return {
      ok: true, config, brands, orders,
      limits: { maxLimit: CHEQUE_PLAN_MAX_LIMIT, maxDays: CHEQUE_PLAN_MAX_DAYS },
      openDecisions: CHEQUE_PLAN_OPEN_DECISIONS, costLabels: CHEQUE_PLAN_COST_LABELS,
    };
  });

  app.put('/admin/cheque-plan/config', { preHandler: app.requirePermission('manage_settings') }, async (req) => {
    const next = configSchema.parse(req.body);
    if (next.enabled && next.brandIds.length === 0) throw badRequest('برای روشن کردن طرح، دست‌کم یک برند را انتخاب کنید.');
    const previous = await getChequePlanConfig();
    await saveChequePlanConfig(next);
    await audit(req.currentUser!.id, 'cheque_plan_config', 'config', { previous, next });
    // Product cards carry the plan's tag.
    invalidateCatalog();
    return { ok: true, config: await getChequePlanConfig(), message: next.enabled ? 'تنظیمات ذخیره شد و طرح روشن است.' : 'تنظیمات ذخیره شد و طرح خاموش است.' };
  });

  app.get('/admin/cheque-plan/customers', async (req) => {
    const { q } = z.object({ q: z.string().trim().max(100).default('') }).parse(req.query);
    return { ok: true, items: await chequePlanCustomers(q) };
  });

  app.put('/admin/cheque-plan/customers/:userId', async (req) => {
    const { userId } = z.object({ userId: z.coerce.number().int().positive() }).parse(req.params);
    const input = profileSchema.parse(req.body);
    const { previous } = await saveChequePlanProfile(userId, input, req.currentUser!.id);
    await audit(req.currentUser!.id, 'cheque_plan_profile', `user:${userId}`, {
      previous: previous && { creditLimit: previous.creditLimit, allowedDays: previous.allowedDays, blocked: previous.blocked, note: previous.note },
      next: input,
    });
    return { ok: true, message: 'سقف و مهلت چک دیجیتال مشتری ذخیره شد.' };
  });

  app.post('/admin/cheque-plan/orders/:orderId/upfront', async (req) => {
    const { orderId } = orderParam.parse(req.params);
    const body = z.object({ method: z.enum(['card_to_card', 'cash']), reference: documentText }).parse(req.body);
    const shortage = await recordManualUpfront(orderId, body, req.currentUser!.id);
    await audit(req.currentUser!.id, 'cheque_plan_upfront', `order:${orderId}`, body);
    return { ok: true, message: shortage ? `دریافت ثبت شد، ولی کالا نگه داشته نشد. ${shortage}` : 'دریافت هزینهٔ خدمات و مبلغ نقدی ثبت شد و کالا برای سفارش نگه داشته شد.' };
  });

  app.post('/admin/cheque-plan/orders/:orderId/verify-cheque', async (req) => {
    const { orderId } = orderParam.parse(req.params);
    await verifyChequePlanCheque(orderId, req.currentUser!.id);
    await audit(req.currentUser!.id, 'cheque_plan_verify', `order:${orderId}`, {});
    return { ok: true, message: 'چک تأیید شد.' };
  });

  app.post('/admin/cheque-plan/orders/:orderId/sign', async (req) => {
    const { orderId } = orderParam.parse(req.params);
    const { evidence } = z.object({ evidence: documentText }).parse(req.body);
    await signChequePlanContract(orderId, evidence, req.currentUser!.id);
    await audit(req.currentUser!.id, 'cheque_plan_sign', `order:${orderId}`, { evidence });
    return { ok: true, message: 'امضای قرارداد ثبت شد.' };
  });

  app.post('/admin/cheque-plan/orders/:orderId/assign', async (req) => {
    const { orderId } = orderParam.parse(req.params);
    const body = z.object({ bank: z.string().trim().min(2).max(120), assignedAt: pastDate, netFunded: toman.positive(), document: documentText }).parse(req.body);
    await assignChequeToBank(orderId, body, await getChequePlanConfig(), req.currentUser!.id);
    await audit(req.currentUser!.id, 'cheque_plan_assign', `order:${orderId}`, { ...body, assignedAt: body.assignedAt.toISOString() });
    return { ok: true, message: 'واگذاری چک به بانک و هزینهٔ واقعی آن ثبت شد.' };
  });

  app.post('/admin/cheque-plan/entries', async (req) => {
    const body = z.object({
      orderId: z.coerce.number().int().positive().nullable().default(null),
      kind: z.enum(CHEQUE_PLAN_COSTS),
      amount: toman.positive('مبلغ باید بیشتر از صفر باشد'),
      occurredAt: pastDate,
      document: documentText,
      note: z.string().trim().max(1000).nullable().default(null),
    }).parse(req.body);
    await recordChequePlanCost(body, req.currentUser!.id);
    await audit(req.currentUser!.id, 'cheque_plan_entry', body.orderId ? `order:${body.orderId}` : 'plan', { ...body, occurredAt: body.occurredAt.toISOString() });
    return { ok: true, message: `«${CHEQUE_PLAN_COST_LABELS[body.kind]}» ثبت شد.` };
  });

  /** One week, Saturday to Saturday in Tehran; `week` counts back from the current one. */
  app.get('/admin/cheque-plan/report', async (req) => {
    const { week } = z.object({ week: z.coerce.number().int().min(0).max(520).default(0) }).parse(req.query);
    const { start, end } = tehranWeekWindow(new Date(Date.now() - week * 7 * 86_400_000));
    return { ok: true, report: await chequePlanReport(start, end) };
  });

  app.get('/admin/cheque-plan/history', async () => {
    const rows = await db.select({
      id: auditLog.id, action: auditLog.action, key: auditLog.entityKey, detail: auditLog.detail, createdAt: auditLog.createdAt,
      name: users.name, lastName: users.lastName, phone: users.phone,
    }).from(auditLog).leftJoin(users, eq(users.id, auditLog.actorId))
      .where(eq(auditLog.entity, 'cheque_plan')).orderBy(desc(auditLog.createdAt)).limit(100);
    return {
      ok: true,
      items: rows.map((row) => ({
        id: row.id, action: row.action, key: row.key, detail: row.detail, createdAt: row.createdAt.toISOString(),
        actor: [row.name, row.lastName].filter(Boolean).join(' ') || row.phone || 'نامشخص',
      })),
    };
  });
};

export default routes;
