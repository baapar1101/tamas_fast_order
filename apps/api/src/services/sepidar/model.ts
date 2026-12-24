import { createHash } from 'node:crypto';
import { normalizePhone } from '@tamas/shared';

/**
 * Pure helpers for the Sepidar in-store sales copy: no database or network
 * here, so the rules (who matches whom, how a statement adds up) are testable.
 */

/** Sepidar keeps rials; the site shows toman. */
export function rialToToman(rial: number | null | undefined): number {
  const n = Number(rial ?? 0);
  return Number.isFinite(n) ? Math.round(n / 10) : 0;
}

export function stableHash(value: unknown): string {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}

/** A phone as typed in Sepidar, folded to 09…; '' when it is not an Iranian mobile. */
export function sepidarMobile(raw: unknown): string {
  const phone = normalizePhone(raw);
  return /^09\d{9}$/.test(phone) ? phone : '';
}

export interface PartyPhones {
  partyId: number;
  /** Main phone first, then the rest in Sepidar's order. */
  phones: { phone: string; isMain: boolean }[];
}

/** Every distinct mobile on a party, the main one first. */
export function partyMobiles(phones: PartyPhones['phones']): string[] {
  const ordered = [...phones].sort((a, b) => Number(b.isMain) - Number(a.isMain));
  const out: string[] = [];
  for (const { phone } of ordered) {
    const mobile = sepidarMobile(phone);
    if (mobile && !out.includes(mobile)) out.push(mobile);
  }
  return out;
}

/**
 * The mobiles that may match a party automatically: the ones no other party
 * of the same Sepidar database carries. A number on several records (a
 * salesperson's, a family's) would otherwise show one customer another's
 * invoices.
 */
export function uniqueMatchMobiles(parties: { partyId: number; mobiles: string[] }[]): Map<number, string[]> {
  const owners = new Map<string, Set<number>>();
  for (const party of parties) {
    for (const mobile of party.mobiles) {
      let set = owners.get(mobile);
      if (!set) owners.set(mobile, (set = new Set()));
      set.add(party.partyId);
    }
  }
  const out = new Map<number, string[]>();
  for (const party of parties) {
    out.set(party.partyId, party.mobiles.filter((m) => owners.get(m)?.size === 1));
  }
  return out;
}

/** What Sepidar's customer statement calls each kind of line (GNR.fnGetPartyCustomerTransactions). */
export const STATEMENT_RECORD_LABELS: Record<number, string> = {
  1: 'فاکتور فروش',
  2: 'برگشت از فروش',
  3: 'دریافت',
  4: 'استرداد چک خرج‌شده',
  5: 'استرداد چک دریافتی',
  6: 'پرداخت به مشتری',
  7: 'استرداد چک پرداختی',
  8: 'استرداد چک دریافتی',
  9: 'استرداد چک پرداختی',
  10: 'اعلامیهٔ بستانکار',
  11: 'اعلامیهٔ بدهکار',
  18: 'سود و جریمهٔ تقسیط',
  29: 'ماندهٔ اول دوره',
};

/** Statement record types that point at a document we copy. */
export const STATEMENT_DOCUMENT_KIND: Record<number, 'invoice' | 'return' | 'receipt'> = {
  1: 'invoice',
  2: 'return',
  3: 'receipt',
};

export const OPENING_RECORD_TYPE = 29;

export interface StatementLineInput {
  date: string;
  recordType: number;
  number: number | null;
  amountRial: number;
  entityId: number | null;
}

export interface StatementView {
  opening: number;
  debit: number;
  credit: number;
  closing: number;
  lines: { date: string; recordType: number; kind: string; number: number | null; debit: number; credit: number; balance: number; entityId: number | null }[];
}

/**
 * Adds a fiscal year's lines up the way the statement reads: opening balance
 * first, then the documents by date, each with the running balance (toman,
 * positive: the customer owes).
 */
export function buildStatement(lines: StatementLineInput[]): StatementView {
  let openingRial = 0;
  const rest: StatementLineInput[] = [];
  for (const line of lines) {
    if (line.recordType === OPENING_RECORD_TYPE) openingRial += line.amountRial;
    else rest.push(line);
  }
  rest.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.recordType - b.recordType || (a.number ?? 0) - (b.number ?? 0)));
  let runningRial = openingRial;
  let debitRial = 0;
  let creditRial = 0;
  const out: StatementView['lines'] = [];
  for (const line of rest) {
    runningRial += line.amountRial;
    if (line.amountRial >= 0) debitRial += line.amountRial;
    else creditRial -= line.amountRial;
    out.push({
      date: line.date,
      recordType: line.recordType,
      kind: STATEMENT_RECORD_LABELS[line.recordType] ?? 'سند',
      number: line.number,
      debit: line.amountRial > 0 ? rialToToman(line.amountRial) : 0,
      credit: line.amountRial < 0 ? rialToToman(-line.amountRial) : 0,
      balance: rialToToman(runningRial),
      entityId: line.entityId,
    });
  }
  return {
    opening: rialToToman(openingRial),
    debit: rialToToman(debitRial),
    credit: rialToToman(creditRial),
    closing: rialToToman(runningRial),
    lines: out,
  };
}

/** The fiscal year a date falls in, else the latest one. */
export function currentFiscalYear<T extends { start: string; end: string }>(years: T[], now = new Date()): T | null {
  if (!years.length) return null;
  const t = now.getTime();
  const inside = years.find((y) => new Date(y.start).getTime() <= t && t <= new Date(y.end).getTime() + 86_400_000 - 1);
  if (inside) return inside;
  return [...years].sort((a, b) => (a.end < b.end ? 1 : -1))[0] ?? null;
}

/** A received cheque is identified across Sepidar databases by its number and amount. */
export function chequeKey(number: unknown, amountRial: unknown): string {
  return `${String(number ?? '').replace(/\D/g, '') || String(number ?? '').trim()}|${Math.round(Number(amountRial ?? 0))}`;
}

export const SETTLEMENT_LABELS: Record<number, string> = { 1: 'نقدی', 2: 'نسیه', 3: 'نقدی/نسیه' };

/** Sepidar stores Persian text with Arabic yeh/kaf; fold them so the site's search and look match. */
export function persianText(value: unknown): string {
  return String(value ?? '')
    .replace(/\u064A/g, 'ی')
    .replace(/\u0643/g, 'ک')
    .replace(/\s+/g, ' ')
    .trim();
}
