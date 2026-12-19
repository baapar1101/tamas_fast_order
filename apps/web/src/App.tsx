import { Suspense, lazy, useEffect } from 'react';
import { Navigate, Route, Routes, useLocation, useNavigationType } from 'react-router-dom';
import { scrollPageToTop } from './lib/scroll';
import { SvgSprite } from './components/Icon';
import { TableExcelExportManager } from './components/TableExcelExportManager';
import { useAuth } from './store/auth';
import { StorefrontPage } from './storefront/StorefrontPage';
import { HomeRoute } from './storefront/landing/HomeRoute';
import { FlashSalePage } from './storefront/landing/FlashSalePage';
import { DailySaleDock } from './storefront/DailySaleDock';
import { CartHoldSweeper } from './storefront/cartHold';
import { CartPriceSync } from './storefront/cartPrices';
import { PointsCampaignPage } from './storefront/landing/PointsCampaignPage';
import { PriceListsPage } from './storefront/landing/PriceListsPage';
import { ProductPage } from './storefront/ProductPage';
import { TermsPage } from './storefront/TermsPage';
import { YaldaOnlyGate } from './storefront/YaldaOnlyGate';
import { OrdersPage } from './storefront/OrdersPage';
import { WalletPage } from './storefront/WalletPage';
import { CheckoutPage } from './storefront/CheckoutPage';
import { CreditPage } from './storefront/CreditPage';
import { AccountLayout } from './storefront/AccountLayout';
import { TelegramPage } from './storefront/TelegramPage';
import { DocumentRequestsPage } from './storefront/DocumentRequestsPage';
import { ReservationsPage } from './storefront/ReservationsPage';

import { PaymentResultPage } from './storefront/PaymentResultPage';
import { PayConnectPage, PayReturnPage, PaySiteGate } from './storefront/PaySitePages';
import { captureAttribution } from './lib/attribution';
import { useRouteRobots } from './lib/seo';
import { TelegramConnectPrompt } from './storefront/TelegramConnectPrompt';
import { FunnelTracker } from './storefront/FunnelTracker';
import './storefront/customer-responsive.css';

/*
 * The admin panel is a lazy chunk. A shopper on a phone never downloads the
 * tables, editors and charts that only a manager needs.
 */
const AdminApp = lazy(() => import('./admin/AdminApp'));

function LegacyAccountRedirect({ target }: { target: string }) {
  const location = useLocation();
  return <Navigate to={`${target}${location.search}${location.hash}`} state={location.state} replace />;
}

/**
 * A new page must open at its top. On mobile widths <body> is the scroll
 * container and keeps its offset across routes, so a product opened from deep
 * in the catalog (or the checkout opened from the bottom of the cart) used to
 * load half-way down. Back/forward (POP) keeps the browser's position.
 */
function ScrollToTopOnNavigate() {
  const { pathname } = useLocation();
  const navigationType = useNavigationType();
  useEffect(() => {
    if (navigationType !== 'POP') scrollPageToTop();
  }, [pathname, navigationType]);
  return null;
}

/** Robots and canonical tags that depend only on the route (see lib/seo.ts). */
function RouteSeo() {
  const { pathname, search } = useLocation();
  useRouteRobots(pathname, search);
  return null;
}

function AdminLoadingSpinner() {
  const isLight = typeof window !== 'undefined' && localStorage.getItem('tamas_admin_theme') === 'light';

  return (
    <div className={`admin-loading-screen${isLight ? ' admin-loading-screen--light' : ''}`}>
      <div className="admin-loading-card" role="status" aria-live="polite">
        <div className="admin-loading-mark" aria-hidden="true">
          <svg fill="none" viewBox="0 0 24 24">
            <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
            <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
          </svg>
        </div>
        <h2>در حال بارگذاری…</h2>
        <p>در حال دریافت اطلاعات پنل مدیریت</p>
      </div>
    </div>
  );
}

export function App() {
  const restore = useAuth((s) => s.restore);

  useEffect(() => {
    void restore();
    captureAttribution();
  }, [restore]);

  return (
    <>
      <SvgSprite />
      <ScrollToTopOnNavigate />
      <RouteSeo />
      <TableExcelExportManager />
      <TelegramConnectPrompt />
      <FunnelTracker />
      <YaldaOnlyGate>
      <Routes>
        <Route path="/" element={<HomeRoute />} />
        <Route path="/shop" element={<StorefrontPage />} />
        <Route path="/flash-sale" element={<FlashSalePage />} />
        <Route path="/campaign" element={<PointsCampaignPage />} />
        <Route path="/yalda" element={<PointsCampaignPage yaldaOnly />} />
        <Route path="/prices" element={<PriceListsPage />} />
        <Route path="/checkout" element={<CheckoutPage />} />
        <Route path="/account" element={<AccountLayout />}>
          <Route index element={<OrdersPage />} />
          <Route path="orders" element={<Navigate to="/account" replace />} />
          <Route path="reservations" element={<ReservationsPage />} />
          <Route path="wallet" element={<PaySiteGate next="/wallet"><WalletPage /></PaySiteGate>} />
          <Route path="credit" element={<PaySiteGate next="/credit"><CreditPage /></PaySiteGate>} />
          <Route path="telegram" element={<TelegramPage />} />
          <Route path="documents" element={<DocumentRequestsPage />} />
        </Route>
        <Route path="/orders" element={<LegacyAccountRedirect target="/account" />} />
        <Route path="/profile/orders" element={<LegacyAccountRedirect target="/account" />} />
        <Route path="/wallet" element={<LegacyAccountRedirect target="/account/wallet" />} />
        <Route path="/credit" element={<LegacyAccountRedirect target="/account/credit" />} />
        <Route path="/terms" element={<TermsPage />} />
        <Route path="/p/:productId" element={<ProductPage />} />
        <Route path="/admin/preview/p/:productId" element={<ProductPage adminPreview />} />
        <Route path="/payment/result" element={<PaymentResultPage />} />
        <Route path="/pay-connect" element={<PayConnectPage />} />
        <Route path="/pay-return" element={<PayReturnPage />} />
        <Route
          path="/admin/*"
          element={
            <Suspense fallback={<AdminLoadingSpinner />}>
              <AdminApp />
            </Suspense>
          }
        />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
      </YaldaOnlyGate>
      <DailySaleDock />
      <CartHoldSweeper />
      <CartPriceSync />
    </>
  );
}
