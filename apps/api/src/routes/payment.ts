import type { FastifyPluginAsync } from 'fastify';
import { and, eq, ne } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../db/client.js';
import { orders, payments } from '../db/schema.js';
// @ts-ignore
import paymentGateway from '@tamas/payment';
import { applyWalletTransaction } from '../services/wallet.js';
import { acceptPaidOrder } from '../services/order-inventory.js';
import { quoteCartPaymentTerms } from '../services/cart-quote.js';
import { createGatewayPayment } from '../services/gateway-payment.js';
import { issueFirstPurchaseReward } from '../services/discounts.js';
import { paymentReturnUrl } from '../lib/sites.js';
import { assertCanViewPrices } from '../lib/price-visibility.js';
import { yaldaCartCanUseCredit, yaldaCreditBalance } from '../services/yalda-reward.js';
import { getPaymentTermsConfig } from '../services/payment-terms.js';
import { loyaltyBenefitsFor } from '../services/loyalty/index.js';
import { creditApprovalRequired, creditRefusal, creditStanding, planAllowed } from '../services/credit-standing.js';
import { CHEQUE_PLAN_PAYMENT_NOTE, confirmChequePlanUpfront } from '../services/cheque-plan.js';
import { getChequePlanConfig } from '../services/cheque-plan-config.js';
import { chequePlanRefusal, chequePlanStanding } from '../services/cheque-plan-state.js';
import { CHEQUE_PLAN_ID, CHEQUE_PLAN_MAX_LIMIT, WAREHOUSES, chequePlanPublic } from '@tamas/shared';
import { confirmSettlementPaymentInTx, markSettlementPaymentFailed } from '../services/settlement-groups.js';
import { invalidateCatalog } from '../services/catalog.js';

