import { useCallback, useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';

/** From this width up the results column has room for the cart beside it. */
const CART_BESIDE = '(min-width: 1281px)';

type ViewMode = 'list' | 'grid';
type TransitionDocument = Document & {
  startViewTransition?: (update: () => void) => { ready: Promise<void>; finished: Promise<void> };
};

/**
 * Where the cart lives on wide screens: beside the list in «خرید سریع», or an
 * icon in the header (opening as a panel) in the grid view and wherever the
 * column would not fit. Phones and tablets keep their own cart tab.
 */
export function useCartDock(viewMode: ViewMode, setViewMode: (mode: ViewMode) => void, openFromLink: boolean) {
  const [roomBeside, setRoomBeside] = useState(() => window.matchMedia(CART_BESIDE).matches);
  const [open, setOpen] = useState(openFromLink);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const docked = viewMode === 'grid' || !roomBeside;

  useEffect(() => {
    const media = window.matchMedia(CART_BESIDE);
    const sync = () => setRoomBeside(media.matches);
    sync();
    media.addEventListener('change', sync);
    return () => media.removeEventListener('change', sync);
  }, []);

  useEffect(() => {
    if (openFromLink) setOpen(true);
  }, [openFromLink]);

  useEffect(() => {
    if (!docked) setOpen(false);
  }, [docked]);

  useEffect(() => {
    if (!open || !docked) return undefined;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target;
      if (!(target instanceof Element) || target.closest('.cart--dock, .modal-backdrop, [role="dialog"]') || buttonRef.current?.contains(target)) return;
      setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      setOpen(false);
      buttonRef.current?.focus();
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open, docked]);

  /** Switches the view; the cart glides between the header icon and its column. */
  const switchView = useCallback((mode: ViewMode) => {
    if (mode === viewMode) return;
    const doc = document as TransitionDocument;
    const apply = () => {
      setOpen(false);
      setViewMode(mode);
    };
    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (!doc.startViewTransition || !roomBeside || still) {
      apply();
      return;
    }
    const root = document.documentElement;
    // Close the panel first: the icon, not the open panel, is where the cart leaves from.
    flushSync(() => setOpen(false));
    root.dataset.cartMove = mode === 'list' ? 'out' : 'in';
    const done = () => { delete root.dataset.cartMove; };
    const transition = doc.startViewTransition(() => flushSync(apply));
    transition.ready.catch(() => undefined); // skipped (a second quick click): the new view shows anyway
    transition.finished.then(done, done);
  }, [roomBeside, setViewMode, viewMode]);

  const toggle = useCallback(() => setOpen((current) => !current), []);
  return { docked, open: docked && open, toggle, buttonRef, switchView };
}
