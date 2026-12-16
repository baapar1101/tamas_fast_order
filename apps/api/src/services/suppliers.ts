import { and, asc, desc, eq, isNull, sql } from 'drizzle-orm';
import { BLACK_FRIDAY_RIBBON, isPhoneProduct } from '@tamas/shared';
import { db } from '../db/client.js';
import {
  products,
  categories,
  supplierPriceChanges,
  supplierPriceItems,
  supplierPriceLists,
  supplierPriceRules,
  supplierProductLinks,
  suppliers,
} from '../db/schema.js';
import { invalidateCatalog } from './catalog.js';
import { enqueueCrmProductSync } from './crm-product-sync.js';
import { openPrivateFile, putPrivateFile } from './private-storage.js';
import { extractPriceList, getAiConfig, SupplierAiError, type ExtractedList } from './supplier-ai.js';
import { bestMatch, supplierMatchKey, type MatchCandidate } from './supplier-matching.js';
import { compileFormula, consumerPrice, FormulaError, printedMobileCost, safeMobileReprice, toToman, type CompiledFormula, type PriceRule } from './supplier-pricing.js';
import { isOriginalFileFor, isPriceListPost, telegramChannelReader, type ChannelReader } from './supplier-telegram.js';
import { applyMobileSupplierPrices, bestMobileSupplierOffers } from './mobile-supplier-prices.js';

export type SupplierRow = typeof suppliers.$inferSelect;
export type PriceListRow = typeof supplierPriceLists.$inferSelect;

/* ------------------------------ Images ------------------------------ */

function extensionFor(mimeType: string): string {
  if (mimeType.includes('png')) return 'png';
  if (mimeType.includes('webp')) return 'webp';
  return 'jpg';
}

async function storeImage(supplierId: number, name: string, buffer: Buffer, mimeType: string): Promise<string> {
  const key = `supplier-lists/${supplierId}/${name}.${extensionFor(mimeType)}`;
  try {
    await putPrivateFile(key, buffer);
  } catch (error) {
    // Retrying a list after a crash finds its image already stored; that is fine.
    if (!/already exists|EEXIST/i.test((error as Error).message)) throw error;
  }
  return key;
}

export async function readListImage(key: string): Promise<Buffer> {
  const file = await openPrivateFile(key);
  const chunks: Buffer[] = [];
  for await (const chunk of file.stream as AsyncIterable<Buffer | string>) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  return Buffer.concat(chunks);
}

/* ------------------------------ Extraction ------------------------------ */

export { toToman } from './supplier-pricing.js';

async function matchCandidates(): Promise<MatchCandidate[]> {
  return db.select({ id: products.id, title: products.title, color: products.color, model: products.model })
    .from(products)
    .where(isNull(products.deletedAt));
}

/** Stores what the AI read, matching each row (remembered admin choice first, then automatic). */
export async function saveExtraction(list: PriceListRow, supplier: SupplierRow, extracted: ExtractedList): Promise<number> {
  const [links, candidates] = await Promise.all([
    db.select().from(supplierProductLinks).where(eq(supplierProductLinks.supplierId, supplier.id)),
    matchCandidates(),
  ]);
  const remembered = new Map(links.map((link) => [link.matchKey, link.productDbId]));
  const liveIds = new Set(candidates.map((candidate) => candidate.id));
  const rows = extracted.items.map((item) => {
    const matchKey = supplierMatchKey(item);
    let productDbId: number | null = null;
    let matchSource = '';
    let matchScore = 0;
    if (remembered.has(matchKey)) {
      const linked = remembered.get(matchKey) ?? null;
      if (linked === null || liveIds.has(linked)) {
        productDbId = linked;
        matchSource = 'manual';
        matchScore = linked ? 100 : 0;
      }
    }
    if (!matchSource) {
      const match = bestMatch(item, candidates);
      if (match) {
        productDbId = match.productId;
        matchSource = 'auto';
        matchScore = match.score;
      }
    }
    return {
      listId: list.id,
      supplierId: supplier.id,
      section: item.section,
      title: item.title,
      color: item.color,
      price: toToman(item.price, supplier),
      priceText: item.priceText,
      inStock: item.inStock,
      matchKey,
      productDbId,
      matchSource,
      matchScore,
    };
  });
  await db.transaction(async (tx) => {
    await tx.delete(supplierPriceItems).where(eq(supplierPriceItems.listId, list.id));
    for (let i = 0; i < rows.length; i += 200) await tx.insert(supplierPriceItems).values(rows.slice(i, i + 200));
  });
  return rows.length;
}

