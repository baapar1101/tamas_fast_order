/**
 * How long an item stays in a customer's cart (pre-invoice) before it is
 * removed automatically: phones only briefly, because their prices move
 * fast; everything else for an hour. The clock starts when the item is first
 * added; changing the quantity does not restart it.
 */
export const CART_HOLD_MINUTES = { mobile: 10, other: 60 } as const;

export interface CartHoldLine {
  /** When the item was first added (ms since epoch). Older carts lack it. */
  addedAt?: number | null;
  /** The product's category name (`CategoryDTO.name`) when it was added. */
  categoryName?: string | null;
}

export interface CartHoldRules {
  /** The payment settings' mobile categories. */
  mobileCategoryIds: number[];
  categories: Array<{ id: number; name: string }>;
}

export function cartHoldMinutes(line: CartHoldLine, rules: CartHoldRules): number {
  const id = line.categoryName ? rules.categories.find((category) => category.name === line.categoryName)?.id : undefined;
  return id != null && rules.mobileCategoryIds.includes(id) ? CART_HOLD_MINUTES.mobile : CART_HOLD_MINUTES.other;
}

export function cartLineExpiresAt(line: CartHoldLine, rules: CartHoldRules): number | null {
  return line.addedAt ? line.addedAt + cartHoldMinutes(line, rules) * 60_000 : null;
}

/** Whole minutes left, rounded up, so the last minute reads «۱ دقیقه» rather than «۰». */
export function cartMinutesLeft(expiresAt: number, now: number): number {
  return Math.max(0, Math.ceil((expiresAt - now) / 60_000));
}

/**
 * Splits a cart into the lines still held at `now` and the expired ones. A
 * line without `addedAt` (a cart saved before holds existed) starts its hold
 * now; `stamped` says whether any line was given one.
 */
export function applyCartHold<T extends CartHoldLine>(
  lines: T[],
  rules: CartHoldRules,
  now: number,
): { kept: Array<T & { addedAt: number }>; expired: T[]; stamped: boolean } {
  const kept: Array<T & { addedAt: number }> = [];
  const expired: T[] = [];
  let stamped = false;
  for (const line of lines) {
    if (!line.addedAt) {
      stamped = true;
      kept.push({ ...line, addedAt: now });
      continue;
    }
    const expiresAt = cartLineExpiresAt(line, rules)!;
    if (expiresAt <= now) expired.push(line);
    else kept.push(line as T & { addedAt: number });
  }
  return { kept, expired, stamped };
}
