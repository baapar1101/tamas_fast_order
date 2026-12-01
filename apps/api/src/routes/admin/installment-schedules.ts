import type { FastifyPluginAsync } from 'fastify';
import { and, eq, isNull } from 'drizzle-orm';
import { z } from 'zod';
import { formatPersianDueDate, type PaymentPlanQuote } from '@tamas/shared';
import { db, schema } from '../../db/client.js';
import { badRequest, conflict, notFound } from '../../lib/errors.js';
import { logAction } from '../../services/audit.js';
import { resolveInstallmentDueDate } from '../../services/installment-receipts.js';

const params = z.object({ code: z.string().trim().min(1).max(40) });
const scheduleWrite = z.object({
  version: z.iso.datetime(),
  enableReminders: z.boolean(),
  installments: z.array(z.object({
    index: z.number().int().nonnegative(),
    amount: z.number().int().positive(),
    dueDate: z.iso.date(),
  })).min(1).max(120),
});

type Order = typeof schema.orders.$inferSelect;

function requirePlan(order: Order | undefined): { order: Order; plan: PaymentPlanQuote } {
  const plan = order?.paymentPlan;
  if (!order?.userId || !plan || (plan.kind !== 'daily' && plan.kind !== 'cheque') ||
      order.status === 'cancelled' || order.paymentStatus === 'paid' || !plan.schedule.some((item) => Number(item.amount) > 0)) {
    throw notFound('سفارش اعتباریِ تسویه‌نشده با این کد پیدا نشد.');
  }
  return { order, plan };
}

function installmentDetails(order: Order, plan: PaymentPlanQuote, receiptIndices: number[], chequeCount: number) {
  const locked = new Set(receiptIndices);
  return plan.schedule.flatMap((item, index) => item.amount && item.amount > 0 ? [{
    index,
    amount: item.amount,
    dueDate: resolveInstallmentDueDate(order.createdAt, plan, index),
    locked: locked.has(index) || index < chequeCount,
  }] : []);
}

export const adminInstallmentScheduleRoutes: FastifyPluginAsync = async (app) => {
  app.addHook('preHandler', app.requirePermission('manage_orders'));
  const orderByCode = (code: string) => and(eq(schema.orders.orderCode, code), isNull(schema.orders.deletedAt));

  app.get('/admin/installment-schedules/:code', async (req) => {
    const { code } = params.parse(req.params);
    const [row] = await db.select().from(schema.orders).where(orderByCode(code)).limit(1);
    const { order, plan } = requirePlan(row);
    const [receipts, cheques] = await Promise.all([
      db.select({ index: schema.installmentReceipts.installmentIndex }).from(schema.installmentReceipts).where(eq(schema.installmentReceipts.orderId, order.id)),
      db.select({ id: schema.creditCheques.id }).from(schema.creditCheques).where(eq(schema.creditCheques.orderId, order.id)),
    ]);
    return {
      orderCode: order.orderCode,
      customerName: order.customerName,
      version: order.updatedAt.toISOString(),
      enableReminders: Boolean(plan.installmentReminderApproval),
      installments: installmentDetails(order, plan, receipts.map((r) => r.index), cheques.length),
    };
  });

  app.put('/admin/installment-schedules/:code', async (req) => {
    const { code } = params.parse(req.params);
    const body = scheduleWrite.parse(req.body);
    const actorId = req.currentUser!.id;
    await db.transaction(async (tx) => {
      const [row] = await tx.select().from(schema.orders).where(orderByCode(code)).for('update').limit(1);
      const { order, plan } = requirePlan(row);
      if (body.version !== order.updatedAt.toISOString()) throw conflict('سفارش تغییر کرده است. آن را دوباره بارگیری کنید.');
      const receipts = await tx.select({ index: schema.installmentReceipts.installmentIndex }).from(schema.installmentReceipts)
        .where(eq(schema.installmentReceipts.orderId, order.id));
      const cheques = await tx.select({ id: schema.creditCheques.id }).from(schema.creditCheques).where(eq(schema.creditCheques.orderId, order.id));
      const current = installmentDetails(order, plan, receipts.map((r) => r.index), cheques.length);
      const updates = new Map(body.installments.map((item) => [item.index, item]));
      if (updates.size !== body.installments.length || updates.size !== current.length || current.some((item) => !updates.has(item.index))) {
        throw badRequest('تاریخ و مبلغ همهٔ اقساط سفارش را وارد کنید.');
      }
      if (current.some((item) => item.locked && (updates.get(item.index)!.amount !== item.amount || updates.get(item.index)!.dueDate !== item.dueDate))) {
        throw badRequest('قسط دارای رسید یا چک ثبت‌شده قابل تغییر نیست.');
      }
      const total = current.reduce((sum, item) => sum + item.amount, 0);
      if (body.installments.reduce((sum, item) => sum + item.amount, 0) !== total) {
        throw badRequest('جمع مبالغ اقساط باید با جمع اقساط سفارش برابر باشد.');
      }
      const now = new Date();
      const next: PaymentPlanQuote = {
        ...plan,
        schedule: plan.schedule.map((item, index) => {
          const change = updates.get(index);
          if (!change) return item;
          return { ...item, amount: change.amount, dueDate: change.dueDate, dueLabel: formatPersianDueDate(change.dueDate),
            percent: item.amount === change.amount ? item.percent : null };
        }),
        installmentReminderApproval: body.enableReminders ? { actorId, approvedAt: now.toISOString() } : undefined,
      };
      await tx.update(schema.orders).set({ paymentPlan: next, updatedAt: now }).where(eq(schema.orders.id, order.id));
    });
    await logAction(actorId, 'update', 'installment_schedule', code, {
      installments: body.installments, enableReminders: body.enableReminders,
    });
    return { ok: true };
  });
};
