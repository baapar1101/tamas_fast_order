/**
 * The shop's side of Tamas Pay: signing a shopper in there, coming back from
 * a Tamas Pay checkout, and sending wallet/credit visits over once it is live.
 */
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { safeSitePath } from '@tamas/shared';
import { Icon } from '../components/Icon';
import { api } from '../lib/api';
import { consumeCheckoutHandoffMark, paySiteLink, usePaySite } from '../lib/paySite';
import { useAuth } from '../store/auth';
import { useCart } from '../store/cart';
import { AuthDialog } from './AuthDialog';
import './storefront.css';
import './checkout-page.css';
import './pay-site.css';

function PayFrame({ children }: { children: ReactNode }) {
  return (
    <div className="pay-handoff-shell">
      <div className="card checkout-page-state pay-handoff-card">
        <img className="pay-handoff-mark" src="/assets/tamas-pay/T-mark.svg" alt="" width={40} height={48} />
        {children}
      </div>
    </div>
  );
}

/**
 * /pay-connect?challenge=…&next=…: Tamas Pay asks who the shopper is. The API
 * returns its fixed Tamas Pay address, so this page cannot be used to send a
 * sign-in code anywhere else.
 */
export function PayConnectPage() {
  const [params] = useSearchParams();
  const challenge = (params.get('challenge') ?? '').toLowerCase();
  const next = safeSitePath(params.get('next'));
  const { user, ready } = useAuth();
  const [authOpen, setAuthOpen] = useState(false);
  const [error, setError] = useState('');
  const started = useRef(false);

  useEffect(() => {
    if (ready && !user) setAuthOpen(true);
  }, [ready, user]);

  useEffect(() => {
    if (!ready || !user || started.current) return;
    started.current = true;
    if (!/^[0-9a-f]{64}$/.test(challenge)) {
      setError('درخواست ورود به تماس پی معتبر نیست. از خود تماس پی دوباره وارد شوید.');
      return;
    }
    api.post<{ url: string }>('/auth/handoff', { challenge, next })
      .then((res) => window.location.replace(res.url))
      .catch((err: unknown) => setError(err instanceof Error ? err.message : 'ورود به تماس پی انجام نشد.'));
  }, [ready, user, challenge, next]);

  return (
    <PayFrame>
      {error ? (
        <>
          <h2>ورود به تماس پی انجام نشد</h2>
          <p role="alert">{error}</p>
          <Link to="/" className="btn">بازگشت به فروشگاه</Link>
        </>
      ) : ready && !user ? (
        <>
          <h2>برای ورود به تماس پی، وارد حساب تماس مارکت شوید</h2>
          <p>پس از ورود، خودکار به تماس پی برمی‌گردید.</p>
          <button type="button" className="btn primary" onClick={() => setAuthOpen(true)}>ورود / ثبت‌نام</button>
        </>
      ) : (
        <>
          <h2 role="status">در حال ورود به تماس پی…</h2>
          <p>حساب تماس مارکت شما برای تماس پی تأیید می‌شود.</p>
        </>
      )}
      <AuthDialog open={authOpen} initialStep="phone" onClose={() => setAuthOpen(false)} onReady={() => setAuthOpen(false)} />
    </PayFrame>
  );
}

/** /pay-return?done=1&next=…: back from a Tamas Pay checkout; the cart is spent. */
export function PayReturnPage() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const clear = useCart((state) => state.clear);
  const next = safeSitePath(params.get('next') ?? '/account');

  useEffect(() => {
    // Only a cart this browser actually handed to Tamas Pay is emptied.
    if (params.get('done') === '1' && consumeCheckoutHandoffMark()) clear();
    navigate(next, { replace: true });
  }, [params, clear, navigate, next]);

  return null;
}

/**
 * Wallet and credit live on Tamas Pay once it has a domain; until then the
 * shop's own pages render as before.
 */
export function PaySiteGate({ next, children }: { next: string; children: ReactNode }) {
  const { pay, ready } = usePaySite();
  const location = useLocation();
  const target = pay ? paySiteLink(pay, `${next}${location.search}`) : null;

  useEffect(() => {
    if (target) window.location.replace(target);
  }, [target]);

  if (!ready) return <div className="card checkout-page-state" role="status">در حال بارگذاری…</div>;
  if (!target) return <>{children}</>;
  return (
    <div className="card checkout-page-state pay-handoff-card" role="status">
      <img className="pay-handoff-mark" src="/assets/tamas-pay/T-mark.svg" alt="" width={40} height={48} />
      <h2>کیف پول و اعتبار به تماس پی منتقل شده است</h2>
      <p>در حال انتقال به تماس پی…</p>
      <a href={target} className="btn primary"><Icon name="wallet" /> رفتن به تماس پی</a>
    </div>
  );
}