const running = new Set<number>();

/**
 * Starts reading a list in the background and returns at once: a long list
 * takes the AI minutes, longer than the proxy in front of the API waits. The
 * list shows «در حال خواندن» until it is ready or failed (the panel polls).
 * Returns null for an unknown list, false when it is already being read.
 */
export async function startPriceListProcessing(listId: number, actorId: number | null = null): Promise<boolean | null> {
  if (running.has(listId)) return false;
  const [list] = await db.update(supplierPriceLists)
    .set({ status: 'extracting', error: null })
    .where(eq(supplierPriceLists.id, listId))
    .returning({ id: supplierPriceLists.id });
  if (!list) return null;
  void processPriceList(listId, actorId).catch((error) => console.error('[Suppliers] reading list failed:', error));
  return true;
}

/** Reads a stored list image with the configured AI. Never throws: the error is saved on the list. */
export async function processPriceList(listId: number, actorId: number | null = null): Promise<PriceListRow | null> {
  if (running.has(listId)) return null;
  running.add(listId);
  try {
    const [list] = await db.select().from(supplierPriceLists).where(eq(supplierPriceLists.id, listId)).limit(1);
    if (!list?.imageKey) return list ?? null;
    const [supplier] = await db.select().from(suppliers).where(eq(suppliers.id, list.supplierId)).limit(1);
    if (!supplier) return list;
    const config = await getAiConfig();
    if (!config) {
      const [updated] = await db.update(supplierPriceLists)
        .set({ status: 'failed', error: 'هیچ کلید هوش مصنوعی روی سرور تنظیم نشده است.' })
        .where(eq(supplierPriceLists.id, listId)).returning();
      return updated ?? list;
    }
    await db.update(supplierPriceLists)
      .set({ status: 'extracting', error: null, aiProvider: config.provider, aiModel: config.model })
      .where(eq(supplierPriceLists.id, listId));
    try {
      const extracted = await extractPriceList(await readListImage(list.imageKey), config);
      const count = await saveExtraction(list, supplier, extracted);
      const [updated] = await db.update(supplierPriceLists)
        .set({ status: 'ready', itemCount: count, extractedAt: new Date(), error: null, caption: list.caption || extracted.date })
        .where(eq(supplierPriceLists.id, listId)).returning();
      invalidateCatalog();
      if (supplier.autoApply) await applyListPrices(listId, { actorId }).catch(() => undefined);
      else if (supplier.isActive) {
        const matched = await db.select({ id: supplierPriceItems.productDbId }).from(supplierPriceItems)
          .where(eq(supplierPriceItems.listId, listId));
        await applyMobileSupplierPrices({ ids: matched.flatMap(({ id }) => id == null ? [] : [id]), actorId })
          .catch((error) => console.error('[Suppliers] Mobile repricing failed:', error));
      }
      return updated ?? list;
    } catch (error) {
      const message = error instanceof SupplierAiError || error instanceof Error ? error.message : 'خواندن لیست ناموفق بود.';
      const [updated] = await db.update(supplierPriceLists)
        .set({ status: 'failed', error: message.slice(0, 1000) })
        .where(eq(supplierPriceLists.id, listId)).returning();
      return updated ?? list;
    }
  } finally {
    running.delete(listId);
  }
}

