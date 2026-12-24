import { and, desc, eq, inArray, lt, notInArray, sql } from 'drizzle-orm';
import { db } from '../../db/client.js';
import { sepidarDocuments, sepidarParties, sepidarSources, sepidarSyncRuns, type SepidarStoredStatement } from '../../db/schema.js';
import { chequeKey, stableHash, uniqueMatchMobiles } from './model.js';
import { sepidarConfig, type SepidarConfig } from './config.js';
import {
  chequeKeys,
  discoverSources,
  extractSource,
  openSepidar,
  safeSepidarError,
  type ExtractedDocument,
  type ExtractedSource,
  type SourceInfo,
} from './source.js';

/**
 * Copies Sepidar's in-store sales into the site: the current system every
 * run, archives of earlier systems once a day (or when staff press sync).
 * One run at a time across all API replicas, through a lease row.
 */

const LEASE_MINUTES = 30;
const ARCHIVE_REFRESH_MS = 24 * 60 * 60 * 1000;
const BATCH = 200;

let localRun: Promise<unknown> | null = null;

export function isSepidarSyncRunning(): boolean {
  return localRun !== null;
}

export interface SepidarSyncResult {
  started: boolean;
  runId?: number;
  message?: string;
}

/** Starts a sync in the background; `started` is false when one is already going or it is switched off. */
export async function startSepidarSync(trigger: 'schedule' | 'manual', userId?: number): Promise<SepidarSyncResult> {
  const config = await sepidarConfig();
  if (!config.connection) return { started: false, message: 'اتصال سپیدار تنظیم نشده است (تنظیمات ← سپیدار).' };
  if (!config.enabled) return { started: false, message: 'همگام‌سازی سپیدار در تنظیمات خاموش است.' };
  if (localRun) return { started: false, message: 'همگام‌سازی در حال انجام است.' };
  const runId = await claimLease(trigger, userId);
  if (!runId) return { started: false, message: 'همگام‌سازی در حال انجام است.' };
  // runSync records any failure on its run row; nothing awaits this promise, so
  // a rejection here must be swallowed or it would take the whole API down.
  localRun = runSync(runId, config, trigger === 'manual')
    .catch(() => undefined)
    .finally(() => { localRun = null; });
  return { started: true, runId };
}

/**
 * Called every minute by the scheduler: starts a sync when the interval set
 * in the settings has passed since the last one began (on any replica).
 */
export async function runScheduledSepidarSync(): Promise<SepidarSyncResult | null> {
  const config = await sepidarConfig();
  if (!config.connection || !config.enabled || config.syncMinutes <= 0 || localRun) return null;
  const [last] = await db.select({ startedAt: sepidarSyncRuns.startedAt }).from(sepidarSyncRuns).orderBy(desc(sepidarSyncRuns.id)).limit(1);
  if (last && Date.now() - last.startedAt.getTime() < config.syncMinutes * 60_000 - 15_000) return null;
  return startSepidarSync('schedule');
}

/** Runs a sync and waits for it (scripts and tests). */
export async function runSepidarSyncNow(trigger: 'schedule' | 'manual' = 'manual'): Promise<Record<string, number>> {
  const config = await sepidarConfig();
  if (!config.connection) throw new Error('Sepidar is not configured');
  const runId = await claimLease(trigger);
  if (!runId) throw new Error('A Sepidar sync is already running');
  return runSync(runId, config, trigger === 'manual');
}

