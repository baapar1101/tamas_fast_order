import { and, eq, gt, inArray, isNull, or, sql } from 'drizzle-orm';
import { db } from '../../db/client.js';
import {
  categories, productTrackingLinks, products, trackingMatchDecisions, trackingMatchSuggestions,
  trackingPricePoints, trackingSiteItems, trackingSites,
} from '../../db/schema.js';
import { supplierVariantKey } from '../mobile-supplier-prices.js';
import { askOpenQuestions, buildQuestion, linkableChoice, storedVerdicts, type AiQuestion, type AiVerdict } from './ai-match.js';
import { matchPhones, type MatchOutcome } from './matcher.js';
import { specKey, parsePhone } from './phone-spec.js';
import { outcomeMessage, planLink, type LinkState, type LinkTarget, type MatchSource } from './plan-link.js';
import { catalogReaderFor, type CatalogItem, type CatalogReader } from './site-catalog.js';

type Site = typeof trackingSites.$inferSelect;
type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/** A site that stops answering keeps its last readings this long before its links report an error. */
export const READING_LIFETIME_MS = 2 * 60 * 60_000;
/** The product form allows three links per product. */
export const MAX_LINKS_PER_PRODUCT = 3;
const NO_PRICE = 'سایت این کالا را موجود نشان می‌دهد، ولی قیمتش را نمی‌نویسد.';
const CHUNK = 500;

const chunks = <T>(rows: T[]): T[][] => Array.from({ length: Math.ceil(rows.length / CHUNK) }, (_, index) => rows.slice(index * CHUNK, (index + 1) * CHUNK));

export interface SiteReport {
  siteId: number;
  siteName: string;
  /** Why the catalogue could not be read this time. */
  error: string | null;
  items: number;
  linked: number;
  review: number;
}

export async function catalogSites(): Promise<Array<{ site: Site; reader: CatalogReader }>> {
  const sites = await db.select().from(trackingSites).where(eq(trackingSites.isActive, true)).orderBy(trackingSites.id);
  return sites.flatMap((site) => {
    const reader = catalogReaderFor(site);
    return reader ? [{ site, reader }] : [];
  });
}

/** Saves one whole reading of a site: new items, changed prices (with history) and items that disappeared. */
export async function storeCatalog(siteId: number, items: CatalogItem[], now = new Date()): Promise<void> {
  await db.transaction(async (tx) => {
    const known = new Map((await tx.select().from(trackingSiteItems).where(eq(trackingSiteItems.siteId, siteId))).map((row) => [row.itemKey, row]));
    const listed = [...known.values()].filter((row) => !row.missingSince).length;
    if (!items.length || items.length < listed / 2) {
      throw new Error(`سایت فقط ${items.length.toLocaleString('fa-IR')} کالا نشان داد (قبلاً ${listed.toLocaleString('fa-IR')})؛ این بار نادیده گرفته شد.`);
    }
    const points: Array<typeof trackingPricePoints.$inferInsert> = [];
    const fresh = items.filter((item) => !known.has(item.itemKey));
    for (const batch of chunks(fresh)) {
      const rows = await tx.insert(trackingSiteItems)
        .values(batch.map((item) => ({ ...item, title: item.title.slice(0, 500), siteId, firstSeenAt: now, lastSeenAt: now })))
        .returning({ id: trackingSiteItems.id, price: trackingSiteItems.price, inStock: trackingSiteItems.inStock });
      points.push(...rows.map((row) => ({ itemId: row.id, price: row.price, inStock: row.inStock, observedAt: now })));
    }
    for (const item of items) {
      const before = known.get(item.itemKey);
      if (!before) continue;
      const moved = before.price !== item.price || before.inStock !== item.inStock;
      if (moved) points.push({ itemId: before.id, price: item.price, inStock: item.inStock, observedAt: now });
      if (moved || before.quantity !== item.quantity || before.title !== item.title.slice(0, 500) || before.url !== item.url
        || before.productKey !== item.productKey || JSON.stringify(before.colorLabels) !== JSON.stringify(item.colorLabels)) {
        await tx.update(trackingSiteItems).set({ ...item, title: item.title.slice(0, 500) }).where(eq(trackingSiteItems.id, before.id));
      }
    }
    for (const batch of chunks(points)) await tx.insert(trackingPricePoints).values(batch);
    const seen = items.flatMap((item) => known.get(item.itemKey)?.id ?? []);
    if (seen.length) {
      await tx.update(trackingSiteItems).set({ lastSeenAt: now, missingSince: null }).where(inArray(trackingSiteItems.id, seen));
    }
    const seenKeys = new Set(items.map((item) => item.itemKey));
    const gone = [...known.values()].filter((row) => !row.missingSince && !seenKeys.has(row.itemKey)).map((row) => row.id);
    if (gone.length) await tx.update(trackingSiteItems).set({ missingSince: now }).where(inArray(trackingSiteItems.id, gone));
    await tx.update(trackingSites).set({ lastAttemptAt: now, lastSuccessAt: now, lastError: null }).where(eq(trackingSites.id, siteId));
  });
}

