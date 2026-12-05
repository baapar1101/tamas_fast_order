/**
 * Tamas Pay: the separate wallet, credit and payment site. These helpers are
 * shared by the shop (which hands a checkout over), Tamas Pay (which receives
 * it) and the API (which validates return paths).
 */
import { z } from 'zod';
import { WAREHOUSES } from './schemas.js';

/** A same-site path such as "/credit?tab=x"; anything else (//host, schemes, \) becomes "/". */
export function safeSitePath(value: unknown): string {
  if (typeof value !== 'string') return '/';
  const path = value.trim();
  if (!path.startsWith('/') || path.startsWith('//') || path.includes('\\') || /[\u0000-\u001f]/u.test(path)) return '/';
  return path.slice(0, 300);
}

const MAX_DRAFT_LINES = 200;
const DRAFT_MAX_AGE_MS = 24 * 60 * 60 * 1000;

const lineSchema = z.object({
  key: z.string().min(1).max(200),
  productId: z.string().min(1).max(100),
  title: z.string().max(500),
  color: z.string().max(100).nullable(),
  colorCode: z.string().max(50).nullable(),
  imageUrl: z.string().max(2000).nullable(),
  price: z.number().finite().min(0),
  qty: z.number().int().min(1).max(100_000),
  warehouse: z.enum(WAREHOUSES),
  maxStock: z.number().int().min(0),
});

const draftSchema = z.object({
  v: z.literal(1),
  lines: z.array(lineSchema).min(1).max(MAX_DRAFT_LINES),
  note: z.string().max(1000).default(''),
  attribution: z.record(z.string(), z.unknown()).optional(),
  createdAt: z.number().int(),
});

export type PayCheckoutLine = z.infer<typeof lineSchema>;
export type PayCheckoutDraft = z.infer<typeof draftSchema>;

/**
 * The cart a shopper takes from the shop to Tamas Pay. It is only a display
 * copy: the API re-reads prices and stock when the order is placed.
 */
export function serializePayCheckoutDraft(draft: Omit<PayCheckoutDraft, 'v'>): string {
  return JSON.stringify({ ...draft, v: 1 });
}

export function parsePayCheckoutDraft(raw: string | null | undefined, now = Date.now()): PayCheckoutDraft | null {
  if (!raw) return null;
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return null;
  }
  const parsed = draftSchema.safeParse(value);
  if (!parsed.success) return null;
  if (now - parsed.data.createdAt > DRAFT_MAX_AGE_MS) return null;
  return parsed.data;
}