async function claimLease(trigger: 'schedule' | 'manual', userId?: number): Promise<number | null> {
  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext('sepidar_in_store_sync'))`);
    // A run older than the lease died with its process; let it go.
    await tx.update(sepidarSyncRuns)
      .set({ status: 'failed', finishedAt: new Date(), error: 'Interrupted (the server restarted during the sync).' })
      .where(and(eq(sepidarSyncRuns.status, 'running'), lt(sepidarSyncRuns.startedAt, new Date(Date.now() - LEASE_MINUTES * 60_000))));
    const [running] = await tx.select({ id: sepidarSyncRuns.id }).from(sepidarSyncRuns).where(eq(sepidarSyncRuns.status, 'running')).limit(1);
    if (running) return null;
    const [row] = await tx.insert(sepidarSyncRuns).values({ trigger, startedBy: userId ?? null }).returning({ id: sepidarSyncRuns.id });
    return row!.id;
  });
}

async function runSync(runId: number, config: SepidarConfig, forceArchives: boolean): Promise<Record<string, number>> {
  const connection = config.connection!;
  const stats: Record<string, number> = { sources: 0, parties: 0, invoices: 0, returns: 0, receipts: 0, changed: 0, removed: 0 };
  try {
    const sources = await discoverSources(connection, config.databases);
    if (!sources.length) throw new Error('No Sepidar database with sales tables was found on the server.');
    stats.sources = sources.length;
    const existing = new Map((await db.select().from(sepidarSources)).map((s) => [s.name, s]));

    // Newest first, so archives can drop cheques the newer system re-entered.
    const newerChequeKeys = new Set<string>();
    for (let i = sources.length - 1; i >= 0; i--) {
      const info = sources[i]!;
      const isCurrent = i === sources.length - 1;
      const cutoverAt = isCurrent ? null : sources[i + 1]!.startedAt;
      const previous = existing.get(info.name);
      const fresh = previous?.lastSyncedAt && Date.now() - previous.lastSyncedAt.getTime() < ARCHIVE_REFRESH_MS;
      const skip = !isCurrent && !forceArchives && fresh && previous?.role === 'archive' && !previous.lastError;

      await db.insert(sepidarSources).values({
        name: info.name,
        role: isCurrent ? 'current' : 'archive',
        cutoverAt: cutoverAt ? new Date(cutoverAt) : null,
        fiscalYears: info.fiscalYears,
        firstDocumentAt: info.firstDocumentAt ? new Date(info.firstDocumentAt) : null,
        lastDocumentAt: info.lastDocumentAt ? new Date(info.lastDocumentAt) : null,
        sortOrder: i,
      }).onConflictDoUpdate({
        target: sepidarSources.name,
        set: {
          role: isCurrent ? 'current' : 'archive',
          cutoverAt: cutoverAt ? new Date(cutoverAt) : null,
          fiscalYears: info.fiscalYears,
          firstDocumentAt: info.firstDocumentAt ? new Date(info.firstDocumentAt) : null,
          lastDocumentAt: info.lastDocumentAt ? new Date(info.lastDocumentAt) : null,
          sortOrder: i,
          updatedAt: new Date(),
        },
      });

      if (skip) {
        // Still needed for the next (older) archive's de-duplication.
        if (i > 0) for (const key of await storedChequeKeys(info.name)) newerChequeKeys.add(key);
        continue;
      }

      try {
        const pool = await openSepidar(connection, info.name);
        let extracted: ExtractedSource;
        try {
          extracted = await extractSource(pool, info, { cutoverAt, withStatements: isCurrent });
        } finally {
          await pool.close().catch(() => {});
        }
        if (!isCurrent) dropRepeatedCheques(extracted.documents, newerChequeKeys);
        for (const key of chequeKeys(extracted.documents)) newerChequeKeys.add(key);
        const result = await storeSource(info, extracted);
        for (const [k, v] of Object.entries(result)) stats[k] = (stats[k] ?? 0) + v;
        await db.update(sepidarSources).set({ lastSyncedAt: new Date(), lastError: null }).where(eq(sepidarSources.name, info.name));
      } catch (err) {
        await db.update(sepidarSources).set({ lastError: safeSepidarError(err) }).where(eq(sepidarSources.name, info.name));
        if (isCurrent) throw err;
        stats.failedArchives = (stats.failedArchives ?? 0) + 1;
      }
    }

    // A database no longer on the server: its copy goes too.
    const names = sources.map((s) => s.name);
    const gone = [...existing.keys()].filter((n) => !names.includes(n));
    if (gone.length) {
      await db.delete(sepidarDocuments).where(inArray(sepidarDocuments.source, gone));
      await db.delete(sepidarParties).where(and(inArray(sepidarParties.source, gone), eq(sepidarParties.linkMode, 'auto')));
      await db.delete(sepidarSources).where(inArray(sepidarSources.name, gone));
    }

    await db.update(sepidarSyncRuns).set({ status: 'ok', finishedAt: new Date(), stats }).where(eq(sepidarSyncRuns.id, runId));
    await pruneRuns();
    return stats;
  } catch (err) {
    await db.update(sepidarSyncRuns)
      .set({ status: 'failed', finishedAt: new Date(), error: safeSepidarError(err), stats })
      .where(eq(sepidarSyncRuns.id, runId));
    throw err;
  }
}

/** Archive cheques the newer system holds too (carried over at the cut-over) are shown once, from the newer one. */
function dropRepeatedCheques(documents: ExtractedDocument[], newer: Set<string>): void {
  for (let i = documents.length - 1; i >= 0; i--) {
    const doc = documents[i]!;
    if (doc.kind !== 'receipt') continue;
    const before = doc.parts.length;
    doc.parts = doc.parts.filter((p) => !p.cheque || !newer.has(chequeKey(p.cheque.number, p.cheque.amountRial)));
    if (doc.parts.length === before) continue;
    if (!doc.parts.length) documents.splice(i, 1);
    else doc.netRial = doc.parts.reduce((sum, p) => sum + p.amountRial, 0);
  }
}

async function storedChequeKeys(source: string): Promise<string[]> {
  const rows = await db.select({ data: sepidarDocuments.data }).from(sepidarDocuments)
    .where(and(eq(sepidarDocuments.source, source), eq(sepidarDocuments.kind, 'receipt')));
  const keys: string[] = [];
  for (const row of rows) {
    for (const part of (row.data.parts as ExtractedDocument['parts'] | undefined) ?? []) {
      if (part.cheque) keys.push(chequeKey(part.cheque.number, part.cheque.amountRial));
    }
  }
  return keys;
}

async function storeSource(info: SourceInfo, extracted: ExtractedSource): Promise<Record<string, number>> {
  const counts = { parties: 0, invoices: 0, returns: 0, receipts: 0, changed: 0, removed: 0 };

  /* Documents */
  const old = new Map(
    (await db.select({ id: sepidarDocuments.id, kind: sepidarDocuments.kind, sepidarId: sepidarDocuments.sepidarId, hash: sepidarDocuments.hash })
      .from(sepidarDocuments).where(eq(sepidarDocuments.source, info.name)))
      .map((r) => [`${r.kind}:${r.sepidarId}`, r]),
  );
  const seen = new Set<string>();
  const changed: (typeof sepidarDocuments.$inferInsert)[] = [];
  for (const doc of extracted.documents) {
    const key = `${doc.kind}:${doc.sepidarId}`;
    seen.add(key);
    if (doc.kind === 'invoice') counts.invoices++;
    else if (doc.kind === 'return') counts.returns++;
    else counts.receipts++;
    const data = {
      saleType: doc.saleType,
      settlement: doc.settlement,
      description: doc.description,
      priceRial: doc.priceRial,
      discountRial: doc.discountRial,
      additionRial: doc.additionRial,
      taxRial: doc.taxRial,
      carriedOver: doc.carriedOver,
      lines: doc.lines,
      parts: doc.parts,
    };
    const hash = stableHash([doc.partyId, doc.number, doc.date, doc.fiscalYear, doc.netRial, data]);
    if (old.get(key)?.hash === hash) continue;
    changed.push({
      source: info.name,
      kind: doc.kind,
      sepidarId: doc.sepidarId,
      partyId: doc.partyId,
      number: doc.number,
      date: new Date(doc.date),
      fiscalYear: doc.fiscalYear,
      netRial: Math.round(doc.netRial),
      data,
      hash,
    });
  }
  for (let i = 0; i < changed.length; i += BATCH) {
    await db.insert(sepidarDocuments).values(changed.slice(i, i + BATCH)).onConflictDoUpdate({
      target: [sepidarDocuments.source, sepidarDocuments.kind, sepidarDocuments.sepidarId],
      set: {
        partyId: sql`excluded.party_id`,
        number: sql`excluded.number`,
        date: sql`excluded.date`,
        fiscalYear: sql`excluded.fiscal_year`,
        netRial: sql`excluded.net_rial`,
        data: sql`excluded.data`,
        hash: sql`excluded.hash`,
        syncedAt: new Date(),
      },
    });
  }
  counts.changed += changed.length;
  const removedIds = [...old.entries()].filter(([key]) => !seen.has(key)).map(([, r]) => r.id);
  for (let i = 0; i < removedIds.length; i += 1000) {
    await db.delete(sepidarDocuments).where(inArray(sepidarDocuments.id, removedIds.slice(i, i + 1000)));
  }
  counts.removed += removedIds.length;

  /* Parties: only customers that have something to show. */
  const docParties = new Map<number, { invoices: number; lastInvoiceAt: string | null }>();
  for (const doc of extracted.documents) {
    const entry = docParties.get(doc.partyId) ?? { invoices: 0, lastInvoiceAt: null };
    if (doc.kind === 'invoice') {
      entry.invoices++;
      if (!entry.lastInvoiceAt || doc.date > entry.lastInvoiceAt) entry.lastInvoiceAt = doc.date;
    }
    docParties.set(doc.partyId, entry);
  }
  const statementsByDl = new Map<number, SepidarStoredStatement[]>();
  const withoutChequesByDl = new Map<number, number>();
  const current = currentYearId(info);
  for (const st of extracted.statements) {
    for (const [dl, lines] of st.byDl) {
      const list = statementsByDl.get(dl) ?? [];
      list.push({ fiscalYear: st.fiscalYear, fiscalYearId: st.fiscalYearId, lines });
      statementsByDl.set(dl, list);
    }
    if (st.fiscalYearId === current) for (const [dl, v] of st.withoutChequesByDl) withoutChequesByDl.set(dl, v);
  }
  const relevant = extracted.parties.filter((p) => docParties.has(p.partyId) || (p.dlRef != null && statementsByDl.has(p.dlRef)));
  const matchMobiles = uniqueMatchMobiles(relevant);
  const oldParties = new Map(
    (await db.select({ id: sepidarParties.id, partyId: sepidarParties.partyId, hash: sepidarParties.hash, linkMode: sepidarParties.linkMode })
      .from(sepidarParties).where(eq(sepidarParties.source, info.name)))
      .map((r) => [r.partyId, r]),
  );
  const partyRows: (typeof sepidarParties.$inferInsert)[] = [];
  for (const party of relevant) {
    const statements = party.dlRef != null ? statementsByDl.get(party.dlRef) ?? [] : [];
    const hasStatements = extracted.statements.length > 0;
    const currentLines = statements.find((s) => s.fiscalYearId === current)?.lines ?? [];
    const balanceRial = hasStatements ? Math.round(currentLines.reduce((sum, l) => sum + l.amountRial, 0)) : null;
    const withoutRial = hasStatements && party.dlRef != null ? Math.round(withoutChequesByDl.get(party.dlRef) ?? 0) : null;
    const meta = docParties.get(party.partyId) ?? { invoices: 0, lastInvoiceAt: null };
    const row = {
      source: info.name,
      partyId: party.partyId,
      dlRef: party.dlRef,
      name: party.name,
      mobiles: party.mobiles,
      matchMobiles: matchMobiles.get(party.partyId) ?? [],
      balanceRial,
      balanceWithoutChequesRial: withoutRial,
      statements,
      invoiceCount: meta.invoices,
      lastInvoiceAt: meta.lastInvoiceAt ? new Date(meta.lastInvoiceAt) : null,
    };
    const hash = stableHash(row);
    counts.parties++;
    if (oldParties.get(party.partyId)?.hash === hash) continue;
    partyRows.push({ ...row, hash });
  }
  for (let i = 0; i < partyRows.length; i += BATCH) {
    await db.insert(sepidarParties).values(partyRows.slice(i, i + BATCH)).onConflictDoUpdate({
      target: [sepidarParties.source, sepidarParties.partyId],
      set: {
        dlRef: sql`excluded.dl_ref`,
        name: sql`excluded.name`,
        mobiles: sql`excluded.mobiles`,
        matchMobiles: sql`excluded.match_mobiles`,
        balanceRial: sql`excluded.balance_rial`,
        balanceWithoutChequesRial: sql`excluded.balance_without_cheques_rial`,
        statements: sql`excluded.statements`,
        invoiceCount: sql`excluded.invoice_count`,
        lastInvoiceAt: sql`excluded.last_invoice_at`,
        hash: sql`excluded.hash`,
        syncedAt: new Date(),
      },
    });
  }
  counts.changed += partyRows.length;
  // Parties that no longer have anything to show; a hand-made link or block is kept.
  const keepIds = relevant.map((p) => p.partyId);
  const staleWhere = keepIds.length
    ? and(eq(sepidarParties.source, info.name), eq(sepidarParties.linkMode, 'auto'), notInArray(sepidarParties.partyId, keepIds))
    : and(eq(sepidarParties.source, info.name), eq(sepidarParties.linkMode, 'auto'));
  const stale = await db.delete(sepidarParties).where(staleWhere).returning({ id: sepidarParties.id });
  counts.removed += stale.length;

  return counts;
}

function currentYearId(info: SourceInfo): number | null {
  const now = Date.now();
  const inside = info.fiscalYears.find((y) => new Date(y.start).getTime() <= now && now < new Date(y.end).getTime() + 86_400_000);
  return (inside ?? info.fiscalYears.at(-1))?.id ?? null;
}

async function pruneRuns(): Promise<void> {
  const keep = await db.select({ id: sepidarSyncRuns.id }).from(sepidarSyncRuns).orderBy(desc(sepidarSyncRuns.id)).limit(1).offset(500);
  if (keep[0]) await db.delete(sepidarSyncRuns).where(lt(sepidarSyncRuns.id, keep[0].id));
}

export async function sepidarIntervalMinutes(): Promise<number> {
  return (await sepidarConfig()).syncMinutes;
}
