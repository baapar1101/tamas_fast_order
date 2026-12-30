import { lazy, Suspense, useEffect, useState } from 'react';
import { Link, NavLink, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { formatNumber, type AdminBackground } from '@tamas/shared';
import { api } from '../lib/api';
import { useAuth } from '../store/auth';
import { SmokeyBackground } from './components/SmokeyBackground';
import { AdminBackdrop, AdminBackgroundPicker, useAdminBackground } from './components/AdminBackdrop';
import { AdminPasswordLogin } from './components/AdminPasswordLogin';
import { AdminAppearanceDialog } from './components/AdminAppearanceDialog';
import { AdminCommandPalette, type PaletteItem } from './components/AdminCommandPalette';
import { NavGlide } from './components/NavGlide';
import { FROST_BLUR_PX, useAdminAppearance, useApplyAppearance, useResolvedTheme } from './appearance';
import { useGlassLens } from './lens';
// Load the reference admin design system first. The local stylesheet that
// follows contains the React-specific compatibility and component overrides.
import './reference.css';
import './admin.css';
import './theme.css';
import './foundation.css';
import './guidelines.css';
import './glass.css';

const DashboardPage = lazy(() => import('./pages/DashboardPage').then((m) => ({ default: m.DashboardPage })));
const ProductsPage = lazy(() => import('./pages/ProductsPage').then((m) => ({ default: m.ProductsPage })));
const CategoriesPage = lazy(() => import('./pages/CategoriesPage').then((m) => ({ default: m.CategoriesPage })));
const BrandsPage = lazy(() => import('./pages/BrandsPage').then((m) => ({ default: m.BrandsPage })));
const InstallmentSchedulesPage = lazy(() => import('./pages/InstallmentSchedulesPage').then((m) => ({ default: m.InstallmentSchedulesPage })));
const OrdersPage = lazy(() => import('./pages/OrdersPage').then((m) => ({ default: m.OrdersPage })));
const ProformasPage = lazy(() => import('./pages/ProformasPage').then((m) => ({ default: m.ProformasPage })));
const SettlementsPage = lazy(() => import('./pages/SettlementsPage').then((m) => ({ default: m.SettlementsPage })));
const SepidarPage = lazy(() => import('./pages/SepidarPage').then((m) => ({ default: m.SepidarPage })));
const UsersPage = lazy(() => import('./pages/UsersPage').then((m) => ({ default: m.UsersPage })));
const AttributesPage = lazy(() => import('./AttributesPage').then((m) => ({ default: m.AttributesPage })));
const WarehousesPage = lazy(() => import('./WarehousesPage').then((m) => ({ default: m.WarehousesPage })));
const SlidesPage = lazy(() => import('./pages/SlidesPage').then((m) => ({ default: m.SlidesPage })));
const UploadsPage = lazy(() => import('./pages/UploadsPage').then((m) => ({ default: m.UploadsPage })));
const SyncPage = lazy(() => import('./pages/SyncPage').then((m) => ({ default: m.SyncPage })));
const SettingsPage = lazy(() => import('./pages/SettingsPage').then((m) => ({ default: m.SettingsPage })));
const AnalyticsPage = lazy(() => import('./pages/AnalyticsPage').then((m) => ({ default: m.AnalyticsPage })));
const FunnelPage = lazy(() => import('./pages/FunnelPage').then((m) => ({ default: m.FunnelPage })));
const MessagesPage = lazy(() => import('./pages/MessagesPage').then((m) => ({ default: m.MessagesPage })));
const MarketingPage = lazy(() => import('./pages/MarketingPage').then((m) => ({ default: m.MarketingPage })));
const FinancialPage = lazy(() => import('./pages/FinancialPage').then((m) => ({ default: m.FinancialPage })));
const CommentsPage = lazy(() => import('./pages/CommentsPage').then((m) => ({ default: m.CommentsPage })));
const GraphifyPage = lazy(() => import('./pages/GraphifyPage').then((m) => ({ default: m.GraphifyPage })));
const ArchifyPage = lazy(() => import('./pages/ArchifyPage').then((m) => ({ default: m.ArchifyPage })));
const AccessGroupsPage = lazy(() => import('./pages/AccessGroupsPage').then((m) => ({ default: m.AccessGroupsPage })));
const SmsPage = lazy(() => import('./pages/SmsPage').then((m) => ({ default: m.SmsPage })));
const AppNotificationsPage = lazy(() => import('./pages/AppNotificationsPage').then((m) => ({ default: m.AppNotificationsPage })));
const CrmChatPage = lazy(() => import('./pages/CrmChatPage').then((m) => ({ default: m.CrmChatPage })));
const ChequePlanPage = lazy(() => import('./pages/ChequePlanPage').then((m) => ({ default: m.ChequePlanPage })));
const CreditApplicationsPage = lazy(() => import('./pages/CreditApplicationsPage').then((m) => ({ default: m.CreditApplicationsPage })));
const CatalogExportPage = lazy(() => import('./pages/CatalogExportPage').then((m) => ({ default: m.CatalogExportPage })));
const TargetSitesPage = lazy(() => import('./pages/TargetSitesPage').then((m) => ({ default: m.TargetSitesPage })));
const SuppliersPage = lazy(() => import('./pages/SuppliersPage').then((m) => ({ default: m.SuppliersPage })));
const WalletsPage = lazy(() => import('./pages/WalletsPage').then((m) => ({ default: m.WalletsPage })));
const ProductImportPage = lazy(() => import('./pages/ProductImportPage').then((m) => ({ default: m.ProductImportPage })));
const ProductContentImportPage = lazy(() => import('./pages/ProductContentImportPage').then((m) => ({ default: m.ProductContentImportPage })));
const LabPage = lazy(() => import('./lab/LabPage').then((m) => ({ default: m.LabPage })));
const FlashSalePage = lazy(() => import('./pages/FlashSalePage').then((m) => ({ default: m.FlashSalePage })));
const PriceListsAdminPage = lazy(() => import('./pages/PriceListsPage').then((m) => ({ default: m.PriceListsPage })));
const LoyaltyPage = lazy(() => import('./pages/LoyaltyPage').then((m) => ({ default: m.LoyaltyPage })));
const PointsCampaignPage = lazy(() => import('./pages/PointsCampaignPage').then((m) => ({ default: m.PointsCampaignPage })));
const LandingEditorPage = lazy(() => import('./pages/LandingEditorPage').then((m) => ({ default: m.LandingEditorPage })));

const NAV_MAIN = [
  {
    to: '/admin',
    label: 'داشبورد',
    end: true,
    icon: (
      <svg className="h-5 w-5 icon-svg" fill="none" viewBox="0 0 24 24" strokeWidth="1.8" stroke="currentColor">
        <path strokeLinecap="round" strokeLinejoin="round" d="M3.75 6A2.25 2.25 0 016 3.75h2.25A2.25 2.25 0 0110.5 6v2.25a2.25 2.25 0 01-2.25 2.25H6a2.25 2.25 0 01-2.25-2.25V6zM3.75 15.75A2.25 2.25 0 016 13.5h2.25a2.25 2.25 0 012.25 2.25V18a2.25 2.25 0 01-2.25 2.25H6A2.25 2.25 0 013.75 18v-2.25zM13.5 6a2.25 2.25 0 012.25-2.25H18A2.25 2.25 0 0120.25 6v2.25A2.25 2.25 0 0118 10.5h-2.25a2.25 2.25 0 01-2.25-2.25V6zM13.5 15.75a2.25 2.25 0 012.25-2.25H18a2.25 2.25 0 012.25 2.25V18A2.25 2.25 0 0118 20.25h-2.25A2.25 2.25 0 0113.5 18v-2.25z" />
      </svg>
    ),
    requiredPermission: '*',
  },
  {
    to: '/admin/orders',
    label: 'سفارش‌ها',
    badge: 'orders',
    icon: (
      <svg className="h-5 w-5 icon-svg" fill="none" viewBox="0 0 24 24" strokeWidth="1.8" stroke="currentColor">
        <path strokeLinecap="round" strokeLinejoin="round" d="M15.75 10.5V6a3.75 3.75 0 10-7.5 0v4.5m11.356-1.993l1.263 12c.07.665-.45 1.243-1.119 1.243H4.25a1.125 1.125 0 01-1.12-1.243l1.264-12A1.125 1.125 0 015.513 7.5h12.974c.576 0 1.059.435 1.119 1.007z" />
      </svg>
    ),
    requiredPermission: 'manage_orders',
  },
  {
    to: '/admin/settlements',
    label: 'رزرو و تسویهٔ تجمیعی',
    icon: (
      <svg className="h-5 w-5 icon-svg" fill="none" viewBox="0 0 24 24" strokeWidth="1.8" stroke="currentColor">
        <path strokeLinecap="round" strokeLinejoin="round" d="M12 6v6h4.5m4.5 0a9 9 0 11-18 0 9 9 0 0118 0z" />
      </svg>
    ),
    requiredPermission: 'manage_orders',
  },
  {
    to: '/admin/proformas',
    label: 'پیش‌فاکتورهای مشتریان',
    icon: (
      <svg className="h-5 w-5 icon-svg" fill="none" viewBox="0 0 24 24" strokeWidth="1.8" stroke="currentColor">
        <path strokeLinecap="round" strokeLinejoin="round" d="M19.5 14.25v-2.625a3.375 3.375 0 00-3.375-3.375h-1.5A1.125 1.125 0 0113.5 7.125v-1.5A3.375 3.375 0 0010.125 2.25H5.625A1.125 1.125 0 004.5 3.375v17.25a1.125 1.125 0 001.125 1.125h12.75a1.125 1.125 0 001.125-1.125V14.25z" />
        <path strokeLinecap="round" strokeLinejoin="round" d="M8.25 15h7.5m-7.5 3h4.5" />
      </svg>
    ),
    requiredPermission: 'manage_orders',
  },
  {
    to: '/admin/products',
    label: 'محصولات',
    icon: (
      <svg className="h-5 w-5 icon-svg" fill="none" viewBox="0 0 24 24" strokeWidth="1.8" stroke="currentColor">
        <path strokeLinecap="round" strokeLinejoin="round" d="M20.25 7.5l-.625 10.632a2.25 2.25 0 01-2.247 2.118H6.622a2.25 2.25 0 01-2.247-2.118L3.75 7.5M10 11.25h4M3.375 7.5h17.25c.621 0 1.125-.504 1.125-1.125v-1.5c0-.621-.504-1.125-1.125-1.125H3.375c-.621 0-1.125.504-1.125 1.125v1.5c0 .621.504 1.125 1.125 1.125z" />
      </svg>
    ),
    requiredPermission: 'manage_products',
  },
  {
    to: '/admin/product-import',
    label: 'ثبت و ویرایش کالا با اکسل',
    icon: (
      <svg className="h-5 w-5 icon-svg" fill="none" viewBox="0 0 24 24" strokeWidth="1.8" stroke="currentColor">
        <path strokeLinecap="round" strokeLinejoin="round" d="M3.375 19.5h17.25m-17.25 0a1.125 1.125 0 01-1.125-1.125V5.625c0-.621.504-1.125 1.125-1.125h17.25c.621 0 1.125.504 1.125 1.125v12.75c0 .621-.504 1.125-1.125 1.125m-17.25 0h7.5M12 15.75V9m0 0l-2.25 2.25M12 9l2.25 2.25" />
      </svg>
    ),
    requiredPermission: 'manage_products',
  },
  {
    to: '/admin/product-content-import',
    label: 'دریافت اطلاعات از دیجیکالا',
    icon: (
      <svg className="h-5 w-5 icon-svg" fill="none" viewBox="0 0 24 24" strokeWidth="1.8" stroke="currentColor">
        <path strokeLinecap="round" strokeLinejoin="round" d="M12 3v12m0 0l-4-4m4 4l4-4M4.5 19.5h15" />
      </svg>
    ),
    requiredPermission: 'manage_products',
  },
  {
    to: '/admin/bundles',
    label: 'باندل‌ها',
    icon: (
      <svg className="h-5 w-5 icon-svg" fill="none" viewBox="0 0 24 24" strokeWidth="1.8" stroke="currentColor">
        <path strokeLinecap="round" strokeLinejoin="round" d="M21 7.5l-2.25-1.313M21 7.5v2.25m0-2.25l-2.25 1.313M3 7.5l2.25-1.313M3 7.5l2.25 1.313M3 7.5v2.25m9 3l2.25-1.313M12 12.75l-2.25-1.313M12 12.75V15m0 6.75l2.25-1.313M12 21.75V19.5m0 2.25l-2.25-1.313m0-9.687L12 9.25l2.25 1.313M6.75 9.188L9 10.5m0 0v2.25m0-2.25l-2.25-1.313m10.5 1.313L15 10.5m0 0v2.25m0-2.25l2.25-1.313" />
      </svg>
    ),
    requiredPermission: 'manage_products',
  },
  {
    to: '/admin/users',
    label: 'مشتریان',
    badge: 'users',
    icon: (
      <svg className="h-5 w-5 icon-svg" fill="none" viewBox="0 0 24 24" strokeWidth="1.8" stroke="currentColor">
        <path strokeLinecap="round" strokeLinejoin="round" d="M15 19.128a9.38 9.38 0 002.625.372 9.337 9.337 0 004.121-.952 4.125 4.125 0 00-7.533-2.493M15 19.128v-.003c0-1.113-.285-2.16-.786-3.07M15 19.128v.106A12.318 12.318 0 018.624 21c-2.331 0-4.512-.645-6.374-1.766l-.001-.109a6.375 6.375 0 0111.964-3.07M12 6.375a3.375 3.375 0 11-6.75 0 3.375 3.375 0 016.75 0zm8.25 2.25a2.625 2.625 0 11-5.25 0 2.625 2.625 0 015.25 0z" />
      </svg>
    ),
    requiredPermission: 'manage_users',
  },
  {
    to: '/admin/credit',
    label: 'اعتبارسنجی و تضامین',
    icon: (
      <svg className="h-5 w-5 icon-svg" fill="none" viewBox="0 0 24 24" strokeWidth="1.8" stroke="currentColor">
        <path strokeLinecap="round" strokeLinejoin="round" d="M2.25 8.25h19.5M2.25 9h19.5m-16.5 5.25h6m-6 3h6m-6-6h.008v.008H3.75V12.75zm0 3h.008v.008H3.75V15.75zM3 3h18a2.25 2.25 0 012.25 2.25v13.5A2.25 2.25 0 0121 21H3a2.25 2.25 0 01-2.25-2.25V5.25A2.25 2.25 0 013 3z" />
      </svg>
    ),
    requiredPermission: 'manage_users',
  },
  {
    to: '/admin/cheque-plan',
    label: 'چک دیجیتال تماس پی',
    icon: (
      <svg className="h-5 w-5 icon-svg" fill="none" viewBox="0 0 24 24" strokeWidth="1.8" stroke="currentColor">
        <path strokeLinecap="round" strokeLinejoin="round" d="M2.25 6h19.5v12H2.25V6zm3.75 4.5h6m-6 3h3.75m4.5 1.5l1.5-1.5 1.5 1.5 1.5-1.5" />
      </svg>
    ),
    requiredPermission: 'manage_users',
  },
  {
    to: '/admin/credit-reports',
    label: 'اطلاعات اعتبارسنجی کاربران',
    icon: (
      <svg className="h-5 w-5 icon-svg" fill="none" viewBox="0 0 24 24" strokeWidth="1.8" stroke="currentColor">
        <path strokeLinecap="round" strokeLinejoin="round" d="M9 12.75l2.25 2.25L15 9.75m4.5-3.75v13.5A2.25 2.25 0 0117.25 21H6.75a2.25 2.25 0 01-2.25-2.25V5.25A2.25 2.25 0 016.75 3h7.5L19.5 8.25M14.25 3v5.25h5.25" />
      </svg>
    ),
    requiredPermission: 'manage_users',
  },
  {
    to: '/admin/document-recovery',
    label: 'مدارک مفقود و تکمیل پرونده',
    icon: (<svg className="h-5 w-5 icon-svg" fill="none" viewBox="0 0 24 24" strokeWidth="1.8" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" d="M19.5 14.25v-2.625a3.375 3.375 0 00-3.375-3.375h-1.5A1.125 1.125 0 0113.5 7.125v-1.5a3.375 3.375 0 00-3.375-3.375H8.25m0 12.75h7.5m-7.5 3H12M10.5 2.25H5.625c-.621 0-1.125.504-1.125 1.125v17.25c0 .621.504 1.125 1.125 1.125h12.75c.621 0 1.125-.504 1.125-1.125V11.25a9 9 0 00-9-9z" /></svg>),
    requiredPermission: 'manage_users',
  },
  {
    to: '/admin/funnel',
    label: 'قیف فروش',
    icon: (
      <svg className="h-5 w-5 icon-svg" fill="none" viewBox="0 0 24 24" strokeWidth="1.8" stroke="currentColor">
        <path strokeLinecap="round" strokeLinejoin="round" d="M3 4.5h18l-6.75 8.25v6l-4.5 1.5v-7.5L3 4.5z" />
      </svg>
    ),
    requiredPermission: 'manage_users',
  },
  {
    to: '/admin/analytics',
    label: 'تحلیل‌ها',
    icon: (
      <svg className="h-5 w-5 icon-svg" fill="none" viewBox="0 0 24 24" strokeWidth="1.8" stroke="currentColor">
        <path strokeLinecap="round" strokeLinejoin="round" d="M3 13.125C3 12.504 3.504 12 4.125 12h2.25c.621 0 1.125.504 1.125 1.125v6.75C7.5 20.496 6.996 21 6.375 21h-2.25A1.125 1.125 0 013 19.875v-6.75zM9.75 8.625c0-.621.504-1.125 1.125-1.125h2.25c.621 0 1.125.504 1.125 1.125v11.25c0 .621-.504 1.125-1.125 1.125h-2.25a1.125 1.125 0 01-1.125-1.125V8.625zM16.5 4.125c0-.621.504-1.125 1.125-1.125h2.25C20.496 3 21 3.504 21 4.125v15.75c0 .621-.504 1.125-1.125 1.125h-2.25a1.125 1.125 0 01-1.125-1.125V4.125z" />
      </svg>
    ),
    requiredPermission: '*',
  },
  {
    to: '/admin/categories',
    label: 'دسته‌بندی‌ها',
    icon: (
      <svg className="h-5 w-5 icon-svg" fill="none" viewBox="0 0 24 24" strokeWidth="1.8" stroke="currentColor">
        <path strokeLinecap="round" strokeLinejoin="round" d="M9.568 3H5.25A2.25 2.25 0 003 5.25v4.318c0 .597.237 1.17.659 1.591l9.581 9.581c.699.699 1.78.872 2.607.33a18.095 18.095 0 005.223-5.223c.542-.827.369-1.908-.33-2.607L11.16 3.66A2.25 2.25 0 009.568 3z" />
        <path strokeLinecap="round" strokeLinejoin="round" d="M6 6h.008v.008H6V6z" />
      </svg>
    ),
    requiredPermission: 'manage_content',
  },
  {
    to: '/admin/brands',
    label: 'برندها',
    icon: (
      <svg className="h-5 w-5 icon-svg" fill="none" viewBox="0 0 24 24" strokeWidth="1.8" stroke="currentColor">
        <path strokeLinecap="round" strokeLinejoin="round" d="M3.75 4.5h10.5a2.25 2.25 0 012.25 2.25v10.5a2.25 2.25 0 01-2.25 2.25H3.75a2.25 2.25 0 01-2.25-2.25V6.75A2.25 2.25 0 013.75 4.5z" />
        <path strokeLinecap="round" strokeLinejoin="round" d="M16.5 8.25h1.75a4.25 4.25 0 010 8.5H16.5M6 9h6M6 12h4.5M6 15h3" />
      </svg>
    ),
    requiredPermission: 'manage_content',
  },
  {
    to: '/admin/attributes',
    label: 'ویژگی‌ها',
    icon: (
      <svg className="h-5 w-5 icon-svg" fill="none" viewBox="0 0 24 24" strokeWidth="1.8" stroke="currentColor">
        <path strokeLinecap="round" strokeLinejoin="round" d="M6 6h.008v.008H6V6z" />
        <path strokeLinecap="round" strokeLinejoin="round" d="M3.75 4.5h16.5A2.25 2.25 0 0122.5 6.75v10.5a2.25 2.25 0 01-2.25 2.25H3.75A2.25 2.25 0 011.5 17.25V6.75A2.25 2.25 0 013.75 4.5z" />
      </svg>
    ),
    requiredPermission: 'manage_products',
  },
  {
    to: '/admin/warehouses',
    label: 'انبارها',
    icon: (
      <svg className="h-5 w-5 icon-svg" fill="none" viewBox="0 0 24 24" strokeWidth="1.8" stroke="currentColor">
        <path strokeLinecap="round" strokeLinejoin="round" d="M3 8.25V18a2.25 2.25 0 002.25 2.25h13.5A2.25 2.25 0 0021 18V8.25m-18 0V6a2.25 2.25 0 012.25-2.25h13.5A2.25 2.25 0 0121 6v2.25m-18 0h18M5.25 6h.008v.008H5.25V6zM7.5 6h.008v.008H7.5V6zm2.25 0h.008v.008H9.75V6z" />
      </svg>
    ),
    requiredPermission: 'manage_products',
  },
  {
    to: '/admin/target-sites',
    label: 'سایت‌های رهگیری',
    icon: (
      <svg className="h-5 w-5 icon-svg" fill="none" viewBox="0 0 24 24" strokeWidth="1.8" stroke="currentColor">
        <path strokeLinecap="round" strokeLinejoin="round" d="M12 21a9 9 0 100-18 9 9 0 000 18z" />
        <path strokeLinecap="round" strokeLinejoin="round" d="M12 8v8m-4-4h8" />
      </svg>
    ),
    requiredPermission: 'manage_products',
  },
  {
    to: '/admin/suppliers',
    label: 'تامین‌کنندگان',
    icon: (
      <svg className="h-5 w-5 icon-svg" fill="none" viewBox="0 0 24 24" strokeWidth="1.8" stroke="currentColor">
        <path strokeLinecap="round" strokeLinejoin="round" d="M8.25 18.75a1.5 1.5 0 01-3 0m3 0a1.5 1.5 0 00-3 0m3 0h6m-9 0H3.375a1.125 1.125 0 01-1.125-1.125V14.25m17.25 4.5a1.5 1.5 0 01-3 0m3 0a1.5 1.5 0 00-3 0m3 0h1.125c.621 0 1.129-.504 1.09-1.124a17.902 17.902 0 00-3.213-9.193 2.056 2.056 0 00-1.58-.86H14.25M16.5 18.75h-2.25m0-11.177v-.958c0-.568-.422-1.048-.987-1.106a48.554 48.554 0 00-10.026 0 1.106 1.106 0 00-.987 1.106v7.635m12-6.677v6.677m0 4.5v-4.5m0 0h-12" />
      </svg>
    ),
    requiredPermission: 'manage_products',
  },
  {
    to: '/admin/financial',
    label: 'امور مالی',
    icon: (
      <svg className="h-5 w-5 icon-svg" fill="none" viewBox="0 0 24 24" strokeWidth="1.8" stroke="currentColor">
        <path strokeLinecap="round" strokeLinejoin="round" d="M12 6v12m-3-2.818l.879.659c1.171.879 3.07.879 4.242 0 1.172-.879 1.172-2.303 0-3.182C13.536 12.219 12.768 12 12 12c-.725 0-1.45-.22-2.003-.659-1.106-.879-1.106-2.303 0-3.182s2.9-.879 4.006 0l.415.33M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
      </svg>
    ),
    requiredPermission: 'manage_settings',
  },
  {
    to: '/admin/wallets',
    label: 'کیف پول‌ها',
    icon: (<svg className="h-5 w-5 icon-svg" fill="none" viewBox="0 0 24 24" strokeWidth="1.8" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" d="M3.75 6.75A2.25 2.25 0 016 4.5h12a2.25 2.25 0 012.25 2.25v10.5A2.25 2.25 0 0118 19.5H6a2.25 2.25 0 01-2.25-2.25V6.75zm12 4.5h4.5v3h-4.5a1.5 1.5 0 010-3z" /></svg>),
    requiredPermission: 'manage_orders',
  },
  {
    to: '/admin/sepidar',
    label: 'فروش حضوری (سپیدار)',
    icon: (
      <svg className="h-5 w-5 icon-svg" fill="none" viewBox="0 0 24 24" strokeWidth="1.8" stroke="currentColor">
        <path strokeLinecap="round" strokeLinejoin="round" d="M13.5 21v-7.5a.75.75 0 01.75-.75h3a.75.75 0 01.75.75V21m-4.5 0H2.36m11.14 0H18m0 0h3.64m-1.39 0V9.349m-16.5 11.65V9.35m0 0a3.001 3.001 0 003.75-.615A2.993 2.993 0 009.75 9.75c.896 0 1.7-.393 2.25-1.016a2.993 2.993 0 002.25 1.016c.896 0 1.7-.393 2.25-1.016a3.001 3.001 0 003.75.614m-16.5 0a3.004 3.004 0 01-.621-4.72L4.318 3.44A1.5 1.5 0 015.378 3h13.243a1.5 1.5 0 011.06.44l1.19 1.189a3 3 0 01-.621 4.72m-13.5 8.65h3.75a.75.75 0 00.75-.75V13.5a.75.75 0 00-.75-.75H6.75a.75.75 0 00-.75.75v3.75c0 .415.336.75.75.75z" />
      </svg>
    ),
    requiredPermission: 'manage_orders',
  },
  {
    to: '/admin/comments',
    label: 'نظرات',
    icon: (
      <svg className="h-5 w-5 icon-svg" fill="none" viewBox="0 0 24 24" strokeWidth="1.8" stroke="currentColor">
        <path strokeLinecap="round" strokeLinejoin="round" d="M7.5 8.25h9m-9 3H12m-9.75 1.51c0 1.6 1.123 2.994 2.707 3.227 1.129.166 2.27.293 3.423.379.35.026.67.21.865.501L12 21l2.755-4.133a1.14 1.14 0 01.865-.501 48.172 48.172 0 003.423-.379c1.584-.233 2.707-1.626 2.707-3.228V6.741c0-1.602-1.123-2.995-2.707-3.228A48.394 48.394 0 0012 3c-2.392 0-4.744.175-7.043.513C3.373 3.746 2.25 5.14 2.25 6.741v6.018z" />
      </svg>
    ),
    requiredPermission: 'manage_settings',
  },
  {
    to: '/admin/chat',
    label: 'چت مشتریان',
    icon: (
      <svg className="h-5 w-5 icon-svg" fill="none" viewBox="0 0 24 24" strokeWidth="1.8" stroke="currentColor">
        <path strokeLinecap="round" strokeLinejoin="round" d="M8.625 12a.375.375 0 11-.75 0 .375.375 0 01.75 0zm0 0H8.25m4.125 0a.375.375 0 11-.75 0 .375.375 0 01.75 0zm0 0H12m4.125 0a.375.375 0 11-.75 0 .375.375 0 01.75 0zm0 0h-.375M21 12c0 4.556-4.03 8.25-9 8.25a9.764 9.764 0 01-2.555-.337A5.972 5.972 0 015.41 20.97a5.969 5.969 0 01-.474-.065 4.48 4.48 0 00.978-2.025c.09-.457-.133-.901-.467-1.226C3.93 16.178 3 14.189 3 12c0-4.556 4.03-8.25 9-8.25s9 3.694 9 8.25z" />
      </svg>
    ),
    requiredPermission: 'manage_orders',
  },
  {
    to: '/admin/slides',
    label: 'بنرها (اسلایدر)',
    icon: (
      <svg className="h-5 w-5 icon-svg" fill="none" viewBox="0 0 24 24" strokeWidth="1.8" stroke="currentColor">
        <path strokeLinecap="round" strokeLinejoin="round" d="M2.25 15.75l5.159-5.159a2.25 2.25 0 013.182 0l5.159 5.159m-1.5-1.5l1.409-1.409a2.25 2.25 0 013.182 0l2.909 2.909m-18 3.75h16.5a1.5 1.5 0 001.5-1.5V6a1.5 1.5 0 00-1.5-1.5H3.75A1.5 1.5 0 002.25 6v12a1.5 1.5 0 001.5 1.5zm10.5-11.25h.008v.008h-.008V8.25zm.375 0a.375.375 0 11-.75 0 .375.375 0 01.75 0z" />
      </svg>
    ),
    requiredPermission: 'manage_content',
  },
] as const;

const NAV_TOOLS = [
  {
    to: '/admin/catalog-export',
    label: 'کاتالوگ PDF و تصویر',
    icon: (
      <svg className="h-5 w-5 icon-svg" fill="none" viewBox="0 0 24 24" strokeWidth="1.8" stroke="currentColor">
        <path strokeLinecap="round" strokeLinejoin="round" d="M19.5 14.25v-2.625a3.375 3.375 0 00-3.375-3.375h-1.5A1.125 1.125 0 0113.5 7.125v-1.5a3.375 3.375 0 00-3.375-3.375H8.25m.75 12l3 3m0 0l3-3m-3 3v-6m-1.5-9H5.625c-.621 0-1.125.504-1.125 1.125v17.25c0 .621.504 1.125 1.125 1.125h12.75c.621 0 1.125-.504 1.125-1.125V11.25a9 9 0 00-9-9z" />
      </svg>
    ),
    requiredPermission: 'manage_products',
  },
  {
    to: '/admin/messages',
    label: 'پیام‌ها',
    icon: (
      <svg className="h-5 w-5 icon-svg" fill="none" viewBox="0 0 24 24" strokeWidth="1.8" stroke="currentColor">
        <path strokeLinecap="round" strokeLinejoin="round" d="M21.75 6.75v10.5a2.25 2.25 0 01-2.25 2.25h-15a2.25 2.25 0 01-2.25-2.25V6.75m19.5 0A2.25 2.25 0 0019.5 4.5h-15a2.25 2.25 0 00-2.25 2.25m19.5 0v.243a2.25 2.25 0 01-1.07 1.916l-7.5 4.615a2.25 2.25 0 01-2.36 0L3.32 8.91a2.25 2.25 0 01-1.07-1.916V6.75" />
      </svg>
    ),
    requiredPermission: 'manage_settings',
  },
  {
    to: '/admin/sms',
    label: 'پیامک به مشتریان',
    icon: (
      <svg className="h-5 w-5 icon-svg" fill="none" viewBox="0 0 24 24" strokeWidth="1.8" stroke="currentColor">
        <path strokeLinecap="round" strokeLinejoin="round" d="M20.25 8.511c.884.284 1.5 1.128 1.5 2.097v4.286c0 1.136-.847 2.1-1.98 2.193-.34.027-.68.052-1.02.072v3.091l-3-3c-1.354 0-2.694-.055-4.02-.163a2.115 2.115 0 01-.825-.242m9.345-8.334a2.126 2.126 0 00-.476-.095 48.64 48.64 0 00-8.048 0c-1.131.094-1.976 1.057-1.976 2.192v4.286c0 .837.46 1.58 1.155 1.951m9.345-8.334V6.637c0-1.621-1.152-3.026-2.76-3.235A48.455 48.455 0 0011.25 3c-2.115 0-4.198.137-6.24.402-1.608.209-2.76 1.614-2.76 3.235v6.226c0 1.621 1.152 3.026 2.76 3.235.577.075 1.157.14 1.74.194V21l4.155-4.155" />
      </svg>
    ),
    requiredPermission: 'manage_settings',
  },
  { to: '/admin/app-notifications', label: 'اعلان‌های اپ', requiredPermission: 'manage_app_notifications',
    icon: <svg className="h-5 w-5 icon-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><path strokeLinecap="round" strokeLinejoin="round" d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9M10 21h4" /></svg> },
  {
    to: '/admin/marketing',
    label: 'بازاریابی',
    icon: (
      <svg className="h-5 w-5 icon-svg" fill="none" viewBox="0 0 24 24" strokeWidth="1.8" stroke="currentColor">
        <path strokeLinecap="round" strokeLinejoin="round" d="M9.568 3H5.25A2.25 2.25 0 003 5.25v4.318c0 .597.237 1.17.659 1.591l9.581 9.581c.699.699 1.78.872 2.607.33a18.095 18.095 0 005.223-5.223c.542-.827.369-1.908-.33-2.607L11.16 3.66A2.25 2.25 0 009.568 3z" />
        <path strokeLinecap="round" strokeLinejoin="round" d="M6 6h.008v.008H6V6z" />
      </svg>
    ),
    requiredPermission: '*',
  },
  {
    to: '/admin/flash-sale',
    label: 'فروش ویژهٔ زمان‌دار',
    icon: (
      <svg className="h-5 w-5 icon-svg" fill="none" viewBox="0 0 24 24" strokeWidth="1.8" stroke="currentColor">
        <path strokeLinecap="round" strokeLinejoin="round" d="M3.75 13.5l10.5-11.25L12 10.5h8.25L9.75 21.75 12 13.5H3.75z" />
      </svg>
    ),
    requiredPermission: 'manage_products',
  },
  {
    to: '/admin/price-lists',
    label: 'لیست‌های قیمت',
    icon: (
      <svg className="h-5 w-5 icon-svg" fill="none" viewBox="0 0 24 24" strokeWidth="1.8" stroke="currentColor">
        <path strokeLinecap="round" strokeLinejoin="round" d="M8.25 6.75h12M8.25 12h12m-12 5.25h12M3.75 6.75h.007v.008H3.75V6.75zm.375 0a.375.375 0 11-.75 0 .375.375 0 01.75 0zM3.75 12h.007v.008H3.75V12zm.375 0a.375.375 0 11-.75 0 .375.375 0 01.75 0zm-.375 5.25h.007v.008H3.75v-.008zm.375 0a.375.375 0 11-.75 0 .375.375 0 01.75 0z" />
      </svg>
    ),
    requiredPermission: 'manage_products',
  },
  {
    to: '/admin/loyalty',
    label: 'باشگاه مشتریان',
    icon: (
      <svg className="h-5 w-5 icon-svg" fill="none" viewBox="0 0 24 24" strokeWidth="1.8" stroke="currentColor">
        <path strokeLinecap="round" strokeLinejoin="round" d="M6 3.75h12l3.75 5.25L12 20.25 2.25 9 6 3.75zM2.25 9h19.5M9 9l3 11.25L15 9l-3-5.25L9 9z" />
      </svg>
    ),
    requiredPermission: 'manage_settings',
  },
  {
    to: '/admin/points-campaign',
    label: 'کمپین امتیاز و قرعه‌کشی',
    icon: (
      <svg className="h-5 w-5 icon-svg" fill="none" viewBox="0 0 24 24" strokeWidth="1.8" stroke="currentColor">
        <path strokeLinecap="round" strokeLinejoin="round" d="M16.5 18.75h-9m9 0a3 3 0 013 3h-15a3 3 0 013-3m9 0v-3.375c0-.621-.503-1.125-1.125-1.125h-.871M7.5 18.75v-3.375c0-.621.504-1.125 1.125-1.125h.872m5.007 0H9.497m5.007 0a7.454 7.454 0 01-.982-3.172M9.497 14.25a7.454 7.454 0 00.981-3.172M5.25 4.236c-.982.143-1.954.317-2.916.52A6.003 6.003 0 007.73 9.728M5.25 4.236V4.5c0 2.108.966 3.99 2.48 5.228M5.25 4.236V2.721C7.456 2.41 9.71 2.25 12 2.25c2.291 0 4.545.16 6.75.47v1.516M7.73 9.728a6.726 6.726 0 002.748 1.35m8.272-6.842V4.5c0 2.108-.966 3.99-2.48 5.228m2.48-5.492a46.32 46.32 0 012.916.52 6.003 6.003 0 01-5.395 4.972m0 0a6.726 6.726 0 01-2.749 1.35m0 0a6.772 6.772 0 01-3.044 0" />
      </svg>
    ),
    requiredPermission: 'manage_settings',
  },
  {
    to: '/admin/landing',
    label: 'صفحهٔ اصلی (لندینگ)',
    icon: (
      <svg className="h-5 w-5 icon-svg" fill="none" viewBox="0 0 24 24" strokeWidth="1.8" stroke="currentColor">
        <path strokeLinecap="round" strokeLinejoin="round" d="M2.25 12l8.954-8.955a1.126 1.126 0 011.591 0L21.75 12M4.5 9.75v10.125c0 .621.504 1.125 1.125 1.125H9.75v-4.875c0-.621.504-1.125 1.125-1.125h2.25c.621 0 1.125.504 1.125 1.125V21h4.125c.621 0 1.125-.504 1.125-1.125V9.75M8.25 21h8.25" />
      </svg>
    ),
    requiredPermission: 'manage_content',
  },
  {
    to: '/admin/uploads',
    label: 'فایل‌ها و رسانه',
    icon: (
      <svg className="h-5 w-5 icon-svg" fill="none" viewBox="0 0 24 24" strokeWidth="1.8" stroke="currentColor">
        <path strokeLinecap="round" strokeLinejoin="round" d="M2.25 15.75l5.159-5.159a2.25 2.25 0 013.182 0l5.159 5.159m-1.5-1.5l1.409-1.409a2.25 2.25 0 013.182 0l2.909 2.909m-18 3.75h16.5a1.5 1.5 0 001.5-1.5V6a1.5 1.5 0 00-1.5-1.5H3.75A1.5 1.5 0 002.25 6v12a1.5 1.5 0 001.5 1.5zm10.5-11.25h.008v.008h-.008V8.25z" />
      </svg>
    ),
    requiredPermission: 'manage_content',
  },
  {
    to: '/admin/sync',
    label: 'انتشار محصولات (اکسل/شیت)',
    icon: (
      <svg className="h-5 w-5 icon-svg" fill="none" viewBox="0 0 24 24" strokeWidth="1.8" stroke="currentColor">
        <path strokeLinecap="round" strokeLinejoin="round" d="M16.023 9.348h4.992v-.001M2.985 19.644v-4.992m0 0h4.992m-4.993 0l3.181 3.183a8.25 8.25 0 0013.803-3.7M4.031 9.865a8.25 8.25 0 0113.803-3.7l3.181 3.182m0-4.991v4.9" />
      </svg>
    ),
    requiredPermission: 'manage_settings',
  },
  {
    to: '/admin/settings',
    label: 'تنظیمات',
    icon: (
      <svg className="h-5 w-5 icon-svg" fill="none" viewBox="0 0 24 24" strokeWidth="1.8" stroke="currentColor">
        <path strokeLinecap="round" strokeLinejoin="round" d="M9.594 3.94c.09-.542.56-.94 1.11-.94h2.593c.55 0 1.02.398 1.11.94l.213 1.281c.063.374.313.686.645.87.074.04.147.083.22.127.324.196.72.257 1.075.124l1.217-.456a1.125 1.125 0 011.37.49l1.296 2.247a1.125 1.125 0 01-.26 1.431l-1.003.827c-.293.24-.438.613-.431.992a6.759 6.759 0 010 .255c-.007.378.138.75.43.99l1.005.828c.424.35.534.954.26 1.43l-1.298 2.247a1.125 1.125 0 01-1.369.491l-1.217-.456c-.355-.133-.75-.072-1.076.124a6.57 6.57 0 01-.22.128c-.331.183-.581.495-.644.869l-.213 1.28c-.09.543-.56.941-1.11.941h-2.594c-.55 0-1.02-.398-1.11-.94l-.213-1.281c-.062-.374-.312-.686-.644-.87a6.52 6.52 0 01-.22-.127c-.325-.196-.72-.257-1.076-.124l-1.217.456a1.125 1.125 0 01-1.369-.49l-1.297-2.247a1.125 1.125 0 01.26-1.431l1.004-.827c.292-.24.437-.613.43-.992a6.932 6.932 0 010-.255c.007-.378-.138-.75-.43-.99l-1.004-.828a1.125 1.125 0 01-.26-1.43l1.297-2.247a1.125 1.125 0 011.37-.491l1.216.456c.356.133.751.072 1.076-.124.072-.044.146-.087.22-.128.332-.183.582-.495.644-.869l.214-1.281z" />
        <path strokeLinecap="round" strokeLinejoin="round" d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
      </svg>
    ),
    requiredPermission: 'manage_settings',
  },
  {
    to: '/admin/access-groups',
    label: 'گروه‌های دسترسی',
    icon: (
      <svg className="h-5 w-5 icon-svg" fill="none" viewBox="0 0 24 24" strokeWidth="1.8" stroke="currentColor">
        <path strokeLinecap="round" strokeLinejoin="round" d="M16.5 10.5V6.75a4.5 4.5 0 10-9 0v3.75m-.75 11.25h10.5a2.25 2.25 0 002.25-2.25v-6.75a2.25 2.25 0 00-2.25-2.25H6.75a2.25 2.25 0 00-2.25 2.25v6.75a2.25 2.25 0 002.25 2.25z" />
      </svg>
    ),
    requiredPermission: '*', // Only superadmin should be able to create access groups probably
  },
  {
    to: '/admin/lab',
    label: 'آزمایشگاه',
    icon: (
      <svg className="h-5 w-5 icon-svg" fill="none" viewBox="0 0 24 24" strokeWidth="1.8" stroke="currentColor">
        <path strokeLinecap="round" strokeLinejoin="round" d="M9.75 3.104v5.714a2.25 2.25 0 01-.659 1.591L5 14.5M9.75 3.104c-.251.023-.501.05-.75.082m.75-.082a24.301 24.301 0 014.5 0m0 0v5.714c0 .597.237 1.17.659 1.591L19.8 15.3M14.25 3.104c.251.023.501.05.75.082M19.8 15.3l-1.57.393A9.065 9.065 0 0112 15a9.065 9.065 0 00-6.23-.693L5 14.5m14.8.8l1.402 1.402c1.232 1.232.65 3.318-1.067 3.611A48.309 48.309 0 0112 21c-2.773 0-5.491-.235-8.135-.687-1.718-.293-2.3-2.379-1.067-3.61L5 14.5" />
      </svg>
    ),
    requiredPermission: '*',
  },
  {
    to: '/admin/graphify',
    label: 'Graphify',
    icon: (
      <svg className="h-5 w-5 icon-svg" fill="none" viewBox="0 0 24 24" strokeWidth="1.8" stroke="currentColor">
        <path strokeLinecap="round" strokeLinejoin="round" d="M21 7.5l-9-5.25L3 7.5m18 0l-9 5.25m9-5.25v9l-9 5.25M3 7.5l9 5.25M3 7.5v9l9 5.25m0-9v9" />
      </svg>
    ),
    requiredPermission: '*',
  },
  {
    to: '/admin/archify',
    label: 'Archify',
    icon: (
      <svg className="h-5 w-5 icon-svg" fill="none" viewBox="0 0 24 24" strokeWidth="1.8" stroke="currentColor">
        <path strokeLinecap="round" strokeLinejoin="round" d="M2.25 21h19.5m-18-18v18m10.5-18v18m6-13.5V21M6.75 6.75h.75m-.75 3h.75m-.75 3h.75m3-6h.75m-.75 3h.75m-.75 3h.75M6.75 21v-3.375c0-.621.504-1.125 1.125-1.125h2.25c.621 0 1.125.504 1.125 1.125V21M3 3h12m-.75 4.5H21m-3.75 3.75h.008v.008h-.008v-.008zm0 3h.008v.008h-.008v-.008zm0 3h.008v.008h-.008v-.008z" />
      </svg>
    ),
    requiredPermission: '*',
  },
] as const;

const NAV_ITEMS = [...NAV_MAIN, ...NAV_TOOLS].filter(
  (item, index, items) => items.findIndex((candidate) => candidate.to === item.to) === index,
);

const NAV_GROUPS = [
  {
    id: 'sales',
    label: 'فروش و مالی',
    description: 'سفارش، پیش‌فاکتور و تراکنش‌ها',
    paths: ['/admin/orders', '/admin/settlements', '/admin/proformas', '/admin/financial', '/admin/wallets', '/admin/sepidar'],
    iconPath: 'M3.75 7.5h16.5l-1.5 12H5.25l-1.5-12zm4.5 0V6a3.75 3.75 0 117.5 0v1.5',
  },
  {
    id: 'customers',
    label: 'مشتریان و اعتبار',
    description: 'همکاران، اعتبارسنجی و مدارک',
    paths: ['/admin/users', '/admin/loyalty', '/admin/credit', '/admin/cheque-plan', '/admin/credit-reports', '/admin/document-recovery'],
    iconPath: 'M15 19.128A9.38 9.38 0 0017.625 19.5a9.337 9.337 0 004.121-.952 4.125 4.125 0 00-7.533-2.493M12 6.375a3.375 3.375 0 11-6.75 0 3.375 3.375 0 016.75 0z',
  },
  {
    id: 'catalog',
    label: 'کالا و کاتالوگ',
    description: 'محصول، دسته‌بندی، انبار و انتشار',
    paths: ['/admin/products', '/admin/bundles', '/admin/categories', '/admin/brands', '/admin/attributes', '/admin/warehouses', '/admin/sync', '/admin/product-import', '/admin/product-content-import', '/admin/catalog-export', '/admin/price-lists', '/admin/target-sites', '/admin/suppliers'],
    iconPath: 'M20.25 7.5l-.625 10.632a2.25 2.25 0 01-2.247 2.118H6.622a2.25 2.25 0 01-2.247-2.118L3.75 7.5m-.375 0h17.25M9 11.25h6m-6 3h6',
  },
  {
    id: 'messaging',
    label: 'ارتباط با مشتری',
    description: 'چت، نظرات، پیام و پیامک',
    paths: ['/admin/chat', '/admin/comments', '/admin/messages', '/admin/sms', '/admin/app-notifications'],
    iconPath: 'M8.625 12a.375.375 0 11-.75 0 .375.375 0 01.75 0zm4.125 0a.375.375 0 11-.75 0 .375.375 0 01.75 0zm4.125 0a.375.375 0 11-.75 0 .375.375 0 01.75 0zM21 12c0 4.556-4.03 8.25-9 8.25a9.764 9.764 0 01-2.555-.337A5.972 5.972 0 015.41 20.97a5.969 5.969 0 01-.474-.065 4.48 4.48 0 00.978-2.025c.09-.457-.133-.901-.467-1.226C3.93 16.178 3 14.189 3 12c0-4.556 4.03-8.25 9-8.25s9 3.694 9 8.25z',
  },
  {
    id: 'content',
    label: 'محتوا و بازاریابی',
    description: 'صفحهٔ اصلی، بنر، رسانه و کمپین',
    paths: ['/admin/landing', '/admin/flash-sale', '/admin/points-campaign', '/admin/slides', '/admin/uploads', '/admin/marketing'],
    iconPath: 'M3.75 4.5h16.5A2.25 2.25 0 0122.5 6.75v10.5a2.25 2.25 0 01-2.25 2.25H3.75a2.25 2.25 0 01-2.25-2.25V6.75A2.25 2.25 0 013.75 4.5zm0 11.25l4.5-4.5 3 3 2.25-2.25 6.75 6.75',
  },
  {
    id: 'insights',
    label: 'گزارش‌ها',
    description: 'قیف فروش، تحلیل، Graphify و Archify',
    paths: ['/admin/funnel', '/admin/analytics', '/admin/graphify', '/admin/archify'],
    iconPath: 'M3 20.25h18M5.25 17.25V12h3v5.25m3 0V6.75h3v10.5m3 0V3.75h3v13.5',
  },
  {
    id: 'system',
    label: 'تنظیمات و دسترسی',
    description: 'پیکربندی، CRM، نقش‌ها و آزمایشگاه',
    paths: ['/admin/settings', '/admin/access-groups', '/admin/lab'],
    iconPath: 'M12 3v3m0 12v3m9-9h-3M6 12H3m15.364-6.364l-2.122 2.122M7.758 16.242l-2.122 2.122m12.728 0l-2.122-2.122M7.758 7.758L5.636 5.636M15.75 12A3.75 3.75 0 1112 8.25 3.75 3.75 0 0115.75 12z',
  },
] as const;

function pathMatches(pathname: string, path: string): boolean {
  return pathname === path || pathname.startsWith(`${path}/`);
}

function activeNavGroup(pathname: string): string | null {
  return NAV_GROUPS.find((group) => group.paths.some((path) => pathMatches(pathname, path)))?.id ?? null;
}

export default function AdminApp() {
  const { user, ready, isAdmin, isOperator, hasPermission, logout } = useAuth();
  const location = useLocation();
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);
  const [openNavGroup, setOpenNavGroup] = useState<string | null>(() => activeNavGroup(location.pathname));
  const [notifOpen, setNotifOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [currentTime, setCurrentTime] = useState({ date: '', time: '' });
  const appearance = useAdminAppearance();
  const theme = useResolvedTheme(appearance.theme);
  useApplyAppearance(appearance, theme);
  useGlassLens(appearance.skin === 'glass' && appearance.bend, Math.max(FROST_BLUR_PX[appearance.frost - 1]!, 2));
  const [appearanceOpen, setAppearanceOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);

  // Ctrl+K / ⌘K opens the section search from anywhere in the panel.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setPaletteOpen(true);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const savedBackground = useAdminBackground();
  const [backgroundPreview, setBackgroundPreview] = useState<AdminBackground | null>(null);
  const [backgroundPickerOpen, setBackgroundPickerOpen] = useState(false);


  // The reference stylesheet contains a complete utility/reset layer. Mark the
  // document while this lazy route is mounted so those rules never leak into
  // the storefront after client-side navigation.
  useEffect(() => {
    document.body.classList.add('admin-page-active');
    return () => document.body.classList.remove('admin-page-active');
  }, []);

  // Live Clock & Date formatting
  useEffect(() => {
    const updateTime = () => {
      const now = new Date();
      const dateStr = new Intl.DateTimeFormat('fa-IR', {
        year: 'numeric',
        month: 'long',
        day: 'numeric',
        weekday: 'long',
      }).format(now);

      const timeStr = new Intl.DateTimeFormat('fa-IR', {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      }).format(now);

      setCurrentTime({ date: dateStr, time: timeStr });
    };

    updateTime();
    const timer = setInterval(updateTime, 1000);
    return () => clearInterval(timer);
  }, []);

  // Auto-close dropdowns when route changes
  useEffect(() => {
    setNotifOpen(false);
    setProfileOpen(false);
    setMobileSidebarOpen(false);
    const activeGroup = activeNavGroup(location.pathname);
    if (activeGroup) setOpenNavGroup(activeGroup);
  }, [location.pathname]);

  const counters = useQuery({
    queryKey: ['admin', 'counters'],
    queryFn: async () => {
      const [orders, users] = await Promise.all([
        api.get<{ counts: Record<string, number> }>('/admin/orders/status-counts'),
        api.get<{ total: number }>('/admin/users', { status: 'pending', perPage: 1 }),
      ]);
      return { newOrders: orders.counts.new ?? 0, pendingUsers: users.total };
    },
    enabled: isAdmin,
    refetchInterval: 30_000,
  });

  if (!ready) {
    return (
      <div className="admin-body-shell admin-entry-screen">
        {/* Smokey WebGL Background */}
        <SmokeyBackground className="fixed inset-0 z-0" bgColor={theme === 'light' ? '#ffffff' : '#000000'} color={theme === 'light' ? '#000000' : '#030b14'} />

        <div className="admin-entry-card admin-entry-card--loading" role="status" aria-live="polite">
          {/* Shimmer top line */}
          <div className="shimmer-line animate-shimmer admin-entry-shimmer" />

          <div className="admin-entry-loader" aria-hidden="true">
            <svg fill="none" viewBox="0 0 24 24">
              <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
              <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
            </svg>
          </div>

          <h2>در حال راه‌اندازی پنل مدیریت</h2>
          <p>لطفاً چند لحظه منتظر بمانید…</p>
        </div>
      </div>
    );
  }

  if (!user || (!isAdmin && !isOperator)) {
    return (
      <div className="admin-body-shell admin-entry-screen">
        {/* Smokey WebGL Background */}
        <SmokeyBackground className="fixed inset-0 z-0" bgColor={theme === 'light' ? '#ffffff' : '#000000'} color={theme === 'light' ? '#000000' : '#030b14'} />

        <div className="admin-entry-card admin-entry-card--auth">
          {/* Shimmer top line */}
          <div className="shimmer-line animate-shimmer admin-entry-shimmer" />

          {/* Shield Icon — properly sized */}
          <div className="admin-entry-icon admin-entry-icon--danger" aria-hidden="true">
            <svg fill="none" viewBox="0 0 24 24" strokeWidth="1.8" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" d="M16.5 10.5V6.75a4.5 4.5 0 10-9 0v3.75m-.75 11.25h10.5a2.25 2.25 0 002.25-2.25v-6.75a2.25 2.25 0 00-2.25-2.25H6.75a2.25 2.25 0 00-2.25 2.25v6.75a2.25 2.25 0 002.25 2.25z" />
            </svg>
          </div>

          <h2>دسترسی مدیریت لازم است</h2>
          <p>
            {user
              ? 'حساب کاربری شما دسترسی به پنل مدیریت ندارد.'
              : 'برای ورود به پنل مدیریت، ابتدا از فروشگاه وارد حساب کاربری خود شوید.'}
          </p>
          {!user && <AdminPasswordLogin />}
          <Link
            to="/"
            className="huma-btn-primary admin-entry-action"
          >
            <svg className="admin-entry-action-icon" fill="none" viewBox="0 0 24 24" strokeWidth="2" stroke="currentColor" aria-hidden="true">
              <path strokeLinecap="round" strokeLinejoin="round" d="M13.5 6H5.25A2.25 2.25 0 003 8.25v10.5A2.25 2.25 0 005.25 21h10.5A2.25 2.25 0 0018 18.75V10.5m-10.5 6L21 3m0 0h-5.25M21 3v5.25" />
            </svg>
            بازگشت به فروشگاه
          </Link>
        </div>
      </div>
    );
  }

  const badgeValue = (key?: string): number => {
    if (key === 'orders') return counters.data?.newOrders ?? 0;
    if (key === 'users') return counters.data?.pendingUsers ?? 0;
    return 0;
  };

  const dashboardItem = NAV_MAIN[0];
  const visibleGroups = NAV_GROUPS.map((group) => ({
    ...group,
    items: group.paths
      .map((path) => NAV_ITEMS.find((item) => item.to === path))
      .filter((item): item is (typeof NAV_ITEMS)[number] => Boolean(item) && hasPermission(item!.requiredPermission)),
  })).filter((group) => group.items.length > 0);
  const currentGroup = NAV_GROUPS.find((group) => group.id === activeNavGroup(location.pathname))?.label ?? null;
  const currentItem = NAV_ITEMS.filter((item) =>
    item.to === '/admin' ? location.pathname === '/admin' || location.pathname === '/admin/' : pathMatches(location.pathname, item.to),
  ).sort((a, b) => b.to.length - a.to.length)[0];
  const currentPageLabel = currentItem?.label ?? 'پنل مدیریت';
  const newOrders = counters.data?.newOrders ?? 0;
  const canSee = (to: string) => NAV_ITEMS.some((item) => item.to === to && hasPermission(item.requiredPermission));
  const paletteItems: PaletteItem[] = [
    ...(dashboardItem && hasPermission(dashboardItem.requiredPermission)
      ? [{ to: dashboardItem.to, label: dashboardItem.label, group: 'پنل مدیریت', icon: dashboardItem.icon }]
      : []),
    ...visibleGroups.flatMap((group) => group.items.map((item) => ({ to: item.to, label: item.label, group: group.label, icon: item.icon }))),
  ];

  return (
    <div className="admin-body-shell">
      <a href="#admin-main" className="a-skip-link">پرش به محتوای اصلی</a>
      {/* The admin's own backdrop: animated smoke by default */}
      <AdminBackdrop background={backgroundPreview ?? savedBackground} theme={theme} />
      <AdminBackgroundPicker open={backgroundPickerOpen} onClose={() => setBackgroundPickerOpen(false)} onPreview={setBackgroundPreview} />
      <AdminCommandPalette open={paletteOpen} onClose={() => setPaletteOpen(false)} items={paletteItems} />
      <AdminAppearanceDialog
        open={appearanceOpen && !backgroundPickerOpen}
        onClose={() => setAppearanceOpen(false)}
        background={backgroundPreview ?? savedBackground}
        onPickBackground={() => setBackgroundPickerOpen(true)}
      />

      {/* Mobile Sidebar Overlay */}
      {mobileSidebarOpen && (
        <div
          className="admin-sidebar-overlay fixed inset-0 z-30 lg:hidden"
          aria-hidden="true"
          onClick={() => setMobileSidebarOpen(false)}
        />
      )}

      {/* Sidebar Navigation */}
      <aside
        className={`admin-sidebar fixed right-0 top-0 z-40 flex h-screen w-72 flex-col border-l glass-border glass-bg-surface backdrop-blur-2xl transition-transform duration-500 lg:translate-x-0 ${
          mobileSidebarOpen ? 'translate-x-0' : 'translate-x-full'
        }`}
      >
        {/* Account row (MARK): the signed-in admin, level with the header. */}
        <div className="mk-account">
          <button
            type="button"
            className="mk-account__trigger"
            aria-haspopup="menu"
            aria-expanded={profileOpen}
            aria-label="منوی حساب مدیریت"
            onClick={() => {
              setProfileOpen(!profileOpen);
              setNotifOpen(false);
            }}
          >
            <span className="mk-account__avatar" aria-hidden="true">
              {user?.name?.[0] || 'م'}
              <span className="admin-presence-dot" />
            </span>
            <span className="mk-account__who">
              <b>{user?.name} {user?.lastName}</b>
              <small>{isAdmin ? 'مدیر سیستم' : 'اپراتور'}</small>
            </span>
            <svg className="mk-account__chevron" fill="none" viewBox="0 0 24 24" strokeWidth="2" stroke="currentColor" width="14" height="14" aria-hidden="true">
              <path strokeLinecap="round" strokeLinejoin="round" d="M19.5 8.25l-7.5 7.5-7.5-7.5" />
            </svg>
          </button>
          <button
            type="button"
            className="admin-sidebar-close icon-btn lg:hidden"
            onClick={() => setMobileSidebarOpen(false)}
            aria-label="بستن منو"
          >
            <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" strokeWidth="1.8" stroke="currentColor" aria-hidden="true">
              <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
          {profileOpen && (
            <div className="mk-account__menu">
              <div className="glass-card-static overflow-hidden p-0 shadow-2xl glass-bg-dropdown backdrop-blur-xl">
                      <div className="flex items-center gap-3 border-b glass-border px-5 py-4">
                        <span className="admin-avatar grid h-11 w-11 shrink-0 place-items-center rounded-xl text-base font-bold" aria-hidden="true">
                          {user?.name?.[0] || 'م'}
                        </span>
                        <div>
                          <p className="text-sm font-bold glass-text-t1">{user?.name} {user?.lastName}</p>
                          <p className="mt-0.5 text-xs glass-text-t2 a-ltr">{user?.phone}</p>
                          <span className="chip chip-brand mt-1.5">مدیر ارشد</span>
                        </div>
                      </div>
                      <ul className="py-2">
                        <li>
                          <Link to="/" className="profile-menu-item glass-text-t2 hover:glass-text-t1">
                            <svg className="h-4 w-4 shrink-0 opacity-70" fill="none" viewBox="0 0 24 24" strokeWidth="1.8" stroke="currentColor">
                              <path strokeLinecap="round" strokeLinejoin="round" d="M13.5 6H5.25A2.25 2.25 0 003 8.25v10.5A2.25 2.25 0 005.25 21h10.5A2.25 2.25 0 0018 18.75V10.5m-10.5 6L21 3m0 0h-5.25M21 3v5.25" />
                            </svg>
                            مشاهده وب‌سایت فروشگاه
                          </Link>
                        </li>
                        <li>
                          <Link to="/admin/settings" className="profile-menu-item glass-text-t2 hover:glass-text-t1">
                            <svg className="h-4 w-4 shrink-0 opacity-70" fill="none" viewBox="0 0 24 24" strokeWidth="1.8" stroke="currentColor">
                              <path strokeLinecap="round" strokeLinejoin="round" d="M9.594 3.94c.09-.542.56-.94 1.11-.94h2.593c.55 0 1.02.398 1.11.94l.213 1.281c.063.374.313.686.645.87.074.04.147.083.22.127.324.196.72.257 1.075.124l1.217-.456a1.125 1.125 0 011.37.49l1.296 2.247a1.125 1.125 0 01-.26 1.431l-1.003.827c-.293.24-.438.613-.431.992a6.759 6.759 0 010 .255c-.007.378.138.75.43.99l1.005.828c.424.35.534.954.26 1.43l-1.298 2.247a1.125 1.125 0 01-1.369.491l-1.217-.456c-.355-.133-.75-.072-1.076.124a6.57 6.57 0 01-.22.128c-.331.183-.581.495-.644.869l-.213 1.28c-.09.543-.56.941-1.11.941h-2.594c-.55 0-1.02-.398-1.11-.94l-.213-1.281c-.062-.374-.312-.686-.644-.87a6.52 6.52 0 01-.22-.127c-.325-.196-.72-.257-1.076-.124l-1.217.456a1.125 1.125 0 01-1.369-.49l-1.297-2.247a1.125 1.125 0 01.26-1.431l1.004-.827c.292-.24.437-.613.43-.992a6.932 6.932 0 010-.255c.007-.378-.138-.75-.43-.99l-1.004-.828a1.125 1.125 0 01-.26-1.43l1.297-2.247a1.125 1.125 0 011.37-.491l1.216.456c.356.133.751.072 1.076-.124.072-.044.146-.087.22-.128.332-.183.582-.495.644-.869l.214-1.281z" />
                              <path strokeLinecap="round" strokeLinejoin="round" d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
                            </svg>
                            تنظیمات سیستم
                          </Link>
                        </li>
                      </ul>
                      <div className="border-t glass-border p-2">
                          <button
                            type="button"
                            className="profile-menu-item profile-menu-item--danger w-full rounded-lg text-right"
                          onClick={() => void logout()}
                        >
                          <svg className="h-4 w-4 shrink-0" fill="none" viewBox="0 0 24 24" strokeWidth="1.8" stroke="currentColor">
                            <path strokeLinecap="round" strokeLinejoin="round" d="M15.75 9V5.25A2.25 2.25 0 0013.5 3h-6a2.25 2.25 0 00-2.25 2.25v13.5A2.25 2.25 0 007.5 21h6a2.25 2.25 0 002.25-2.25V15m3 0l3-3m0 0l-3-3m3 3H9" />
                          </svg>
                          خروج از حساب مدیریت
                        </button>
                      </div>
                    </div>
            </div>
          )}
        </div>

        {/* Sidebar Links */}
        <nav className="admin-nav-menu flex-1 overflow-y-auto px-4 pb-4">
          <NavGlide current={location.pathname} />
          <p className="mb-2 px-2 text-[11px] font-medium glass-text-t4">پنل مدیریت</p>
          {dashboardItem && hasPermission(dashboardItem.requiredPermission) && (
            <NavLink to={dashboardItem.to} end className={({ isActive }) => `nav-item nav-dashboard-item${isActive ? ' active' : ''}`}>
              {dashboardItem.icon}
              <span>{dashboardItem.label}</span>
            </NavLink>
          )}

          <div className="nav-domain-list">
            {visibleGroups.map((group) => {
              const isOpen = openNavGroup === group.id;
              const isActive = group.paths.some((path) => pathMatches(location.pathname, path));
              const groupBadge = group.items.reduce(
                (total, item) => total + badgeValue('badge' in item ? item.badge : undefined),
                0,
              );
              return (
                <section key={group.id} className={`nav-accordion nav-domain${isOpen ? ' is-open' : ''}`}>
                  <button
                    type="button"
                    className={`nav-item nav-accordion-toggle nav-domain-toggle${isActive ? ' active' : ''}`}
                    aria-expanded={isOpen}
                    aria-controls={`admin-${group.id}-submenu`}
                    onClick={() => setOpenNavGroup((current) => (current === group.id ? null : group.id))}
                  >
                    <svg className="h-5 w-5 icon-svg" fill="none" viewBox="0 0 24 24" strokeWidth="1.8" stroke="currentColor" aria-hidden="true">
                      <path strokeLinecap="round" strokeLinejoin="round" d={group.iconPath} />
                    </svg>
                    <span className="nav-domain-copy" title={`${group.label} — ${group.description}`}>
                      <strong>{group.label}</strong>
                      <small>{group.description}</small>
                    </span>
                    {groupBadge > 0 && <span className="nav-domain-badge">{formatNumber(groupBadge)}</span>}
                    <span className="nav-accordion-count">{formatNumber(group.items.length)}</span>
                    <svg className="nav-accordion-chevron" fill="none" viewBox="0 0 24 24" strokeWidth="2" stroke="currentColor" aria-hidden="true">
                      <path strokeLinecap="round" strokeLinejoin="round" d="M19.5 9l-7.5 7.5L4.5 9" />
                    </svg>
                  </button>
                  <div id={`admin-${group.id}-submenu`} className="nav-submenu-shell" aria-hidden={!isOpen}>
                    <ul className="nav-submenu">
                      {group.items.map((item) => {
                        const count = badgeValue('badge' in item ? item.badge : undefined);
                        return (
                          <li key={item.to}>
                            <NavLink to={item.to} className={({ isActive: itemActive }) => `nav-item nav-subitem${itemActive ? ' active' : ''}`}>
                              {item.icon}
                              <span>{item.label}</span>
                              {count > 0 && <span className="nav-domain-badge mr-auto">{formatNumber(count)}</span>}
                            </NavLink>
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                </section>
              );
            })}
          </div>
        </nav>

        <div className="nav-footer">
          <a href="/" target="_blank" rel="noreferrer" className="nav-footer-link">
            <svg fill="none" viewBox="0 0 24 24" strokeWidth="1.8" stroke="currentColor" aria-hidden="true"><path strokeLinecap="round" strokeLinejoin="round" d="M13.5 6H5.25A2.25 2.25 0 003 8.25v10.5A2.25 2.25 0 005.25 21h10.5A2.25 2.25 0 0018 18.75V10.5m-10.5 6L21 3m0 0h-5.25M21 3v5.25" /></svg>
            مشاهده فروشگاه
          </a>
          <div className="mk-brand">
            <img src="/admin-logo.svg" alt="" width="20" height="20" />
            <span>تماس مارکت · پنل مدیریت</span>
          </div>
        </div>
      </aside>

      {/* Main Container */}
      <div className="admin-main-shell relative z-10 flex min-h-screen flex-col lg:mr-72">
        {/* Header (MARK): where you are and a greeting; round icon actions at the end. */}
        <header className="admin-topbar mk-header sticky top-0 z-20">
          <div className="mk-header__row">
            <button
              type="button"
              className="admin-menu-toggle icon-btn lg:hidden"
              onClick={() => setMobileSidebarOpen(true)}
              aria-label="باز کردن منو"
            >
              <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" strokeWidth="1.8" stroke="currentColor" aria-hidden="true"><path strokeLinecap="round" strokeLinejoin="round" d="M3.75 6.75h16.5M3.75 12h16.5m-16.5 5.25h16.5" /></svg>
            </button>

            <div className="mk-header__title">
              <nav className="mk-crumbs" aria-label="مسیر صفحه">
                <span aria-current="page">{currentPageLabel}</span>
                {currentGroup && (
                  <>
                    <span className="mk-crumbs__sep" aria-hidden="true">/</span>
                    <span>{currentGroup}</span>
                  </>
                )}
              </nav>
              <p className="mk-greeting">
                سلام {user?.name || 'مدیر'}، {currentTime.date || '…'}
                <span className="mk-greeting__time" dir="ltr">{currentTime.time}</span>
              </p>
            </div>

            <div className="mk-header__actions">
              {canSee('/admin/orders') && (
                <Link to="/admin/orders" className="icon-btn" aria-label={newOrders ? `سفارش‌های تازه، ${formatNumber(newOrders)} مورد` : 'سفارش‌ها'} title="سفارش‌ها">
                  <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" strokeWidth="1.8" stroke="currentColor" aria-hidden="true"><path strokeLinecap="round" strokeLinejoin="round" d="M11.35 3.836c-.065.21-.1.433-.1.664 0 .414.336.75.75.75h4.5a.75.75 0 0 0 .75-.75 2.25 2.25 0 0 0-.1-.664m-5.8 0A2.251 2.251 0 0 1 13.5 2.25H15c1.012 0 1.867.668 2.15 1.586m-5.8 0c-.376.023-.75.05-1.124.08C9.095 4.01 8.25 4.973 8.25 6.108V8.25m8.9-4.414c.376.023.75.05 1.124.08 1.131.094 1.976 1.057 1.976 2.192V16.5A2.25 2.25 0 0 1 18 18.75h-2.25m-7.5-10.5H4.875c-.621 0-1.125.504-1.125 1.125v11.25c0 .621.504 1.125 1.125 1.125h9.75c.621 0 1.125-.504 1.125-1.125V18.75m-7.5-10.5h6.375c.621 0 1.125.504 1.125 1.125v9.375m-8.25-3 1.5 1.5 3-3.75" /></svg>
                  {newOrders > 0 && <span className="admin-count-badge">{newOrders > 9 ? '+۹' : formatNumber(newOrders)}</span>}
                </Link>
              )}

              <div className="relative">
                <button
                  type="button"
                  className="icon-btn"
                  onClick={() => {
                    setNotifOpen(!notifOpen);
                    setProfileOpen(false);
                  }}
                  aria-label="اعلان‌ها، ۲ مورد تازه"
                  aria-haspopup="true"
                  aria-expanded={notifOpen}
                >
                  <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" strokeWidth="1.8" stroke="currentColor" aria-hidden="true"><path strokeLinecap="round" strokeLinejoin="round" d="M14.857 17.082a23.848 23.848 0 005.454-1.31A8.967 8.967 0 0118 9.75v-.7V9A6 6 0 006 9v.75a8.967 8.967 0 01-2.312 6.022c1.733.64 3.56 1.085 5.455 1.31m5.714 0a24.255 24.255 0 01-5.714 0m5.714 0a3 3 0 11-5.714 0" /></svg>
                  <span className="admin-count-badge">۲</span>
                </button>
                {notifOpen && (
                  <div className="absolute left-0 top-14 w-80 max-w-[calc(100vw-2rem)] z-50">
                    <div className="glass-card-static overflow-hidden p-0 shadow-2xl glass-bg-dropdown">
                      <div className="flex items-center justify-between border-b glass-border px-5 py-4">
                        <h3 className="text-sm font-bold glass-text-t1">اعلان‌ها</h3>
                        <span className="chip chip-brand">۲ مورد جدید</span>
                      </div>
                      <ul className="max-h-72 overflow-y-auto divide-y glass-divide">
                        <li>
                          <Link
                            to="/admin/orders"
                            className="notif-item"
                            onClick={() => setNotifOpen(false)}
                          >
                            <span className="notif-dot notif-dot--ok" aria-hidden="true" />
                            <div>
                              <p className="text-xs font-semibold glass-text-t1">سفارش جدید دریافت شد</p>
                              <p className="mt-0.5 text-[11px] glass-text-t4">سفارش به ارزش ۲٬۴۵۰٬۰۰۰ <img src="/toman.svg" alt="تومان" className="admin-inline-currency" /> · ۳ دقیقه پیش</p>
                            </div>
                          </Link>
                        </li>
                        <li>
                          <Link
                            to="/admin/users"
                            className="notif-item"
                            onClick={() => setNotifOpen(false)}
                          >
                            <span className="notif-dot notif-dot--warn" aria-hidden="true" />
                            <div>
                              <p className="text-xs font-semibold glass-text-t1">کد ملی ثبت نام شد</p>
                              <p className="mt-0.5 text-[11px] glass-text-t4">کاربر جدید کد ملی خود را جهت بررسی ارسال نمود · ۱۵ دقیقه پیش</p>
                            </div>
                          </Link>
                        </li>
                      </ul>
                    </div>
                  </div>
                )}
              </div>

              {canSee('/admin/messages') && (
                <Link to="/admin/messages" className="icon-btn mk-header__optional" aria-label="پیام‌ها" title="پیام‌ها">
                  <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" strokeWidth="1.8" stroke="currentColor" aria-hidden="true"><path strokeLinecap="round" strokeLinejoin="round" d="M21.75 6.75v10.5a2.25 2.25 0 0 1-2.25 2.25h-15a2.25 2.25 0 0 1-2.25-2.25V6.75m19.5 0A2.25 2.25 0 0 0 19.5 4.5h-15a2.25 2.25 0 0 0-2.25 2.25m19.5 0v.243a2.25 2.25 0 0 1-1.07 1.916l-7.5 4.615a2.25 2.25 0 0 1-2.36 0L3.32 8.91a2.25 2.25 0 0 1-1.07-1.916V6.75" /></svg>
                </Link>
              )}

              {canSee('/admin/chat') && (
                <Link to="/admin/chat" className="icon-btn mk-header__optional" aria-label="چت مشتریان" title="چت مشتریان">
                  <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" strokeWidth="1.8" stroke="currentColor" aria-hidden="true"><path strokeLinecap="round" strokeLinejoin="round" d="M12 20.25c4.97 0 9-3.694 9-8.25s-4.03-8.25-9-8.25S3 7.444 3 12c0 2.104.859 4.023 2.273 5.48.432.447.74 1.04.586 1.641a4.483 4.483 0 0 1-.923 1.785A5.969 5.969 0 0 0 6 21c1.282 0 2.47-.402 3.445-1.087.81.22 1.668.337 2.555.337Z" /></svg>
                </Link>
              )}

              <button
                type="button"
                className="icon-btn"
                onClick={() => setPaletteOpen(true)}
                aria-label="جستجو در پنل (Ctrl+K)"
                aria-haspopup="dialog"
                title="جستجو در پنل (Ctrl+K)"
              >
                <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" strokeWidth="1.8" stroke="currentColor" aria-hidden="true"><path strokeLinecap="round" strokeLinejoin="round" d="m21 21-5.197-5.197m0 0A7.5 7.5 0 1 0 5.196 5.196a7.5 7.5 0 0 0 10.607 10.607Z" /></svg>
              </button>

              <button
                type="button"
                className="icon-btn mk-header__optional"
                onClick={() => setAppearanceOpen(true)}
                aria-label="ظاهر پنل"
                aria-haspopup="dialog"
                title="ظاهر پنل: تم، پوسته، شیشه و پس‌زمینه"
              >
                <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" strokeWidth="1.8" stroke="currentColor" aria-hidden="true"><path strokeLinecap="round" strokeLinejoin="round" d="M4.098 19.902a3.75 3.75 0 0 0 5.304 0l6.401-6.402M6.75 21A3.75 3.75 0 0 1 3 17.25V4.125C3 3.504 3.504 3 4.125 3h5.25c.621 0 1.125.504 1.125 1.125v4.072M6.75 21a3.75 3.75 0 0 0 3.75-3.75V8.197M6.75 21h13.125c.621 0 1.125-.504 1.125-1.125v-5.25c0-.621-.504-1.125-1.125-1.125h-4.072M10.5 8.197l2.88-2.88c.438-.439 1.15-.439 1.59 0l3.712 3.713c.44.44.44 1.152 0 1.59l-2.879 2.88M6.75 17.25h.008v.008H6.75v-.008Z" /></svg>
              </button>

              {canSee('/admin/settings') && (
                <Link to="/admin/settings" className="icon-btn" aria-label="تنظیمات" title="تنظیمات">
                  <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" strokeWidth="1.8" stroke="currentColor" aria-hidden="true"><path strokeLinecap="round" strokeLinejoin="round" d="M9.594 3.94c.09-.542.56-.94 1.11-.94h2.593c.55 0 1.02.398 1.11.94l.213 1.281c.063.374.313.686.645.87.074.04.147.083.22.127.325.196.72.257 1.075.124l1.217-.456a1.125 1.125 0 0 1 1.37.49l1.296 2.247a1.125 1.125 0 0 1-.26 1.431l-1.003.827c-.293.241-.438.613-.43.992a7.723 7.723 0 0 1 0 .255c-.008.378.137.75.43.991l1.004.827c.424.35.534.955.26 1.43l-1.298 2.247a1.125 1.125 0 0 1-1.369.491l-1.217-.456c-.355-.133-.75-.072-1.076.124a6.47 6.47 0 0 1-.22.128c-.331.183-.581.495-.644.869l-.213 1.281c-.09.543-.56.94-1.11.94h-2.594c-.55 0-1.019-.398-1.11-.94l-.213-1.281c-.062-.374-.312-.686-.644-.87a6.52 6.52 0 0 1-.22-.127c-.325-.196-.72-.257-1.076-.124l-1.217.456a1.125 1.125 0 0 1-1.369-.49l-1.297-2.247a1.125 1.125 0 0 1 .26-1.431l1.004-.827c.292-.24.437-.613.43-.991a6.932 6.932 0 0 1 0-.255c.007-.38-.138-.751-.43-.992l-1.004-.827a1.125 1.125 0 0 1-.26-1.43l1.297-2.247a1.125 1.125 0 0 1 1.37-.491l1.216.456c.356.133.751.072 1.076-.124.072-.044.146-.086.22-.128.332-.183.582-.495.644-.869l.214-1.28Z" /><path strokeLinecap="round" strokeLinejoin="round" d="M15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z" /></svg>
                </Link>
              )}
            </div>
          </div>
        </header>

        {/* Main Content Body */}
        <main id="admin-main" tabIndex={-1} className="admin-main-content flex-1 p-4 sm:p-6 lg:p-8">
          <div className="max-w-6xl mx-auto w-full">
            <Suspense fallback={<div className="ds-route-loading" role="status">در حال بارگذاری بخش…</div>}>
            <Routes>
            <Route index element={<DashboardPage />} />
            <Route path="products" element={<ProductsPage key="products" typeFilter="physical" />} />
            <Route path="product-import" element={<ProductImportPage />} />
            <Route path="product-content-import" element={<ProductContentImportPage />} />
            <Route path="bundles" element={<ProductsPage key="bundles" typeFilter="bundle" />} />
            <Route path="categories" element={<CategoriesPage />} />
            <Route path="brands" element={<BrandsPage />} />
            <Route path="taxonomy" element={<Navigate to="/admin/categories" replace />} />
            <Route path="attributes" element={<AttributesPage />} />
            <Route path="warehouses" element={<WarehousesPage />} />
            <Route path="target-sites" element={<TargetSitesPage />} />
            <Route path="suppliers" element={<SuppliersPage />} />
            <Route path="slides" element={<SlidesPage />} />
            <Route path="landing" element={<LandingEditorPage />} />
            <Route path="flash-sale" element={<FlashSalePage />} />
            <Route path="loyalty" element={<LoyaltyPage />} />
            <Route path="points-campaign" element={<PointsCampaignPage />} />
            <Route path="price-lists" element={<PriceListsAdminPage />} />
            <Route path="orders" element={<OrdersPage />} />
            <Route path="orders/installment-schedules" element={<InstallmentSchedulesPage />} />
            <Route path="proformas" element={<ProformasPage />} />
            <Route path="settlements" element={<SettlementsPage />} />
            <Route path="sepidar" element={<SepidarPage />} />
            <Route path="users" element={<UsersPage />} />
            <Route path="credit" element={<CreditApplicationsPage key="credit-applications" />} />
            <Route path="cheque-plan" element={<ChequePlanPage />} />
            <Route path="credit-reports" element={<CreditApplicationsPage key="credit-reports" initialSection="reports" />} />
            <Route path="document-recovery" element={<CreditApplicationsPage key="document-recovery" initialSection="documents" />} />
            <Route path="catalog-export" element={<CatalogExportPage />} />
            <Route path="analytics" element={<AnalyticsPage />} />
            <Route path="funnel" element={<FunnelPage />} />
            <Route path="messages" element={<MessagesPage />} />
            <Route path="sms" element={<SmsPage />} />
            <Route path="app-notifications" element={<AppNotificationsPage />} />
            <Route path="marketing" element={<MarketingPage />} />
            <Route path="uploads" element={<UploadsPage />} />
            <Route path="sync" element={<SyncPage />} />
            <Route path="crm-sync" element={<Navigate to="/admin/settings?tab=crm" replace />} />
            <Route path="settings" element={<SettingsPage />} />
            <Route path="lab" element={<LabPage />} />
            <Route path="financial" element={<FinancialPage />} />
            <Route path="wallets" element={<WalletsPage />} />
            <Route path="comments" element={<CommentsPage />} />
            <Route path="graphify" element={<GraphifyPage />} />
            <Route path="archify" element={<ArchifyPage />} />
            <Route path="access-groups" element={<AccessGroupsPage />} />
            <Route path="chat" element={<CrmChatPage />} />
            <Route path="*" element={<Navigate to="/admin" replace />} />
            </Routes>
            </Suspense>
          </div>
        </main>
      </div>

      <nav className="mobile-admin-nav lg:hidden" aria-label="دسترسی سریع مدیریت">
        <NavLink to="/admin" end className={({ isActive }) => `mobile-admin-nav-item${isActive ? ' active' : ''}`}>
          <svg fill="none" viewBox="0 0 24 24" strokeWidth="1.8" stroke="currentColor" aria-hidden="true">
            <path strokeLinecap="round" strokeLinejoin="round" d="M3.75 6A2.25 2.25 0 016 3.75h2.25A2.25 2.25 0 0110.5 6v2.25A2.25 2.25 0 018.25 10.5H6A2.25 2.25 0 013.75 8.25V6zm9.75 0a2.25 2.25 0 012.25-2.25H18A2.25 2.25 0 0120.25 6v2.25A2.25 2.25 0 0118 10.5h-2.25a2.25 2.25 0 01-2.25-2.25V6zM3.75 15.75A2.25 2.25 0 016 13.5h2.25a2.25 2.25 0 012.25 2.25V18a2.25 2.25 0 01-2.25 2.25H6A2.25 2.25 0 013.75 18v-2.25zm9.75 0a2.25 2.25 0 012.25-2.25H18a2.25 2.25 0 012.25 2.25V18A2.25 2.25 0 0118 20.25h-2.25a2.25 2.25 0 01-2.25-2.25v-2.25z" />
          </svg>
          <span>خانه</span>
        </NavLink>
        {hasPermission('manage_orders') && (
          <NavLink to="/admin/orders" className={({ isActive }) => `mobile-admin-nav-item${isActive ? ' active' : ''}`}>
            <span className="mobile-admin-nav-icon">
              <svg fill="none" viewBox="0 0 24 24" strokeWidth="1.8" stroke="currentColor" aria-hidden="true">
                <path strokeLinecap="round" strokeLinejoin="round" d="M15.75 10.5V6a3.75 3.75 0 10-7.5 0v4.5m11.356-1.993l1.263 12c.07.665-.45 1.243-1.119 1.243H4.25a1.125 1.125 0 01-1.12-1.243l1.264-12A1.125 1.125 0 015.513 7.5h12.974c.576 0 1.059.435 1.119 1.007z" />
              </svg>
              {(counters.data?.newOrders ?? 0) > 0 && <i>{formatNumber(counters.data?.newOrders ?? 0)}</i>}
            </span>
            <span>سفارش‌ها</span>
          </NavLink>
        )}
        {hasPermission('manage_products') && (
          <NavLink to="/admin/products" className={({ isActive }) => `mobile-admin-nav-item${isActive ? ' active' : ''}`}>
            <svg fill="none" viewBox="0 0 24 24" strokeWidth="1.8" stroke="currentColor" aria-hidden="true">
              <path strokeLinecap="round" strokeLinejoin="round" d="M20.25 7.5l-.625 10.632a2.25 2.25 0 01-2.247 2.118H6.622a2.25 2.25 0 01-2.247-2.118L3.75 7.5m-.375 0h17.25M9 11.25h6" />
            </svg>
            <span>کالاها</span>
          </NavLink>
        )}
        {hasPermission('manage_users') && (
          <NavLink to="/admin/users" className={({ isActive }) => `mobile-admin-nav-item${isActive ? ' active' : ''}`}>
            <svg fill="none" viewBox="0 0 24 24" strokeWidth="1.8" stroke="currentColor" aria-hidden="true">
              <path strokeLinecap="round" strokeLinejoin="round" d="M15 19.128a9.38 9.38 0 002.625.372 9.337 9.337 0 004.121-.952 4.125 4.125 0 00-7.533-2.493M12 6.375a3.375 3.375 0 11-6.75 0 3.375 3.375 0 016.75 0z" />
            </svg>
            <span>مشتریان</span>
          </NavLink>
        )}
        <button type="button" className={`mobile-admin-nav-item${mobileSidebarOpen ? ' active' : ''}`} onClick={() => setMobileSidebarOpen(true)}>
          <svg fill="none" viewBox="0 0 24 24" strokeWidth="1.8" stroke="currentColor" aria-hidden="true">
            <path strokeLinecap="round" strokeLinejoin="round" d="M4.5 6.75h15m-15 5.25h15m-15 5.25h15" />
          </svg>
          <span>همه بخش‌ها</span>
        </button>
      </nav>
    </div>
  );
}
