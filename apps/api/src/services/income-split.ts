import { sql } from 'drizzle-orm';
import { db } from '../db/client.js';

/**
 * How a period's sales divide between Tamas Market and Tamas Pay.
 *
 * Prices are cash prices. What an order's plan charges above that cash price
 * (cheque, weekly or credit markup, and a discounted product's price coming
 * back on non-cash plans) is Tamas Pay's income; the rest of the sale, less
 * the purchase cost frozen on its lines, is Tamas Market's. Orders placed
 * before plans recorded their cash price cannot be split and are counted apart.
 */
export interface IncomeSplitRow {
  total: number;
  planFinal: number | null;
  planCash: number | null;
  cost: number;
}

export interface IncomeSplit {
  orders: number;
  sales: number;
  cost: number;
  tamasPayIncome: number;
  tamasMarketIncome: number;
  /** Orders without a recorded cash price (placed before the switch), left out of the split. */
  unsplitOrders: number;
  unsplitSales: number;
}

export function splitIncome(rows: IncomeSplitRow[]): IncomeSplit {
  const result: IncomeSplit = { orders: 0, sales: 0, cost: 0, tamasPayIncome: 0, tamasMarketIncome: 0, unsplitOrders: 0, unsplitSales: 0 };
  for (const row of rows) {
    if (row.planFinal != null && row.planCash == null) {
      result.unsplitOrders += 1;
      result.unsplitSales += row.total;
      continue;
    }
    // No plan: a gateway or wallet purchase at the cash price.
    const tamasPay = row.planFinal == null ? 0 : Math.max(0, Math.min(row.total, row.planFinal - row.planCash!));
    result.orders += 1;
    result.sales += row.total;
    result.cost += row.cost;
    result.tamasPayIncome += tamasPay;
    result.tamasMarketIncome += row.total - tamasPay - row.cost;
  }
  return result;
}

/** Orders that count as sales: not cancelled, and paid or delivered, placed in [from, to). */
export async function incomeSplit(from: Date, to: Date): Promise<IncomeSplit> {
  const rows = await db.execute<{ total: string; plan_final: string | null; plan_cash: string | null; cost: string }>(sql`
    SELECT o.total,
           (o.payment_plan ->> 'finalAmount') AS plan_final,
           (o.payment_plan ->> 'cashAmount') AS plan_cash,
           COALESCE((SELECT SUM(i.cost_price * i.qty) FROM order_items i WHERE i.order_id = o.id), 0) AS cost
    FROM orders o
    WHERE o.deleted_at IS NULL
      AND o.status <> 'cancelled'
      AND (o.payment_status = 'paid' OR o.status = 'delivered')
      AND o.created_at >= ${from.toISOString()}::timestamptz AND o.created_at < ${to.toISOString()}::timestamptz
  `);
  const toNumber = (value: string | null) => value == null ? null : Number(value);
  return splitIncome([...rows].map((row) => ({
    total: Number(row.total),
    planFinal: toNumber(row.plan_final),
    planCash: toNumber(row.plan_cash),
    cost: Number(row.cost),
  })));
}
