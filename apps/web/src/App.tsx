import { Suspense, lazy, useEffect, useRef, type ComponentType } from 'react';
import { Navigate, Route, Routes, useLocation, useNavigationType } from 'react-router-dom';
import { scrollPageToTop } from './lib/scroll';
import { retryImport } from './lib/retryImport';
import { SvgSprite } from './components/Icon';
import { TableExcelExportManager } from './components/TableExcelExportManager';
import { useAuth } from './store/auth';
import { StorefrontPage } from './storefront/StorefrontPage';
import { HomeRoute } from './storefront/landing/HomeRoute';
import { DailySaleDock } from './storefront/DailySaleDock';
import { CartPriceSync } from './storefront/cartPrices';
import { YaldaOnlyGate } from './storefront/YaldaOnlyGate';
import { PaySiteGate } from './storefront/PaySitePages';
import { captureAttribution } from './lib/attribution';
import { useRouteRobots } from './lib/seo';
import { TelegramConnectPrompt } from './storefront/TelegramConnectPrompt';
import { FunnelTracker } from './storefront/FunnelTracker';
import './storefront/customer-responsive.css';

/*
 * The admin panel is a lazy chunk. A shopper on a phone never downloads the
 * tables, editors and charts that only a manager needs.
 */
const AdminApp = lazy(() => retryImport(() => import('./admin/AdminApp')));

/*
 * Only the home page and the quick-buy catalog are in the first download.
 * Every other page is its own chunk, fetched when it is opened, so a phone
 * opening the site does not download and run checkout, the account pages or
 * the credit dashboard before it can show anything.
 */
const page = <K extends string>(load: () => Promise<Record<K, ComponentType<any>>>, name: K) =>
  lazy(() => retryImport(load).then((module) => ({ default: module[name] })));
const FlashSalePage = page(() => import('./storefront/landing/FlashSalePage'), 'FlashSalePage');
const PointsCampaignPage = page(() => import('./storefront/landing/PointsCampaignPage'), 'PointsCampaignPage');
const PriceListsPage = page(() => import('./storefront/landing/PriceListsPage'), 'PriceListsPage');
const ProductPage = page(() => import('./storefront/ProductPage'), 'ProductPage');
const TermsPage = page(() => import('./storefront/TermsPage'), 'TermsPage');
const CheckoutPage = page(() => import('./storefront/CheckoutPage'), 'CheckoutPage');
const AccountLayout = page(() => import('./storefront/AccountLayout'), 'AccountLayout');
const OrdersPage = page(() => import('./storefront/OrdersPage'), 'OrdersPage');
const WalletPage = page(() => import('./storefront/WalletPage'), 'WalletPage');
const CreditPage = page(() => import('./storefront/CreditPage'), 'CreditPage');
const TelegramPage = page(() => import('./storefront/TelegramPage'), 'TelegramPage');
const DocumentRequestsPage = page(() => import('./storefront/DocumentRequestsPage'), 'DocumentRequestsPage');
const ReservationsPage = page(() => import('./storefront/ReservationsPage'), 'ReservationsPage');
const InStoreSalesPage = page(() => import('./storefront/InStoreSalesPage'), 'InStoreSalesPage');
const ClubPage = page(() => import('./storefront/club/ClubPage'), 'ClubPage');
const MyClubPage = page(() => import('./storefront/club/MyClubPage'), 'MyClubPage');
const LiveDrawPage = page(() => import('./admin/live-draw/LiveDrawPage'), 'LiveDrawPage');
const PaymentResultPage = page(() => import('./storefront/PaymentResultPage'), 'PaymentResultPage');
const PayConnectPage = page(() => import('./storefront/PaySitePages'), 'PayConnectPage');
const PayReturnPage = page(() => import('./storefront/PaySitePages'), 'PayReturnPage');

/** Shown for the moment a page's chunk is on its way. */
function PageLoading() {
  return <div className="page-chunk-loading" role="status" aria-busy="true" aria-label="در حال بارگذاری" />;
}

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
  const shownPath = useRef(pathname);
  useEffect(() => {
    // The same page with another filter or view is not a new page.
    if (shownPath.current === pathname) return;
    shownPath.current = pathname;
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
      <Suspense fallback={<PageLoading />}>
      <Routes>
        <Route path="/" element={<HomeRoute />} />
        <Route path="/shop" element={<StorefrontPage />} />
        <Route path="/flash-sale" element={<FlashSalePage />} />
        <Route path="/campaign" element={<PointsCampaignPage />} />
        <Route path="/yalda" element={<PointsCampaignPage yaldaOnly />} />
        <Route path="/club" element={<ClubPage />} />
        <Route path="/prices" element={<PriceListsPage />} />
        <Route path="/checkout" element={<CheckoutPage />} />
        <Route path="/account" element={<AccountLayout />}>
          <Route index element={<OrdersPage />} />
          <Route path="orders" element={<Navigate to="/account" replace />} />
          <Route path="club" element={<MyClubPage />} />
          <Route path="reservations" element={<ReservationsPage />} />
          <Route path="in-store" element={<InStoreSalesPage />} />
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
        {/* Broadcast on a live stream, so it stands outside the admin's menus. */}
        <Route path="/admin/live-draw" element={<LiveDrawPage />} />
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
      </Suspense>
      </YaldaOnlyGate>
      <DailySaleDock />
      <CartPriceSync />
    </>
  );
}
