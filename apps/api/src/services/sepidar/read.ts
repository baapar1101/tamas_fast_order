import { and, asc, count, desc, eq, inArray, isNull, or, sql, type SQL } from 'drizzle-orm';
import {
  IN_STORE_CHEQUE_STATES,
  inStoreChequeTone,
  type InStoreChequeDTO,
  type InStoreDocumentDTO,
  type InStoreDocumentKind,
  type InStoreLineDTO,
  type InStoreReceiptPartDTO,
  type InStoreStatementDTO,
  type InStoreSummaryDTO,
  type SepidarPartyDTO,
  type SepidarPartyFilter,
  type SepidarStatusDTO,
  type SepidarSyncRunDTO,
} from '@tamas/shared';
import { db } from '../../db/client.js';
import { products, sepidarDocuments, sepidarParties, sepidarSources, sepidarSyncRuns, users } from '../../db/schema.js';
import { notFound } from '../../lib/errors.js';
import { buildStatement, currentFiscalYear, rialToToman, STATEMENT_DOCUMENT_KIND, type StatementLineInput } from './model.js';
import type { ExtractedLine, ExtractedPart } from './source.js';
import { isSepidarSyncRunning } from './sync.js';
import { sepidarConfig } from './config.js';

type PartyRow = typeof sepidarParties.$inferSelect;
type DocumentRow = typeof sepidarDocuments.$inferSelect;
type SourceRow = typeof sepidarSources.$inferSelect;

/* --- Which Sepidar customers an account sees --- */

/**
 * A hand-made link wins; otherwise a party matches the account whose login
 * mobile is one of the party's own (unshared) mobiles. Blocked parties match
 * nobody.
 */
function partyVisibleTo(userId: number, phone: string): SQL {
  return or(
    and(eq(sepidarParties.linkMode, 'manual'), eq(sepidarParties.userId, userId)),
    and(eq(sepidarParties.linkMode, 'auto'), sql`${sepidarParties.matchMobiles} @> ARRAY[${phone}]::text[]`),
  )!;
}

export async function partiesForUser(userId: number, phone: string): Promise<PartyRow[]> {
  return db.select().from(sepidarParties).where(partyVisibleTo(userId, phone)).orderBy(asc(sepidarParties.source), asc(sepidarParties.partyId));
}

async function sourcesByName(): Promise<Map<string, SourceRow>> {
  return new Map((await db.select().from(sepidarSources)).map((s) => [s.name, s]));
}

function partyScope(parties: Pick<PartyRow, 'source' | 'partyId'>[]): SQL {
  if (!parties.length) return sql`false`;
  return or(...parties.map((p) => and(eq(sepidarDocuments.source, p.source), eq(sepidarDocuments.partyId, p.partyId))))!;
}

/* --- DTOs --- */

function toLine(line: ExtractedLine, productIds: Map<string, number>): InStoreLineDTO {
  return {
    row: line.row,
    code: line.code,
    title: line.title,
    unit: line.unit,
    quantity: line.quantity,
    fee: rialToToman(line.feeRial),
    price: rialToToman(line.priceRial),
    discount: rialToToman(line.discountRial),
    addition: rialToToman(line.additionRial),
    tax: rialToToman(line.taxRial),
    net: rialToToman(line.netRial),
    description: line.description,
    productId: productIds.get(line.code) ?? null,
  };
}

function toPart(part: ExtractedPart, archived: boolean): InStoreReceiptPartDTO {
  const cheque = part.cheque;
  const state = cheque ? cheque.state : null;
  return {
    kind: part.kind,
    amount: rialToToman(part.amountRial),
    number: part.number,
    date: part.date,
    sayad: cheque?.sayad ?? '',
    bank: cheque?.bank ?? '',
    branch: cheque?.branch ?? '',
    state,
    stateLabel: cheque ? (archived ? 'سیستم قبلی' : IN_STORE_CHEQUE_STATES[cheque.state] ?? '—') : '',
    tone: cheque ? inStoreChequeTone(cheque.state, archived) : null,
    description: part.description,
  };
}

