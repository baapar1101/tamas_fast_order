import { useEffect, useMemo, useState } from 'react';
import { CART_HOLD_MINUTES, cartLineExpiresAt, cartMinutesLeft, formatNumber, type CartHoldRules } from '@tamas/shared';
import { useToast } from '../components/Toast';
import { cn } from '../components/ui/cn';
import { faText } from '../lib/text';
import { useCart, type CartLine } from '../store/cart';
import { useBootstrap } from './hooks';
import './cart-hold.css';

const TICK_MS = 15_000;

/** A clock that ticks every 15 s and again when the tab comes back into view. */
function useNow(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const tick = () => setNow(Date.now());
    const timer = window.setInterval(tick, TICK_MS);
    const onVisible = () => { if (document.visibilityState === 'visible') tick(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, []);
  return now;
}

function useCartHoldRules(): CartHoldRules | null {
  const { data } = useBootstrap();
  return useMemo(
    () => (data?.cartHold ? { mobileCategoryIds: data.cartHold.mobileCategoryIds, categories: data.categories } : null),
    [data],
  );
}

/**
 * Mounted once in the app: removes cart items whose hold ran out (phones after
 * 10 minutes, the rest after an hour) and tells the customer which ones.
 */
export function CartHoldSweeper() {
  const rules = useCartHoldRules();
  const lines = useCart((state) => state.lines);
  const now = useNow();
  const toast = useToast();
  useEffect(() => {
    if (!rules || !lines.length) return;
    const expired = useCart.getState().applyHold(rules, Date.now());
    if (!expired.length) return;
    const names = expired.slice(0, 3).map((line) => `«${faText(line.title)}»`).join('، ');
    const more = expired.length > 3 ? ` و ${formatNumber(expired.length - 3)} کالای دیگر` : '';
    toast.error(`زمان نگهداری ${names}${more} در سبد تمام شد و از سبد حذف شد.`);
  }, [rules, lines, now, toast]);
  return null;
}

/** «⏳ ۷ دقیقه»: whole minutes until this item leaves the cart. */
export function CartHoldTimer({ line, className }: { line: CartLine; className?: string }) {
  const rules = useCartHoldRules();
  const now = useNow();
  if (!rules) return null;
  const expiresAt = cartLineExpiresAt(line, rules);
  if (!expiresAt) return null;
  const minutes = cartMinutesLeft(expiresAt, now);
  return (
    <span
      className={cn('cart-hold-timer', minutes <= 3 && 'cart-hold-timer--urgent', className)}
      title="پس از این زمان، کالا خودکار از سبد حذف می‌شود."
    >
      <span aria-hidden="true">⏳</span> {formatNumber(minutes)} دقیقه تا حذف
    </span>
  );
}

/** One line under the cart explaining the rule. */
export function CartHoldNote({ className }: { className?: string }) {
  return (
    <p className={cn('cart-hold-note', className)}>
      گوشی‌ها {formatNumber(CART_HOLD_MINUTES.mobile)} دقیقه و بقیهٔ کالاها {formatNumber(CART_HOLD_MINUTES.other)} دقیقه در سبد می‌مانند و پس از آن خودکار حذف می‌شوند.
    </p>
  );
}
