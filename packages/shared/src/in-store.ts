/**
 * In-store sales: the shop's walk-in invoices, returns and receipts as Sepidar
 * (the accounting software) records them, copied to the site so customers can
 * see them in their account. Every amount here is in toman (Sepidar keeps rials).
 */

export type InStoreDocumentKind = 'invoice' | 'return' | 'receipt';

/** One row of a sales invoice or a return. */
export interface InStoreLineDTO {
  row: number;
  code: string;
  title: string;
  unit: string;
  quantity: number;
  /** Unit price before discount. */
  fee: number;
  /** quantity × fee. */
  price: number;
  discount: number;
  addition: number;
  tax: number;
  net: number;
  description: string;
  /** The matching product on the site (same code as its SKU), if there is one. */
  productId: number | null;
}

/** Received cheque states, as Sepidar numbers them. */
export const IN_STORE_CHEQUE_STATES: Record<number, string> = {
  1: 'نزد صندوق',
  2: 'واگذار به بانک',
  4: 'وصول شده',
  8: 'برگشتی',
  16: 'نقد شده',
  32: 'وصول شده',
  64: 'مسترد شده',
};

/** Cheque states that still wait to be cashed. */
export const IN_STORE_PENDING_CHEQUE_STATES = [1, 2] as const;
export const IN_STORE_BOUNCED_CHEQUE_STATE = 8;

export type InStoreChequeTone = 'pending' | 'cleared' | 'bounced' | 'returned' | 'archived';

export function inStoreChequeTone(state: number, archived: boolean): InStoreChequeTone {
  if (archived) return 'archived';
  if (state === 1 || state === 2) return 'pending';
  if (state === 8) return 'bounced';
  if (state === 64) return 'returned';
  return 'cleared';
}

export interface InStoreReceiptPartDTO {
  kind: 'cash' | 'cheque' | 'draft' | 'pos';
  amount: number;
  /** Cheque, draft or card-reader tracking number. */
  number: string;
  /** Cheque due date or draft date (ISO), when there is one. */
  date: string | null;
  /** Cheque only. */
  sayad: string;
  bank: string;
  branch: string;
  /** Cheque only: Sepidar's state code and its label (see IN_STORE_CHEQUE_STATES). */
  state: number | null;
  stateLabel: string;
  tone: InStoreChequeTone | null;
  description: string;
}

export interface InStoreDocumentDTO {
  id: number;
  kind: InStoreDocumentKind;
  /** Sepidar's document number. */
  number: number;
  /** ISO date. */
  date: string;
  /** Fiscal year title, e.g. «1405». */
  fiscalYear: string;
  /** True for documents from the shop's previous Sepidar system (before the cut-over). */
  archived: boolean;
  /** Invoices and returns: «لوازم جانبی», «تلفن همراه»… */
  saleType: string;
  /** Invoices: «نقدی», «نسیه» or «نقدی/نسیه». */
  settlement: string;
  /** Receipts: «علی‌الحساب», cheques carried over from the old system… */
  description: string;
  price: number;
  discount: number;
  addition: number;
  tax: number;
  /** What the document is worth in the end (an invoice's payable, a receipt's total). */
  net: number;
  itemCount: number;
  /** Only in the detail response. */
  lines?: InStoreLineDTO[];
  /** Receipts only, only in the detail response. */
  parts?: InStoreReceiptPartDTO[];
}

/** One line of the customer's account statement, as Sepidar's customer statement shows it. */
export interface InStoreStatementLineDTO {
  date: string;
  kind: string;
  number: number | null;
  /** Adds to what the customer owes. */
  debit: number;
  /** Lowers it. */
  credit: number;
  /** Running balance after this line; positive: the customer owes the shop. */
  balance: number;
  /** The in-store document this line is about, when it is one we show. */
  documentId: number | null;
}

export interface InStoreStatementDTO {
  fiscalYear: string;
  opening: number;
  debit: number;
  credit: number;
  closing: number;
  lines: InStoreStatementLineDTO[];
}

export interface InStoreChequeDTO extends InStoreReceiptPartDTO {
  receiptId: number;
  receiptNumber: number;
  receiptDate: string;
}