const routes: FastifyPluginAsync = async (app) => {
  app.addContentTypeParser('application/x-www-form-urlencoded', { parseAs: 'string' }, (_req, body, done) => {
    done(null, Object.fromEntries(new URLSearchParams(String(body))));
  });
  /** What the public Tamas Pay pages say about the phone cheque plan. */
  app.get('/payment/cheque-plan', async () => ({ ok: true, plan: chequePlanPublic(await getChequePlanConfig()) }));

  app.post('/payment/terms/quote', async (req) => {
    // The quote's amounts are the cart's prices: approved partners only.
    assertCanViewPrices(req);
    const body = z.object({
      items: z.array(z.object({
        productId: z.string().trim().min(1).max(80),
        qty: z.coerce.number().int().min(1).max(10_000),
        warehouse: z.enum(WAREHOUSES).optional(),
      })).min(1).max(200),
    }).parse(req.body);
    const userId = req.currentUser?.id;
    const terms = await getPaymentTermsConfig();
    // A customer without a limit yet sees the plan at the starting terms, locked.
    const chequeStanding = terms.chequePlan && userId ? await chequePlanStanding(db, userId) : null;
    const chequeAccess = terms.chequePlan
      ? chequeStanding?.access ?? { limit: CHEQUE_PLAN_MAX_LIMIT, days: terms.chequePlan.defaultDays }
      : undefined;
    const chequeRefusal = chequeStanding ? chequePlanRefusal(chequeStanding) : null;
    const [quote, credit] = await Promise.all([
      loyaltyBenefitsFor(userId).then((club) => quoteCartPaymentTerms(body.items, club, chequeAccess)),
      userId ? yaldaCreditBalance(db, userId) : null,
    ]);
    const yaldaCreditEligible = Boolean(credit && await yaldaCartCanUseCredit([...new Set(body.items.map((item) => item.productId))]));
    // Whether this customer may buy on credit, so checkout can disable the plans the order would refuse.
    const standing = userId && creditApprovalRequired(terms) ? await creditStanding(db, userId) : null;
    const creditAccess = standing ? {
      required: true,
      approved: standing.approved,
      status: standing.status,
      limit: standing.limit,
      remaining: standing.remaining,
      allowCheque: standing.allowCheque,
      allowWeekly: standing.allowWeekly,
      message: creditRefusal(standing, 1),
      blockedPlanIds: [...quote.plans, ...(quote.creditSplit?.plans ?? [])]
        .filter((plan) => !plan.chequePlan && !planAllowed(standing, plan)).map((plan) => plan.id),
    } : { required: false, approved: true, status: null, limit: 0, remaining: 0, allowCheque: true, allowWeekly: true, message: null, blockedPlanIds: [] as string[] };
    if (chequeRefusal) creditAccess.blockedPlanIds.push(CHEQUE_PLAN_ID);
    return { ok: true, ...quote, yaldaCreditEligible, creditAccess, chequeRefusal };
  });

  // Create a payment transaction and return the bank URL
  app.post(
    '/payment/create',
    { preHandler: [app.requireUser], config: { rateLimit: { max: 10, timeWindow: '1 minute' } } },
    async (req) => {
      const { orderId } = z.object({ orderId: z.coerce.number().int().positive() }).parse(req.body);
      return { ok: true, url: await createGatewayPayment(req.currentUser!.id, orderId, req.log) };
    }
  );

  // Callback from payment gateway (usually GET or POST)
  app.all('/payment/callback', async (req, reply) => {
    // Both GET query params and POST body could contain transid and status depending on bank
    const query = z.object({ transid: z.union([z.string(), z.number()]).transform(String).pipe(z.string().min(1).max(200)).optional() })
      .parse((req.method === 'POST' ? req.body : req.query) ?? {});
    const transid = query.transid;
    
    if (!transid) {
       return reply.redirect(paymentReturnUrl('order', { status: 'failed', error: 'missing_transid' }));
    }

    const [paymentRecord] = await db
      .select()
      .from(payments)
      .where(eq(payments.refId, transid))
      .limit(1);

    if (!paymentRecord) {
       return reply.redirect(paymentReturnUrl('order', { status: 'failed', error: 'invalid_transid' }));
    }

    const isWalletTopup = paymentRecord.note?.startsWith('wallet_topup:') && paymentRecord.userId;
    const settlementPaymentId = paymentRecord.note?.startsWith('settlement:') ? Number(paymentRecord.note.slice('settlement:'.length)) : null;
    const chequePlanUpfront = paymentRecord.note === CHEQUE_PLAN_PAYMENT_NOTE;
    // Tamas Pay's result/wallet page when it is configured, else the shop's.
    const returnKind = settlementPaymentId ? 'reservation' : isWalletTopup ? 'wallet' : 'order';

    if (paymentRecord.status === 'success') {
       return reply.redirect(paymentReturnUrl(returnKind, { status: 'success', orderId: paymentRecord.orderId, trackingCode: paymentRecord.trackingCode, ...(chequePlanUpfront ? { next: 'cheque' } : {}) }));
    }

    try {
      // Need to verify
      const verifyRes = await paymentGateway.Verify({
         amount: paymentRecord.amount,
         transid: transid,
      });

      const verifyData = verifyRes.data;

      if (verifyData && verifyData.status === 'success') {
        const trackingCode = verifyData.tracking_number || verifyData.code || transid;

        let shortage: string | null = null;
        const newlySettled = await db.transaction(async (tx) => {
           const claimed = await tx.update(payments)
             .set({ status: 'success', trackingCode, updatedAt: new Date() })
             .where(and(eq(payments.id, paymentRecord.id), ne(payments.status, 'success')))
             .returning({ id: payments.id });
           if (claimed.length === 0) return false;
             
           if (settlementPaymentId) {
             // A reservation deposit or a basket's upfront: never marks an order paid by itself.
             await confirmSettlementPaymentInTx(tx, settlementPaymentId, trackingCode);
             return true;
           }
           if (paymentRecord.orderId && chequePlanUpfront) {
             // Only the cash part and the fee: the order is final after its cheque and contract.
             shortage = await confirmChequePlanUpfront(tx, paymentRecord.orderId, {
               paymentId: paymentRecord.id, amount: paymentRecord.amount, method: 'gateway', reference: String(trackingCode),
             });
             return true;
           }
           if (paymentRecord.orderId) {
             shortage = await acceptPaidOrder(tx, paymentRecord.orderId);
             await tx.update(orders)
               .set({ paymentStatus: 'paid', updatedAt: new Date() })
               .where(eq(orders.id, paymentRecord.orderId));
           }
           if (isWalletTopup && paymentRecord.userId) {
             await applyWalletTransaction(tx, {
               userId: paymentRecord.userId,
               direction: 'credit',
               type: 'deposit',
               amount: paymentRecord.amount,
               description: 'شارژ آنلاین کیف پول',
               reference: trackingCode,
               idempotencyKey: `payment:${paymentRecord.id}`,
             });
           }
           return true;
        });

        if (!newlySettled) return reply.redirect(paymentReturnUrl(returnKind, { status: 'success', orderId: paymentRecord.orderId, ...(chequePlanUpfront ? { next: 'cheque' } : {}) }));
        if (settlementPaymentId) {
          invalidateCatalog();
          return reply.redirect(paymentReturnUrl('reservation', { status: 'success', trackingCode }));
        }

        if (paymentRecord.orderId) {
          invalidateCatalog();
          const [paidOrder] = await db.select().from(orders).where(eq(orders.id, paymentRecord.orderId)).limit(1);
          if (paidOrder) {
            // A cheque-plan order counts as paid when its cheque clears.
            if (!chequePlanUpfront) void issueFirstPurchaseReward(paidOrder.id).catch((err) => req.log.error({ err }, 'failed to issue first purchase reward'));
            const { sendTelegramNotification } = await import('../services/telegram.js');
            void sendTelegramNotification('payment.paid', {
              title: '✅ پرداخت آنلاین موفق',
              fields: [
                { label: 'شماره سفارش', value: paidOrder.orderCode },
                { label: 'مشتری', value: paidOrder.customerName },
                { label: 'مبلغ', value: `${paymentRecord.amount.toLocaleString('fa-IR')} تومان` },
                { label: 'کد پیگیری', value: trackingCode },
                ...(shortage ? [{ label: '⚠️ تأیید نشد', value: shortage }] : []),
              ],
            }).catch((err) => req.log.error({ err }, 'failed to send Telegram payment notification'));
            void import('../services/customer-messaging.js').then(({ sendCustomerNotification }) => sendCustomerNotification(
              paidOrder.userId,
              'payment.paid',
              '✅ پرداخت با موفقیت انجام شد',
              `پرداخت سفارش ${paidOrder.orderCode} به مبلغ ${paymentRecord.amount.toLocaleString('fa-IR')} تومان تأیید شد. کد پیگیری: ${trackingCode}`,
            )).catch((err) => req.log.error({ err }, 'failed to send customer Telegram payment notification'));
          }
        }
        if (isWalletTopup && paymentRecord.userId) {
          void import('../services/customer-messaging.js').then(({ sendCustomerNotification }) => sendCustomerNotification(
            paymentRecord.userId,
            'wallet.changed',
            '💳 کیف پول شارژ شد',
            `${paymentRecord.amount.toLocaleString('fa-IR')} تومان به کیف پول شما افزوده شد. موجودی جدید از بخش کیف پول قابل مشاهده است.`,
          )).catch((err) => req.log.error({ err }, 'failed to send customer Telegram wallet notification'));
        }

        return reply.redirect(paymentReturnUrl(returnKind, { status: 'success', orderId: paymentRecord.orderId, trackingCode, ...(chequePlanUpfront ? { next: 'cheque' } : {}) }));
      } else {
        await db.update(payments)
           .set({ status: 'failed', updatedAt: new Date() })
             .where(and(eq(payments.id, paymentRecord.id), ne(payments.status, 'success')));
        if (settlementPaymentId) await markSettlementPaymentFailed(settlementPaymentId);

        const { sendTelegramNotification } = await import('../services/telegram.js');
        void sendTelegramNotification('payment.failed', {
          title: '❌ پرداخت آنلاین ناموفق',
          fields: [
            { label: 'شناسه سفارش', value: paymentRecord.orderId },
            { label: 'مبلغ', value: `${paymentRecord.amount.toLocaleString('fa-IR')} تومان` },
            { label: 'خطا', value: verifyData?.code || 'verification_failed' },
          ],
        }).catch((notifyError) => req.log.error({ err: notifyError }, 'failed to send Telegram payment failure notification'));
        void import('../services/customer-messaging.js').then(({ sendCustomerNotification }) => sendCustomerNotification(
          paymentRecord.userId,
          'payment.failed',
          '❌ پرداخت ناموفق بود',
          `پرداخت ${paymentRecord.amount.toLocaleString('fa-IR')} تومان تأیید نشد. مبلغ کسرشده احتمالی طبق روال بانک بازگردانده می‌شود.`,
        )).catch((notifyError) => req.log.error({ err: notifyError }, 'failed to send customer Telegram payment failure notification'));
           
        return reply.redirect(paymentReturnUrl(returnKind, { status: 'failed', orderId: paymentRecord.orderId, error: verifyData?.code || 'verification_failed' }));
      }
    } catch (err) {
      req.log.error({ err }, 'Payment verify failed');
      
      await db.update(payments)
         .set({ status: 'failed', updatedAt: new Date() })
         .where(and(eq(payments.id, paymentRecord.id), ne(payments.status, 'success')));
      if (settlementPaymentId) await markSettlementPaymentFailed(settlementPaymentId).catch(() => {});

      const { sendTelegramNotification } = await import('../services/telegram.js');
      void sendTelegramNotification('payment.failed', {
        title: '❌ خطا در بررسی پرداخت',
        fields: [
          { label: 'شناسه سفارش', value: paymentRecord.orderId },
          { label: 'مبلغ', value: `${paymentRecord.amount.toLocaleString('fa-IR')} تومان` },
          { label: 'خطا', value: (err as Error).message },
        ],
      }).catch((notifyError) => req.log.error({ err: notifyError }, 'failed to send Telegram payment failure notification'));
      void import('../services/customer-messaging.js').then(({ sendCustomerNotification }) => sendCustomerNotification(
        paymentRecord.userId,
        'payment.failed',
        '❌ بررسی پرداخت ناموفق بود',
        `بررسی پرداخت ${paymentRecord.amount.toLocaleString('fa-IR')} تومان با خطا روبه‌رو شد. در صورت کسر وجه، مبلغ طبق روال بانک بازگردانده می‌شود.`,
      )).catch((notifyError) => req.log.error({ err: notifyError }, 'failed to send customer Telegram payment failure notification'));
         
      return reply.redirect(paymentReturnUrl(returnKind, { status: 'failed', orderId: paymentRecord.orderId, error: 'server_error' }));
    }
  });
};

export default routes;