function toDocument(row: DocumentRow, sources: Map<string, SourceRow>, detail?: { productIds: Map<string, number> }): InStoreDocumentDTO {
  const data = row.data as {
    saleType?: string; settlement?: string; description?: string;
    priceRial?: number; discountRial?: number; additionRial?: number; taxRial?: number;
    lines?: ExtractedLine[]; parts?: ExtractedPart[];
  };
  const archived = sources.get(row.source)?.role === 'archive';
  const lines = data.lines ?? [];
  const parts = data.parts ?? [];
  const dto: InStoreDocumentDTO = {
    id: row.id,
    kind: row.kind as InStoreDocumentKind,
    number: row.number,
    date: row.date.toISOString(),
    fiscalYear: row.fiscalYear,
    archived,
    saleType: data.saleType ?? '',
    settlement: data.settlement ?? '',
    description: data.description ?? '',
    price: rialToToman(data.priceRial),
    discount: rialToToman(data.discountRial),
    addition: rialToToman(data.additionRial),
    tax: rialToToman(data.taxRial),
    net: rialToToman(row.netRial),
    itemCount: row.kind === 'receipt' ? parts.length : lines.length,
  };
  if (detail) {
    if (row.kind === 'receipt') dto.parts = parts.map((p) => toPart(p, archived));
    else dto.lines = lines.map((l) => toLine(l, detail.productIds));
  }
  return dto;
}

async function productIdsFor(codes: string[]): Promise<Map<string, number>> {
  const unique = [...new Set(codes.filter(Boolean))];
  if (!unique.length) return new Map();
  const rows = await db.select({ id: products.id, sku: products.sku }).from(products)
    .where(and(inArray(products.sku, unique), isNull(products.deletedAt)));
  return new Map(rows.filter((r) => r.sku).map((r) => [r.sku!, r.id]));
}

/* --- Customer --- */

export async function inStoreSummary(parties: PartyRow[]): Promise<InStoreSummaryDTO> {
  const sources = await sourcesByName();
  const current = [...sources.values()].find((s) => s.role === 'current');
  const fiscal = current ? currentFiscalYear(current.fiscalYears) : null;
  const lastSync = [...sources.values()].map((s) => s.lastSyncedAt).filter(Boolean).sort((a, b) => b!.getTime() - a!.getTime())[0] ?? null;
  const empty: InStoreSummaryDTO = {
    linked: false,
    enabled: (await sepidarConfig()).connection != null,
    balance: null,
    balanceWithoutPendingCheques: null,
    pendingCheques: { count: 0, amount: 0 },
    bouncedCheques: { count: 0, amount: 0 },
    fiscalYear: fiscal?.title ?? '',
    yearPurchases: 0,
    totalPurchases: 0,
    invoiceCount: 0,
    returnCount: 0,
    receiptCount: 0,
    lastInvoiceAt: null,
    syncedAt: current?.lastSyncedAt?.toISOString() ?? lastSync?.toISOString() ?? null,
  };
  if (!parties.length) return empty;

  const docs = await db.select({
    source: sepidarDocuments.source,
    kind: sepidarDocuments.kind,
    date: sepidarDocuments.date,
    fiscalYear: sepidarDocuments.fiscalYear,
    netRial: sepidarDocuments.netRial,
    parts: sql<ExtractedPart[] | null>`${sepidarDocuments.data}->'parts'`,
  }).from(sepidarDocuments).where(partyScope(parties));

  const out = { ...empty, linked: true };
  let totalRial = 0;
  let yearRial = 0;
  let pendingRial = 0;
  let bouncedRial = 0;
  for (const doc of docs) {
    const sign = doc.kind === 'invoice' ? 1 : doc.kind === 'return' ? -1 : 0;
    if (doc.kind === 'invoice') {
      out.invoiceCount++;
      if (!out.lastInvoiceAt || doc.date.toISOString() > out.lastInvoiceAt) out.lastInvoiceAt = doc.date.toISOString();
    } else if (doc.kind === 'return') out.returnCount++;
    else out.receiptCount++;
    totalRial += sign * doc.netRial;
    if (current && doc.source === current.name && doc.fiscalYear === fiscal?.title) yearRial += sign * doc.netRial;
    if (doc.kind === 'receipt' && current && doc.source === current.name) {
      for (const part of doc.parts ?? []) {
        if (!part.cheque) continue;
        if (part.cheque.state === 1 || part.cheque.state === 2) {
          out.pendingCheques.count++;
          pendingRial += part.amountRial;
        } else if (part.cheque.state === 8) {
          out.bouncedCheques.count++;
          bouncedRial += part.amountRial;
        }
      }
    }
  }
  out.totalPurchases = rialToToman(totalRial);
  out.yearPurchases = rialToToman(yearRial);
  out.pendingCheques.amount = rialToToman(pendingRial);
  out.bouncedCheques.amount = rialToToman(bouncedRial);

  const currentParties = parties.filter((p) => current && p.source === current.name && p.balanceRial != null);
  if (currentParties.length) {
    out.balance = rialToToman(currentParties.reduce((s, p) => s + (p.balanceRial ?? 0), 0));
    out.balanceWithoutPendingCheques = rialToToman(currentParties.reduce((s, p) => s + (p.balanceWithoutChequesRial ?? p.balanceRial ?? 0), 0));
  } else if (current) {
    out.balance = 0;
    out.balanceWithoutPendingCheques = 0;
  }
  return out;
}