export interface InStoreSummaryDTO {
  /** False when no Sepidar customer record matches this account yet. */
  linked: boolean;
  /** Sepidar is configured on the server at all. */
  enabled: boolean;
  /** Positive: the customer owes the shop; negative: the shop owes the customer. Unpaid cheques count as paid, as Sepidar shows it. */
  balance: number | null;
  /** The same balance if the cheques still waiting to be cashed were not counted. */
  balanceWithoutPendingCheques: number | null;
  pendingCheques: { count: number; amount: number };
  bouncedCheques: { count: number; amount: number };
  fiscalYear: string;
  /** Net sales minus returns in the current fiscal year. */
  yearPurchases: number;
  totalPurchases: number;
  invoiceCount: number;
  returnCount: number;
  receiptCount: number;
  lastInvoiceAt: string | null;
  /** When the site last copied Sepidar's data. */
  syncedAt: string | null;
}

/* --- Admin --- */

export interface SepidarSourceDTO {
  name: string;
  role: 'current' | 'archive';
  /** Archive sources: documents from this date on belong to the newer system and are left out. */
  cutoverAt: string | null;
  fiscalYears: string[];
  firstDocumentAt: string | null;
  lastDocumentAt: string | null;
  lastSyncedAt: string | null;
  lastError: string | null;
  counts: { parties: number; invoices: number; returns: number; receipts: number };
}

export interface SepidarSyncRunDTO {
  id: number;
  trigger: 'schedule' | 'manual';
  status: 'running' | 'ok' | 'failed';
  startedAt: string;
  finishedAt: string | null;
  error: string | null;
  stats: Record<string, number>;
}

export interface SepidarStatusDTO {
  configured: boolean;
  /** The sync switch in the settings (existing data stays visible when off). */
  enabled: boolean;
  /** Where the connection comes from: the admin settings, the server variable, or nowhere. */
  source: 'settings' | 'env' | 'none';
  running: boolean;
  intervalMinutes: number;
  sources: SepidarSourceDTO[];
  lastRun: SepidarSyncRunDTO | null;
  recentRuns: SepidarSyncRunDTO[];
  counts: {
    parties: number;
    /** Parties with a site account, by mobile or by hand. */
    linked: number;
    /** Have documents and a usable mobile, but nobody signed up with it yet. */
    waiting: number;
    /** Have documents but no mobile we can match on. */
    noMobile: number;
    /** Their mobile is also on another party, so it is not matched automatically. */
    shared: number;
    blocked: number;
  };
}

export type SepidarPartyFilter = 'all' | 'linked' | 'waiting' | 'no_mobile' | 'shared' | 'blocked';

export interface SepidarPartyDTO {
  id: number;
  source: string;
  archived: boolean;
  partyId: number;
  name: string;
  /** Normalised 09… mobiles on the Sepidar record. */
  mobiles: string[];
  linkMode: 'auto' | 'manual' | 'blocked';
  /** Why it is (not) linked: 'mobile' | 'manual' | 'waiting' | 'no_mobile' | 'shared' | 'blocked'. */
  linkState: Exclude<SepidarPartyFilter, 'all' | 'linked'> | 'mobile' | 'manual';
  user: { id: number; name: string; phone: string } | null;
  invoiceCount: number;
  lastInvoiceAt: string | null;
  totalPurchases: number;
  balance: number | null;
}

/** Settings → Sepidar (senior admins only). The password itself is never sent back. */
export interface SepidarSettingsDTO {
  source: 'settings' | 'env' | 'none';
  host: string;
  port: number | null;
  user: string;
  hasPassword: boolean;
  encrypt: boolean;
  /** Comma-separated, oldest system first; empty: found automatically. */
  databases: string;
  syncMinutes: number;
  enabled: boolean;
  /** The SEPIDAR_DATABASE_URL server variable, if set (used when the settings hold no server). */
  env: { host: string; port: number | null; user: string } | null;
}

export interface SepidarConnectionTestDTO {
  ok: boolean;
  /** Milliseconds to connect and read the databases. */
  elapsedMs: number;
  message: string;
  /** Sepidar databases found, oldest system first, as the sync would use them. */
  databases: { name: string; role: 'current' | 'archive'; fiscalYears: string[]; firstDocumentAt: string | null; lastDocumentAt: string | null }[];
}
