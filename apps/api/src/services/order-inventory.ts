import { and, eq, inArray, isNull } from 'drizzle-orm';
import { WAREHOUSE_LABELS, type OrderStatus, type Warehouse } from '@tamas/shared';
import { db } from '../db/client.js';
import { inventoryReservations, orderItems, orders, products } from '../db/schema.js';
import { AppError, conflict, notFound } from '../lib/errors.js';
import { invalidateCatalog } from './catalog.js';
import { refundWalletOrder } from './wallet.js';
import { assertChequePlanFinal, syncChequePlanRelease } from './cheque-plan-state.js';
import {
  allocateInventory,
  decideInventoryTransition,
  type InventoryQuantities,
  type InventoryTransitionEffect,
} from './inventory-policy.js';

type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];
type Reader = Transaction | typeof db;
type ProductRow = typeof products.$inferSelect;
type StockNeed = { product: ProductRow; quantities: InventoryQuantities };
type OrderRef = Pick<typeof orders.$inferSelect, 'id' | 'orderCode'>;

/** A warehouse does not have what an order needs; tells callers it apart from other refusals. */
export class StockShortageError extends AppError {
  constructor(message: string, productId: string, available: number) {
    super(message, 409, 'conflict', { productId, available });
  }
}

/** What an order's lines need from each product; a bundle needs its parts. Products gone from the catalogue are skipped. */
async function orderStockNeeds(reader: Reader, orderId: number, lock: boolean): Promise<StockNeed[]> {
  const items = await reader.select({ productId: orderItems.productId, warehouse: orderItems.warehouse, qty: orderItems.qty })
    .from(orderItems).where(eq(orderItems.orderId, orderId));
  const byCode = new Map<string, ProductRow>();
  const load = async (codes: string[]) => {
    const missing = [...new Set(codes)].filter((code) => !byCode.has(code));
    if (!missing.length) return;
    const query = reader.select().from(products).where(inArray(products.productId, missing)).orderBy(products.id);
    for (const product of lock ? await query.for('update') : await query) byCode.set(product.productId, product);
  };
  await load(items.map((item) => item.productId));
  await load([...byCode.values()].flatMap((product) => (product.type === 'bundle' ? product.bundleItems ?? [] : []).map((part) => part.productId)));

  const needs = new Map<number, StockNeed>();
  const add = (product: ProductRow | undefined, warehouse: Warehouse, qty: number) => {
    if (!product) return;
    const need = needs.get(product.id) ?? { product, quantities: { kerman: 0, tehran: 0, site: 0 } };
    need.quantities[warehouse] += qty;
    needs.set(product.id, need);
  };
  for (const item of items) {
    const product = byCode.get(item.productId);
    if (product?.type === 'bundle' && product.bundleItems?.length) {
      for (const part of product.bundleItems) add(byCode.get(part.productId), item.warehouse, item.qty * part.qty);
    } else add(product, item.warehouse, item.qty);
  }
  return [...needs.values()].sort((a, b) => a.product.id - b.product.id);
}

/** Which warehouse each need comes out of. Throws when one of them does not have enough. */
function allocateNeeds(needs: StockNeed[], orderCode: string) {
  return needs.map(({ product, quantities }) => {
    const { allocation } = allocateInventory(product, quantities);
    const available: InventoryQuantities = { kerman: product.kermanStock, tehran: product.tehranStock, site: product.stock };
    for (const warehouse of ['kerman', 'tehran', 'site'] as const) {
      if (allocation[warehouse] <= available[warehouse]) continue;
      throw new StockShortageError(
        `موجودی «${product.title}${product.color ? ` ${product.color}` : ''}» در ${WAREHOUSE_LABELS[warehouse]} ${available[warehouse].toLocaleString('fa-IR')} عدد است و برای سفارش ${orderCode} (${allocation[warehouse].toLocaleString('fa-IR')} عدد) کافی نیست.`,
        product.productId,
        available[warehouse],
      );
    }
    return { product, allocation };
  });
}

/** Throws when a not-yet-accepted order can no longer be filled, so nobody pays for goods that sold out meanwhile. */
export async function assertOrderInStock(reader: Reader, order: OrderRef & { status: OrderStatus }): Promise<void> {
  if (order.status !== 'new') return;
  const [held] = await reader.select({ id: inventoryReservations.id }).from(inventoryReservations)
    .where(and(eq(inventoryReservations.orderId, order.id), inArray(inventoryReservations.status, ['reserved', 'committed']))).limit(1);
  if (!held) allocateNeeds(await orderStockNeeds(reader, order.id, false), order.orderCode);
}

/**
 * Takes an order's goods out of the warehouses: for good once it is accepted
 * (`committed`), or held for a reservation basket whose deposit is paid
 * (`reserved`). Goods the order already holds are not taken twice.
 */
