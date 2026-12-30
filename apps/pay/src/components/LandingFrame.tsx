import { useEffect, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { Store, UserRound } from 'lucide-react';
import { ThemeToggle } from '@web/components/ThemeToggle';
import { useInjectedStyles } from '@web/components/ui/useInjectedStyles';
import { useAuth } from '@web/store/auth';
import { shopLink } from '../lib/sites';
import landingCss from '../landing.css?inline';

/** The public pages' styles; true once they are in and the link's section, if any, is on screen. */
export function useLandingStyles(): boolean {
  const ready = useInjectedStyles('pay-landing', landingCss);
  useEffect(() => {
    // The sections exist only once the styles are in, after the browser looked for the link's target.
    if (ready && window.location.hash) document.getElementById(window.location.hash.slice(1))?.scrollIntoView();
  }, [ready]);
  return ready;
}

export interface Anchor { id: string; label: string }

export function LandingHeader({ shop, anchors }: { shop: string; anchors: Anchor[] }) {
  const { user } = useAuth();
  const [scrolled, setScrolled] = useState(false);
  useEffect(() => {
    // On narrow screens <body> scrolls instead of the window.
    const onScroll = () => setScrolled(Math.max(window.scrollY, document.body.scrollTop) > 24);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true, capture: true });
    return () => window.removeEventListener('scroll', onScroll, { capture: true });
  }, []);
  return (
    <header data-theme="dark" className={`tg-store pl-header${scrolled ? ' is-scrolled' : ''}`}>
      <div className="pl-wrap">
        <Link to="/" className="pl-logo" aria-label="تماس پی">
          <img src="/brand/T-mark-white.svg" alt="" /><img src="/brand/logotype-fa-white.svg" alt="" />
        </Link>
        <nav aria-label="بخش‌های صفحه">{anchors.map((anchor) => <a key={anchor.id} href={`#${anchor.id}`}>{anchor.label}</a>)}</nav>
        <div className="pl-header__end">
          <ThemeToggle />
          <a href={shopLink(shop, '/')} className="pl-header__shop"><Store size={18} /> فروشگاه</a>
          <Link to={user ? '/dashboard' : '/login'} className="pl-header__login"><UserRound size={18} /> {user ? 'پیشخوان' : 'ورود'}</Link>
        </div>
      </div>
    </header>
  );
}

/** The last call to act, over the links every public page ends with. */
export function LandingClosing({ shop, title, children }: { shop: string; title: string; children: ReactNode }) {
  return (
    <footer data-theme="dark" className="tg-store pl-closing">
      <div className="pl-wrap pl-closing__cta">
        <h2>{title}</h2>
        <div className="pl-actions">{children}</div>
      </div>
      <div className="pl-wrap pl-closing__foot">
        <img src="/brand/logo-reversed-for-navy.svg" alt="تماس پی" />
        <nav aria-label="پیوندهای پایین صفحه">
          <a href={shopLink(shop, '/')}>فروشگاه تماس مارکت</a>
          <Link to="/phone-cheque">چک گوشی</Link>
          <Link to="/terms">قوانین و مقررات</Link>
          <Link to="/login">ورود به تماس پی</Link>
        </nav>
        <span>© {new Date().toLocaleDateString('fa-IR', { year: 'numeric' })} تماس مارکت</span>
      </div>
    </footer>
  );
}
