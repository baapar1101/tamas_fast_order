/**
 * Tamas Pay side of the shop sign-in (see apps/api/src/services/site-handoff.ts).
 * The verifier never leaves this tab's sessionStorage; the shop only sees its
 * SHA-256, and the API hands out a code that is useless without it.
 */
import { safeSitePath } from '@tamas/shared';

const PENDING_KEY = 'tamas_pay_handoff_v1';
const PENDING_MAX_AGE_MS = 15 * 60_000;

interface PendingHandoff {
  verifier: string;
  next: string;
  createdAt: number;
}

function base64Url(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

/** Sends the shopper to the shop to confirm who they are, then back to `next`. */
export async function startShopSignIn(shopUrl: string, next: string): Promise<void> {
  const verifier = base64Url(crypto.getRandomValues(new Uint8Array(32)));
  const challenge = await sha256Hex(verifier);
  const pending: PendingHandoff = { verifier, next: safeSitePath(next), createdAt: Date.now() };
  sessionStorage.setItem(PENDING_KEY, JSON.stringify(pending));
  const params = new URLSearchParams({ challenge, next: pending.next });
  window.location.assign(`${shopUrl}/pay-connect?${params.toString()}`);
}

export function takePendingHandoff(now = Date.now()): PendingHandoff | null {
  let raw: string | null;
  try {
    raw = sessionStorage.getItem(PENDING_KEY);
    sessionStorage.removeItem(PENDING_KEY);
  } catch {
    return null;
  }
  if (!raw) return null;
  try {
    const value = JSON.parse(raw) as Partial<PendingHandoff>;
    if (typeof value.verifier !== 'string' || typeof value.createdAt !== 'number') return null;
    if (now - value.createdAt > PENDING_MAX_AGE_MS) return null;
    return { verifier: value.verifier, next: safeSitePath(value.next), createdAt: value.createdAt };
  } catch {
    return null;
  }
}

/** Reads `#code=…&next=…` that the shop put in the fragment. */
export function parseHandoffFragment(hash: string): { code: string; next: string } | null {
  const params = new URLSearchParams(hash.replace(/^#/, ''));
  const code = params.get('code')?.trim();
  if (!code) return null;
  return { code, next: safeSitePath(params.get('next')) };
}