export async function inStoreDocuments(
  parties: PartyRow[],
  kind: InStoreDocumentKind,
  page: number,
  perPage: number,
): Promise<{ documents: InStoreDocumentDTO[]; total: number }> {
  if (!parties.length) return { documents: [], total: 0 };
  const where = and(partyScope(parties), eq(sepidarDocuments.kind, kind));
  const [rows, totalRows, sources] = await Promise.all([
    db.select().from(sepidarDocuments).where(where)
      .orderBy(desc(sepidarDocuments.date), desc(sepidarDocuments.number), desc(sepidarDocuments.id))
      .limit(perPage).offset((page - 1) * perPage),
    db.select({ total: count() }).from(sepidarDocuments).where(where),
    sourcesByName(),
  ]);
  return { documents: rows.map((r) => toDocument(r, sources)), total: Number(totalRows[0]?.total ?? 0) };
}

export async function inStoreDocument(parties: PartyRow[] | 'any', id: number): Promise<InStoreDocumentDTO> {
  const where = parties === 'any' ? eq(sepidarDocuments.id, id) : and(eq(sepidarDocuments.id, id), partyScope(parties));
  const [row] = await db.select().from(sepidarDocuments).where(where).limit(1);
  if (!row) throw notFound('سند پیدا نشد.');
  const lines = ((row.data as { lines?: ExtractedLine[] }).lines ?? []);
  const [sources, productIds] = await Promise.all([sourcesByName(), productIdsFor(lines.map((l) => l.code))]);
  return toDocument(row, sources, { productIds });
}

