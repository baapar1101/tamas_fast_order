import { and, eq, gte, inArray, isNull, lt, ne, or, sql, type SQL } from 'drizzle-orm';
import type { LoyaltyConfig, LoyaltyGroup, LoyaltySpend } from '@tamas/shared';
import { db } from '../../db/client.js';
import { orderItems, orders, products, sepidarDocuments, sepidarParties, users } from '../../db/schema.js';
import { loyaltyGroupOf, loyaltyGroups, type LoyaltyGroupMap } from './groups.js';
import { inStoreSpend, siteOrderInvoices, type InStoreInvoice, type SiteOrderForMatch } from './in-store.js';

type SpendConfig = Pick<LoyaltyConfig, 'startsAt' | 'endsAt' | 'orderBasis' | 'includeSepidar'>;

/** Placed but unconfirmed orders are not purchases yet, and cancelled ones never are. */
function countedOrders(config: Pick<LoyaltyConfig, 'orderBasis'>): SQL {
  const alive = and(isNull(orders.deletedAt), ne(orders.status, 'cancelled'))!;
  if (config.orderBasis === 'paid') return and(alive, eq(orders.paymentStatus, 'paid'))!;
  if (config.orderBasis === 'paid_or_delivered') return and(alive, or(eq(orders.paymentStatus, 'paid'), eq(orders.status, 'delivered')))!;
  return and(alive, ne(orders.status, 'new'))!;
}

const inList = (column: unknown, values: Iterable<string | number>): SQL => {
  const list = [...values];
  return list.length ? sql`${column} IN (${sql.join(list.map((value) => sql`${value}`), sql`, `)})` : sql`false`;
};

/**
 * What each customer bought on the site in the window, per group. The amount
 * is the goods' price after discounts: a code's discount is shared over the
 * lines, and plan fees are left out.
 */
async function siteSpend(config: SpendConfig, groups: LoyaltyGroupMap, userId?: number): Promise<Map<number, LoyaltySpend>> {
  const net = sql`${orderItems.price}::numeric * ${orderItems.qty} * GREATEST(0, ${orders.subtotal} - ${orders.discountAmount}) / NULLIF(${orders.subtotal}, 0)`;
  const isMobile = sql`(${inList(products.categoryId, groups.mobileCategoryIds)} OR ${inList(products.productId, groups.mobileBundleIds)})`;
  const rows = await db.select({
    userId: orders.userId,
    mobile: sql<string>`COALESCE(FLOOR(SUM(${net}) FILTER (WHERE ${isMobile})), 0)`,
    accessory: sql<string>`COALESCE(FLOOR(SUM(${net}) FILTER (WHERE NOT ${isMobile})), 0)`,
  }).from(orders)
    .innerJoin(orderItems, eq(orderItems.orderId, orders.id))
    .innerJoin(products, eq(products.productId, orderItems.productId))
    .where(and(
      countedOrders(config),
      gte(orders.createdAt, new Date(config.startsAt)),
      lt(orders.createdAt, new Date(config.endsAt)),
      sql`${products.categoryId} IS NOT NULL`,
      userId == null ? sql`${orders.userId} IS NOT NULL` : eq(orders.userId, userId),
    ))
    .groupBy(orders.userId);
  return new Map(rows.map((row) => [row.userId!, { mobile: Number(row.mobile), accessory: Number(row.accessory) }]));
}

const DAY_MS = 86_400_000;

