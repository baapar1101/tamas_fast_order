import { and, eq, notInArray } from 'drizzle-orm';
import type { Db } from '../../db/client.js';
import { productTrackingLinks, trackingMatchDecisions } from '../../db/schema.js';
import { clearDecisions } from './review.js';

type Tx = Pick<Db, 'select' | 'insert' | 'update' | 'delete'>;

/** A link whose address a person just typed: unread, unmatched, and theirs. */
export const typedLink = {
  lastPrice: null, inStock: null, quantity: 0, statusText: null, lastError: null, verifiedVariantKey: null, checkedAt: null,
  itemId: null, matchSource: 'link', matchConfidence: null, matchReason: null, drivesPrice: true,
};

/**
 * Saves the links of the product form. A link whose address did not change
 * keeps its match, its readings and its price permission; a removed link is
 * a «no» to that match, so the system does not bring it back.
 */
export async function saveProductLinks(tx: Tx, productDbId: number, links: Array<{ siteId: number; url: string }>, actorId: number): Promise<void> {
  const current = await tx.select().from(productTrackingLinks).where(eq(productTrackingLinks.productDbId, productDbId)).for('update');
  const kept = links.map((link) => link.siteId);
  for (const link of current) {
    if (kept.includes(link.siteId)) continue;
    await clearDecisions(tx, productDbId, link.siteId, 'confirmed');
    if (link.itemId) {
      await tx.insert(trackingMatchDecisions).values({ productDbId, itemId: link.itemId, decision: 'rejected', decidedBy: actorId })
        .onConflictDoUpdate({ target: [trackingMatchDecisions.productDbId, trackingMatchDecisions.itemId], set: { decision: 'rejected', decidedBy: actorId, decidedAt: new Date() } });
    }
  }
  await tx.delete(productTrackingLinks).where(and(eq(productTrackingLinks.productDbId, productDbId),
    kept.length ? notInArray(productTrackingLinks.siteId, kept) : undefined));
  for (const link of links) {
    const before = current.find((row) => row.siteId === link.siteId);
    if (before?.url === link.url) continue;
    // A newly typed address is the latest word on this site.
    await clearDecisions(tx, productDbId, link.siteId);
    if (before) await tx.update(productTrackingLinks).set({ ...typedLink, url: link.url, updatedAt: new Date() }).where(eq(productTrackingLinks.id, before.id));
    else await tx.insert(productTrackingLinks).values({ productDbId, siteId: link.siteId, url: link.url });
  }
}
