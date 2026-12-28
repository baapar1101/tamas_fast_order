import type { LoyaltyGroup, LoyaltySpend } from '@tamas/shared';

/**
 * In-store invoices (Sepidar) as club purchases. A site order is usually
 * invoiced in Sepidar as well, so an invoice that is really a site order must
 * not count a second time.
 */
export interface InStoreInvoice {
  id: number;
  userId: number;
  kind: 'invoice' | 'return';
  date: Date;
  netRial: number;
  saleType: string;
  description: string;
  lines: { code: string; quantity: number; netRial: number }[];
}

export interface SiteOrderForMatch {
  id: number;
  orderCode: string;
  userId: number;
  createdAt: Date;
  /** Every amount the order may have been invoiced at: its total, and its goods after the discount. */
  amounts: number[];
  lines: { sku: string | null; qty: number }[];
}

const DAY_MS = 86_400_000;
/** Invoices are written at or after the order, sometimes days later when stock or payment takes time. */
const MATCH_BEFORE_DAYS = 1;
const MATCH_AFTER_DAYS = 14;
/** Rounding between the two systems, in toman. */
const AMOUNT_TOLERANCE = 1_000;

const lineKey = (lines: { code: string; qty: number }[]) => {
  const byCode = new Map<string, number>();
  for (const line of lines) byCode.set(line.code, (byCode.get(line.code) ?? 0) + line.qty);
  return [...byCode].sort(([a], [b]) => a.localeCompare(b)).map(([code, qty]) => `${code}x${qty}`).join('|');
};

/** Ids of the invoices that are site orders. Each order explains at most one invoice. */
export function siteOrderInvoices(invoices: InStoreInvoice[], orders: SiteOrderForMatch[]): Set<number> {
  const byUser = new Map<number, SiteOrderForMatch[]>();
  for (const order of orders) byUser.set(order.userId, [...(byUser.get(order.userId) ?? []), order]);
  const matched = new Set<number>();
  const used = new Set<number>();
  const strength = (invoice: InStoreInvoice, order: SiteOrderForMatch): number => {
    if (invoice.description.includes(order.orderCode)) return 3;
    const gap = invoice.date.getTime() - order.createdAt.getTime();
    if (gap < -MATCH_BEFORE_DAYS * DAY_MS || gap > MATCH_AFTER_DAYS * DAY_MS) return 0;
    const sameLines = order.lines.length > 0 && order.lines.every((line) => line.sku)
      && lineKey(order.lines.map((line) => ({ code: line.sku!, qty: line.qty }))) === lineKey(invoice.lines.map((line) => ({ code: line.code, qty: line.quantity })));
    if (sameLines) return 2;
    return order.amounts.some((amount) => Math.abs(amount - invoice.netRial / 10) <= AMOUNT_TOLERANCE) ? 1 : 0;
  };
  const candidates = invoices.filter((invoice) => invoice.kind === 'invoice').flatMap((invoice) =>
    (byUser.get(invoice.userId) ?? []).map((order) => ({
      invoice, order, strength: strength(invoice, order), gap: Math.abs(invoice.date.getTime() - order.createdAt.getTime()),
    }))).filter((pair) => pair.strength > 0);
  candidates.sort((a, b) => b.strength - a.strength || a.gap - b.gap || a.invoice.id - b.invoice.id);
  for (const { invoice, order } of candidates) {
    if (matched.has(invoice.id) || used.has(order.id)) continue;
    matched.add(invoice.id);
    used.add(order.id);
  }
  return matched;
}

/** A line's group: the site product with the same code, else the invoice's sale type. */
export function inStoreLineGroup(code: string, saleType: string, groupBySku: ReadonlyMap<string, LoyaltyGroup | null>): LoyaltyGroup | null {
  const known = groupBySku.get(code);
  if (known) return known;
  if (/موبایل|تلفن همراه|گوشی/.test(saleType)) return 'mobile';
  return /جانبی/.test(saleType) ? 'accessory' : null;
}

/** Toman per customer: invoices that are not site orders, less returns. */
export function inStoreSpend(
  invoices: InStoreInvoice[],
  siteInvoices: ReadonlySet<number>,
  groupBySku: ReadonlyMap<string, LoyaltyGroup | null>,
): Map<number, LoyaltySpend> {
  const rial = new Map<number, LoyaltySpend>();
  for (const invoice of invoices) {
    if (siteInvoices.has(invoice.id)) continue;
    const sign = invoice.kind === 'return' ? -1 : 1;
    const total = rial.get(invoice.userId) ?? { mobile: 0, accessory: 0 };
    for (const line of invoice.lines) {
      const group = inStoreLineGroup(line.code, invoice.saleType, groupBySku);
      if (group) total[group] += sign * line.netRial;
    }
    rial.set(invoice.userId, total);
  }
  return new Map([...rial].map(([userId, spend]) => [userId, { mobile: Math.round(spend.mobile / 10), accessory: Math.round(spend.accessory / 10) }]));
}