async function sepidarSpend(config: SpendConfig, groups: LoyaltyGroupMap, userId?: number): Promise<Map<number, LoyaltySpend>> {
  const start = new Date(config.startsAt);
  const end = new Date(config.endsAt);
  const documents = await db.select({
    id: sepidarDocuments.id, userId: users.id, kind: sepidarDocuments.kind, date: sepidarDocuments.date,
    netRial: sepidarDocuments.netRial, data: sepidarDocuments.data,
  }).from(sepidarDocuments)
    .innerJoin(sepidarParties, and(eq(sepidarParties.source, sepidarDocuments.source), eq(sepidarParties.partyId, sepidarDocuments.partyId)))
    .innerJoin(users, or(
      and(eq(sepidarParties.linkMode, 'manual'), eq(sepidarParties.userId, users.id)),
      and(eq(sepidarParties.linkMode, 'auto'), sql`${sepidarParties.matchMobiles} @> ARRAY[${users.phone}]::text[]`),
    ))
    .where(and(
      inArray(sepidarDocuments.kind, ['invoice', 'return']),
      gte(sepidarDocuments.date, start), lt(sepidarDocuments.date, end),
      isNull(users.deletedAt),
      userId == null ? undefined : eq(users.id, userId),
    ));
  if (!documents.length) return new Map();
  const invoices = documents.map<InStoreInvoice>((row) => {
    const data = row.data as { saleType?: string; description?: string; lines?: { code?: string; quantity?: number; netRial?: number }[] };
    return {
      id: row.id, userId: row.userId, kind: row.kind as 'invoice' | 'return', date: row.date, netRial: row.netRial,
      saleType: data.saleType ?? '', description: data.description ?? '',
      lines: (data.lines ?? []).map((line) => ({ code: line.code ?? '', quantity: Number(line.quantity ?? 0), netRial: Number(line.netRial ?? 0) })),
    };
  });

  // Orders from just before the window too: their invoice may fall inside it.
  const userIds = [...new Set(invoices.map((invoice) => invoice.userId))];
  const orderRows = await db.select({
    id: orders.id, orderCode: orders.orderCode, userId: orders.userId, createdAt: orders.createdAt,
    total: orders.total, subtotal: orders.subtotal, discountAmount: orders.discountAmount,
  }).from(orders).where(and(
    countedOrders(config), inArray(orders.userId, userIds),
    gte(orders.createdAt, new Date(start.getTime() - 15 * DAY_MS)), lt(orders.createdAt, end),
  ));
  const itemRows = orderRows.length
    ? await db.select({ orderId: orderItems.orderId, sku: orderItems.sku, qty: orderItems.qty }).from(orderItems)
      .where(inArray(orderItems.orderId, orderRows.map((row) => row.id)))
    : [];
  const linesByOrder = new Map<number, { sku: string | null; qty: number }[]>();
  for (const item of itemRows) linesByOrder.set(item.orderId, [...(linesByOrder.get(item.orderId) ?? []), { sku: item.sku, qty: item.qty }]);
  const siteOrders = orderRows.map<SiteOrderForMatch>((row) => ({
    id: row.id, orderCode: row.orderCode, userId: row.userId!, createdAt: row.createdAt,
    amounts: [row.total, row.subtotal - row.discountAmount], lines: linesByOrder.get(row.id) ?? [],
  }));

  const codes = [...new Set(invoices.flatMap((invoice) => invoice.lines.map((line) => line.code)).filter(Boolean))];
  const productRows = codes.length
    ? await db.select({ sku: products.sku, productId: products.productId, categoryId: products.categoryId }).from(products)
      .where(and(inArray(products.sku, codes), isNull(products.deletedAt)))
    : [];
  const groupBySku = new Map<string, LoyaltyGroup | null>(productRows.map((row) => [row.sku!, loyaltyGroupOf(row, groups)]));
  return inStoreSpend(invoices, siteOrderInvoices(invoices, siteOrders), groupBySku);
}

/** Counted purchases per customer (toman), before staff corrections. */
export async function countedSpend(config: SpendConfig, userId?: number): Promise<Map<number, LoyaltySpend>> {
  const groups = await loyaltyGroups();
  const [site, store] = await Promise.all([
    siteSpend(config, groups, userId),
    config.includeSepidar ? sepidarSpend(config, groups, userId) : new Map<number, LoyaltySpend>(),
  ]);
  for (const [id, spend] of store) {
    const current = site.get(id) ?? { mobile: 0, accessory: 0 };
    site.set(id, { mobile: current.mobile + spend.mobile, accessory: current.accessory + spend.accessory });
  }
  return site;
}
