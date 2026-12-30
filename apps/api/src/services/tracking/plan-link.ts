import type { MatchGap, MatchOutcome } from './matcher.js';

/** link: a person typed the address | auto: the rules | ai: the AI chose among the rules' candidates | confirmed: a person said yes. */
export type MatchSource = 'link' | 'auto' | 'ai' | 'confirmed';

export interface LinkState {
  url: string;
  itemId: number | null;
  matchSource: MatchSource;
  matchConfidence: number | null;
  matchReason: string | null;
  drivesPrice: boolean;
}

export interface LinkTarget {
  itemId: number;
  url: string;
  source: Exclude<MatchSource, 'link'>;
  confidence: number;
  reason: string;
}

export type LinkPlan =
  | { action: 'keep' }
  | { action: 'remove' }
  /** error: why the link reads nothing; null when it is matched. */
  | { action: 'write'; values: LinkState; error: string | null };

export const GAP_MESSAGES: Record<MatchGap, string> = {
  model_absent: 'این مدل با همین حافظه، رم و نسخه در سایت پیدا نشد.',
  color_absent: 'مدل در سایت هست، ولی این رنگ را ندارد.',
  own_color_missing: 'رنگ این کالا در سایت خودمان ثبت نشده یا شناخته نشد؛ رنگ را در ویرایش محصول کامل کنید.',
};
export const REVIEW_MESSAGE = 'تطبیق این کالا قطعی نیست و در صف بازبینی است.';

export function outcomeMessage(outcome: MatchOutcome | undefined): string {
  if (outcome?.status === 'review') return REVIEW_MESSAGE;
  return GAP_MESSAGES[outcome?.gap ?? 'model_absent'];
}

/**
 * What happens to a phone's link on one site. A link only the system made
 * goes away with its match; one a person typed stays and says what is wrong.
 * A link that moves to another page never keeps the right to set our price:
 * only a person hands that out.
 */
export function planLink(
  existing: LinkState | null,
  target: LinkTarget | null,
  context: { error: string; samePage: (a: string, b: string) => boolean; canAdd: boolean },
): LinkPlan {
  if (!target) {
    if (!existing) return { action: 'keep' };
    if (existing.matchSource === 'confirmed') {
      return { action: 'write', values: existing, error: 'کالایی که تأیید کرده بودید دیگر در سایت نیست.' };
    }
    if (existing.matchSource !== 'link' && !existing.drivesPrice) return { action: 'remove' };
    return { action: 'write', values: { ...existing, itemId: null, matchConfidence: null, matchReason: null }, error: context.error };
  }
  if (!existing) {
    if (!context.canAdd) return { action: 'keep' };
    return { action: 'write', error: null, values: {
      url: target.url, itemId: target.itemId, matchSource: target.source,
      matchConfidence: target.confidence, matchReason: target.reason, drivesPrice: false,
    } };
  }
  const samePage = context.samePage(existing.url, target.url);
  const typed = existing.matchSource === 'link' && samePage && target.source === 'auto';
  // The AI's word alone never starts setting a price either.
  const trusted = samePage && (target.source !== 'ai' || existing.itemId === target.itemId);
  // The old address stays on record for as long as the corrected link lives.
  const previous = samePage
    ? /؛ لینک قبلی: \S+$/.exec(existing.matchReason ?? '')?.[0] ?? ''
    : `؛ لینک قبلی: ${existing.url}`;
  return { action: 'write', error: null, values: {
    url: samePage ? existing.url : target.url,
    itemId: target.itemId,
    matchSource: typed ? 'link' : target.source,
    matchConfidence: target.confidence,
    matchReason: `${target.reason}${previous}`.slice(0, 500),
    drivesPrice: existing.drivesPrice && trusted,
  } };
}