/** An admin-uploaded list image (any supplier, with or without a channel). */
export async function createUploadedList(supplierId: number, buffer: Buffer, mimeType: string, caption: string): Promise<PriceListRow> {
  const [list] = await db.insert(supplierPriceLists)
    .values({ supplierId, source: 'upload', caption: caption.slice(0, 500), status: 'pending' })
    .returning();
  const imageKey = await storeImage(supplierId, `upload-${list!.id}`, buffer, mimeType);
  await db.update(supplierPriceLists).set({ imageKey }).where(eq(supplierPriceLists.id, list!.id));
  return { ...list!, imageKey };
}

/* ------------------------------ Channel watch ------------------------------ */

export interface ChannelCheckReport {
  supplierId: number;
  newLists: number[];
  updatedLists: number[];
  error?: string;
}

/**
 * Looks for new price-list posts in one supplier's channel. On the very first
 * check only the latest list is taken, so a new supplier does not backfill
 * months of old lists.
 */
export async function checkSupplierChannel(supplier: SupplierRow, reader: ChannelReader = telegramChannelReader): Promise<ChannelCheckReport> {
  const report: ChannelCheckReport = { supplierId: supplier.id, newLists: [], updatedLists: [] };
  const channel = supplier.telegramChannel.replace(/^@/, '').trim();
  if (!channel) return report;
  try {
    const posts = await reader.posts(channel, supplier.lastMessageId, supplier.lastMessageId ? 100 : 40);
    let lists = posts.filter((post) => isPriceListPost(post, supplier.captionKeyword));
    if (!supplier.lastMessageId) lists = lists.slice(-1);

    for (const post of lists) {
      const [list] = await db.insert(supplierPriceLists)
        .values({ supplierId: supplier.id, source: 'telegram', telegramMessageId: post.id, caption: post.caption.slice(0, 2000), postedAt: post.date, status: 'pending' })
        .onConflictDoNothing()
        .returning();
      if (!list) continue;
      const imageKey = await storeImage(supplier.id, `msg-${post.id}`, await reader.download(channel, post.id), post.mimeType);
      await db.update(supplierPriceLists).set({ imageKey }).where(eq(supplierPriceLists.id, list.id));
      report.newLists.push(list.id);
    }

    // The original (uncompressed) file posted right after a list replaces its photo.
    const [latest] = await db.select().from(supplierPriceLists)
      .where(and(eq(supplierPriceLists.supplierId, supplier.id), eq(supplierPriceLists.source, 'telegram')))
      .orderBy(desc(supplierPriceLists.postedAt)).limit(1);
    if (latest) {
      const original = posts.find((post) => isOriginalFileFor(post, latest) && !latest.imageKey?.includes(`msg-${post.id}.`));
      if (original) {
        const imageKey = await storeImage(supplier.id, `msg-${original.id}`, await reader.download(channel, original.id), original.mimeType);
        await db.update(supplierPriceLists).set({ imageKey, status: 'pending' }).where(eq(supplierPriceLists.id, latest.id));
        if (!report.newLists.includes(latest.id)) report.updatedLists.push(latest.id);
      }
    }

    const lastId = posts.reduce((max, post) => Math.max(max, post.id), supplier.lastMessageId);
    await db.update(suppliers)
      .set({ lastMessageId: lastId, lastCheckedAt: new Date(), lastError: null })
      .where(eq(suppliers.id, supplier.id));
  } catch (error) {
    report.error = (error as Error).message.slice(0, 1000);
    await db.update(suppliers).set({ lastCheckedAt: new Date(), lastError: report.error }).where(eq(suppliers.id, supplier.id));
  }
  for (const listId of [...report.newLists, ...report.updatedLists]) await processPriceList(listId);
  return report;
}

let checking = false;

export function isSupplierCheckRunning(): boolean {
  return checking;
}

/** Every active supplier with a channel; used by the scheduler and the admin's «check now». */
export async function checkAllSupplierChannels(reader: ChannelReader = telegramChannelReader): Promise<ChannelCheckReport[] | 'not_configured' | 'running'> {
  if (!(await reader.configured())) return 'not_configured';
  if (checking) return 'running';
  checking = true;
  try {
    const rows = await db.select().from(suppliers).where(eq(suppliers.isActive, true)).orderBy(asc(suppliers.id));
    const reports: ChannelCheckReport[] = [];
    for (const supplier of rows) if (supplier.telegramChannel.trim()) reports.push(await checkSupplierChannel(supplier, reader));
    return reports;
  } finally {
    checking = false;
  }
}

