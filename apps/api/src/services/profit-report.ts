import type { PaymentPlanQuote } from '@tamas/shared';

/**
 * Two profits come out of one order:
 * - Tamas Pay earns the fee a customer pays for settling by cheque, weekly
 *   due dates, weekly credit or a mobile settlement period instead of cash.
 * - Tamas Market earns what the order sells for, less that fee, less the cost
 *   of the goods (frozen on each order line at checkout).
 * The payment plan saved on the order is the record of what the customer accepted.
 */
export type PayProfitType = 'cheque' | 'weekly' | 'credit_weekly' | 'daily';

export const PAY_PROFIT_TYPE_LABELS: Record<PayProfitType, string> = {
  cheque: 'چک ماهانه',
  weekly: 'سررسید هفتگی',
  credit_weekly: 'اعتباری هفتگی',
  daily: 'تسویه مدت‌دار موبایل',
};

export interface ProfitOrder {
  id: number;
  orderCode: string;
  createdAt: Date;
  status: string;
  paymentStatus: string;
  subtotal: number;
  total: number;
  plan: PaymentPlanQuote | null;
  items: Array<{ qty: number; price: number; costPrice: number }>;
}

export function payProfitType(plan: PaymentPlanQuote | null): PayProfitType | null {
  if (!plan) return null;
  if (plan.id === 'credit_weekly') return 'credit_weekly';
  if (plan.kind === 'daily') return 'daily';
  if (plan.kind === 'cheque') return plan.termWeeks ? 'weekly' : 'cheque';
  return null;
}

/** The non-cash fee on an order, a discount a plan gave instead, and the product discount it gave up. */
export function planFee(plan: PaymentPlanQuote | null): { fee: number; termDiscount: number; restoredDiscount: number } {
  if (!payProfitType(plan)) return { fee: 0, termDiscount: 0, restoredDiscount: 0 };
  const restoredDiscount = Math.max(0, plan!.restoredDiscountAmount ?? 0);
  const adjustment = (plan!.adjustmentAmount ?? plan!.finalAmount - plan!.baseAmount) - restoredDiscount;
  return { fee: Math.max(0, adjustment), termDiscount: Math.max(0, -adjustment), restoredDiscount };
}

/** Paid in full or delivered: the profit is earned, not only expected. */
const isRealized = (order: ProfitOrder) => order.paymentStatus === 'paid' || order.status === 'delivered';

export interface PayProfitLine {
  id: number;
  orderCode: string;
  createdAt: string;
  type: PayProfitType;
  planLabel: string;
  baseAmount: number;
  fee: number;
  termDiscount: number;
  restoredDiscount: number;
  realized: boolean;
}

export interface MarketProfitLine {
  id: number;
  orderCode: string;
  createdAt: string;
  /** Catalogue prices of the lines. */
  listAmount: number;
  /** What the order sells for, without the Tamas Pay fee. */
  revenue: number;
  cost: number;
  profit: number;
  /** Lines sold without a recorded cost: their profit is overstated. */
  missingCostLines: number;
  realized: boolean;
}

const sumOf = <T>(rows: T[], pick: (row: T) => number) => rows.reduce((total, row) => total + pick(row), 0);

function payTotals(lines: PayProfitLine[]) {
  const fee = sumOf(lines, (line) => line.fee);
  const termDiscount = sumOf(lines, (line) => line.termDiscount);
  const realizedFee = sumOf(lines, (line) => (line.realized ? line.fee : 0));
  return {
    orders: lines.length,
    baseAmount: sumOf(lines, (line) => line.baseAmount),
    fee,
    termDiscount,
    restoredDiscount: sumOf(lines, (line) => line.restoredDiscount),
    net: fee - termDiscount,
    realizedFee,
    expectedFee: fee - realizedFee,
  };
}

function marketTotals(lines: MarketProfitLine[]) {
  const revenue = sumOf(lines, (line) => line.revenue);
  const profit = sumOf(lines, (line) => line.profit);
  const realizedProfit = sumOf(lines, (line) => (line.realized ? line.profit : 0));
  return {
    orders: lines.length,
    listAmount: sumOf(lines, (line) => line.listAmount),
    revenue,
    cost: sumOf(lines, (line) => line.cost),
    profit,
    marginPercent: revenue > 0 ? Math.round((profit * 1000) / revenue) / 10 : 0,
    realizedProfit,
    expectedProfit: profit - realizedProfit,
    missingCostLines: sumOf(lines, (line) => line.missingCostLines),
  };
}

export function summarizeProfit(orders: ProfitOrder[]) {
  const payLines: PayProfitLine[] = [];
  const marketLines: MarketProfitLine[] = [];
  for (const order of orders) {
    const realized = isRealized(order);
    const createdAt = order.createdAt.toISOString();
    const { fee, termDiscount, restoredDiscount } = planFee(order.plan);
    const type = payProfitType(order.plan);
    if (type) {
      payLines.push({
        id: order.id, orderCode: order.orderCode, createdAt, type, planLabel: order.plan!.label,
        baseAmount: order.plan!.baseAmount, fee, termDiscount, restoredDiscount, realized,
      });
    }
    const cost = sumOf(order.items, (item) => item.costPrice * item.qty);
    const revenue = order.total - fee;
    marketLines.push({
      id: order.id, orderCode: order.orderCode, createdAt,
      listAmount: order.subtotal,
      revenue,
      cost,
      profit: revenue - cost,
      missingCostLines: order.items.filter((item) => item.costPrice <= 0).length,
      realized,
    });
  }
  const payTypes = (Object.keys(PAY_PROFIT_TYPE_LABELS) as PayProfitType[])
    .map((type) => ({ type, label: PAY_PROFIT_TYPE_LABELS[type], ...payTotals(payLines.filter((line) => line.type === type)) }))
    .filter((row) => row.orders > 0);
  return {
    pay: { totals: payTotals(payLines), types: payTypes, lines: payLines },
    market: { totals: marketTotals(marketLines), lines: marketLines },
  };
}

export type ProfitReport = ReturnType<typeof summarizeProfit>;
