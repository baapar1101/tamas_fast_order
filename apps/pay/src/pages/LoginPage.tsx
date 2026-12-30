import { useState } from 'react';
import { Navigate, useNavigate, useSearchParams } from 'react-router-dom';
import { safeSitePath } from '@tamas/shared';
import { Icon } from '@web/components/Icon';
import { useAuth } from '@web/store/auth';
import { AuthDialog } from '@web/storefront/AuthDialog';
import { PayState } from '../components/PayState';
import { startShopSignIn } from '../lib/handoff';
import { useSites } from '../lib/sites';

export function LoginPage() {
  const [params] = useSearchParams();
  const next = safeSitePath(params.get('next'));
  const navigate = useNavigate();
  const { user, ready } = useAuth();
  const sites = useSites();
  const [otpOpen, setOtpOpen] = useState(params.get('otp') === '1');
  const [redirecting, setRedirecting] = useState(false);

  if (!ready) return <PayState kind="loading" title="در حال بررسی حساب…" />;
  if (user && !otpOpen) return <Navigate to={next} replace />;

  return (
    <div className="pay-login">
      <section className="pay-login__card" aria-labelledby="login-title">
        <img className="pay-login__logo" src="/brand/logo-primary-stacked.svg" alt="تماس پی" />
        <h1 id="login-title">ورود به تماس پی</h1>
        <p>کیف پول، اعتبار خرید، چک‌ها و پرداخت سفارش‌های تماس مارکت. حساب شما همان حساب فروشگاه است.</p>
        <div className="pay-login__actions">
          <button
            type="button"
            className="pay-btn pay-btn--primary pay-btn--block"
            disabled={redirecting}
            aria-busy={redirecting || undefined}
            onClick={() => { setRedirecting(true); void startShopSignIn(sites.shop, next); }}
          >
            <Icon name="bag" />
            {redirecting ? 'در حال انتقال به فروشگاه…' : 'ورود با حساب تماس مارکت'}
          </button>
          <button type="button" className="pay-btn pay-btn--outline pay-btn--block" onClick={() => setOtpOpen(true)}>
            <Icon name="phone" />
            ورود با شماره موبایل و کد پیامکی
          </button>
        </div>
        <p className="pay-login__hint"><Icon name="shield" /> اطلاعات ورود شما هیچ‌وقت در آدرس صفحه یا بین سایت‌ها جابه‌جا نمی‌شود.</p>
      </section>
      <AuthDialog
        open={otpOpen}
        initialStep="phone"
        onClose={() => setOtpOpen(false)}
        onReady={() => { setOtpOpen(false); navigate(next, { replace: true }); }}
      />
    </div>
  );
}