/* ------------------------------ Rules ------------------------------ */

export async function loadRules(): Promise<PriceRule[]> {
  return db.select({
    id: supplierPriceRules.id,
    supplierId: supplierPriceRules.supplierId,
    name: supplierPriceRules.name,
    priority: supplierPriceRules.priority,
    matchText: supplierPriceRules.matchText,
    minCost: supplierPriceRules.minCost,
    maxCost: supplierPriceRules.maxCost,
    formula: supplierPriceRules.formula,
    isActive: supplierPriceRules.isActive,
  }).from(supplierPriceRules).orderBy(asc(supplierPriceRules.priority), asc(supplierPriceRules.id));
}

/** Validates a formula and shows what it does to a sample cost. */
export function testFormula(formula: string, sampleCost: number): { ok: true; result: number } | { ok: false; error: string } {
  try {
    return { ok: true, result: compileFormula(formula).run(sampleCost) };
  } catch (error) {
    return { ok: false, error: error instanceof FormulaError ? error.message : 'فرمول نامعتبر است.' };
  }
}

/* ------------------------------ Review & apply ------------------------------ */

export interface ReviewRow {
  itemId: number;
  section: string;
  title: string;
  color: string;
  cost: number | null;
  priceText: string;
  inStock: boolean;
  matchSource: string;
  matchScore: number;
  product: null | { id: number; productId: string; title: string; color: string | null; price: number; costPrice: number; ribbon: string | null };
  newPrice: number | null;
  ruleName: string | null;
  /** Why the row will not change the site price, if it will not. */
  blocked: string | null;
  mobileSupplier: boolean;
}

/** Every row of a list with its product, the formula price and whether applying would change anything. */
export async function reviewList(listId: number): Promise<ReviewRow[]> {
  const rows = await db.select({
    item: supplierPriceItems,
    priceFormat: { priceUnit: suppliers.priceUnit, priceMultiplier: suppliers.priceMultiplier },
    product: {
      id: products.id, productId: products.productId, title: products.title, color: products.color,
      colorEn: products.colorEn,
      price: products.price, costPrice: products.costPrice, ribbon: products.ribbon, deletedAt: products.deletedAt,
    },
    category: { categoryName: categories.name, categoryFaName: categories.faName },
  }).from(supplierPriceItems)
    .innerJoin(suppliers, eq(suppliers.id, supplierPriceItems.supplierId))
    .leftJoin(products, eq(products.id, supplierPriceItems.productDbId))
    .leftJoin(categories, eq(categories.id, products.categoryId))
    .where(eq(supplierPriceItems.listId, listId))
    .orderBy(asc(supplierPriceItems.id));
  const rules = await loadRules();
  const mobileOffers = await bestMobileSupplierOffers(rows.flatMap(({ product, category }) => product && category && isPhoneProduct(category) ? [product] : []));
  const cache = new Map<string, CompiledFormula>();
  return rows.map(({ item, priceFormat, product, category }) => {
    const live = product && !product.deletedAt ? product : null;
    const mobileSupplier = Boolean(live && category && isPhoneProduct(category));
    const cost = mobileSupplier && item.price !== null ? printedMobileCost(item.priceText, priceFormat) : item.price;
    let newPrice: number | null = null;
    let ruleName: string | null = null;
    let blocked: string | null = null;
    if (!live) blocked = 'به کالای سایت وصل نشده';
    else if (cost === null) blocked = 'قیمت ندارد یا قالب آن قابل تشخیص نیست';
    else if (!item.inStock) blocked = 'ناموجود در لیست';
    else if (live.ribbon === BLACK_FRIDAY_RIBBON) blocked = 'کالای بلک فرایدی (دست نمی‌خورد)';
    if (live && mobileSupplier) {
      const offer = mobileOffers.get(live.id);
      if (offer) {
        newPrice = offer.price;
        ruleName = `کمترین قیمت فروش · ${offer.supplier}`;
        if (!safeMobileReprice(live.price, offer.price)) blocked ??= 'قیمت غیرعادی است و باید دستی بررسی شود';
      } else blocked ??= 'پیشنهاد موجود و هم‌رنگ برای این نسخه تأیید نشده است';
    } else if (live && item.price !== null) {
      try {
        const priced = consumerPrice(rules, { section: item.section, title: item.title, supplierId: item.supplierId, cost: item.price }, cache);
        if (priced) {
          newPrice = priced.price;
          ruleName = priced.rule.name;
        } else blocked ??= 'هیچ فرمولی به این ردیف نمی‌خورد';
      } catch (error) {
        blocked ??= error instanceof FormulaError ? error.message : 'خطای فرمول';
      }
    }
    if (!blocked && newPrice !== null && live && newPrice === live.price) blocked = 'قیمت سایت همین است';
    return {
      itemId: item.id,
      section: item.section,
      title: item.title,
      color: item.color,
      cost,
      priceText: item.priceText,
      inStock: item.inStock,
      matchSource: item.matchSource,
      matchScore: item.matchScore,
      product: live ? { id: live.id, productId: live.productId, title: live.title, color: live.color, price: live.price, costPrice: live.costPrice, ribbon: live.ribbon } : null,
      newPrice,
      ruleName,
      blocked,
      mobileSupplier,
    };
  });
}

