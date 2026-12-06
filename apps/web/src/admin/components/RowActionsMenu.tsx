import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import './row-actions-menu.css';

export interface RowAction {
  label: string;
  danger?: boolean;
  run: () => void;
}

const MENU_WIDTH = 192;
const GAP = 6;
const EDGE = 8;

/**
 * A row's "…" menu. The panel is portalled out of the table with fixed
 * positioning, so a table wrapper's overflow (`.a-table-wrap` clips vertically)
 * cannot hide it, and it opens upward when the row sits near the bottom of the
 * viewport. It lands in `.admin-body-shell`, not <body>: the admin's Tailwind
 * utilities are wrapped in `@scope (.admin-body-shell)`.
 */
export function RowActionsMenu({ label, actions, children }: { label: string; actions: RowAction[]; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const [style, setStyle] = useState<CSSProperties>({ position: 'fixed', visibility: 'hidden' });
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    if (!open) return;
    const place = () => {
      const trigger = triggerRef.current;
      const panel = panelRef.current;
      if (!trigger?.isConnected || !panel) { setOpen(false); return; }
      const rect = trigger.getBoundingClientRect();
      const height = panel.offsetHeight;
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const width = Math.min(MENU_WIDTH, vw - EDGE * 2);
      // The trigger sits at the row's inline end (left in RTL): align the menu's left edge with it.
      const left = Math.max(EDGE, Math.min(rect.left, vw - width - EDGE));
      const below = vh - rect.bottom - GAP - EDGE;
      const above = rect.top - GAP - EDGE;
      const openAbove = height > below && above > below;
      const top = openAbove ? Math.max(EDGE, rect.top - GAP - height) : rect.bottom + GAP;
      const maxHeight = Math.max(120, openAbove ? above : below);
      setStyle({ position: 'fixed', top, left, width, maxHeight, overflowY: 'auto' });
    };
    place();
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    return () => {
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    // A task later: on the first commit the panel is still visibility:hidden until placed.
    const focusTimer = window.setTimeout(() => {
      panelRef.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus({ preventScroll: true });
    }, 0);
    const closeOutside = (event: MouseEvent) => {
      const target = event.target as Node;
      if (!triggerRef.current?.contains(target) && !panelRef.current?.contains(target)) setOpen(false);
    };
    const closeEscape = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape') { setOpen(false); triggerRef.current?.focus(); }
    };
    document.addEventListener('mousedown', closeOutside);
    document.addEventListener('keydown', closeEscape);
    return () => {
      window.clearTimeout(focusTimer);
      document.removeEventListener('mousedown', closeOutside);
      document.removeEventListener('keydown', closeEscape);
    };
  }, [open]);

  useEffect(() => {
    if (!open) setStyle({ position: 'fixed', visibility: 'hidden' });
  }, [open]);

  const moveFocus = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp' && event.key !== 'Home' && event.key !== 'End') return;
    event.preventDefault();
    const items = Array.from(panelRef.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? []);
    if (!items.length) return;
    const index = items.indexOf(document.activeElement as HTMLElement);
    const next = event.key === 'Home' ? 0
      : event.key === 'End' ? items.length - 1
      : event.key === 'ArrowDown' ? (index + 1) % items.length
      : (index - 1 + items.length) % items.length;
    items[next]?.focus();
  };

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        className="row-actions-trigger"
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
      >
        {children}
      </button>
      {open && createPortal(
        <div
          ref={panelRef}
          className="row-actions-menu admin-glass-popover"
          style={style}
          role="menu"
          aria-label={label}
          dir="rtl"
          onKeyDown={moveFocus}
        >
          {actions.map((action) => (
            <button
              key={action.label}
              type="button"
              role="menuitem"
              className={`row-actions-menu__item${action.danger ? ' row-actions-menu__item--danger' : ''}`}
              onClick={() => {
                setOpen(false);
                action.run();
              }}
            >
              {action.label}
            </button>
          ))}
        </div>,
        triggerRef.current?.closest('.admin-body-shell') ?? document.body,
      )}
    </>
  );
}
