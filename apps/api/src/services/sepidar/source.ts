import sql from 'mssql';
import type { SepidarConnection } from './config.js';
import {
  SETTLEMENT_LABELS,
  chequeKey,
  partyMobiles,
  persianText,
  sepidarMobile,
  type StatementLineInput,
} from './model.js';

/**
 * Reads one Sepidar database. Only SELECTs: Sepidar is the shop's books and
 * the site never writes to it. Use a read-only login in SEPIDAR_DATABASE_URL.
 */

/** The connection string without its database, so each source can name its own. */
function serverConnectionString(value: string): string {
  return value
    .split(';')
    .map((part) => part.trim())
    .filter((part) => part && !/^(database|initial catalog)\s*=/i.test(part))
    .join(';');
}

function withTimeouts(cs: string, connectSeconds: number): string {
  const parts = [cs];
  if (!/connect(ion)?\s*timeout\s*=/i.test(cs)) parts.push(`Connect Timeout=${connectSeconds}`);
  if (!/request\s*timeout\s*=/i.test(cs)) parts.push('Request Timeout=120000');
  if (!/application\s*name\s*=/i.test(cs)) parts.push('Application Name=tamasmarket-in-store-sync');
  return parts.join(';');
}

export async function openSepidar(connection: SepidarConnection, database?: string, connectSeconds = 20): Promise<sql.ConnectionPool> {
  if (connection.kind === 'string') {
    const base = serverConnectionString(connection.value);
    const cs = database ? `${base};Database=${database}` : base;
    return new sql.ConnectionPool(withTimeouts(cs, connectSeconds)).connect();
  }
  const { host, port, user, password, encrypt } = connection.fields;
  return new sql.ConnectionPool({
    server: host,
    port: port ?? undefined,
    user,
    password,
    database: database || undefined,
    connectionTimeout: connectSeconds * 1000,
    requestTimeout: 120_000,
    pool: { max: 4, min: 0, idleTimeoutMillis: 30_000 },
    options: { encrypt, trustServerCertificate: true, appName: 'tamasmarket-in-store-sync' },
  }).connect();
}

/** Strips anything that could be a credential from a driver error before it is stored or shown. */
export function safeSepidarError(err: unknown): string {
  const message = err instanceof Error ? err.message : String(err);
  return message
    .replace(/(password|pwd)\s*=\s*[^;]*/gi, '$1=***')
    .replace(/(user id|uid)\s*=\s*[^;]*/gi, '$1=***')
    .slice(0, 500);
}

export interface FiscalYearRow { id: number; title: string; start: string; end: string }

export interface SourceInfo {
  name: string;
  fiscalYears: FiscalYearRow[];
  /** When this system started: its opening operation, else its first invoice. */
  startedAt: string | null;
  firstDocumentAt: string | null;
  lastDocumentAt: string | null;
}

const iso = (d: unknown): string | null => (d instanceof Date && !Number.isNaN(d.getTime()) ? d.toISOString() : d ? new Date(String(d)).toISOString() : null);

async function describeSource(pool: sql.ConnectionPool, name: string): Promise<SourceInfo | null> {
  const has = await pool.request().query(`SELECT OBJECT_ID('SLS.Invoice') AS inv, OBJECT_ID('GNR.Party') AS party, OBJECT_ID('GNR.fnGetPartyCustomerTransactions') AS fn`);
  const row = has.recordset[0];
  if (!row?.inv || !row?.party) return null;
  const years = await pool.request().query(`SELECT FiscalYearId, Title, StartDate, EndDate FROM FMK.FiscalYear ORDER BY StartDate`);
  const range = await pool.request().query(`SELECT MIN(Date) AS mn, MAX(Date) AS mx FROM SLS.Invoice WHERE State = 1`);
  const opening = await pool.request().query(`SELECT MIN(Date) AS d FROM ACC.OpeningOperation`).catch(() => ({ recordset: [{ d: null }] }));
  const firstDocumentAt = iso(range.recordset[0]?.mn);
  return {
    name,
    fiscalYears: years.recordset.map((y) => ({ id: Number(y.FiscalYearId), title: persianText(y.Title), start: iso(y.StartDate)!, end: iso(y.EndDate)! })),
    startedAt: iso(opening.recordset[0]?.d) ?? firstDocumentAt,
    firstDocumentAt,
    lastDocumentAt: iso(range.recordset[0]?.mx),
  };
}