export interface ApplyReport {
  updated: number;
  skipped: number;
}

/**
 * Writes formula prices (and the supplier price as cost price) onto matched
 * products. Black Friday products are never touched. A strike-through old
 * price that would sit below the new price is cleared.
 */
export async function applyListPrices(listId: number, options: { itemIds?: number[]; actorId: number | null }): Promise<ApplyReport> {
  const review = await reviewList(listId);
  const wanted = options.itemIds ? new Set(options.itemIds) : null;
  const rules = await loadRules();
  const ruleIds = new Map(rules.map((rule) => [rule.name, rule.id]));
  let updated = 0;
  let skipped = 0;
  const changed: string[] = [];
  const done = new Set<number>();
  const mobileIds = new Set<number>();
  for (const row of review) {
    if (wanted && !wanted.has(row.itemId)) continue;
    if (row.mobileSupplier && row.product) {
      mobileIds.add(row.product.id);
      continue;
    }
    if (row.blocked || row.newPrice === null || !row.product || row.cost === null || done.has(row.product.id)) {
      skipped += 1;
      continue;
    }
    const product = row.product;
    const newPrice = row.newPrice;
    const cost = row.cost;
    await db.transaction(async (tx) => {
      const [current] = await tx.select({ price: products.price, oldPrice: products.oldPrice, ribbon: products.ribbon })
        .from(products).where(eq(products.id, product.id)).for('update');
      if (!current || current.ribbon === BLACK_FRIDAY_RIBBON) return;
      const clearOld = current.oldPrice !== null && current.oldPrice <= newPrice;
      await tx.update(products).set({
        price: newPrice,
        costPrice: cost,
        ...(clearOld ? { oldPrice: null, discount: 0 } : {}),
        updatedAt: new Date(),
      }).where(eq(products.id, product.id));
      await tx.insert(supplierPriceChanges).values({
        itemId: row.itemId,
        productDbId: product.id,
        cost,
        oldPrice: current.price,
        newPrice,
        ruleId: row.ruleName ? ruleIds.get(row.ruleName) ?? null : null,
        appliedBy: options.actorId,
      });
    });
    done.add(product.id);
    changed.push(product.productId);
    updated += 1;
  }
  if (changed.length) {
    invalidateCatalog();
    for (const productId of changed) await enqueueCrmProductSync(productId, 'update', { source: 'supplier-price' }).catch(() => undefined);
  }
  const mobiles = await applyMobileSupplierPrices({ ids: [...mobileIds], actorId: options.actorId });
  return { updated: updated + mobiles.changed.length, skipped: skipped + mobileIds.size - mobiles.changed.length };
}