export async function takeOrderStock(tx: Transaction, order: OrderRef, status: 'reserved' | 'committed'): Promise<void> {
  const now = new Date();
  const held = await tx.select().from(inventoryReservations)
    .where(and(eq(inventoryReservations.orderId, order.id), inArray(inventoryReservations.status, ['reserved', 'committed'])))
    .for('update');
  if (held.length > 0) {
    if (status === 'committed') {
      await tx.update(inventoryReservations).set({ status: 'committed', committedAt: now, updatedAt: now })
        .where(and(eq(inventoryReservations.orderId, order.id), eq(inventoryReservations.status, 'reserved')));
    }
    return;
  }

  const allocations = allocateNeeds(await orderStockNeeds(tx, order.id, true), order.orderCode);
  const rows: Array<typeof inventoryReservations.$inferInsert> = [];
  for (const { product, allocation } of allocations) {
    const kermanStock = product.kermanStock - allocation.kerman;
    const tehranStock = product.tehranStock - allocation.tehran;
    await tx.update(products).set({
      kermanStock,
      tehranStock,
      stock: product.kermanStock + product.tehranStock > 0 ? kermanStock + tehranStock : product.stock - allocation.site,
      updatedAt: now,
    }).where(eq(products.id, product.id));
    for (const warehouse of ['kerman', 'tehran', 'site'] as const) {
      if (allocation[warehouse] <= 0) continue;
      rows.push({ orderId: order.id, productId: product.id, warehouse, quantity: allocation[warehouse], status, committedAt: status === 'committed' ? now : null });
    }
  }
  // Rows released earlier would clash with the new ones.
  await tx.delete(inventoryReservations).where(eq(inventoryReservations.orderId, order.id));
  if (rows.length > 0) await tx.insert(inventoryReservations).values(rows);
}

export interface OrderStatusTransitionResult {
  order: typeof orders.$inferSelect;
  previousStatus: OrderStatus;
  inventoryEffect: InventoryTransitionEffect;
}

/** Puts back everything an order took, whether it was only held or already accepted. */
async function restoreOrderStock(tx: Transaction, orderId: number): Promise<void> {
  const reservations = await tx
    .select()
    .from(inventoryReservations)
    .where(and(eq(inventoryReservations.orderId, orderId), inArray(inventoryReservations.status, ['reserved', 'committed'])))
    .for('update');
  if (reservations.length === 0) return;

  const productIds = [...new Set(reservations.map((row) => row.productId))].sort((a, b) => a - b);
  const productRows = await tx.select().from(products).where(inArray(products.id, productIds)).orderBy(products.id).for('update');
  const byId = new Map(productRows.map((product) => [product.id, product]));
  const restores = new Map<number, InventoryQuantities>();
  for (const reservation of reservations) {
    const quantities = restores.get(reservation.productId) ?? { kerman: 0, tehran: 0, site: 0 };
    quantities[reservation.warehouse] += reservation.quantity;
    restores.set(reservation.productId, quantities);
  }

  for (const [productId, quantity] of restores) {
    const product = byId.get(productId);
    if (!product) throw conflict('یکی از کالاهای رزروشده دیگر در انبار پیدا نشد.');
    const nextKerman = product.kermanStock + quantity.kerman;
    const nextTehran = product.tehranStock + quantity.tehran;
    const usesSplitStock = product.kermanStock + product.tehranStock > 0 || quantity.kerman + quantity.tehran > 0;
    await tx.update(products).set({
      kermanStock: nextKerman,
      tehranStock: nextTehran,
      stock: usesSplitStock ? nextKerman + nextTehran : product.stock + quantity.site,
      updatedAt: new Date(),
    }).where(eq(products.id, productId));
  }

  const now = new Date();
  await tx.update(inventoryReservations).set({ status: 'released', releasedAt: now, updatedAt: now })
    .where(inArray(inventoryReservations.id, reservations.map((row) => row.id)));
}

export async function transitionOrderStatusInTransaction(
  tx: Transaction,
  orderId: number,
  nextStatus: OrderStatus,
): Promise<OrderStatusTransitionResult> {
  const [current] = await tx.select().from(orders)
    .where(and(eq(orders.id, orderId), isNull(orders.deletedAt)))
    .for('update')
    .limit(1);
  if (!current) throw notFound('سفارش پیدا نشد.');

  const previousStatus = current.status;
  const decision = decideInventoryTransition(previousStatus, nextStatus);
  if (!decision.valid) {
    if (decision.reason === 'cancelled_is_terminal') {
      throw conflict('سفارش لغوشده قابل فعال‌سازی مجدد نیست؛ یک سفارش جدید ثبت کنید.');
    }
    throw conflict('سفارش تأییدشده را نمی‌توان دوباره به «در انتظار تایید» برگرداند؛ اگر لازم است آن را لغو کنید.');
  }
  if (previousStatus !== nextStatus) await assertChequePlanFinal(tx, orderId, nextStatus);
  const inventoryEffect = decision.effect;
  const now = new Date();

  if (inventoryEffect === 'release') await restoreOrderStock(tx, orderId);
  if (inventoryEffect === 'commit') await takeOrderStock(tx, current, 'committed');

  const [updated] = previousStatus === nextStatus
    ? [current]
    : await tx.update(orders).set({ status: nextStatus, updatedAt: now })
        .where(eq(orders.id, orderId)).returning();
  if (!updated) throw notFound('سفارش پیدا نشد.');
  if (nextStatus === 'cancelled' && previousStatus !== 'cancelled') {
    await refundWalletOrder(tx, updated);
    await syncChequePlanRelease(tx, orderId);
  }

  return { order: updated, previousStatus, inventoryEffect };
}