export async function inStoreStatement(
  parties: PartyRow[],
  fiscalYear?: string,
): Promise<{ statement: InStoreStatementDTO | null; fiscalYears: string[] }> {
  const sources = await sourcesByName();
  const current = [...sources.values()].find((s) => s.role === 'current');
  const mine = parties.filter((p) => current && p.source === current.name);
  const years = new Set<string>();
  for (const p of mine) for (const st of p.statements) years.add(st.fiscalYear);
  const fiscalYears = (current?.fiscalYears ?? []).map((y) => y.title).filter((t) => years.has(t)).reverse();
  const wanted = fiscalYear && fiscalYears.includes(fiscalYear)
    ? fiscalYear
    : (current && currentFiscalYear(current.fiscalYears)?.title) || fiscalYears[0];
  if (!wanted || !years.has(wanted)) return { statement: null, fiscalYears };

  const lines: (StatementLineInput & { source: string })[] = [];
  for (const p of mine) {
    for (const st of p.statements) if (st.fiscalYear === wanted) for (const l of st.lines) lines.push({ ...l, source: p.source });
  }
  const view = buildStatement(lines);

  // Point invoice, return and receipt lines at the copies we show.
  const wantedIds: Record<'invoice' | 'return' | 'receipt', number[]> = { invoice: [], return: [], receipt: [] };
  for (const l of view.lines) {
    const kind = STATEMENT_DOCUMENT_KIND[l.recordType];
    if (kind && l.entityId != null) wantedIds[kind].push(l.entityId);
  }
  const idMap = new Map<string, number>();
  for (const kind of ['invoice', 'return', 'receipt'] as const) {
    if (!wantedIds[kind].length || !current) continue;
    const rows = await db.select({ id: sepidarDocuments.id, sepidarId: sepidarDocuments.sepidarId }).from(sepidarDocuments)
      .where(and(eq(sepidarDocuments.source, current.name), eq(sepidarDocuments.kind, kind), inArray(sepidarDocuments.sepidarId, [...new Set(wantedIds[kind])])));
    for (const r of rows) idMap.set(`${kind}:${r.sepidarId}`, r.id);
  }

  return {
    fiscalYears,
    statement: {
      fiscalYear: wanted,
      opening: view.opening,
      debit: view.debit,
      credit: view.credit,
      closing: view.closing,
      lines: view.lines.map((l) => {
        const kind = STATEMENT_DOCUMENT_KIND[l.recordType];
        return {
          date: l.date,
          kind: l.kind,
          number: l.number,
          debit: l.debit,
          credit: l.credit,
          balance: l.balance,
          documentId: kind && l.entityId != null ? idMap.get(`${kind}:${l.entityId}`) ?? null : null,
        };
      }),
    },
  };
}

export async function inStoreCheques(parties: PartyRow[]): Promise<InStoreChequeDTO[]> {
  if (!parties.length) return [];
  const [rows, sources] = await Promise.all([
    db.select().from(sepidarDocuments).where(and(partyScope(parties), eq(sepidarDocuments.kind, 'receipt'))),
    sourcesByName(),
  ]);
  const out: InStoreChequeDTO[] = [];
  for (const row of rows) {
    const archived = sources.get(row.source)?.role === 'archive';
    for (const part of ((row.data as { parts?: ExtractedPart[] }).parts ?? [])) {
      if (!part.cheque) continue;
      out.push({ ...toPart(part, archived), receiptId: row.id, receiptNumber: row.number, receiptDate: row.date.toISOString() });
    }
  }
  out.sort((a, b) => (b.date ?? '').localeCompare(a.date ?? ''));
  return out;
}

/* --- Admin --- */

function runDto(r: typeof sepidarSyncRuns.$inferSelect): SepidarSyncRunDTO {
  return {
    id: r.id,
    trigger: r.trigger as SepidarSyncRunDTO['trigger'],
    status: r.status as SepidarSyncRunDTO['status'],
    startedAt: r.startedAt.toISOString(),
    finishedAt: r.finishedAt?.toISOString() ?? null,
    error: r.error,
    stats: r.stats,
  };
}

/** The site account a party shows to, if any (the same rule as partyVisibleTo, from the party's side). */
const linkedUser = sql`(
  SELECT u.id FROM users u
  WHERE u.deleted_at IS NULL AND (
    (${sepidarParties.linkMode} = 'manual' AND u.id = ${sepidarParties.userId})
    OR (${sepidarParties.linkMode} = 'auto' AND u.phone = ANY(${sepidarParties.matchMobiles}))
  )
  ORDER BY u.id LIMIT 1
)`;

function filterWhere(filter: SepidarPartyFilter): SQL | undefined {
  switch (filter) {
    case 'linked': return sql`${linkedUser} IS NOT NULL`;
    case 'blocked': return eq(sepidarParties.linkMode, 'blocked');
    case 'no_mobile': return and(eq(sepidarParties.linkMode, 'auto'), sql`cardinality(${sepidarParties.mobiles}) = 0`);
    case 'shared': return and(eq(sepidarParties.linkMode, 'auto'), sql`cardinality(${sepidarParties.mobiles}) > 0`, sql`cardinality(${sepidarParties.matchMobiles}) = 0`);
    case 'waiting': return and(eq(sepidarParties.linkMode, 'auto'), sql`cardinality(${sepidarParties.matchMobiles}) > 0`, sql`${linkedUser} IS NULL`);
    default: return undefined;
  }
}

