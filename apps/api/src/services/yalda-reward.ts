import { and, eq, gt, inArray, isNull, sql } from 'drizzle-orm';
import { isPhoneProduct, YALDA_REWARD_EXPIRES_AT } from '@tamas/shared';
import { db } from '../db/client.js';
import { categories, products, yaldaWalletCredits, yaldaWalletRedemptions } from '../db/schema.js';

type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];
type Reader = Pick<typeof db, 'select'>;
type RewardProduct = Pick<typeof products.$inferSelect, 'productId' | 'categoryId' | 'type' | 'bundleItems' | 'deletedAt'>;

/** Missing categories and bundles that contain a phone cannot use the reward. */
export async function yaldaNonMobileProducts(
  reader: Reader,
  items: ReadonlyMap<string, RewardProduct>,
): Promise<ReadonlySet<string>> {
  const ids = [...new Set([...items.values()].flatMap((item) => item.categoryId == null ? [] : [item.categoryId]))];
  if (ids.length === 0) return new Set();
  const rows = await reader.select().from(categories).where(and(inArray(categories.id, ids), isNull(categories.deletedAt)));
  const nonMobileCategories = new Set(rows
    .filter((category) => !isPhoneProduct({ categoryName: category.name, categoryFaName: category.faName }))
    .map((category) => category.id));
  const nonMobile = (item: RewardProduct) =>
    !item.deletedAt && item.categoryId != null && nonMobileCategories.has(item.categoryId);
  return new Set([...items.values()].filter((item) => nonMobile(item) && (item.type !== 'bundle' ||
    (item.bundleItems?.length && item.bundleItems.every(({ productId }) => {
      const part = items.get(productId);
      return part && part.type !== 'bundle' && nonMobile(part);
    })))).map((item) => item.productId));
}

/** Catalog rows might omit bundle components that are on a different page. */
export async function yaldaNonMobileCatalogProducts(items: readonly RewardProduct[]): Promise<ReadonlySet<string>> {
  if (!items.length) return new Set();
  const byId = new Map(items.map((item) => [item.productId, item]));
  const missing = [...new Set(items.flatMap((item) => item.type === 'bundle' ? (item.bundleItems ?? []).map((part) => part.productId) : []))]
    .filter((id) => !byId.has(id));
  if (missing.length > 0) {
    const parts = await db.select().from(products).where(inArray(products.productId, missing));
    for (const part of parts) byId.set(part.productId, part);
  }
  return yaldaNonMobileProducts(db, byId);
}

export async function yaldaCartCanUseCredit(ids: string[]): Promise<boolean> {
  const items = await db.select().from(products).where(inArray(products.productId, ids));
  if (items.length !== ids.length) return false;
  const eligible = await yaldaNonMobileCatalogProducts(items);
  return items.length > 0 && items.every((item) => eligible.has(item.productId));
}

export async function grantYaldaCredit(tx: Transaction, userId: number, campaignStart: Date, amount: number): Promise<void> {
  if (amount <= 0) return;
  await tx.insert(yaldaWalletCredits).values({
    userId, campaignStart, amount, remaining: amount, expiresAt: new Date(YALDA_REWARD_EXPIRES_AT),
  });
}

function availableCredit(userId: number) {
  return and(eq(yaldaWalletCredits.userId, userId), gt(yaldaWalletCredits.remaining, 0),
    gt(yaldaWalletCredits.expiresAt, sql`clock_timestamp()`));
}

export async function yaldaCreditBalance(reader: Reader, userId: number) {
  const [credit] = await reader.select({ balance: yaldaWalletCredits.remaining, expiresAt: yaldaWalletCredits.expiresAt })
    .from(yaldaWalletCredits).where(availableCredit(userId)).orderBy(yaldaWalletCredits.expiresAt).limit(1);
  return credit ?? null;
}

/** Called while the customer's wallet account is locked. */
export async function redeemYaldaCredit(tx: Transaction, userId: number, orderId: number, total: number): Promise<number> {
  const [applied] = await tx.select({ amount: yaldaWalletRedemptions.amount }).from(yaldaWalletRedemptions)
    .where(eq(yaldaWalletRedemptions.orderId, orderId)).limit(1);
  if (applied) return applied.amount;
  const [credit] = await tx.select().from(yaldaWalletCredits).where(availableCredit(userId))
    .orderBy(yaldaWalletCredits.expiresAt).limit(1).for('update');
  if (!credit || total <= 0) return 0;
  const amount = Math.min(credit.remaining, total);
  await tx.update(yaldaWalletCredits).set({ remaining: credit.remaining - amount }).where(eq(yaldaWalletCredits.id, credit.id));
  await tx.insert(yaldaWalletRedemptions).values({ orderId, creditId: credit.id, amount });
  return amount;
}

/** Expired promotional funds stay expired, even when an order is cancelled. */
export async function refundYaldaCredit(tx: Transaction, orderId: number): Promise<number> {
  const [redemption] = await tx.select().from(yaldaWalletRedemptions)
    .where(eq(yaldaWalletRedemptions.orderId, orderId)).limit(1).for('update');
  if (!redemption) return 0;
  if (!redemption.refundedAt) {
    await tx.update(yaldaWalletCredits).set({ remaining: sql`${yaldaWalletCredits.remaining} + ${redemption.amount}` })
      .where(and(eq(yaldaWalletCredits.id, redemption.creditId), gt(yaldaWalletCredits.expiresAt, sql`clock_timestamp()`)));
    await tx.update(yaldaWalletRedemptions).set({ refundedAt: new Date() }).where(eq(yaldaWalletRedemptions.orderId, orderId));
  }
  return redemption.amount;
}
