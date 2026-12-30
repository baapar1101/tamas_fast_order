import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { parsePayCheckoutDraft } from '@tamas/shared';
import { Icon } from '@web/components/Icon';
import { useAuth } from '@web/store/auth';
import { useCart } from '@web/store/cart';
import { AuthDialog } from '@web/storefront/AuthDialog';
import { CheckoutFlow } from '@web/storefront/CheckoutFlow';
import '@web/storefront/checkout-page.css';
import { PayState } from '../components/PayState';
import { startShopSignIn } from '../lib/handoff';
import { shopLink, useSites } from '../lib/sites';

// Same key as the shop's src/lib/attribution.ts: the order keeps its marketing source.
const ATTRIBUTION_KEY = 'tamas_acquisition_v1';

/**
 * Takes the cart the shop put in the fragment (#cart=…) into this site's cart
 * store, which persists across the sign-in round trip. Runs once per visit.
 */
function takeCartFromFragment(): void {
  const raw = new URLSearchParams(window.location.hash.replace(/^#/, '')).get('cart');
  if (!raw) return;
  window.history.replaceState(window.history.state, '', window.location.pathname);
  const draft = parsePayCheckoutDraft(raw);
  if (!draft) return;
  useCart.setState({ lines: draft.lines, note: draft.note });
  if (draft.attribution) {
    try { localStorage.setItem(ATTRIBUTION_KEY, JSON.stringify(draft.attribution)); } catch { /* optional */ }
  }
}

/** DigiPay-style checkout: the shop hands over the cart, Tamas Pay takes the payment. */
export function CheckoutPage() {
  useState(takeCartFromFragment);
  const { user, ready, complete } = useAuth();
  const sites = useSites();
  const lines = useCart((state) => state.lines);
  const [profileOpen, setProfileOpen] = useState(false);
  // Keep the post-order instructions mounted after the order empties the cart.
  const [hasStarted, setHasStarted] = useState(lines.length > 0);
  const signInStarted = useRef(false);

  useEffect(() => {
    if (lines.length > 0) setHasStarted(true);
  }, [lines.length]);

  // Shoppers arrive signed in at the shop; confirm that identity here too.
  useEffect(() => {
    if (!ready || user || !sites.ready || signInStarted.current) return;
    signInStarted.current = true;
    void startShopSignIn(sites.shop, '/checkout');
  }, [ready, user, sites.ready, sites.shop]);

  const shopCart = shopLink(sites.shop, '/shop?tab=cart');
  const finished = () => window.location.assign(shopLink(sites.shop, '/pay-return?done=1&next=%2Faccount'));

  let body;
  if (!ready || !user) {
    body = <PayState kind="loading" title="در حال تأیید حساب تماس مارکت…" text={<>اگر منتقل نشدید، <Link to="/login?next=%2Fcheckout">از این‌جا وارد شوید</Link>.</>} />;
  } else if (!user.isActive) {
    body = (
      <PayState kind="info" icon="warn" title="حساب همکاری در انتظار تأیید است" text="پس از تأیید حساب، پرداخت و ثبت سفارش فعال می‌شود.">
        <a href={shopCart} className="pay-btn pay-btn--outline">بازگشت به فروشگاه</a>
      </PayState>
    );
  } else if (!complete) {
    body = (
      <PayState kind="info" icon="user" title="اطلاعات حساب را کامل کنید" text="برای ثبت سفارش، اطلاعات ضروری حساب باید تکمیل شود.">
        <button type="button" className="pay-btn pay-btn--primary" onClick={() => setProfileOpen(true)}>تکمیل حساب</button>
      </PayState>
    );
  } else if (!hasStarted) {
    body = (
      <PayState kind="empty" icon="bag" title="صورت‌حسابی برای پرداخت نیست" text="سبد خرید را در فروشگاه تکمیل کنید و «پرداخت با تماس پی» را بزنید.">
        <a href={shopLink(sites.shop, '/')} className="pay-btn pay-btn--primary">رفتن به فروشگاه</a>
      </PayState>
    );
  } else {
    body = <CheckoutFlow onCancel={() => window.location.assign(shopCart)} onFinished={finished} onNeedsProfile={() => setProfileOpen(true)} creditFileHref="/credit" />;
  }

  return (
    <div className="pay-page pay-checkout">
      <div className="pay-page__head">
        <div>
          <span className="pay-eyebrow"><Icon name="shield" /> پرداخت امن تماس پی</span>
          <h1>پرداخت سفارش تماس مارکت</h1>
          <p>روش پرداخت را انتخاب کنید. مبلغ هر روش، هزینهٔ خدمات و سررسیدها پیش از ثبت سفارش مشخص است. <Link to="/terms">قوانین تماس پی</Link></p>
        </div>
        <ol className="pay-steps" aria-label="مراحل خرید">
          <li className="is-done"><span><Icon name="check" /></span><b>سبد خرید</b></li>
          <li className="is-active" aria-current="step"><span>۲</span><b>پرداخت در تماس پی</b></li>
          <li><span>۳</span><b>ثبت نهایی</b></li>
        </ol>
      </div>
      <div className="checkout-page">{body}</div>
      <AuthDialog
        open={profileOpen}
        initialStep={user ? 'profile' : 'phone'}
        onClose={() => setProfileOpen(false)}
        onReady={() => setProfileOpen(false)}
      />
    </div>
  );
}
