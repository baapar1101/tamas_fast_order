import { eq, sql } from 'drizzle-orm';
import { db } from '../db/client.js';
import { orders } from '../db/schema.js';
import { invalidateCatalog } from './catalog.js';
import { transitionOrderStatusInTransaction } from './order-inventory.js';

/** A bank session can outlast the 10 minutes: wait this long after the customer went to the bank. */
export const GATEWAY_GRACE_MINUTES = 30;

const AUTO_CANCEL_NOTE = 'لغو خودکار: پرداخت در مهلت ۱۰ دقیقه انجام نشد و کالاها به موجودی برگشت.';

interface ExpireLog {
  info: (obj: unknown, msg?: string) => void;
  warn: (obj: unknown, msg?: string) => void;
}

/**
 * Cancels customer invoices whose 10-minute payment window ran out with no
 * payment step, and returns their reserved stock. An invoice is left alone
 * while its customer is at the bank (an online payment or a reservation
 * deposit started within the last half hour), once a cheque was registered,
 * or once it joined a reservation basket. The customer gets no message; the
 * invoice shows as cancelled in their orders.
 */
export async function expireUnpaidOrders(log?: ExpireLog, now = new Date()): Promise<number> {
  const graceStart = new Date(now.getTime() - GATEWAY_GRACE_MINUTES * 60_000).toISOString();
  const due = (await db.execute(sql`
    select o.id
    from orders o
    where o.payment_due_at is not null and o.payment_due_at <= ${now.toISOString()}
      and o.status = 'new' and o.payment_status = 'unpaid' and o.deleted_at is null
      and not exists (select 1 from settlement_group_orders sgo where sgo.order_id = o.id)
      and not exists (select 1 from credit_cheques c where c.order_id = o.id)
      and not exists (
        select 1 from payments p
        where p.order_id = o.id and p.gateway <> 'card_to_card' and p.gateway <> 'wallet' and p.created_at >= ${graceStart})
      and not exists (
        select 1 from settlement_payments sp
        where sp.status = 'pending' and sp.created_at >= ${graceStart} and sp.order_ids @> to_jsonb(o.id))
    order by o.payment_due_at
    limit 100`)) as unknown as Array<{ id: number }>;

  let cancelled = 0;
  for (const { id } of due) {
    try {
      const done = await db.transaction(async (tx) => {
        // Re-check under the row lock: a payment may have landed since the scan.
        const [order] = await tx.select({ status: orders.status, paymentStatus: orders.paymentStatus, paymentDueAt: orders.paymentDueAt, note: orders.note })
          .from(orders).where(eq(orders.id, id)).for('update').limit(1);
        if (!order || order.status !== 'new' || order.paymentStatus !== 'unpaid' || !order.paymentDueAt || order.paymentDueAt > now) return false;
        await transitionOrderStatusInTransaction(tx, id, 'cancelled');
        await tx.update(orders).set({
          paymentDueAt: null,
          note: order.note ? `${order.note}\n${AUTO_CANCEL_NOTE}` : AUTO_CANCEL_NOTE,
        }).where(eq(orders.id, id));
        return true;
      });
      if (done) cancelled += 1;
    } catch (err) {
      log?.warn({ err, orderId: id }, 'unpaid invoice auto-cancel failed');
    }
  }
  if (cancelled) {
    invalidateCatalog();
    log?.info({ cancelled }, 'unpaid invoices cancelled after the payment window');
  }
  return cancelled;
}
