import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import {
  customerSettlementView,
  registerSettlementCheque,
  startDeposit,
  startSettlementPayment,
} from '../services/settlement-groups.js';

/** Persian and Arabic digits to ASCII, spaces removed. */
const latinDigits = (value: string) => value.replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0)).replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660)).replace(/\s+/g, '');

/** «سبد رزروهای من»: reserve invoices with a deposit and settle them together. */
const routes: FastifyPluginAsync = async (app) => {
  app.get('/settlement', { preHandler: [app.requireUser] }, async (req) => {
    return { ok: true, ...(await customerSettlementView(req.currentUser!.id)) };
  });

  app.post(
    '/settlement/deposit',
    { preHandler: [app.requireUser], config: { rateLimit: { max: 10, timeWindow: '1 minute' } } },
    async (req) => {
      const body = z.object({
        orderIds: z.array(z.coerce.number().int().positive()).min(1).max(20),
        method: z.enum(['gateway', 'wallet']),
        acceptTerms: z.boolean(),
      }).parse(req.body);
      return { ok: true, ...(await startDeposit(req.currentUser!, body, req.log)) };
    },
  );

  app.post(
    '/settlement/pay',
    { preHandler: [app.requireUser], config: { rateLimit: { max: 10, timeWindow: '1 minute' } } },
    async (req) => {
      const { method } = z.object({ method: z.enum(['gateway', 'wallet']) }).parse(req.body);
      return { ok: true, ...(await startSettlementPayment(req.currentUser!, method, req.log)) };
    },
  );

  app.post(
    '/settlement/cheques',
    { preHandler: [app.requireUser], config: { rateLimit: { max: 20, timeWindow: '10 minutes' } } },
    async (req) => {
      const user = req.currentUser!;
      const body = z.object({
        chequeNumber: z.string().transform(latinDigits).pipe(z.string().regex(/^\d{16}$/, 'شماره صیادی چک باید ۱۶ رقم باشد.')),
        bankName: z.string().trim().min(2).max(120),
        accountHolder: z.string().trim().max(160).optional(),
        imageUrl: z.string().trim().max(500).optional(),
        notes: z.string().trim().max(500).optional(),
      }).parse(req.body);
      const accountHolder = body.accountHolder || [user.name, user.lastName].filter(Boolean).join(' ').trim() || user.phone;
      return { ok: true, group: await registerSettlementCheque(user.id, { ...body, accountHolder }) };
    },
  );
};

export default routes;