/** Every phone of the shop that a tracked site could carry. */
export async function trackedPhones(executor: Pick<typeof db, 'select'> = db) {
  return executor.select({ id: products.id, title: products.title, color: products.color, colorEn: products.colorEn })
    .from(products).innerJoin(categories, eq(categories.id, products.categoryId))
    .where(and(isNull(products.deletedAt), eq(products.type, 'physical'),
      or(eq(categories.name, 'Mobile phones'), eq(categories.faName, 'گوشی موبایل'))))
    .orderBy(products.id);
}

/** What the rules, the stored decisions and (when given) the AI's answers say about one site. */
export async function matchSite(siteId: number, now = new Date()) {
  const [phones, offers, decisions] = await Promise.all([
    trackedPhones(),
    db.select().from(trackingSiteItems)
      .where(and(eq(trackingSiteItems.siteId, siteId), gt(trackingSiteItems.lastSeenAt, new Date(now.getTime() - READING_LIFETIME_MS)))),
    db.select({ productDbId: trackingMatchDecisions.productDbId, itemId: trackingMatchDecisions.itemId, decision: trackingMatchDecisions.decision })
      .from(trackingMatchDecisions).innerJoin(trackingSiteItems, eq(trackingSiteItems.id, trackingMatchDecisions.itemId))
      .where(eq(trackingSiteItems.siteId, siteId)),
  ]);
  const confirmed = new Map(decisions.filter((row) => row.decision === 'confirmed').map((row) => [row.productDbId, row.itemId]));
  const rejected = new Set(decisions.filter((row) => row.decision === 'rejected').map((row) => `${row.productDbId}:${row.itemId}`));
  const outcomes = matchPhones(phones, offers, { confirmed, rejected });
  return { phones, offers: new Map(offers.map((offer) => [offer.id, offer])), confirmed, outcomes };
}
type SiteMatch = Awaited<ReturnType<typeof matchSite>>;

function openQuestions({ phones, offers, confirmed, outcomes }: SiteMatch): Map<number, AiQuestion> {
  const groups = new Map<string, typeof phones>();
  const groupOf = (phone: (typeof phones)[number]) => specKey(parsePhone(phone.title));
  for (const phone of phones) groups.set(groupOf(phone), [...(groups.get(groupOf(phone)) ?? []), phone]);
  const questions = new Map<number, AiQuestion>();
  for (const phone of phones) {
    const outcome = outcomes.get(phone.id);
    if (outcome?.status !== 'review' || confirmed.has(phone.id)) continue;
    const siblings = groups.get(groupOf(phone))!.filter((entry) => entry.id !== phone.id);
    const question = buildQuestion(phone, siblings, outcome.candidates, offers);
    if (question) questions.set(phone.id, question);
  }
  return questions;
}

