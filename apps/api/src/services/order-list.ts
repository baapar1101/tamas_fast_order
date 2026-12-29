import { and, asc, desc, eq, gte, isNull, lte, or, sql, type SQL } from 'drizzle-orm';
import type { AnyPgColumn } from 'drizzle-orm/pg-core';
import { ORDER_STATUSES, toLatinDigits, type OrderStatus } from '@tamas/shared';
import { z } from 'zod';
import { orders } from '../db/schema.js';

export const ORDER_SORTS = ['date', 'total', 'quantity', 'customer', 'payment', 'status'] as const;
export type OrderSort = (typeof ORDER_SORTS)[number];

export const orderFilterQuery = z.object({
  q: z.string().trim().max(200).optional(),
  status: z.enum([...ORDER_STATUSES, 'all']).default('all'),
  from: z.string().datetime().optional(),
  to: z.string().datetime().optional(),
  sort: z.enum(ORDER_SORTS).default('date'),
  dir: z.enum(['asc', 'desc']).default('desc'),
});

/** One spelling for a name: Arabic ي/ك as Persian, Persian digits as Latin, zero-width joiners as spaces. */
export function searchWords(text: string): string[] {
  return toLatinDigits(text)
    .replace(/ي/g, 'ی')
    .replace(/ك/g, 'ک')
    .split(/[\s\u200c\u200d]+/)
    .filter(Boolean);
}

const folded = (column: AnyPgColumn): SQL =>
  sql`translate(coalesce(${column}, ''), ${'يك۰۱۲۳۴۵۶۷۸۹٠١٢٣٤٥٦٧٨٩\u200c\u200d'}, ${'یک01234567890123456789  '})`;

/** Every word has to appear in the code, the customer, the phone or the store. */
export function orderSearch(q: string | undefined): SQL | undefined {
  const words = searchWords(q ?? '');
  if (!words.length) return undefined;
  const columns = [orders.orderCode, orders.customerName, orders.phone, orders.storeName];
  return and(...words.map((word) => {
    const pattern = `%${word.replace(/[\\%_]/g, '\\$&')}%`;
    return or(...columns.map((column) => sql`${folded(column)} ilike ${pattern}`));
  }));
}

export function orderFilters(q: { q?: string; status?: OrderStatus | 'all'; from?: string; to?: string }): SQL | undefined {
  return and(
    isNull(orders.deletedAt),
    q.status && q.status !== 'all' ? eq(orders.status, q.status) : undefined,
    q.from ? gte(orders.createdAt, new Date(q.from)) : undefined,
    q.to ? lte(orders.createdAt, new Date(q.to)) : undefined,
    orderSearch(q.q),
  );
}

/** Equal rows fall back to newest first, so a row never repeats or goes missing between pages. */
export function orderSorting({ sort, dir }: { sort: OrderSort; dir: 'asc' | 'desc' }): SQL[] {
  const column = {
    date: orders.createdAt,
    total: orders.total,
    quantity: orders.quantity,
    customer: folded(orders.customerName),
    payment: orders.paymentStatus,
    status: orders.status,
  }[sort];
  const first = dir === 'asc' ? asc(column) : desc(column);
  return sort === 'date' ? [first, desc(orders.id)] : [first, desc(orders.createdAt), desc(orders.id)];
}
