import { useEffect, type ReactNode } from 'react';
import { Navigate, Route, Routes, useLocation, useNavigationType } from 'react-router-dom';
import { SvgSprite } from '@web/components/Icon';
import { readToken } from '@web/lib/api';
import { useAuth } from '@web/store/auth';
import { PayShell } from './components/PayShell';
import { PayState } from './components/PayState';
import { HomePage } from './pages/HomePage';
import { LandingPage } from './pages/LandingPage';
import { PhoneChequePage } from './pages/PhoneChequePage';
import { WalletRoute } from './pages/WalletRoute';
import { CreditRoute } from './pages/CreditRoute';
import { CheckoutPage } from './pages/CheckoutPage';
import { ResultPage } from './pages/ResultPage';
import { ContinuePage } from './pages/ContinuePage';
import { LoginPage } from './pages/LoginPage';
import { StartPage } from './pages/StartPage';
import { TermsPage } from './pages/TermsPage';

function ScrollToTop() {
  const { pathname } = useLocation();
  const navigationType = useNavigationType();
  useEffect(() => {
    // A link to a section scrolls there itself.
    if (navigationType !== 'POP' && !window.location.hash) window.scrollTo({ top: 0 });
  }, [pathname, navigationType]);
  return null;
}

/** Signed-in pages; anyone else is offered the sign-in page and brought back. */
function RequireUser({ children }: { children: ReactNode }) {
  const { user, ready } = useAuth();
  const location = useLocation();
  if (!ready) return <PayState kind="loading" title="در حال بررسی حساب…" />;
  if (!user) {
    const next = `${location.pathname}${location.search}`;
    return <Navigate to={`/login?next=${encodeURIComponent(next)}`} replace />;
  }
  return <>{children}</>;
}

/**
 * tamaspay.com: visitors see the landing page; signed-in customers go
 * straight to their dashboard.
 */
function RootRoute() {
  const { user, ready } = useAuth();
  if (user) return <Navigate to="/dashboard" replace />;
  // A stored session is still being checked: do not flash the landing page.
  if (!ready && readToken()) return <PayState kind="loading" title="در حال بررسی حساب…" />;
  return <LandingPage />;
}

export function App() {
  const restore = useAuth((state) => state.restore);
  useEffect(() => {
    void restore();
  }, [restore]);

  return (
    <>
      <SvgSprite />
      <ScrollToTop />
      <Routes>
        <Route index element={<RootRoute />} />
        <Route path="guide" element={<LandingPage />} />
        <Route path="phone-cheque" element={<PhoneChequePage />} />
        <Route element={<PayShell />}>
          <Route path="dashboard" element={<RequireUser><HomePage /></RequireUser>} />
          <Route path="wallet" element={<RequireUser><WalletRoute /></RequireUser>} />
          <Route path="credit" element={<RequireUser><CreditRoute /></RequireUser>} />
          <Route path="checkout" element={<CheckoutPage />} />
          <Route path="result" element={<ResultPage />} />
          <Route path="terms" element={<TermsPage />} />
          <Route path="login" element={<LoginPage />} />
          <Route path="auth/start" element={<StartPage />} />
          <Route path="auth/continue" element={<ContinuePage />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Route>
      </Routes>
    </>
  );
}