/** Links, review queue and readings of one site, from its stored catalogue. */
export async function linkSite(site: Site, reader: CatalogReader, options: { ai?: boolean; now?: Date } = {}): Promise<Pick<SiteReport, 'items' | 'linked' | 'review'>> {
  const now = options.now ?? new Date();
  const match = await matchSite(site.id, now);
  const { phones, offers, confirmed, outcomes } = match;
  const questions = openQuestions(match);
  const verdicts = await storedVerdicts([...questions.values()].map(({ key }) => key));
  if (options.ai) {
    const unanswered = [...questions.values()].filter(({ key }) => !verdicts.has(key));
    for (const [key, verdict] of await askOpenQuestions(unanswered)) verdicts.set(key, verdict);
  }

  const taken = new Set([...confirmed.values(), ...[...outcomes.values()].flatMap((outcome) => outcome.status === 'matched' ? [outcome.candidates[0]!.itemId] : [])]);
  const targets = new Map<number, LinkTarget>();
  const review = new Map<number, { outcome: MatchOutcome; verdict: AiVerdict | undefined; question: AiQuestion | undefined }>();
  const target = (itemId: number, rest: Omit<LinkTarget, 'itemId' | 'url'>): LinkTarget | null => {
    const offer = offers.get(itemId);
    return offer ? { itemId, url: offer.url, ...rest } : null;
  };
  for (const phone of phones) {
    const outcome = outcomes.get(phone.id)!;
    const fixed = confirmed.get(phone.id);
    if (fixed !== undefined) {
      const chosen = target(fixed, { source: 'confirmed', confidence: 100, reason: 'مدیر تأیید کرده است' });
      if (chosen) targets.set(phone.id, chosen);
      continue;
    }
    if (outcome.status === 'matched') {
      const { itemId, confidence, reason } = outcome.candidates[0]!;
      targets.set(phone.id, target(itemId, { source: 'auto', confidence, reason })!);
    } else if (outcome.status === 'review') {
      const question = questions.get(phone.id);
      const verdict = question && verdicts.get(question.key);
      const choice = question && verdict ? linkableChoice(outcome, question, verdict, taken) : null;
      if (choice) {
        taken.add(choice.itemId);
        targets.set(phone.id, target(choice.itemId, { source: 'ai', confidence: verdict!.confidence, reason: `هوش مصنوعی: ${verdict!.reason || 'همان رنگ است'}` })!);
      } else review.set(phone.id, { outcome, verdict, question });
    }
  }

  await db.transaction(async (tx) => {
    await writeLinks(tx, site, reader, { phones, outcomes, targets });
    await writeSuggestions(tx, site.id, review);
    await writeReadings(tx, site.id, now);
  });
  return { items: offers.size, linked: targets.size, review: review.size };
}

async function writeLinks(tx: Tx, site: Site, reader: CatalogReader, match: Pick<SiteMatch, 'phones' | 'outcomes'> & { targets: Map<number, LinkTarget> }) {
  const all = await tx.select({ productDbId: productTrackingLinks.productDbId, total: sql<number>`count(*)::int` })
    .from(productTrackingLinks).groupBy(productTrackingLinks.productDbId);
  const totals = new Map(all.map((row) => [row.productDbId, row.total]));
  const existing = new Map((await tx.select().from(productTrackingLinks).where(eq(productTrackingLinks.siteId, site.id)).for('update'))
    .map((row) => [row.productDbId, row]));
  const samePage = (a: string, b: string) => {
    const key = reader.productKey(a);
    return key !== null && key === reader.productKey(b);
  };
  const added: Array<typeof productTrackingLinks.$inferInsert> = [];
  const removed: number[] = [];
  for (const phone of match.phones) {
    const link = existing.get(phone.id);
    const state: LinkState | null = link ? {
      url: link.url, itemId: link.itemId, matchSource: link.matchSource as MatchSource,
      matchConfidence: link.matchConfidence, matchReason: link.matchReason, drivesPrice: link.drivesPrice,
    } : null;
    const plan = planLink(state, match.targets.get(phone.id) ?? null, {
      error: outcomeMessage(match.outcomes.get(phone.id)), samePage, canAdd: (totals.get(phone.id) ?? 0) < MAX_LINKS_PER_PRODUCT,
    });
    if (plan.action === 'keep') continue;
    if (plan.action === 'remove') { removed.push(link!.id); continue; }
    const row = {
      ...plan.values,
      verifiedVariantKey: plan.error ? null : supplierVariantKey(phone),
      ...(plan.error ? { lastError: plan.error, statusText: plan.error, lastPrice: null, inStock: null, quantity: 0 } : {}),
    };
    if (!link) { added.push({ ...row, productDbId: phone.id, siteId: site.id }); continue; }
    const changed = (Object.keys(row) as Array<keyof typeof row>).some((key) => row[key] !== link[key]);
    if (changed) await tx.update(productTrackingLinks).set({ ...row, updatedAt: new Date() }).where(eq(productTrackingLinks.id, link.id));
  }
  if (removed.length) await tx.delete(productTrackingLinks).where(inArray(productTrackingLinks.id, removed));
  // A person may have saved a link for the same phone a moment ago; theirs wins.
  for (const batch of chunks(added)) await tx.insert(productTrackingLinks).values(batch).onConflictDoNothing();
}

