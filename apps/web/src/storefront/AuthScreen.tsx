import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { resolveImageUrl } from '../lib/images';
import { useBootstrap } from './hooks';
import './auth-screen.css';

const FLOATING_ICONS = ['3d-phone', '3d-bolt', '3d-money', '3d-support', '3d-up', '3d-grid'];
const SLIDE_MS = 5200;

/**
 * Login and sign-up as a full page: the site's own banners turn slowly on
 * one side (a light zoom and cross-fade, still for reduced motion) and the
 * form sits on the other; on phones the banner is a short strip above the
 * form. Escape, the close button or the browser's back button closes it.
 */
export function AuthScreen({ open, title, onClose, busy, children }: {
  open: boolean;
  title: ReactNode;
  onClose: () => void;
  busy?: boolean;
  children: ReactNode;
}) {
  const titleId = useId();
  const panelRef = useRef<HTMLDivElement>(null);
  const slides = (useBootstrap().data?.slides ?? []).slice(0, 6);
  const [active, setActive] = useState(0);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const busyRef = useRef(busy);
  busyRef.current = busy;

  // Lock the page behind, focus the form, close on Escape.
  useEffect(() => {
    if (!open) return undefined;
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const focusTimer = window.setTimeout(() => {
      panelRef.current?.querySelector<HTMLElement>('input:not([disabled]), button:not([disabled])')?.focus();
    }, 0);
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !busyRef.current) closeRef.current();
    };
    document.addEventListener('keydown', onKey);
    return () => {
      window.clearTimeout(focusTimer);
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = previousOverflow;
      previousFocus?.focus();
    };
  }, [open]);

  // It feels like a page, so the phone's back button closes it instead of leaving the site.
  useEffect(() => {
    if (!open) return undefined;
    let pushed = false;
    let poppedByBack = false;
    const onPop = () => {
      poppedByBack = true;
      closeRef.current();
    };
    // One tick later, so a mount that is undone at once (React StrictMode in
    // development) never leaves a history entry or a pending «back» behind.
    const timer = window.setTimeout(() => {
      window.history.pushState({ ...(window.history.state ?? {}), tamasAuthScreen: true }, '');
      pushed = true;
      window.addEventListener('popstate', onPop);
    }, 0);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('popstate', onPop);
      // Closed by its own button or a login: drop the entry it added (unless a navigation replaced it).
      if (pushed && !poppedByBack && window.history.state?.tamasAuthScreen) window.history.back();
    };
  }, [open]);

  useEffect(() => {
    if (!open || slides.length < 2) return undefined;
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return undefined;
    const timer = window.setInterval(() => setActive((current) => (current + 1) % slides.length), SLIDE_MS);
    return () => window.clearInterval(timer);
  }, [open, slides.length]);

  if (!open) return null;

  return createPortal(
    <div className="auth-screen" role="dialog" aria-modal="true" aria-labelledby={titleId}>
      <aside className="auth-screen__banner" aria-hidden="true">
        <div className="auth-screen__glow" />
        {slides.map((slide, index) => (
          <picture key={slide.id} className={`auth-screen__slide${index === active ? ' is-active' : ''}`}>
            {slide.mobileImageUrl && <source media="(max-width: 767px)" srcSet={resolveImageUrl(slide.mobileImageUrl)} />}
            <img src={resolveImageUrl(slide.imageUrl)} alt="" decoding="async" loading={index === 0 ? 'eager' : 'lazy'} />
          </picture>
        ))}
        <div className="auth-screen__shade" />
        {FLOATING_ICONS.map((icon, index) => (
          <img key={icon} className={`auth-screen__float auth-screen__float--${index + 1}`} src={`/assets/storefront-icons/${icon}.webp`} alt="" />
        ))}
        <div className="auth-screen__pitch">
          <img className="auth-screen__logo" src="/logo.png" alt="" />
          <p className="auth-screen__headline">مرجع تخصصی فروش عمده کالای دیجیتال</p>
          <ul className="auth-screen__points">
            <li>قیمت همکاری و موجودی لحظه‌ای انبار کرمان و تهران</li>
            <li>خرید نقدی، چکی و اعتباری با تماس پی</li>
            <li>ثبت سفارش در چند دقیقه، ارسال سریع</li>
          </ul>
          {slides.length > 1 && (
            <div className="auth-screen__dots">
              {slides.map((slide, index) => <span key={slide.id} className={index === active ? 'is-active' : undefined} />)}
            </div>
          )}
        </div>
      </aside>

      <main className="auth-screen__panel" ref={panelRef}>
        <div className="auth-screen__bar">
          <h1 id={titleId} className="auth-screen__title">{title}</h1>
          <button type="button" className="auth-screen__close" onClick={onClose} disabled={busy} aria-label="بستن و بازگشت">
            <span aria-hidden="true">×</span>
          </button>
        </div>
        <div className="auth-screen__body">{children}</div>
      </main>
    </div>,
    document.body,
  );
}