export async function sepidarStatus(): Promise<SepidarStatusDTO> {
  const [sourceRows, runs, partyCounts, docCounts] = await Promise.all([
    db.select().from(sepidarSources).orderBy(asc(sepidarSources.sortOrder)),
    db.select().from(sepidarSyncRuns).orderBy(desc(sepidarSyncRuns.id)).limit(10),
    db.select({
      source: sepidarParties.source,
      total: count(),
      linked: sql<number>`count(*) filter (where ${linkedUser} is not null)`,
      waiting: sql<number>`count(*) filter (where ${filterWhere('waiting')})`,
      noMobile: sql<number>`count(*) filter (where ${filterWhere('no_mobile')})`,
      shared: sql<number>`count(*) filter (where ${filterWhere('shared')})`,
      blocked: sql<number>`count(*) filter (where ${filterWhere('blocked')})`,
    }).from(sepidarParties).groupBy(sepidarParties.source),
    db.select({ source: sepidarDocuments.source, kind: sepidarDocuments.kind, n: count() }).from(sepidarDocuments).groupBy(sepidarDocuments.source, sepidarDocuments.kind),
  ]);
  const totals = { parties: 0, linked: 0, waiting: 0, noMobile: 0, shared: 0, blocked: 0 };
  for (const c of partyCounts) {
    totals.parties += Number(c.total);
    totals.linked += Number(c.linked);
    totals.waiting += Number(c.waiting);
    totals.noMobile += Number(c.noMobile);
    totals.shared += Number(c.shared);
    totals.blocked += Number(c.blocked);
  }
  const running = runs.some((r) => r.status === 'running') || isSepidarSyncRunning();
  const config = await sepidarConfig();
  return {
    configured: config.connection != null,
    enabled: config.enabled,
    source: config.source,
    running,
    intervalMinutes: config.syncMinutes,
    sources: sourceRows.map((s) => {
      const docs = (kind: string) => Number(docCounts.find((d) => d.source === s.name && d.kind === kind)?.n ?? 0);
      return {
        name: s.name,
        role: s.role as 'current' | 'archive',
        cutoverAt: s.cutoverAt?.toISOString() ?? null,
        fiscalYears: s.fiscalYears.map((y) => y.title),
        firstDocumentAt: s.firstDocumentAt?.toISOString() ?? null,
        lastDocumentAt: s.lastDocumentAt?.toISOString() ?? null,
        lastSyncedAt: s.lastSyncedAt?.toISOString() ?? null,
        lastError: s.lastError,
        counts: {
          parties: Number(partyCounts.find((c) => c.source === s.name)?.total ?? 0),
          invoices: docs('invoice'),
          returns: docs('return'),
          receipts: docs('receipt'),
        },
      };
    }),
    lastRun: runs[0] ? runDto(runs[0]) : null,
    recentRuns: runs.map(runDto),
    counts: totals,
  };
}

export async function sepidarPartyList(
  filter: SepidarPartyFilter,
  search: string,
  page: number,
  perPage: number,
): Promise<{ parties: SepidarPartyDTO[]; total: number }> {
  const conditions: SQL[] = [];
  const f = filterWhere(filter);
  if (f) conditions.push(f);
  const q = search.trim();
  if (q) {
    const digits = q.replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0)).replace(/\D/g, '');
    const parts: SQL[] = [sql`${sepidarParties.name} ILIKE ${`%${q.replace(/[ي]/g, 'ی').replace(/[ك]/g, 'ک')}%`}`];
    if (digits) {
      parts.push(sql`array_to_string(${sepidarParties.mobiles}, ',') LIKE ${`%${digits}%`}`);
      if (digits.length <= 9) parts.push(sql`${sepidarParties.partyId}::text = ${digits}`);
    }
    conditions.push(or(...parts)!);
  }
  const where = conditions.length ? and(...conditions) : undefined;
  const [rows, totalRows, sources] = await Promise.all([
    db.select({ party: sepidarParties, linkedUserId: sql<number | null>`${linkedUser}` }).from(sepidarParties).where(where)
      .orderBy(sql`${sepidarParties.lastInvoiceAt} DESC NULLS LAST`, asc(sepidarParties.id))
      .limit(perPage).offset((page - 1) * perPage),
    db.select({ total: count() }).from(sepidarParties).where(where),
    sourcesByName(),
  ]);
  return { parties: await partyDtos(rows, sources), total: Number(totalRows[0]?.total ?? 0) };
}