async function writeSuggestions(tx: Tx, siteId: number, review: Map<number, { outcome: MatchOutcome; verdict: AiVerdict | undefined; question: AiQuestion | undefined }>) {
  await tx.delete(trackingMatchSuggestions).where(eq(trackingMatchSuggestions.siteId, siteId));
  const rows = [...review].flatMap(([productDbId, { outcome, verdict, question }]) => outcome.candidates.map((candidate) => {
    const chosen = verdict?.choice != null && question?.candidates.find(({ itemId }) => itemId === candidate.itemId)?.itemKey === verdict.choice;
    return {
      productDbId, siteId, itemId: candidate.itemId, confidence: candidate.confidence, reason: candidate.reason.slice(0, 500),
      aiConfidence: chosen ? verdict!.confidence : null,
      aiReason: !verdict ? null : chosen ? verdict.reason : verdict.choice === null ? `هیچ‌کدام: ${verdict.reason}`.slice(0, 500) : null,
    };
  }));
  for (const batch of chunks(rows)) await tx.insert(trackingMatchSuggestions).values(batch);
}

/** Copies each matched item's current price and stock onto its link. */
async function writeReadings(tx: Pick<Tx, 'execute'>, siteId: number, now: Date) {
  const oldest = new Date(now.getTime() - READING_LIFETIME_MS).toISOString();
  await tx.execute(sql`
    update product_tracking_links as link set
      last_price = item.price, in_stock = item.in_stock, quantity = item.quantity, checked_at = item.last_seen_at,
      status_text = case when item.in_stock then 'موجود' else 'ناموجود' end,
      last_error = case
        when item.last_seen_at <= ${oldest}::timestamptz then coalesce(site.last_error, 'این کالا دیگر در کاتالوگ سایت نیست.')
        when item.in_stock and item.price is null then ${NO_PRICE}
      end
    from tracking_site_items as item, tracking_sites as site
    where link.item_id = item.id and link.site_id = ${siteId} and site.id = link.site_id
      and link.verified_variant_key is not null`);
}

/** The site did not answer: note why, and give up on readings that are too old. */
async function recordFailure(site: Site, message: string, now: Date) {
  await db.transaction(async (tx) => {
    await tx.update(trackingSites).set({ lastAttemptAt: now, lastError: message.slice(0, 1000) }).where(eq(trackingSites.id, site.id));
    await writeReadings(tx, site.id, now);
  });
}

async function syncSite(site: Site, reader: CatalogReader): Promise<SiteReport> {
  const report = { siteId: site.id, siteName: site.name };
  const now = new Date();
  try {
    await storeCatalog(site.id, await reader.read(), now);
  } catch (error) {
    const message = error instanceof Error && error.name === 'TimeoutError' ? 'سایت در زمان معمول پاسخ نداد.'
      : error instanceof TypeError ? 'اتصال به سایت برقرار نشد.'
      : error instanceof Error ? error.message : 'سایت پاسخ نداد.';
    await recordFailure(site, message, now);
    return { ...report, error: message, items: 0, linked: 0, review: 0 };
  }
  return { ...report, error: null, ...await linkSite(site, reader, { ai: true, now }) };
}

let running: Promise<SiteReport[]> | null = null;

/** Reads every catalogue site once and rebuilds its matches. Callers during a pass share it. */
export function syncCatalogSites(options: { maxAgeMs?: number } = {}): Promise<SiteReport[]> {
  running ??= (async () => {
    const reports: SiteReport[] = [];
    for (const { site, reader } of await catalogSites()) {
      const age = site.lastSuccessAt ? Date.now() - site.lastSuccessAt.getTime() : Infinity;
      if (!site.lastError && age < (options.maxAgeMs ?? 0)) continue;
      reports.push(await syncSite(site, reader));
    }
    return reports;
  })().finally(() => { running = null; });
  return running;
}

/** Applies stored readings again after a person changed a decision or a colour; asks no site and no AI. */
export async function relinkSite(siteId: number): Promise<void> {
  const entry = (await catalogSites()).find(({ site }) => site.id === siteId);
  if (entry) await linkSite(entry.site, entry.reader);
}