const PAID_SHORT_NOTE = 'پرداخت انجام شد، ولی موجودی کافی نبود و سفارش تأیید نشد. با مشتری هماهنگ کنید.';

/**
 * Accepts an order whose online payment just arrived. The money is already
 * taken, so if the goods sold out meanwhile the order stays waiting for staff
 * with a note, instead of the payment being thrown away. Returns the shortage.
 */
export function acceptPaidOrder(tx: Transaction, orderId: number): Promise<string | null> {
  return withShortageNote(tx, orderId, (savepoint) => transitionOrderStatusInTransaction(savepoint, orderId, 'confirmed'));
}

/** Holds the goods of an order that is paid for but waits for other steps, with the same care for a shortage. */
export function holdPaidOrder(tx: Transaction, order: OrderRef): Promise<string | null> {
  return withShortageNote(tx, order.id, (savepoint) => takeOrderStock(savepoint, order, 'reserved'));
}

async function withShortageNote(tx: Transaction, orderId: number, work: (savepoint: Transaction) => Promise<unknown>): Promise<string | null> {
  try {
    await tx.transaction(work);
    return null;
  } catch (err) {
    if (!(err instanceof StockShortageError)) throw err;
    const [order] = await tx.select({ note: orders.note }).from(orders).where(eq(orders.id, orderId)).limit(1);
    const note = `${PAID_SHORT_NOTE} ${err.message}`;
    await tx.update(orders).set({ note: order?.note ? `${order.note}\n${note}` : note }).where(eq(orders.id, orderId));
    return err.message;
  }
}

export async function transitionOrderStatus(orderId: number, nextStatus: OrderStatus): Promise<OrderStatusTransitionResult> {
  const result = await db.transaction((tx) => transitionOrderStatusInTransaction(tx, orderId, nextStatus));
  if (result.inventoryEffect !== 'none') invalidateCatalog();
  if (result.previousStatus !== result.order.status) notifyCustomerOrderStatus(result);
  return result;
}

export async function transitionOrdersStatus(orderIds: number[], nextStatus: OrderStatus): Promise<OrderStatusTransitionResult[]> {
  const ids = [...new Set(orderIds)].sort((a, b) => a - b);
  const results = await db.transaction(async (tx) => {
    const changed: OrderStatusTransitionResult[] = [];
    for (const id of ids) {
      const result = await transitionOrderStatusInTransaction(tx, id, nextStatus);
      if (result.previousStatus !== result.order.status) changed.push(result);
    }
    return changed;
  });
  if (results.some((result) => result.inventoryEffect !== 'none')) invalidateCatalog();
  for (const result of results) notifyCustomerOrderStatus(result);
  return results;
}

const ORDER_STATUS_LABELS: Record<OrderStatus, string> = {
  new: 'جدید',
  confirmed: 'تأییدشده',
  preparing: 'در حال آماده‌سازی',
  shipped: 'ارسال‌شده',
  delivered: 'تحویل‌شده',
  cancelled: 'لغوشده',
};

function notifyCustomerOrderStatus(result: OrderStatusTransitionResult): void {
  const order = result.order;
  void import('./customer-messaging.js').then(({ sendCustomerNotification }) => sendCustomerNotification(
    order.userId,
    'order.status_changed',
    '📦 وضعیت سفارش تغییر کرد',
    `وضعیت سفارش ${order.orderCode} به «${ORDER_STATUS_LABELS[order.status]}» تغییر کرد.`,
  )).catch((err) => console.error('[Customer Telegram] order.status_changed failed:', err));

  if (result.previousStatus !== 'cancelled' && order.status === 'cancelled' && order.paymentMethod === 'wallet') {
    void import('./customer-messaging.js').then(({ sendCustomerNotification }) => sendCustomerNotification(
      order.userId,
      'wallet.changed',
      '↩️ بازگشت وجه به کیف پول',
      `${order.total.toLocaleString('fa-IR')} تومان بابت لغو سفارش ${order.orderCode} به کیف پول شما بازگشت.`,
    )).catch((err) => console.error('[Customer Telegram] wallet refund failed:', err));
  }
}