export async function sepidarPartyById(id: number): Promise<SepidarPartyDTO> {
  const rows = await db.select({ party: sepidarParties, linkedUserId: sql<number | null>`${linkedUser}` }).from(sepidarParties).where(eq(sepidarParties.id, id)).limit(1);
  if (!rows.length) throw notFound('مشتری سپیدار پیدا نشد.');
  return (await partyDtos(rows, await sourcesByName()))[0]!;
}

export async function sepidarPartyRow(id: number): Promise<PartyRow> {
  const [row] = await db.select().from(sepidarParties).where(eq(sepidarParties.id, id)).limit(1);
  if (!row) throw notFound('مشتری سپیدار پیدا نشد.');
  return row;
}

async function partyDtos(rows: { party: PartyRow; linkedUserId: number | null }[], sources: Map<string, SourceRow>): Promise<SepidarPartyDTO[]> {
  const userIds = [...new Set(rows.map((r) => r.linkedUserId).filter((v): v is number => v != null))];
  const userRows = userIds.length
    ? await db.select({ id: users.id, name: users.name, lastName: users.lastName, storeName: users.storeName, phone: users.phone }).from(users).where(inArray(users.id, userIds))
    : [];
  const userMap = new Map(userRows.map((u) => [u.id, u]));
  const keys = rows.map((r) => r.party);
  const totals = keys.length
    ? await db.select({
      source: sepidarDocuments.source,
      partyId: sepidarDocuments.partyId,
      net: sql<number>`coalesce(sum(case ${sepidarDocuments.kind} when 'invoice' then ${sepidarDocuments.netRial} when 'return' then -${sepidarDocuments.netRial} else 0 end), 0)`,
    }).from(sepidarDocuments).where(partyScope(keys)).groupBy(sepidarDocuments.source, sepidarDocuments.partyId)
    : [];
  return rows.map(({ party, linkedUserId }) => {
    const user = linkedUserId != null ? userMap.get(linkedUserId) : undefined;
    let linkState: SepidarPartyDTO['linkState'];
    if (party.linkMode === 'blocked') linkState = 'blocked';
    else if (party.linkMode === 'manual') linkState = 'manual';
    else if (user) linkState = 'mobile';
    else if (!party.mobiles.length) linkState = 'no_mobile';
    else if (!party.matchMobiles.length) linkState = 'shared';
    else linkState = 'waiting';
    const net = totals.find((t) => t.source === party.source && t.partyId === party.partyId)?.net ?? 0;
    return {
      id: party.id,
      source: party.source,
      archived: sources.get(party.source)?.role === 'archive',
      partyId: party.partyId,
      name: party.name,
      mobiles: party.mobiles,
      linkMode: party.linkMode as SepidarPartyDTO['linkMode'],
      linkState,
      user: user ? { id: user.id, name: `${user.name} ${user.lastName}`.trim() || user.storeName, phone: user.phone } : null,
      invoiceCount: party.invoiceCount,
      lastInvoiceAt: party.lastInvoiceAt?.toISOString() ?? null,
      totalPurchases: rialToToman(Number(net)),
      balance: party.balanceRial == null ? null : rialToToman(party.balanceRial),
    };
  });
}

export async function setPartyLink(id: number, mode: 'manual' | 'blocked' | 'auto', staffId: number, userId?: number): Promise<void> {
  await db.update(sepidarParties).set({
    linkMode: mode,
    userId: mode === 'manual' ? userId ?? null : null,
    linkedBy: mode === 'auto' ? null : staffId,
    linkedAt: mode === 'auto' ? null : new Date(),
  }).where(eq(sepidarParties.id, id));
}
