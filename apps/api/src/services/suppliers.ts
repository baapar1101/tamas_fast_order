import { and, asc, desc, eq, gte, inArray, isNotNull, isNull, or, sql } from 'drizzle-orm';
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
import { notFound } from '../lib/errors.js';
import { invalidateCatalog } from './catalog.js';
import { enqueueCrmProductSync } from './crm-product-sync.js';
import { openPrivateFile, putPrivateFile } from './private-storage.js';
import { PROBLEM_TEXT, readFailureOf, reportSupplierHealth, type ReadFailure, type SupplierProblem } from './supplier-alerts.js';
import { extractPriceList, getAiConfig, type ExtractedList } from './supplier-ai.js';
import { bestMatch, supplierMatchKey, type SupplierRow as ListRow } from './supplier-matching.js';
import { rowContradictsPhone, rowPhoneKey, rowPricesPhone, suggestPhones } from './supplier-phone-match.js';
import { compileFormula, consumerPrice, FormulaError, mobileSupplierSellPrice, printedMobileCost, safeMobileReprice, toToman, type CompiledFormula, type PriceRule } from './supplier-pricing.js';
import { isOriginalFileFor, isPriceListPost, telegramChannelReader, type ChannelReader } from './supplier-telegram.js';
import { applyMobileSupplierPrices, bestMobileSupplierOffers, listsUsableSince } from './mobile-supplier-prices.js';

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

export interface MatchTarget {
  id: number;
  title: string;
  color: string | null;
  colorEn: string | null;
  model: string | null;
  phone: boolean;
  active: boolean;
}

async function matchTargets(): Promise<MatchTarget[]> {
  const rows = await db.select({
    id: products.id, title: products.title, color: products.color, colorEn: products.colorEn, model: products.model,
    status: products.status, categoryName: categories.name, categoryFaName: categories.faName,
  }).from(products).leftJoin(categories, eq(categories.id, products.categoryId))
    .where(isNull(products.deletedAt)).orderBy(asc(products.id));
  return rows.map(({ status, categoryName, categoryFaName, ...row }) => ({
    ...row, active: status === 'active', phone: isPhoneProduct({ categoryName, categoryFaName }),
  }));
}

export interface RowMatch {
  matchKey: string;
  productDbId: number | null;
  matchSource: 'manual' | 'auto' | '';
  matchScore: number;
  approved: boolean;
  suggestedProductDbId: number | null;
  suggestionCertain: boolean;
  suggestionReason: string;
}

/**
 * Finds the product of every row: an admin's remembered choice, then the exact
 * rule. A phone the exact rule does not recognise is only suggested, so it
 * changes no price until an admin approves it.
 */
export function matchRows(
  rows: ListRow[],
  links: Array<{ matchKey: string; productDbId: number | null; approved: boolean }>,
  targets: MatchTarget[],
): RowMatch[] {
  const byId = new Map(targets.map((target) => [target.id, target]));
  const remembered = new Map(links.map((link) => [link.matchKey, link]));
  // The same approved phone when today's list words the row a little differently; null when two approvals disagree.
  const approvedPhones = new Map<string, number | null>();
  for (const { matchKey, productDbId, approved } of links) {
    const [section, title, color, ...rest] = matchKey.split('|');
    if (!approved || productDbId === null || !byId.has(productDbId) || title === undefined || color === undefined || rest.length) continue;
    const key = rowPhoneKey({ section: section!, title, color });
    if (key) approvedPhones.set(key, approvedPhones.has(key) && approvedPhones.get(key) !== productDbId ? null : productDbId);
  }

  const matches = rows.map((row): RowMatch => {
    const matchKey = supplierMatchKey(row);
    const found = (productDbId: number | null, matchSource: RowMatch['matchSource'], matchScore: number, approved = false): RowMatch =>
      ({ matchKey, productDbId, matchSource, matchScore, approved, suggestedProductDbId: null, suggestionCertain: false, suggestionReason: '' });
    const link = remembered.get(matchKey);
    if (link && (link.productDbId === null || byId.has(link.productDbId))) {
      return found(link.productDbId, 'manual', link.productDbId === null ? 0 : 100, link.approved);
    }
    const key = rowPhoneKey(row);
    const approved = key ? approvedPhones.get(key) : null;
    if (approved) return found(approved, 'manual', 100, true);
    const match = bestMatch(row, targets);
    const target = match && byId.get(match.productId);
    if (match && target && (!target.phone || rowPricesPhone({ ...row, approved: false }, target))) return found(match.productId, 'auto', match.score);
    return found(null, '', 0);
  });

  const priced = new Set(matches.flatMap((match, index) => {
    const target = match.productDbId === null ? undefined : byId.get(match.productDbId);
    return target && (!target.phone || rowPricesPhone({ ...rows[index]!, approved: match.approved }, target)) ? [target.id] : [];
  }));
  const phones = targets.filter((target) => target.phone).sort((a, b) => Number(b.active) - Number(a.active) || a.id - b.id);
  for (const [index, suggestion] of suggestPhones(rows, phones)) {
    const match = matches[index]!;
    const ignored = match.matchSource === 'manual' && match.productDbId === null;
    if (ignored || priced.has(suggestion.productDbId) || (match.productDbId !== null && priced.has(match.productDbId))) continue;
    match.suggestedProductDbId = suggestion.productDbId;
    match.suggestionCertain = suggestion.certain;
    match.suggestionReason = suggestion.reason.slice(0, 300);
  }
  return matches;
}