/**
 * The Sepidar databases to read, oldest system first. SEPIDAR_DATABASES names
 * them; otherwise every database on the server with Sepidar's sales tables,
 * ordered by its last fiscal year.
 */
export async function discoverSources(connection: SepidarConnection, configured: string[], connectSeconds = 20): Promise<SourceInfo[]> {
  let names = configured;
  if (!names.length) {
    const master = await openSepidar(connection, undefined, connectSeconds);
    try {
      const r = await master.request().query(`SELECT name FROM sys.databases WHERE database_id > 4 AND state = 0 ORDER BY name`);
      names = r.recordset.map((x) => String(x.name));
    } finally {
      await master.close();
    }
  }
  const out: SourceInfo[] = [];
  for (const name of names) {
    if (!/^[\w.-]{1,128}$/.test(name)) continue;
    let pool: sql.ConnectionPool | null = null;
    try {
      pool = await openSepidar(connection, name, connectSeconds);
      const info = await describeSource(pool, name);
      if (info) out.push(info);
    } catch (err) {
      if (configured.length) throw err;
      // Auto-discovery: a database we cannot open is simply not a source.
    } finally {
      await pool?.close().catch(() => {});
    }
  }
  if (!configured.length) {
    out.sort((a, b) => {
      const ae = a.fiscalYears.at(-1)?.end ?? a.lastDocumentAt ?? '';
      const be = b.fiscalYears.at(-1)?.end ?? b.lastDocumentAt ?? '';
      return ae < be ? -1 : ae > be ? 1 : (a.lastDocumentAt ?? '') < (b.lastDocumentAt ?? '') ? -1 : 1;
    });
  }
  return out;
}

/* --- What one source holds --- */

export interface ExtractedLine {
  row: number;
  code: string;
  title: string;
  unit: string;
  quantity: number;
  feeRial: number;
  priceRial: number;
  discountRial: number;
  additionRial: number;
  taxRial: number;
  netRial: number;
  description: string;
}

export interface ExtractedCheque {
  number: string;
  sayad: string;
  bank: string;
  branch: string;
  dueDate: string | null;
  amountRial: number;
  state: number;
  description: string;
}

export interface ExtractedPart {
  kind: 'cash' | 'cheque' | 'draft' | 'pos';
  amountRial: number;
  number: string;
  date: string | null;
  cheque?: ExtractedCheque;
  description: string;
}

export interface ExtractedDocument {
  kind: 'invoice' | 'return' | 'receipt';
  sepidarId: number;
  partyId: number;
  number: number;
  date: string;
  fiscalYear: string;
  saleType: string;
  settlement: string;
  description: string;
  priceRial: number;
  discountRial: number;
  additionRial: number;
  taxRial: number;
  netRial: number;
  /** Receipts brought over from an earlier system (Sepidar's «استقرار» state). */
  carriedOver: boolean;
  lines: ExtractedLine[];
  parts: ExtractedPart[];
}

export interface ExtractedParty {
  partyId: number;
  dlRef: number | null;
  name: string;
  mobiles: string[];
}

export interface ExtractedStatement {
  fiscalYearId: number;
  fiscalYear: string;
  /** Sepidar party DL → its lines. */
  byDl: Map<number, StatementLineInput[]>;
  /** DL → remaining in rials with cheques not yet cashed left out. */
  withoutChequesByDl: Map<number, number>;
}

export interface ExtractedSource {
  parties: ExtractedParty[];
  documents: ExtractedDocument[];
  statements: ExtractedStatement[];
}

const num = (v: unknown): number => {
  const n = Number(v ?? 0);
  return Number.isFinite(n) ? n : 0;
};

/**
 * Everything the site shows from one database. Archives are cut at
 * `cutoverAt` (the newer system took over from then) and only the current
 * source carries statements and balances.
 */
