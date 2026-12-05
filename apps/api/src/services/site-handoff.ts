/**
 * Single sign-on from the shop to Tamas Pay without a shared cookie.
 *
 * 1. Tamas Pay keeps a random verifier in its own sessionStorage and sends the
 *    shopper to the shop with only its SHA-256 (the challenge).
 * 2. The shop, where the shopper is signed in, asks for a handoff code bound to
 *    that challenge. The code lives 90 seconds and is stored hashed.
 * 3. Tamas Pay redeems code + verifier once and receives its own session.
 *
 * A code that leaks (history, a forwarded link) is useless without the
 * verifier that only the starting Tamas Pay tab holds, which also stops a
 * stranger from signing someone into the stranger's account.
 *
 * Codes reuse the sessions table (no schema change). Their hash is salted with
 * a prefix, so a code is never accepted as a session token, and the regular
 * expired-session pruning removes leftovers.
 */
import { and, eq, gt } from 'drizzle-orm';
import { db } from '../db/client.js';
import { sessions } from '../db/schema.js';
import { randomToken, sha256 } from '../lib/hash.js';

export const SITE_HANDOFF_TTL_MS = 90_000;
const MARKER_PREFIX = 'site-handoff:';
const CHALLENGE_PATTERN = /^[0-9a-f]{64}$/u;

export function siteHandoffHash(code: string): string {
  return sha256(`${MARKER_PREFIX}${code}`);
}

export function isValidHandoffChallenge(challenge: string): boolean {
  return CHALLENGE_PATTERN.test(challenge);
}

/** The marker stored with a code: which challenge it was issued for. */
export function handoffMarker(challenge: string): string {
  return `${MARKER_PREFIX}${challenge.toLowerCase()}`;
}

/** True when the verifier is the one whose SHA-256 the code was bound to. */
export function handoffVerifierMatches(marker: string | null | undefined, verifier: string): boolean {
  if (!marker?.startsWith(MARKER_PREFIX) || verifier.length < 32) return false;
  return marker === handoffMarker(sha256(verifier));
}

export async function createSiteHandoff(userId: number, challenge: string, ip?: string): Promise<string> {
  const code = randomToken(32);
  await db.insert(sessions).values({
    tokenHash: siteHandoffHash(code),
    userId,
    ip: ip?.slice(0, 64) ?? null,
    userAgent: handoffMarker(challenge),
    expiresAt: new Date(Date.now() + SITE_HANDOFF_TTL_MS),
  });
  return code;
}

/**
 * Consumes the code whether or not the verifier matches, so a code can be
 * tried once only. Returns the user it was issued for, or null.
 */
export async function redeemSiteHandoff(code: string, verifier: string): Promise<number | null> {
  const [row] = await db
    .delete(sessions)
    .where(and(eq(sessions.tokenHash, siteHandoffHash(code)), gt(sessions.expiresAt, new Date())))
    .returning({ userId: sessions.userId, marker: sessions.userAgent });
  if (!row || !handoffVerifierMatches(row.marker, verifier)) return null;
  return row.userId;
}