async function matchSupplierRows(supplierId: number, rows: ListRow[]): Promise<RowMatch[]> {
  const [links, targets] = await Promise.all([
    db.select().from(supplierProductLinks).where(eq(supplierProductLinks.supplierId, supplierId)),
    matchTargets(),
  ]);
  return matchRows(rows, links, targets);
}

/** Stores what the AI read, matching each row. */
export async function saveExtraction(list: PriceListRow, supplier: SupplierRow, extracted: ExtractedList): Promise<number> {
  const matches = await matchSupplierRows(supplier.id, extracted.items);
  const rows = extracted.items.map((item, index) => ({
    listId: list.id,
    supplierId: supplier.id,
    section: item.section,
    title: item.title,
    color: item.color,
    price: toToman(item.price, supplier),
    priceText: item.priceText,
    inStock: item.inStock,
    ...matches[index]!,
  }));
  await db.transaction(async (tx) => {
    await tx.delete(supplierPriceItems).where(eq(supplierPriceItems.listId, list.id));
    for (let i = 0; i < rows.length; i += 200) await tx.insert(supplierPriceItems).values(rows.slice(i, i + 200));
  });
  return rows.length;
}

/** Matches the stored rows of a list again, without the AI. */
export async function rematchList(list: { id: number; supplierId: number }): Promise<void> {
  const items = await db.select().from(supplierPriceItems).where(eq(supplierPriceItems.listId, list.id)).orderBy(asc(supplierPriceItems.id));
  const matches = await matchSupplierRows(list.supplierId, items);
  await db.transaction(async (tx) => {
    for (const [index, item] of items.entries()) {
      await tx.update(supplierPriceItems).set(matches[index]!).where(eq(supplierPriceItems.id, item.id));
    }
    await tx.update(supplierPriceLists).set({ matchedAt: new Date() }).where(eq(supplierPriceLists.id, list.id));
  });
  invalidateCatalog();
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

/** A second image of a list that yields fewer than this share of the rows already read is not that list. */
const MIN_REREAD_SHARE = 0.5;

/**
 * Reads a stored list image with the configured AI. Never throws: the error is
 * saved on the list. Rows read earlier stay in use until a new reading
 * succeeds. `original` is the full-size copy of the list; it becomes the
 * list's image only when it reads well.
 */
export async function processPriceList(listId: number, actorId: number | null = null, original: string | null = null): Promise<PriceListRow | null> {
  if (running.has(listId)) return null;
  running.add(listId);
  try {
    const [list] = await db.select().from(supplierPriceLists).where(eq(supplierPriceLists.id, listId)).limit(1);
    if (!list?.imageKey) return list ?? null;
    const [supplier] = await db.select().from(suppliers).where(eq(suppliers.id, list.supplierId)).limit(1);
    if (!supplier) return list;
    const failed = async (message: string, failure: ReadFailure) => {
      const [updated] = await db.update(supplierPriceLists).set({
        status: list.extractedAt ? 'ready' : 'failed', failure,
        error: (list.extractedAt ? `خواندن دوباره ناموفق بود و ردیف‌های قبلی حفظ شد: ${message}` : message).slice(0, 1000),
      }).where(eq(supplierPriceLists.id, listId)).returning();
      return updated ?? list;
    };
    await db.update(supplierPriceLists)
      .set({ readAttempts: sql`${supplierPriceLists.readAttempts} + 1`, lastAttemptAt: new Date() })
      .where(eq(supplierPriceLists.id, listId));
    const config = await getAiConfig();
    if (!config) return await failed('هیچ کلید هوش مصنوعی روی سرور تنظیم نشده است.', 'config');
    await db.update(supplierPriceLists)
      .set({ status: 'extracting', error: null, aiProvider: config.provider, aiModel: config.model })
      .where(eq(supplierPriceLists.id, listId));
    try {
      let imageKey = original ?? list.imageKey;
      let extracted: ExtractedList;
      try {
        extracted = await extractPriceList(await readListImage(imageKey), config);
        if (original && list.extractedAt && extracted.items.length < list.itemCount * MIN_REREAD_SHARE) {
          throw new Error('فایل تازهٔ کانال همان لیست نبود.');
        }
      } catch (error) {
        // The photo is still there when the «original» was something else; with no credit it would fail the same way.
        if (!original || list.extractedAt || readFailureOf((error as Error).message) !== 'read') throw error;
        imageKey = list.imageKey;
        extracted = await extractPriceList(await readListImage(imageKey), config);
      }
      const count = await saveExtraction(list, supplier, extracted);
      const now = new Date();
      const [updated] = await db.update(supplierPriceLists)
        .set({ status: 'ready', imageKey, itemCount: count, extractedAt: now, matchedAt: now, error: null, failure: null, caption: list.caption || extracted.date })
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
      const message = error instanceof Error ? error.message : 'خواندن لیست ناموفق بود.';
      return await failed(message, readFailureOf(message));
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
  const originals = new Map<number, string>();
  const channel = supplier.telegramChannel.replace(/^@/, '').trim();
  if (!channel) return report;
  try {
    const posts = await reader.posts(channel, supplier.lastMessageId, supplier.lastMessageId ? 100 : 40);
    let lists = posts.filter((post) => isPriceListPost(post, supplier.captionKeyword));
    if (!supplier.lastMessageId) lists = lists.slice(-1);

    for (const post of lists) {
      const [inserted] = await db.insert(supplierPriceLists)
        .values({ supplierId: supplier.id, source: 'telegram', telegramMessageId: post.id, caption: post.caption.slice(0, 2000), postedAt: post.date, status: 'pending' })
        .onConflictDoNothing()
        .returning();
      // A list whose photo could not be downloaded last time is finished now.
      const list = inserted ?? (await db.select().from(supplierPriceLists).where(and(
        eq(supplierPriceLists.supplierId, supplier.id), eq(supplierPriceLists.telegramMessageId, post.id), isNull(supplierPriceLists.imageKey))).limit(1))[0];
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
        originals.set(latest.id, await storeImage(supplier.id, `msg-${original.id}`, await reader.download(channel, original.id), original.mimeType));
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
  for (const listId of [...report.newLists, ...report.updatedLists]) await processPriceList(listId, null, originals.get(listId) ?? null);
  await keepListsReadable(supplier, report);
  return report;
}

const RETRY_AFTER_MS = 30 * 60_000;
const MAX_READ_ATTEMPTS = 3;
/** Checks in a row (one every few minutes) before an unreachable channel is worth a message. */
const CHANNEL_FAILURES_TO_ALERT = 12;
const channelFailures = new Map<number, number>();

/** A list that was never read is tried again: without end while only money or settings are missing, else a few times. */
export function readRetryDue(
  list: Pick<PriceListRow, 'extractedAt' | 'failure' | 'readAttempts' | 'lastAttemptAt' | 'postedAt'>,
  now = new Date(), usableSince = listsUsableSince(now),
): boolean {
  if (list.extractedAt || list.postedAt < usableSince) return false;
  if (list.lastAttemptAt && now.getTime() - list.lastAttemptAt.getTime() < RETRY_AFTER_MS) return false;
  return list.failure === 'credit' || list.failure === 'config' || list.readAttempts < MAX_READ_ATTEMPTS;
}

/** What is wrong with a supplier's lists right now, from its newest list and its newest usable one. */
export function supplierProblem(
  newest: Pick<PriceListRow, 'extractedAt' | 'failure' | 'readAttempts' | 'status'> | undefined,
  newestReadAt: Date | null, channelFailed: boolean, usableSince = listsUsableSince(),
): SupplierProblem | null {
  if (newest && !newest.extractedAt && newest.status === 'failed') {
    if (newest.failure !== 'read') return (newest.failure as SupplierProblem | null) ?? 'read';
    if (newest.readAttempts >= 2) return 'read';
  }
  if (channelFailed) return 'channel';
  return newest && (!newestReadAt || newestReadAt < usableSince) ? 'stale' : null;
}

async function newestLists(supplierId: number) {
  const where = eq(supplierPriceLists.supplierId, supplierId);
  const order = [desc(supplierPriceLists.postedAt), desc(supplierPriceLists.id)];
  const [[newest], [read]] = await Promise.all([
    db.select().from(supplierPriceLists).where(where).orderBy(...order).limit(1),
    db.select().from(supplierPriceLists).where(and(where, isNotNull(supplierPriceLists.extractedAt))).orderBy(...order).limit(1),
  ]);
  return { newest, read };
}

/** After every check: try the newest unread list again, bring the matches up to date, and tell the team what is wrong. */
async function keepListsReadable(supplier: SupplierRow, report: ChannelCheckReport): Promise<void> {
  try {
    channelFailures.set(supplier.id, report.error ? (channelFailures.get(supplier.id) ?? 0) + 1 : 0);
    const { newest } = await newestLists(supplier.id);
    if (newest && readRetryDue(newest) && !running.has(newest.id)) {
      if ((await processPriceList(newest.id))?.status === 'ready') report.updatedLists.push(newest.id);
    }
    const now = await newestLists(supplier.id);
    if (now.newest?.status === 'extracting' && now.newest.extractedAt && !running.has(now.newest.id)
      && now.newest.lastAttemptAt && Date.now() - now.newest.lastAttemptAt.getTime() > RETRY_AFTER_MS) {
      // The server restarted during a second reading; the rows of the first one are still good.
      await db.update(supplierPriceLists).set({ status: 'ready' }).where(eq(supplierPriceLists.id, now.newest.id));
    }
    if (now.read && !now.read.matchedAt && now.read.postedAt >= listsUsableSince()) await rematchList(now.read);
    const [current] = await db.select().from(suppliers).where(eq(suppliers.id, supplier.id)).limit(1);
    if (current) {
      await reportSupplierHealth(current, supplierProblem(now.newest, now.read?.postedAt ?? null,
        (channelFailures.get(supplier.id) ?? 0) >= CHANNEL_FAILURES_TO_ALERT));
    }
  } catch (error) {
    console.error('[Suppliers] list upkeep failed:', error);
  }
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
  /** A phone this row seems to be, waiting for an admin; approving it would put the phone at `price`. */
  suggestion: null | { product: { id: number; productId: string; title: string; color: string | null; price: number }; certain: boolean; reason: string; price: number | null; /** The price is too far from today's to be set without a person. */ held: boolean };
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
  const suggestedIds = [...new Set(rows.flatMap(({ item }) => item.suggestedProductDbId ?? []))];
  const [rules, [list], suggested] = await Promise.all([
    loadRules(),
    db.select({ postedAt: supplierPriceLists.postedAt }).from(supplierPriceLists).where(eq(supplierPriceLists.id, listId)).limit(1),
    suggestedIds.length ? db.select({ id: products.id, productId: products.productId, title: products.title, color: products.color, colorEn: products.colorEn, price: products.price })
      .from(products).where(and(inArray(products.id, suggestedIds), isNull(products.deletedAt))) : [],
  ]);
  const usable = Boolean(list && list.postedAt >= listsUsableSince());
  const suggestedById = new Map(suggested.map((product) => [product.id, product]));
  const mobileOffers = await bestMobileSupplierOffers([
    ...rows.flatMap(({ product, category }) => product && category && isPhoneProduct(category) ? [product] : []), ...suggested,
  ]);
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
      } else blocked ??= usable ? 'پیشنهاد موجود و هم‌رنگ برای این نسخه تأیید نشده است' : 'این لیست قدیمی است و دیگر قیمت و موجودی نمی‌دهد';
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
    const phone = usable && item.suggestedProductDbId !== null ? suggestedById.get(item.suggestedProductDbId) : undefined;
    const rowCost = phone && item.inStock && item.price !== null ? printedMobileCost(item.priceText, priceFormat) : null;
    const prices = phone ? [mobileOffers.get(phone.id)?.price, rowCost === null ? undefined : mobileSupplierSellPrice(rowCost)].filter((price) => price !== undefined) : [];
    const suggestedPrice = prices.length ? Math.min(...prices) : null;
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
      suggestion: phone ? {
        product: { id: phone.id, productId: phone.productId, title: phone.title, color: phone.color, price: phone.price },
        certain: item.suggestionCertain, reason: item.suggestionReason, price: suggestedPrice,
        held: suggestedPrice !== null && !safeMobileReprice(phone.price, suggestedPrice),
      } : null,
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

/** Remembers what a row is, for this list, the supplier's other recent lists and every later one. */
async function rememberMatch(item: typeof supplierPriceItems.$inferSelect, productDbId: number | null, approved: boolean, actorId: number): Promise<void> {
  await db.transaction(async (tx) => {
    await tx.insert(supplierProductLinks)
      .values({ supplierId: item.supplierId, matchKey: item.matchKey, productDbId, approved, createdBy: actorId })
      .onConflictDoUpdate({ target: [supplierProductLinks.supplierId, supplierProductLinks.matchKey], set: { productDbId, approved, createdBy: actorId, createdAt: new Date() } });
    const recent = tx.select({ id: supplierPriceLists.id }).from(supplierPriceLists)
      .where(and(eq(supplierPriceLists.supplierId, item.supplierId), gte(supplierPriceLists.postedAt, listsUsableSince())));
    await tx.update(supplierPriceItems)
      .set({ productDbId, matchSource: 'manual', matchScore: productDbId ? 100 : 0, approved, suggestedProductDbId: null, suggestionCertain: false, suggestionReason: '' })
      .where(and(eq(supplierPriceItems.supplierId, item.supplierId), eq(supplierPriceItems.matchKey, item.matchKey),
        or(eq(supplierPriceItems.listId, item.listId), inArray(supplierPriceItems.listId, recent))));
  });
}

/**
 * Links a row to a product (or null = ignore it) and remembers the choice for
 * future lists. Returns whether the list contradicts the product: a phone with
 * another memory, network, region or colour is linked but never priced.
 */
export async function setItemMatch(itemId: number, productDbId: number | null, actorId: number): Promise<{ contradicts: boolean }> {
  const [item] = await db.select().from(supplierPriceItems).where(eq(supplierPriceItems.id, itemId)).limit(1);
  if (!item) throw notFound('ردیف پیدا نشد.');
  let phone = false;
  let contradicts = false;
  if (productDbId !== null) {
    const [product] = await db.select({ title: products.title, color: products.color, colorEn: products.colorEn, categoryName: categories.name, categoryFaName: categories.faName })
      .from(products).leftJoin(categories, eq(categories.id, products.categoryId))
      .where(and(eq(products.id, productDbId), isNull(products.deletedAt))).limit(1);
    if (!product) throw notFound('محصول پیدا نشد.');
    phone = isPhoneProduct(product);
    contradicts = phone && rowContradictsPhone(item, product);
  }
  await rememberMatch(item, productDbId, phone && !contradicts, actorId);
  invalidateCatalog();
  return { contradicts };
}

/** Approves suggested phones; from now on their rows set price and stock. */
export async function approveSuggestions(itemIds: number[], actorId: number): Promise<{ approved: number; repriced: number; held: number }> {
  const items = itemIds.length ? await db.select().from(supplierPriceItems)
    .where(and(inArray(supplierPriceItems.id, itemIds), isNotNull(supplierPriceItems.suggestedProductDbId))).orderBy(asc(supplierPriceItems.id)) : [];
  const ids = new Set<number>();
  for (const item of items) {
    await rememberMatch(item, item.suggestedProductDbId!, true, actorId);
    ids.add(item.suggestedProductDbId!);
  }
  if (!ids.size) return { approved: 0, repriced: 0, held: 0 };
  invalidateCatalog();
  const { changed, skipped } = await applyMobileSupplierPrices({ ids: [...ids], actorId });
  return { approved: items.length, repriced: changed.length, held: skipped.length };
}

/* ------------------------------ Listing ------------------------------ */

export async function listSuppliersWithLatest() {
  const rows = await db.select().from(suppliers).orderBy(asc(suppliers.name));
  return Promise.all(rows.map(async (supplier) => {
    const { newest, read } = await newestLists(supplier.id);
    const usable = read && read.postedAt >= listsUsableSince() ? read : null;
    const [waiting] = usable ? await db.select({ n: sql<number>`count(*)::int` }).from(supplierPriceItems)
      .where(and(eq(supplierPriceItems.listId, usable.id), isNotNull(supplierPriceItems.suggestedProductDbId))) : [];
    const problem = supplier.isActive ? supplierProblem(newest, read?.postedAt ?? null, (channelFailures.get(supplier.id) ?? 0) >= CHANNEL_FAILURES_TO_ALERT) : null;
    return {
      ...supplier,
      latestList: newest ? { id: newest.id, status: newest.status, postedAt: newest.postedAt, itemCount: newest.itemCount } : null,
      /** The list whose prices are in use; null when the last good one is too old. */
      usedList: usable ? { id: usable.id, postedAt: usable.postedAt, suggestions: waiting?.n ?? 0 } : null,
      lastReadAt: read?.postedAt ?? null,
      problem: problem ? { kind: problem, text: PROBLEM_TEXT[problem] } : null,
    };
  }));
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