export async function extractSource(
  pool: sql.ConnectionPool,
  info: SourceInfo,
  options: { cutoverAt: string | null; withStatements: boolean },
): Promise<ExtractedSource> {
  const fyTitle = new Map(info.fiscalYears.map((y) => [y.id, y.title]));
  const cutover = options.cutoverAt ? new Date(options.cutoverAt) : null;
  const beforeCutover = (date: string) => !cutover || new Date(date) < cutover;

  const req = () => pool.request();

  const [partyRows, phoneRows, saleTypes] = await Promise.all([
    req().query(`SELECT PartyId, DLRef, Name, LastName FROM GNR.Party`),
    req().query(`SELECT PartyRef, Phone, IsMain FROM GNR.PartyPhone`),
    req().query(`SELECT SaleTypeId, Title FROM SLS.SaleType`),
  ]);
  const saleTypeTitle = new Map(saleTypes.recordset.map((s) => [Number(s.SaleTypeId), persianText(s.Title)]));
  const phonesByParty = new Map<number, { phone: string; isMain: boolean }[]>();
  for (const p of phoneRows.recordset) {
    const list = phonesByParty.get(Number(p.PartyRef)) ?? [];
    list.push({ phone: String(p.Phone ?? ''), isMain: Number(p.IsMain) === 1 });
    phonesByParty.set(Number(p.PartyRef), list);
  }
  const partyByDl = new Map<number, number>();
  const parties = new Map<number, ExtractedParty>();
  for (const p of partyRows.recordset) {
    const partyId = Number(p.PartyId);
    const dlRef = p.DLRef == null ? null : Number(p.DLRef);
    if (dlRef != null) partyByDl.set(dlRef, partyId);
    parties.set(partyId, {
      partyId,
      dlRef,
      name: persianText(`${p.Name ?? ''} ${p.LastName ?? ''}`),
      mobiles: partyMobiles(phonesByParty.get(partyId) ?? []),
    });
  }

  const documents: ExtractedDocument[] = [];

  // Sales invoices (registered, not voided) and their lines.
  const invoiceHeaders = await req().query(`
    SELECT InvoiceId, CustomerPartyRef, Number, Date, FiscalYearRef, SaleTypeRef, SettlementType,
           PriceInBaseCurrency AS Price, DiscountInBaseCurrency AS Discount, AdditionInBaseCurrency AS Addition,
           ISNULL(TaxInBaseCurrency, 0) + ISNULL(DutyInBaseCurrency, 0) AS Tax, NetPriceInBaseCurrency AS Net
    FROM SLS.Invoice WHERE State = 1`);
  const invoiceLines = await req().query(`
    SELECT ii.InvoiceRef AS DocId, ii.RowID, it.Code, it.Title, u.Title AS Unit, ii.Quantity, ii.Fee,
           ii.PriceInBaseCurrency AS Price, ii.DiscountInBaseCurrency AS Discount, ii.AdditionInBaseCurrency AS Addition,
           ISNULL(ii.TaxInBaseCurrency, 0) + ISNULL(ii.DutyInBaseCurrency, 0) AS Tax, ii.NetPriceInBaseCurrency AS Net, ii.Description
    FROM SLS.InvoiceItem ii
    JOIN SLS.Invoice i ON i.InvoiceId = ii.InvoiceRef AND i.State = 1
    LEFT JOIN INV.Item it ON it.ItemID = ii.ItemRef
    LEFT JOIN INV.Unit u ON u.UnitID = it.UnitRef`);
  const returnHeaders = await req().query(`
    SELECT ReturnedInvoiceId AS InvoiceId, CustomerPartyRef, Number, Date, FiscalYearRef, SaleTypeRef, NULL AS SettlementType,
           PriceInBaseCurrency AS Price, DiscountInBaseCurrency AS Discount, AdditionInBaseCurrency AS Addition,
           ISNULL(TaxInBaseCurrency, 0) + ISNULL(DutyInBaseCurrency, 0) AS Tax, NetPriceInBaseCurrency AS Net
    FROM SLS.ReturnedInvoice`);
  const returnLines = await req().query(`
    SELECT ri.ReturnedInvoiceRef AS DocId, ri.RowID, it.Code, it.Title, u.Title AS Unit, ri.Quantity, ri.Fee,
           ri.PriceInBaseCurrency AS Price, ri.DiscountInBaseCurrency AS Discount, ri.AdditionInBaseCurrency AS Addition,
           ISNULL(ri.TaxInBaseCurrency, 0) + ISNULL(ri.DutyInBaseCurrency, 0) AS Tax, ri.NetPriceInBaseCurrency AS Net, ri.Description
    FROM SLS.ReturnedInvoiceItem ri
    LEFT JOIN INV.Item it ON it.ItemID = ri.ItemRef
    LEFT JOIN INV.Unit u ON u.UnitID = it.UnitRef`);

  const linesOf = (rows: sql.IRecordSet<any>) => {
    const map = new Map<number, ExtractedLine[]>();
    for (const l of rows) {
      const list = map.get(Number(l.DocId)) ?? [];
      list.push({
        row: num(l.RowID),
        code: String(l.Code ?? '').trim(),
        title: persianText(l.Title),
        unit: persianText(l.Unit),
        quantity: num(l.Quantity),
        feeRial: num(l.Fee),
        priceRial: num(l.Price),
        discountRial: num(l.Discount),
        additionRial: num(l.Addition),
        taxRial: num(l.Tax),
        netRial: num(l.Net),
        description: persianText(l.Description),
      });
      map.set(Number(l.DocId), list);
    }
    for (const list of map.values()) list.sort((a, b) => a.row - b.row);
    return map;
  };
  const pushSales = (kind: 'invoice' | 'return', headers: sql.IRecordSet<any>, lines: Map<number, ExtractedLine[]>) => {
    for (const h of headers) {
      const date = iso(h.Date);
      if (!date || !beforeCutover(date)) continue;
      documents.push({
        kind,
        sepidarId: Number(h.InvoiceId),
        partyId: Number(h.CustomerPartyRef),
        number: num(h.Number),
        date,
        fiscalYear: fyTitle.get(Number(h.FiscalYearRef)) ?? '',
        saleType: saleTypeTitle.get(Number(h.SaleTypeRef)) ?? '',
        settlement: h.SettlementType == null ? '' : SETTLEMENT_LABELS[Number(h.SettlementType)] ?? '',
        description: '',
        priceRial: num(h.Price),
        discountRial: num(h.Discount),
        additionRial: num(h.Addition),
        taxRial: num(h.Tax),
        netRial: num(h.Net),
        carriedOver: false,
        lines: lines.get(Number(h.InvoiceId)) ?? [],
        parts: [],
      });
    }
  };
  pushSales('invoice', invoiceHeaders.recordset, linesOf(invoiceLines.recordset));
  pushSales('return', returnHeaders.recordset, linesOf(returnLines.recordset));

  // Customer receipts (type 1) and what they were paid with.
  const receiptHeaders = await req().query(`
    SELECT ReceiptHeaderId, DlRef, Number, Date, FiscalYearRef, Description, State,
           ISNULL(DiscountInBaseCurrency, 0) AS Discount, ISNULL(AmountInBaseCurrency, 0) AS Cash,
           ISNULL(TotalAmountInBaseCurrency, TotalAmount) AS Total
    FROM RPA.ReceiptHeader WHERE Type = 1`);
  const cheques = await req().query(`
    SELECT c.ReceiptHeaderRef, c.Number, c.SayadCode, c.Date, c.AmountInBaseCurrency AS Amount, c.State, c.Description,
           b.Title AS Bank, COALESCE(NULLIF(c.BranchTitle, ''), bb.Title) AS Branch
    FROM RPA.ReceiptCheque c
    LEFT JOIN RPA.Bank b ON b.BankId = c.BankRef
    LEFT JOIN RPA.BankBranch bb ON bb.BankBranchId = c.BankBranchRef
    WHERE c.ReceiptHeaderRef IS NOT NULL`);
  const drafts = await req().query(`SELECT ReceiptHeaderRef, Number, Date, AmountInBaseCurrency AS Amount, Description FROM RPA.ReceiptDraft`);
  const pos = await req().query(`SELECT ReceiptHeaderRef, AmountInBaseCurrency AS Amount, TrackingCode FROM RPA.ReceiptPos`).catch(() => ({ recordset: [] as any[] }));

  const partsByReceipt = new Map<number, ExtractedPart[]>();
  const addPart = (id: number, part: ExtractedPart) => {
    const list = partsByReceipt.get(id) ?? [];
    list.push(part);
    partsByReceipt.set(id, list);
  };
  for (const c of cheques.recordset) {
    const cheque: ExtractedCheque = {
      number: String(c.Number ?? '').trim(),
      sayad: String(c.SayadCode ?? '').trim(),
      bank: persianText(c.Bank),
      branch: persianText(c.Branch),
      dueDate: iso(c.Date),
      amountRial: num(c.Amount),
      state: num(c.State),
      description: persianText(c.Description),
    };
    addPart(Number(c.ReceiptHeaderRef), { kind: 'cheque', amountRial: cheque.amountRial, number: cheque.number, date: cheque.dueDate, cheque, description: cheque.description });
  }
  for (const d of drafts.recordset) {
    addPart(Number(d.ReceiptHeaderRef), { kind: 'draft', amountRial: num(d.Amount), number: String(d.Number ?? '').trim(), date: iso(d.Date), description: persianText(d.Description) });
  }
  for (const p of pos.recordset) {
    addPart(Number(p.ReceiptHeaderRef), { kind: 'pos', amountRial: num(p.Amount), number: String(p.TrackingCode ?? '').trim(), date: null, description: '' });
  }
  for (const h of receiptHeaders.recordset) {
    const date = iso(h.Date);
    if (!date || !beforeCutover(date)) continue;
    const partyId = partyByDl.get(Number(h.DlRef));
    if (partyId == null) continue;
    const id = Number(h.ReceiptHeaderId);
    const parts = [...(partsByReceipt.get(id) ?? [])];
    if (num(h.Cash) > 0) parts.unshift({ kind: 'cash', amountRial: num(h.Cash), number: '', date: null, description: '' });
    const carriedOver = Number(h.State) === 4;
    documents.push({
      kind: 'receipt',
      sepidarId: id,
      partyId,
      number: num(h.Number),
      date,
      fiscalYear: fyTitle.get(Number(h.FiscalYearRef)) ?? '',
      saleType: '',
      settlement: '',
      description: persianText(h.Description) || (carriedOver ? 'چک‌های منتقل‌شده از سیستم قبلی' : ''),
      priceRial: num(h.Total) + num(h.Discount),
      discountRial: num(h.Discount),
      additionRial: 0,
      taxRial: 0,
      netRial: num(h.Total),
      carriedOver,
      lines: [],
      parts,
    });
  }

  // Sepidar's own customer statement and balance, per fiscal year (current system only).
  const statements: ExtractedStatement[] = [];
  if (options.withStatements) {
    for (const year of info.fiscalYears) {
      const tx = await req().input('fy', sql.Int, year.id).query(`
        SELECT RecordType, PartyDLRef, Date, AmountInBaseCurrency, CreditDebit, EntityID, Number
        FROM GNR.fnGetPartyCustomerTransactions(-1, 1, @fy, NULL, NULL)
        WHERE CreditDebit <> 0`);
      const remaining = await req().input('fy', sql.Int, year.id).query(`
        SELECT PartyDLRef, Remaining FROM GNR.fnGetPartyCustomerRemaining(-1, 0, @fy, NULL, NULL)`);
      const byDl = new Map<number, StatementLineInput[]>();
      for (const t of tx.recordset) {
        const dl = Number(t.PartyDLRef);
        const list = byDl.get(dl) ?? [];
        list.push({
          date: iso(t.Date) ?? year.start,
          recordType: num(t.RecordType),
          number: t.Number == null ? null : num(t.Number),
          amountRial: num(t.CreditDebit) * num(t.AmountInBaseCurrency),
          entityId: t.EntityID == null || Number(t.EntityID) < 0 ? null : num(t.EntityID),
        });
        byDl.set(dl, list);
      }
      statements.push({
        fiscalYearId: year.id,
        fiscalYear: year.title,
        byDl,
        withoutChequesByDl: new Map(remaining.recordset.map((r) => [Number(r.PartyDLRef), num(r.Remaining)])),
      });
    }
  }

  return { parties: [...parties.values()], documents, statements };
}

/** Cheque keys (number + amount) of a source, so an archive can drop cheques the newer system re-entered. */
export function chequeKeys(documents: ExtractedDocument[]): Set<string> {
  const keys = new Set<string>();
  for (const doc of documents) for (const part of doc.parts) if (part.cheque) keys.add(chequeKey(part.cheque.number, part.cheque.amountRial));
  return keys;
}

export { sepidarMobile };
