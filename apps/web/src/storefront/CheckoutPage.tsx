import { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { Icon } from '../components/Icon';
import { ThemeToggle } from '../components/ThemeToggle';
import { useAuth } from '../store/auth';
import { trackFunnel } from '../lib/funnel';
import { useCart } from '../store/cart';
import { AuthDialog } from './AuthDialog';
import { CheckoutFlow } from './CheckoutFlow';
import { PayCheckoutHandoff } from './PayCheckoutHandoff';
import { usePaySite } from '../lib/paySite';
import { StoreFooter } from './StoreFooter';
import './storefront.css';
import './checkout-page.css';

export function CheckoutPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const { user, ready, complete } = useAuth();
  const lines = useCart((state) => state.lines);
  // With Tamas Pay live, payment happens there (DigiPay-style); otherwise here as before.
  const paySite = usePaySite();
  const [profileOpen, setProfileOpen] = useState(false);
  // Keep the post-order instructions mounted after the successful order clears the cart.
  const [hasStarted, setHasStarted] = useState(lines.length > 0);

  useEffect(() => {
    if (lines.length > 0) setHasStarted(true);
  }, [lines.length]);

  useEffect(() => {
    if (hasStarted) trackFunnel('checkout_start');
  }, [hasStarted]);

  const savedReturn = (location.state as { returnTo?: unknown } | null)?.returnTo;
  const returnTo = typeof savedReturn === 'string' && savedReturn.startsWith('/') && !savedReturn.startsWith('//')
    ? savedReturn
    : '/#cart';

  return (
    <div className="shell checkout-shell">
      <header className="topbar">
        <div className="topbar-inner checkout-topbar-inner">
          <Link to={returnTo} className="checkout-back" aria-label="بازگشت به سبد خرید"><Icon name="chevron" style={{ transform: 'rotate(-90deg)' }} /></Link>
          <Link to="/" className="logo">
            <img src="/logo.png" alt="تماس مارکت" />
            <span className="logo-tagline">مرجع تخصصی فروش عمده کالای دیجیتال</span>
          </Link>
          <span className="spacer" />
          <Link to={returnTo} className="btn checkout-back-label">بازگشت به سبد خرید</Link>
          <ThemeToggle />
        </div>
      </header>

      <main className="checkout-page">
        <div className="checkout-page-heading">
          <div className="checkout-page-heading__copy">
            <span className="checkout-page-step"><Icon name="shield" /> مرحله نهایی و امن خرید</span>
            <h1>تأیید و ثبت سفارش</h1>
            <p>اطلاعات تحویل و شرایط پرداخت را بررسی کنید؛ مبلغ نهایی پیش از ثبت سفارش مشخص است.</p>
          </div>
          <ol className="checkout-progress" aria-label="مراحل خرید">
            <li className="is-complete"><span><Icon name="check" /></span><b>سبد خرید</b></li>
            <li className="is-active"><span>۲</span><b>اطلاعات و پرداخت</b></li>
            <li><span>۳</span><b>ثبت نهایی</b></li>
          </ol>
        </div>

        {!ready ? (
          <div className="card checkout-page-state">در حال بررسی حساب کاربری…</div>
        ) : !user ? (
          <div className="card checkout-page-state">
            <Icon name="user" />
            <h2>برای ادامه وارد شوید</h2>
            <p>سبد خرید شما حفظ می‌شود و پس از ورود می‌توانید سفارش را تکمیل کنید.</p>
            <button type="button" className="btn primary" onClick={() => setProfileOpen(true)}>ورود / ثبت‌نام</button>
          </div>
        ) : !user.isActive ? (
          <div className="card checkout-page-state">
            <Icon name="warn" />
            <h2>حساب همکاری در انتظار تأیید است</h2>
            <p>پس از تأیید حساب، امکان ثبت سفارش فعال می‌شود.</p>
            <Link to={returnTo} className="btn">بازگشت به فروشگاه</Link>
          </div>
        ) : !complete ? (
          <div className="card checkout-page-state">
            <Icon name="user" />
            <h2>اطلاعات حساب را کامل کنید</h2>
            <p>برای ثبت سفارش، اطلاعات ضروری پروفایل باید تکمیل شود.</p>
            <button type="button" className="btn primary" onClick={() => setProfileOpen(true)}>تکمیل حساب</button>
          </div>
        ) : !hasStarted ? (
          <div className="card checkout-page-state">
            <Icon name="bag" />
            <h2>سبد خرید شما خالی است</h2>
            <p>ابتدا کالاهای موردنظرتان را به سبد اضافه کنید.</p>
            <Link to={returnTo} className="btn primary">بازگشت به فروشگاه</Link>
          </div>
        ) : !paySite.ready ? (
          <div className="card checkout-page-state" role="status">در حال آماده‌سازی پرداخت…</div>
        ) : paySite.pay ? (
          <PayCheckoutHandoff pay={paySite.pay} onCancel={() => navigate(returnTo)} />
        ) : (
          <CheckoutFlow
            onCancel={() => navigate(returnTo)}
            onFinished={() => navigate('/account', { replace: true })}
            onNeedsProfile={() => setProfileOpen(true)}
          />
        )}
      </main>

      <StoreFooter />
      <AuthDialog
        open={profileOpen}
        initialStep={user ? 'profile' : 'phone'}
        onClose={() => setProfileOpen(false)}
        onReady={() => setProfileOpen(false)}
      />
    </div>
  );
}