/** Links a row to a product (or null = ignore it) and remembers the choice for future lists. */
export async function setItemMatch(itemId: number, productDbId: number | null, actorId: number): Promise<void> {
  const [item] = await db.select().from(supplierPriceItems).where(eq(supplierPriceItems.id, itemId)).limit(1);
  if (!item) throw new Error('ردیف پیدا نشد.');
  await db.insert(supplierProductLinks)
    .values({ supplierId: item.supplierId, matchKey: item.matchKey, productDbId, createdBy: actorId })
    .onConflictDoUpdate({ target: [supplierProductLinks.supplierId, supplierProductLinks.matchKey], set: { productDbId, createdBy: actorId, createdAt: new Date() } });
  await db.update(supplierPriceItems)
    .set({ productDbId, matchSource: 'manual', matchScore: productDbId ? 100 : 0 })
    .where(and(eq(supplierPriceItems.listId, item.listId), eq(supplierPriceItems.matchKey, item.matchKey)));
  invalidateCatalog();
}

/* ------------------------------ Listing ------------------------------ */

export async function listSuppliersWithLatest() {
  const rows = await db.select().from(suppliers).orderBy(asc(suppliers.name));
  const recent = rows.length
    ? await db.select({ id: supplierPriceLists.id, supplierId: supplierPriceLists.supplierId, status: supplierPriceLists.status, postedAt: supplierPriceLists.postedAt, itemCount: supplierPriceLists.itemCount })
      .from(supplierPriceLists).orderBy(desc(supplierPriceLists.postedAt), desc(supplierPriceLists.id)).limit(500)
    : [];
  const bySupplier = new Map<number, (typeof recent)[number]>();
  for (const list of recent) if (!bySupplier.has(list.supplierId)) bySupplier.set(list.supplierId, list);
  return rows.map((supplier) => {
    const list = bySupplier.get(supplier.id);
    return { ...supplier, latestList: list ? { id: list.id, status: list.status, postedAt: list.postedAt, itemCount: list.itemCount } : null };
  });
}

export async function listPriceLists(supplierId: number | null, page: number, perPage = 20) {
  const where = supplierId ? eq(supplierPriceLists.supplierId, supplierId) : undefined;
  const [items, [total]] = await Promise.all([
    db.select({ list: supplierPriceLists, supplierName: suppliers.name })
      .from(supplierPriceLists)
      .innerJoin(suppliers, eq(suppliers.id, supplierPriceLists.supplierId))
      .where(where)
      .orderBy(desc(supplierPriceLists.postedAt), desc(supplierPriceLists.id))
      .limit(perPage).offset((page - 1) * perPage),
    db.select({ n: sql<number>`count(*)` }).from(supplierPriceLists).where(where),
  ]);
  return { items: items.map(({ list, supplierName }) => ({ ...list, supplierName })), total: Number(total?.n ?? 0), page, perPage };
}

export async function searchProductsForMatch(q: string) {
  const term = `%${q.trim().replace(/[%_]/g, '')}%`;
  return db.select({ id: products.id, productId: products.productId, title: products.title, color: products.color, price: products.price })
    .from(products)
    .where(and(isNull(products.deletedAt), sql`(${products.title} ILIKE ${term} OR ${products.productId} ILIKE ${term} OR ${products.sku} ILIKE ${term})`))
    .orderBy(asc(products.title))
    .limit(30);
}

export async function recentPriceChanges(limit = 50) {
  return db.select({
    change: supplierPriceChanges,
    productTitle: products.title,
    productCode: products.productId,
  }).from(supplierPriceChanges)
    .innerJoin(products, eq(products.id, supplierPriceChanges.productDbId))
    .orderBy(desc(supplierPriceChanges.createdAt))
    .limit(limit);
}
