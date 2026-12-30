import { useEffect, useState, useRef } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useSearchParams } from 'react-router-dom';
import { useToast } from '../../components/Toast';
import { api } from '../../lib/api';
import './settings-layout.css';
import { PaymentMethodsSettings } from '../components/PaymentMethodsSettings';
import { PaymentTermsSettings } from '../components/PaymentTermsSettings';
import { FestivalSettings } from '../components/FestivalSettings';
import { KermanPriceSettings } from '../components/KermanPriceSettings';
import { SepidarSettings } from '../components/SepidarSettings';
import { IsoMomentInput } from '../components/IsoMomentInput';
import { AndroidReleaseSettings } from '../components/AndroidReleaseSettings';
import { SupplierIntegrationSettings } from '../components/SupplierIntegrationSettings';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { AdminState, TableState } from '../components/AdminState';
import {
  CUSTOMER_DISCOUNT_SETTING_KEY,
  KERMAN_PRICE_RULE_SETTING_KEY,
  PAYMENT_ROUTING_SETTING_KEY,
  PAYMENT_TERMS_SETTING_KEY,
  parseCustomerDiscountConfig,
  parsePaymentRoutingConfig,
  type BrandDTO,
  type CategoryDTO,
  type PaymentAccountConfig,
} from '@tamas/shared';
import {
  HOMEPAGE_FILTER_SETTING_KEY,
  HOMEPAGE_FILTER_TYPE_LABELS,
  parseHomepageFilters,
  type HomepageFilter,
  type HomepageFilterType,
} from '../../storefront/homepageFilters';

interface AuditEntry {
  id: number;
  actorId: number | null;
  action: string;
  entity: string;
  entityKey: string | null;
  detail: unknown;
  createdAt: string;
}

interface SyncLogEntry {
  id: number;
  entity: 'order' | 'product' | 'person' | 'chat_message';
  entityKey: string;
  action: 'create' | 'update' | 'delete' | 'sync';
  status: 'success' | 'error' | 'pending' | 'skipped';
  remoteId?: string | number;
  error?: string;
  payload: Record<string, unknown>;
  response?: Record<string, unknown>;
  createdAt: string;
  durationMs?: number;
}

interface CrmStats {
  crm: { reachable: boolean; baseUrl: string; syncEnabled: boolean };
  local: { activeUsers: number; totalOrders: number; activeProducts: number };
  syncStats?: {
    totalSynced: number;
    totalErrors: number;
    lastSyncAt?: string;
    byEntity: Record<string, { synced: number; errors: number }>;
  };
}

interface SyncProductDetail {
  productId: string;
  sku: string | null;
  title: string;
  status: string;
  price: number;
  stock: number;
  kermanStock?: number;
  tehranStock?: number;
  imageUrl?: string | null;
  lastSyncedAt?: string;
  crmId?: number;
  syncStatus: 'synced' | 'pending' | 'error' | 'never';
  syncError?: string;
}

interface TelegramGroup {
  id: string;
  name: string;
  chatId: string;
  enabled: boolean;
  messageThreadId?: number;
}

interface AttributionChannel {
  id: string;
  label: string;
  color: string;
}

const DEFAULT_ATTRIBUTION_CHANNELS: AttributionChannel[] = [
  { id: 'google', label: 'گوگل و موتورهای جستجو', color: '#34d399' },
  { id: 'instagram', label: 'اینستاگرام', color: '#22d3ee' },
  { id: 'telegram', label: 'تلگرام', color: '#38bdf8' },
  { id: 'whatsapp', label: 'واتساپ', color: '#4ade80' },
  { id: 'eitaa', label: 'ایتا', color: '#f59e0b' },
  { id: 'direct', label: 'ورود مستقیم / نامشخص', color: '#94a3b8' },
];

type TelegramEvent =
  | 'order.created'
  | 'order.status_changed'
  | 'payment.paid'
  | 'payment.failed'
  | 'payment.info_submitted'
  | 'user.registered'
  | 'user.profile_updated'
  | 'user.status_changed'
  | 'credit.application_submitted'
  | 'credit.application_status_changed'
  | 'credit.cheque_submitted'
  | 'credit.cheque_status_changed'
  | 'supplier.list_problem';

const TELEGRAM_EVENT_LABELS: Record<TelegramEvent, string> = {
  'order.created': 'سفارش جدید',
  'order.status_changed': 'تغییر وضعیت سفارش',
  'payment.paid': 'پرداخت موفق',
  'payment.failed': 'پرداخت ناموفق',
  'payment.info_submitted': 'ثبت اطلاعات پرداخت دستی',
  'user.registered': 'ثبت‌نام کاربر جدید',
  'user.profile_updated': 'تکمیل / ویرایش پروفایل',
  'user.status_changed': 'تغییر وضعیت کاربر',
  'credit.application_submitted': 'درخواست اعتبار جدید',
  'credit.application_status_changed': 'تغییر وضعیت اعتبار',
  'credit.cheque_submitted': 'چک جدید',
  'credit.cheque_status_changed': 'تغییر وضعیت چک',
  'supplier.list_problem': 'مشکل در خواندن لیست قیمت تامین‌کننده',
};

type CustomerTelegramEvent =
  | 'order.created'
  | 'order.status_changed'
  | 'order.items_changed'
  | 'payment.paid'
  | 'payment.failed'
  | 'credit.application_status_changed'
  | 'credit.cheque_status_changed'
  | 'credit.installment_receipt_reminder'
  | 'credit.installment_receipt_status_changed'
  | 'credit.document_reupload_requested'
  | 'wallet.changed'
  | 'payment.instructions_ready'
  | 'discount.created'
  | 'cart.reminder'
  | 'order.payment_reminder'
  | 'promotion';

const CUSTOMER_TELEGRAM_EVENT_LABELS: Record<CustomerTelegramEvent, string> = {
  'order.created': 'ثبت سفارش',
  'order.status_changed': 'تغییر وضعیت سفارش',
  'order.items_changed': 'تغییر اقلام سفارش',
  'payment.paid': 'پرداخت موفق',
  'payment.failed': 'پرداخت ناموفق',
  'credit.application_status_changed': 'وضعیت پرونده اعتباری',
  'credit.cheque_status_changed': 'وضعیت چک',
  'credit.installment_receipt_reminder': 'یادآوری بارگذاری رسید قسط',
  'credit.installment_receipt_status_changed': 'نتیجه بررسی رسید قسط',
  'credit.document_reupload_requested': 'درخواست آپلود مجدد مدرک',
  'wallet.changed': 'گردش کیف پول',
  'payment.instructions_ready': 'آماده‌شدن اطلاعات پرداخت',
  'discount.created': 'کد تخفیف جدید',
  'cart.reminder': 'یادآوری سبد خرید رهاشده',
  'order.payment_reminder': 'یادآوری پرداخت سفارش',
  promotion: 'جشنواره و پیشنهادها',
};

function parseJsonSetting<T>(value: string | undefined, fallback: T): T {
  if (!value) return fallback;
  try {
    return JSON.parse(value) as T;
  } catch {
    return fallback;
  }
}

const KNOWN_SETTINGS = [
  { key: 'store_name', label: 'نام فروشگاه' },
  { key: 'store_tagline', label: 'شعار / توضیح کوتاه' },
  { key: 'support_phone', label: 'شماره پشتیبانی', ltr: true },
  { key: 'custom_domain', label: 'دامنه اختصاصی (مثال: example.com)', ltr: true },
  { key: 'store_address', label: 'آدرس فروشگاه', textarea: true },
] as const;

type SettingsTabId = 'general' | 'storefront-filters' | 'festival' | 'payment' | 'payment-terms' | 'kerman-price' | 'financial-automation' | 'wallet' | 'telegram' | 'customer-telegram' | 'arvan' | 'crm' | 'sepidar' | 'suppliers-ai' | 'android-app' | 'tools' | 'logs';

const SETTINGS_SECTIONS: { title: string; tabs: { id: SettingsTabId; label: string; hint: string }[] }[] = [
  {
    title: 'فروشگاه',
    tabs: [
      { id: 'general', label: 'اطلاعات فروشگاه', hint: 'نام، تماس، آدرس و دامنه' },
      { id: 'storefront-filters', label: 'فیلترهای صفحه اصلی', hint: 'فیلترهای قابل مشاهده برای مشتری' },
      { id: 'festival', label: 'جشنواره', hint: 'روشن، خاموش یا زمان‌بندی خودکار' },
    ],
  },
  {
    title: 'پرداخت و مالی',
    tabs: [
      { id: 'payment', label: 'روش‌های پرداخت', hint: 'درگاه، کارت‌به‌کارت و چک' },
      { id: 'payment-terms', label: 'شرایط پرداخت کالا', hint: 'نقد، چک و طرح‌های جشنواره' },
      { id: 'kerman-price', label: 'قیمت انبار کرمان', hint: 'فرمول قیمت کرمان نسبت به تهران' },
      { id: 'financial-automation', label: 'تخفیف و مسیریابی مالی', hint: 'کد تخفیف و حساب‌های واریز' },
      { id: 'wallet', label: 'کیف پول', hint: 'سقف شارژ و پرداخت با موجودی' },
    ],
  },
  {
    title: 'پیام‌رسان‌ها',
    tabs: [
      { id: 'telegram', label: 'ربات مدیران', hint: 'اعلان‌ها، گروه‌ها و بکاپ' },
      { id: 'customer-telegram', label: 'ربات مشتریان', hint: 'تلگرام و بله برای مشتری' },
    ],
  },
  {
    title: 'یکپارچه‌سازی',
    tabs: [
      { id: 'crm', label: 'CRM و همگام‌سازی', hint: 'اتصال، وضعیت و همگام‌سازی دستی' },
      { id: 'sepidar', label: 'سپیدار (فروش حضوری)', hint: 'اتصال دیتابیس، تست و زمان‌بندی' },
      { id: 'arvan', label: 'اروان کلاد و جذب', hint: 'تحلیل بازدید و لینک‌های رهگیری' },
      { id: 'suppliers-ai', label: 'هوش مصنوعی و تامین‌کنندگان', hint: 'کلید و آدرس API، پروکسی، حساب تلگرام و تست' },
    ],
  },
  {
    title: 'سیستم',
    tabs: [
      { id: 'android-app', label: 'اپلیکیشن اندروید', hint: 'انتشار فایل APK برای دانلود از سایت' },
      { id: 'tools', label: 'کلیدهای پیشرفته', hint: 'کلیدهای پیکربندی دلخواه' },
      { id: 'logs', label: 'لاگ تغییرات', hint: 'تاریخچه عملیات مدیران' },
    ],
  },
];

const SETTINGS_TAB_IDS = SETTINGS_SECTIONS.flatMap((section) => section.tabs.map((tab) => tab.id));

export function SettingsPage() {
  const toast = useToast();
  const qc = useQueryClient();

  const settings = useQuery({
    queryKey: ['admin', 'settings'],
    queryFn: () => api.get<{ settings: Record<string, string> }>('/admin/settings'),
  });

  const categories = useQuery({
    queryKey: ['catalog', 'categories', 'payment-terms'],
    queryFn: () => api.get<{ categories: CategoryDTO[] }>('/catalog/categories'),
  });

  const brands = useQuery({
    queryKey: ['catalog', 'brands', 'payment-terms'],
    queryFn: () => api.get<{ brands: BrandDTO[] }>('/catalog/brands'),
  });

  const crmStats = useQuery({
    queryKey: ['admin', 'crm-stats'],
    queryFn: () => api.get<CrmStats>('/crm/stats'),
    enabled: !!settings.data?.settings.CRM_API_BASE,
    refetchInterval: 30000,
  });

  const syncLogs = useQuery({
    queryKey: ['admin', 'sync-logs'],
    queryFn: () => api.get<{ items: SyncLogEntry[] }>('/crm/sync/logs'),
    enabled: !!settings.data?.settings.CRM_API_BASE,
  });

  const syncProducts = useQuery({
    queryKey: ['admin', 'sync-products'],
    queryFn: () => api.get<{ items: SyncProductDetail[] }>('/crm/sync/products/detail'),
    enabled: !!settings.data?.settings.CRM_API_BASE,
  });

  const audit = useQuery({
    queryKey: ['admin', 'audit'],
    queryFn: () => api.get<{ items: AuditEntry[] }>('/admin/audit'),
  });

  const [form, setForm] = useState<Record<string, string>>({});
  const [newKey, setNewKey] = useState('');
  const [newValue, setNewValue] = useState('');
  const [pendingKeyDelete, setPendingKeyDelete] = useState<string | null>(null);
  const [customerTelegramBroadcast, setCustomerTelegramBroadcast] = useState({ title: '', message: '' });
  const [customerTelegramBroadcasting, setCustomerTelegramBroadcasting] = useState(false);
  const [telegramBackupSending, setTelegramBackupSending] = useState(false);
  const [searchParams, setSearchParams] = useSearchParams();
  const requestedTab = searchParams.get('tab');
  const activeTab: SettingsTabId = requestedTab === 'advanced-sync'
    ? 'crm'
    : SETTINGS_TAB_IDS.includes(requestedTab as SettingsTabId) ? (requestedTab as SettingsTabId) : 'general';
  const setActiveTab = (tab: SettingsTabId) => {
    const next = new URLSearchParams(searchParams);
    if (tab === 'general') next.delete('tab'); else next.set('tab', tab);
    setSearchParams(next, { replace: true });
  };
  const [syncProgress, setSyncProgress] = useState<Record<string, { current: number; total: number; label: string; done: boolean; error: boolean }>>({});
  const syncRaf = useRef<Record<string, number>>({});
  const syncStart = useRef<Record<string, number>>({});

  const customerTelegramStats = useQuery({
    queryKey: ['admin', 'customer-telegram-stats'],
    queryFn: () => api.get<{ linked: number; notificationsEnabled: number }>('/admin/customer-telegram/stats'),
    enabled: activeTab === 'customer-telegram',
  });

  useEffect(() => {
    return () => {
      Object.values(syncRaf.current).forEach((raf) => cancelAnimationFrame(raf));
    };
  }, []);

  function startSync(
    key: string,
    label: string,
    total: number,
    apiCall: () => Promise<{ pushed?: number; synced?: number; errors?: number; errorDetails?: string[]; ok?: boolean }>,
  ) {
    // cancel previous
    if (syncRaf.current[key]) cancelAnimationFrame(syncRaf.current[key]);
    setSyncProgress((prev) => ({ ...prev, [key]: { current: 0, total, label, done: false, error: false } }));
    const t0 = performance.now();
    syncStart.current[key] = t0;
    function tick(now: number) {
      const elapsed = now - t0;
      const progress = Math.min(elapsed / 1200, 1);
      const eased = progress * (2 - progress);
      const current = Math.round(eased * total);
      setSyncProgress((prev) => ({ ...prev, [key]: { current, total, label, done: false, error: false } }));
      if (progress < 1) {
        syncRaf.current[key] = requestAnimationFrame(tick);
      } else {
        apiCall()
          .then((res) => {
            const final = res?.pushed ?? res?.synced ?? total;
            setSyncProgress((prev) => ({ ...prev, [key]: { current: final, total, label: 'تکمیل شد', done: true, error: false } }));
            setTimeout(() => setSyncProgress((prev) => { const n = { ...prev }; delete n[key]; return n; }), 2500);
          })
          .catch(() => {
            setSyncProgress((prev) => ({ ...prev, [key]: { current: 0, total, label: 'خطا', done: true, error: true } }));
            setTimeout(() => setSyncProgress((prev) => { const n = { ...prev }; delete n[key]; return n; }), 2500);
          });
      }
    }
    syncRaf.current[key] = requestAnimationFrame(tick);
  }

  useEffect(() => {
    if (settings.data) setForm(settings.data.settings);
  }, [settings.data]);

  const save = useMutation({
    // Send only what changed since the page loaded, so saving one tab never
    // writes back a stale copy of a setting another screen has since saved.
    mutationFn: (body: Record<string, string>) => {
      const loaded = settings.data?.settings ?? {};
      const changed = Object.fromEntries(Object.entries(body).filter(([key, value]) => loaded[key] !== value));
      return api.put<{ message: string }>('/admin/settings', changed);
    },
    onSuccess: (res) => {
      toast.ok(res.message ?? 'تنظیمات با موفقیت ذخیره شد.');
      void qc.invalidateQueries({ queryKey: ['admin', 'settings'] });
      void qc.invalidateQueries({ queryKey: ['bootstrap'] });
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const removeKey = useMutation({
    mutationFn: (key: string) => api.del(`/admin/settings/${encodeURIComponent(key)}`),
    onSuccess: () => {
      toast.ok('کلید تنظیمات حذف شد.');
      void qc.invalidateQueries({ queryKey: ['admin', 'settings'] });
    },
    onError: (err: Error) => toast.error(err.message || 'کلید حذف نشد؛ دوباره تلاش کنید.'),
  });

  const knownKeys = new Set<string>([
    ...KNOWN_SETTINGS.map((s) => s.key),
    'payment_methods',
    PAYMENT_TERMS_SETTING_KEY,
    CUSTOMER_DISCOUNT_SETTING_KEY,
    PAYMENT_ROUTING_SETTING_KEY,
    KERMAN_PRICE_RULE_SETTING_KEY,
    'WALLET_ENABLED',
    'WALLET_ORDER_PAYMENT_ENABLED',
    'WALLET_MIN_TOPUP',
    'WALLET_MAX_TOPUP',
    'TELEGRAM_ENABLED',
    'private_TELEGRAM_BOT_TOKEN',
    'TELEGRAM_BOT_TOKEN',
    'TELEGRAM_PROXY_URL',
    'TELEGRAM_GROUPS',
    'TELEGRAM_ROUTES',
    'TELEGRAM_OPERATIONS_ENABLED',
    'TELEGRAM_ALLOWED_USER_IDS',
    'TELEGRAM_WEBHOOK_URL',
    'private_TELEGRAM_WEBHOOK_SECRET',
    'TELEGRAM_BACKUP_ENABLED',
    'TELEGRAM_BACKUP_TIME',
    'TELEGRAM_BACKUP_GROUP_ID',
    'TELEGRAM_BACKUP_RETENTION_DAYS',
    'TELEGRAM_BACKUP_LAST_STATUS',
    'TELEGRAM_BACKUP_LAST_ATTEMPT_AT',
    'TELEGRAM_BACKUP_LAST_SENT_DATE',
    'TELEGRAM_BACKUP_LAST_SENT_AT',
    'TELEGRAM_BACKUP_LAST_ERROR',
    'TELEGRAM_BACKUP_LAST_FILE',
    'TELEGRAM_BACKUP_LAST_SIZE',
    'TELEGRAM_BACKUP_LAST_TABLE_COUNT',
    'TELEGRAM_BACKUP_LAST_ROW_COUNT',
    'TELEGRAM_BACKUP_LAST_CHECKSUM',
    'DATABASE_BACKUP_STORAGE_ENABLED',
    'DATABASE_BACKUP_STORAGE_RETENTION_DAYS',
    'DATABASE_BACKUP_STORAGE_LAST_KEY',
    'DATABASE_BACKUP_STORAGE_LAST_AT',
    'DATABASE_BACKUP_STORAGE_LAST_ERROR',
    'CUSTOMER_TELEGRAM_ENABLED',
    'private_CUSTOMER_TELEGRAM_BOT_TOKEN',
    'CUSTOMER_TELEGRAM_BOT_USERNAME',
    'CUSTOMER_TELEGRAM_PROXY_URL',
    'private_CUSTOMER_TELEGRAM_WEBHOOK_SECRET',
    'CUSTOMER_TELEGRAM_WEBHOOK_URL',
    'CUSTOMER_TELEGRAM_WELCOME',
    'CUSTOMER_TELEGRAM_SUPPORT_URL',
    'CUSTOMER_TELEGRAM_SITE_URL',
    'CUSTOMER_TELEGRAM_POPUP_TITLE',
    'CUSTOMER_TELEGRAM_POPUP_TEXT',
    'CUSTOMER_TELEGRAM_POPUP_BUTTON',
    'CUSTOMER_TELEGRAM_NOTIFICATION_EVENTS',
    'CUSTOMER_BALE_ENABLED',
    'private_CUSTOMER_BALE_BOT_TOKEN',
    'CUSTOMER_BALE_BOT_USERNAME',
    'private_CUSTOMER_BALE_WEBHOOK_SECRET',
    'CUSTOMER_BALE_WEBHOOK_URL',
    'CUSTOMER_BALE_WELCOME',
    'CUSTOMER_BALE_SITE_URL',
    'ARVAN_CDN_DOMAIN',
    'ARVAN_CDN_API_BASE',
    'private_ARVAN_API_KEY',
    'private_ARVAN_SECRET_KEY',
    'ARVAN_API_KEY',
    'ARVAN_SECRET_KEY',
    'ATTRIBUTION_CHANNELS',
    HOMEPAGE_FILTER_SETTING_KEY,
  ]);
  const extraKeys = Object.keys(form).filter((k) => !knownKeys.has(k)).sort();

  const telegramGroups = parseJsonSetting<TelegramGroup[]>(form.TELEGRAM_GROUPS, []);
  const selectedBackupGroup = telegramGroups.find((group) => group.id === form.TELEGRAM_BACKUP_GROUP_ID);
  const backupTargetReady = !!selectedBackupGroup?.enabled && !!selectedBackupGroup.chatId.trim();
  // The bucket copy is on unless explicitly switched off.
  const storageBackupOn = form.DATABASE_BACKUP_STORAGE_ENABLED !== 'false';
  const telegramRoutes = parseJsonSetting<Partial<Record<TelegramEvent, string[]>>>(form.TELEGRAM_ROUTES, {});
  const customerTelegramEvents = parseJsonSetting<Partial<Record<CustomerTelegramEvent, boolean>>>(form.CUSTOMER_TELEGRAM_NOTIFICATION_EVENTS, {});
  const attributionChannels = parseJsonSetting<AttributionChannel[]>(form.ATTRIBUTION_CHANNELS, DEFAULT_ATTRIBUTION_CHANNELS);
  const homepageFilters = parseHomepageFilters(form[HOMEPAGE_FILTER_SETTING_KEY]);
  const customerDiscount = parseCustomerDiscountConfig(form[CUSTOMER_DISCOUNT_SETTING_KEY]);
  const paymentRouting = parsePaymentRoutingConfig(form[PAYMENT_ROUTING_SETTING_KEY]);
  const updateCustomerDiscount = (next: typeof customerDiscount) => setForm((current) => ({ ...current, [CUSTOMER_DISCOUNT_SETTING_KEY]: JSON.stringify(next) }));
  const updatePaymentRouting = (next: typeof paymentRouting) => setForm((current) => ({ ...current, [PAYMENT_ROUTING_SETTING_KEY]: JSON.stringify(next) }));

  const updateHomepageFilters = (filters: HomepageFilter[]) => {
    setForm((current) => ({ ...current, [HOMEPAGE_FILTER_SETTING_KEY]: JSON.stringify(filters) }));
  };

  const updateTelegramGroups = (groups: TelegramGroup[]) => {
    setForm((current) => ({ ...current, TELEGRAM_GROUPS: JSON.stringify(groups) }));
  };

  const updateTelegramRoutes = (routes: Partial<Record<TelegramEvent, string[]>>) => {
    setForm((current) => ({ ...current, TELEGRAM_ROUTES: JSON.stringify(routes) }));
  };

  const updateCustomerTelegramEvents = (events: Partial<Record<CustomerTelegramEvent, boolean>>) => {
    setForm((current) => ({ ...current, CUSTOMER_TELEGRAM_NOTIFICATION_EVENTS: JSON.stringify(events) }));
  };

  const updateAttributionChannels = (channels: AttributionChannel[]) => {
    setForm((current) => ({ ...current, ATTRIBUTION_CHANNELS: JSON.stringify(channels) }));
  };



  return (
    <div className="a-page a-page--form a-fade">
      {/* Header */}
      <section className="a-page-head">
        <div className="a-titles">
          <h2 className="a-title">تنظیمات سیستم و پیکربندی</h2>
          <p className="a-subtitle">پیکربندی فروشگاه، پرداخت، پیام‌رسان‌ها و اتصال‌های بیرونی</p>
        </div>
        <div className="a-page-actions">
          <button
            type="button"
            className="a-btn a-btn--primary"
            disabled={save.isPending || !settings.data}
            aria-busy={save.isPending || undefined}
            onClick={() => save.mutate(form)}
          >
            {save.isPending ? 'در حال ذخیره…' : 'ذخیره کل تنظیمات'}
          </button>
        </div>
      </section>

      <div className="settings-layout">
        <nav className="settings-nav" aria-label="بخش‌های تنظیمات">
          <label className="settings-nav-select">
            <span className="a-label">بخش تنظیمات</span>
            <select className="a-select" value={activeTab} onChange={(event) => setActiveTab(event.target.value as SettingsTabId)}>
              {SETTINGS_SECTIONS.map((section) => (
                <optgroup key={section.title} label={section.title}>
                  {section.tabs.map((tab) => <option key={tab.id} value={tab.id}>{tab.label}</option>)}
                </optgroup>
              ))}
            </select>
          </label>
          {SETTINGS_SECTIONS.map((section) => (
            <div className="settings-nav-group" key={section.title}>
              <p className="settings-nav-title">{section.title}</p>
              {section.tabs.map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  className={`settings-nav-item${activeTab === tab.id ? ' is-active' : ''}`}
                  aria-current={activeTab === tab.id ? 'page' : undefined}
                  onClick={() => setActiveTab(tab.id)}
                >
                  <strong>{tab.label}</strong>
                  <small>{tab.hint}</small>
                </button>
              ))}
            </div>
          ))}
        </nav>

        <div className="settings-panel">
      {settings.isError ? (
        <AdminState kind="error" title="دریافت تنظیمات انجام نشد." error={settings.error} onRetry={() => void settings.refetch()} />
      ) : settings.isLoading ? (
        <AdminState kind="loading" title="در حال دریافت تنظیمات…" />
      ) : (<>
      {activeTab === 'payment' && (
        <PaymentMethodsSettings
          value={form.payment_methods}
          onChange={(newValue) => setForm({ ...form, payment_methods: newValue })}
          onSave={() => save.mutate(form)}
          isSaving={save.isPending}
        />
      )}

      {activeTab === 'festival' && <FestivalSettings />}

      {activeTab === 'android-app' && <AndroidReleaseSettings />}

      {activeTab === 'suppliers-ai' && <SupplierIntegrationSettings />}

      {activeTab === 'payment-terms' && (
        <PaymentTermsSettings
          value={form[PAYMENT_TERMS_SETTING_KEY]}
          categories={categories.data?.categories ?? []}
          brands={brands.data?.brands ?? []}
          onChange={(newValue) => setForm((current) => ({ ...current, [PAYMENT_TERMS_SETTING_KEY]: newValue }))}
          onSave={() => save.mutate(form)}
          isSaving={save.isPending}
        />
      )}

      {activeTab === 'sepidar' && <SepidarSettings />}

      {activeTab === 'kerman-price' && (
        <KermanPriceSettings
          value={form[KERMAN_PRICE_RULE_SETTING_KEY]}
          onChange={(newValue) => setForm((current) => ({ ...current, [KERMAN_PRICE_RULE_SETTING_KEY]: newValue }))}
          onSave={() => save.mutate(form)}
          isSaving={save.isPending}
        />
      )}

      {activeTab === 'financial-automation' && (
        <div className="a-page-stack a-fade">
          <section className="a-card">
            <div className="a-card-head a-card-head--split">
              <div><h3 className="a-card-title">کد تخفیف اختصاصی مشتریان</h3><p className="a-card-desc">برای هر مشتری یک کد امن و شخصی ساخته می‌شود؛ محدودیت سفارش اول و بازه زمانی در زمان ثبت سفارش کنترل می‌شود.</p></div>
              <button type="button" role="switch" className="a-switch" aria-label="فعال‌سازی کد تخفیف اختصاصی مشتریان" aria-checked={customerDiscount.enabled} onClick={() => updateCustomerDiscount({ ...customerDiscount, enabled: !customerDiscount.enabled })} />
            </div>
            <div className="a-form-grid a-cols--3">
              <div className="a-field"><label className="a-label">نوع تخفیف</label><select className="a-select" value={customerDiscount.kind} onChange={(event) => updateCustomerDiscount({ ...customerDiscount, kind: event.target.value as typeof customerDiscount.kind })}><option value="percent">درصدی</option><option value="fixed">مبلغ ثابت</option><option value="free_shipping">ارسال رایگان</option></select></div>
              <div className="a-field"><label className="a-label">مقدار {customerDiscount.kind === 'percent' ? '(درصد)' : '(تومان)'}</label><input className="a-input a-ltr" type="number" disabled={customerDiscount.kind === 'free_shipping'} value={customerDiscount.value} onChange={(event) => updateCustomerDiscount({ ...customerDiscount, value: Number(event.target.value) })} /></div>
              <div className="a-field"><label className="a-label">پیشوند کد</label><input className="a-input a-ltr" dir="ltr" value={customerDiscount.prefix} onChange={(event) => updateCustomerDiscount({ ...customerDiscount, prefix: event.target.value.toUpperCase() })} /></div>
              <div className="a-field"><label className="a-label">حداقل سفارش (تومان)</label><input className="a-input a-ltr" type="number" value={customerDiscount.minOrderAmount} onChange={(event) => updateCustomerDiscount({ ...customerDiscount, minOrderAmount: Number(event.target.value) })} /></div>
              <div className="a-field"><label className="a-label">سقف تخفیف (خالی = بدون سقف)</label><input className="a-input a-ltr" type="number" value={customerDiscount.maxDiscountAmount ?? ''} onChange={(event) => updateCustomerDiscount({ ...customerDiscount, maxDiscountAmount: event.target.value ? Number(event.target.value) : null })} /></div>
              <div className="a-field"><label className="a-label">دفعات مجاز</label><input className="a-input a-ltr" type="number" min={1} value={customerDiscount.usageLimit} onChange={(event) => updateCustomerDiscount({ ...customerDiscount, usageLimit: Number(event.target.value) })} /></div>
              <IsoMomentInput id="discount-starts" label="شروع اعتبار (خالی = از همین حالا)" iso={customerDiscount.startsAt} defaultTime="00:00" onChange={(startsAt) => updateCustomerDiscount({ ...customerDiscount, startsAt })} />
              <IsoMomentInput id="discount-ends" label="پایان اعتبار (خالی = بدون پایان)" iso={customerDiscount.endsAt} defaultTime="23:59" onChange={(endsAt) => updateCustomerDiscount({ ...customerDiscount, endsAt })} />
              <div className="a-field"><label className="a-label">قواعد</label><label className="a-note"><input type="checkbox" checked={customerDiscount.firstOrderOnly} onChange={(event) => updateCustomerDiscount({ ...customerDiscount, firstOrderOnly: event.target.checked })} /> فقط سفارش اول</label><label className="a-note"><input type="checkbox" checked={customerDiscount.autoGenerate} onChange={(event) => updateCustomerDiscount({ ...customerDiscount, autoGenerate: event.target.checked })} /> ساخت خودکار برای مشتری</label></div>
            </div>
            <div className="mt-4 flex flex-wrap gap-2"><button type="button" className="a-btn a-btn--primary" onClick={() => save.mutate(form)}>ذخیره تنظیمات</button><button type="button" className="a-btn a-btn--secondary" onClick={async () => { try { await save.mutateAsync(form); const res = await api.post<{ message: string }>('/admin/discounts/generate'); toast.ok(res.message); } catch (err) { toast.error((err as Error).message); } }}>ساخت کد برای مشتریان فعلی</button></div>
          </section>

          <section className="a-card">
            <div className="a-card-head a-card-head--split"><div><h3 className="a-card-title">مسیریابی هوشمند مبالغ بالا</h3><p className="a-card-desc">همه واریزی‌های بالاتر از سقف، شماره حساب را پنهان می‌کنند و برای ارسال دستی یا انتخاب هوشمند حساب وارد صف اپراتور می‌شوند.</p></div><button type="button" role="switch" className="a-switch" aria-label="فعال‌سازی مسیریابی هوشمند مبالغ بالا" aria-checked={paymentRouting.enabled} onClick={() => updatePaymentRouting({ ...paymentRouting, enabled: !paymentRouting.enabled })} /></div>
            <div className="a-form-grid a-cols--2"><div className="a-field"><label className="a-label">سقف کنترل (تومان)</label><input className="a-input a-ltr" type="number" value={paymentRouting.thresholdAmount} onChange={(event) => updatePaymentRouting({ ...paymentRouting, thresholdAmount: Number(event.target.value) })} /></div><div className="a-field a-field--full"><label className="a-label">پیام انتظار مشتری</label><textarea className="a-textarea" rows={3} value={paymentRouting.pendingMessage} onChange={(event) => updatePaymentRouting({ ...paymentRouting, pendingMessage: event.target.value })} /></div></div>
            <div className="a-card-head a-card-head--split mt-4"><h4 className="a-card-title">حساب‌های قابل اعلام</h4><button type="button" className="a-btn a-btn--secondary a-btn--xs" onClick={() => updatePaymentRouting({ ...paymentRouting, accounts: [...paymentRouting.accounts, { id: `account-${Date.now()}`, label: 'حساب جدید', bankName: '', holder: '', cardNumber: '', iban: '', accountNumber: '', enabled: true, minAmount: paymentRouting.thresholdAmount, maxAmount: null }] })}>+ افزودن حساب</button></div>
            <div className="a-page-stack">{paymentRouting.accounts.map((account, index) => {
              const updateAccount = (next: PaymentAccountConfig) => updatePaymentRouting({ ...paymentRouting, accounts: paymentRouting.accounts.map((item, itemIndex) => itemIndex === index ? next : item) });
              return <div className="a-card" key={account.id}><div className="a-form-grid a-cols--3"><div className="a-field"><label className="a-label">عنوان</label><input className="a-input" value={account.label} onChange={(event) => updateAccount({ ...account, label: event.target.value })} /></div><div className="a-field"><label className="a-label">بانک</label><input className="a-input" value={account.bankName} onChange={(event) => updateAccount({ ...account, bankName: event.target.value })} /></div><div className="a-field"><label className="a-label">صاحب حساب</label><input className="a-input" value={account.holder} onChange={(event) => updateAccount({ ...account, holder: event.target.value })} /></div><div className="a-field"><label className="a-label">شماره کارت</label><input className="a-input a-ltr" dir="ltr" value={account.cardNumber} onChange={(event) => updateAccount({ ...account, cardNumber: event.target.value })} /></div><div className="a-field"><label className="a-label">شبا</label><input className="a-input a-ltr" dir="ltr" value={account.iban} onChange={(event) => updateAccount({ ...account, iban: event.target.value })} /></div><div className="a-field"><label className="a-label">شماره حساب</label><input className="a-input a-ltr" dir="ltr" value={account.accountNumber} onChange={(event) => updateAccount({ ...account, accountNumber: event.target.value })} /></div></div><div className="mt-3 flex gap-2"><button type="button" className={`a-btn a-btn--xs ${account.enabled ? 'a-btn--primary' : 'a-btn--secondary'}`} onClick={() => updateAccount({ ...account, enabled: !account.enabled })}>{account.enabled ? 'فعال' : 'غیرفعال'}</button><button type="button" className="a-btn a-btn--danger a-btn--xs" onClick={() => updatePaymentRouting({ ...paymentRouting, accounts: paymentRouting.accounts.filter((_, itemIndex) => itemIndex !== index) })}>حذف</button></div></div>;
            })}</div>
            <div className="mt-4"><button type="button" className="a-btn a-btn--primary" onClick={() => save.mutate(form)}>ذخیره مسیریابی مالی</button></div>
          </section>
        </div>
      )}

      {activeTab === 'wallet' && (
        <section className="a-card a-fade">
          <div className="a-card-head"><div><h3 className="a-card-title">تنظیمات کیف پول</h3><p className="a-card-subtitle">محدوده شارژ و امکان پرداخت سفارش با موجودی</p></div></div>
          <div className="a-form-grid a-cols--2">
            <div className="a-field"><label className="a-label">فعال بودن کیف پول</label><select className="a-select" value={form.WALLET_ENABLED ?? 'true'} onChange={e=>setForm({...form,WALLET_ENABLED:e.target.value})}><option value="true">فعال</option><option value="false">غیرفعال</option></select></div>
            <div className="a-field"><label className="a-label">پرداخت سفارش از کیف پول</label><select className="a-select" value={form.WALLET_ORDER_PAYMENT_ENABLED ?? 'true'} onChange={e=>setForm({...form,WALLET_ORDER_PAYMENT_ENABLED:e.target.value})}><option value="true">فعال</option><option value="false">غیرفعال</option></select></div>
            <div className="a-field"><label className="a-label">حداقل شارژ (تومان)</label><input className="a-input a-ltr" type="number" value={form.WALLET_MIN_TOPUP ?? '50000'} onChange={e=>setForm({...form,WALLET_MIN_TOPUP:e.target.value})}/></div>
            <div className="a-field"><label className="a-label">حداکثر شارژ (تومان)</label><input className="a-input a-ltr" type="number" value={form.WALLET_MAX_TOPUP ?? '100000000'} onChange={e=>setForm({...form,WALLET_MAX_TOPUP:e.target.value})}/></div>
          </div>
          <div className="mt-5"><button className="a-btn a-btn--primary" disabled={save.isPending} onClick={()=>save.mutate(form)}>ذخیره تنظیمات کیف پول</button></div>
        </section>
      )}

      {activeTab === 'storefront-filters' && (
        <section className="a-card a-fade">
          <div className="a-card-head a-card-head--split">
            <div>
              <h3 className="a-card-title">فیلترهای قابل مشاهده برای مشتری</h3>
              <p className="a-card-desc">عنوان، ترتیب و وضعیت فیلترهای سریع سایدبار صفحه اصلی را مدیریت کنید.</p>
            </div>
            <button
              type="button"
              className="a-btn a-btn--secondary a-btn--xs"
              onClick={() => updateHomepageFilters([
                ...homepageFilters,
                { id: `filter-${Date.now()}`, type: 'promotion', label: 'فیلتر جدید', enabled: true },
              ])}
            >
              + ساخت فیلتر
            </button>
          </div>

          <div className="a-page-stack">
            {homepageFilters.map((filter, index) => (
              <div className="a-card" key={filter.id}>
                <div className="a-form-grid a-cols--2">
                  <div className="a-field">
                    <label className="a-label">عنوانی که مشتری می‌بیند</label>
                    <input className="a-input" value={filter.label} onChange={(event) => {
                      const next = [...homepageFilters];
                      next[index] = { ...filter, label: event.target.value };
                      updateHomepageFilters(next);
                    }} />
                  </div>
                  <div className="a-field">
                    <label className="a-label">نوع فیلتر</label>
                    <select className="a-select" value={filter.type} onChange={(event) => {
                      const next = [...homepageFilters];
                      next[index] = { ...filter, type: event.target.value as HomepageFilterType };
                      updateHomepageFilters(next);
                    }}>
                      {(Object.entries(HOMEPAGE_FILTER_TYPE_LABELS) as [HomepageFilterType, string][]).map(([value, label]) => (
                        <option key={value} value={value}>{label}</option>
                      ))}
                    </select>
                  </div>
                </div>
                <div className="flex flex-wrap gap-2 mt-4">
                  <button type="button" className={`a-btn a-btn--xs ${filter.enabled ? 'a-btn--primary' : 'a-btn--secondary'}`} onClick={() => {
                    const next = [...homepageFilters];
                    next[index] = { ...filter, enabled: !filter.enabled };
                    updateHomepageFilters(next);
                  }}>{filter.enabled ? 'فعال' : 'غیرفعال'}</button>
                  <button type="button" className="a-btn a-btn--secondary a-btn--xs" disabled={index === 0} onClick={() => {
                    const next = [...homepageFilters];
                    [next[index - 1], next[index]] = [next[index]!, next[index - 1]!];
                    updateHomepageFilters(next);
                  }}>بالاتر</button>
                  <button type="button" className="a-btn a-btn--secondary a-btn--xs" disabled={index === homepageFilters.length - 1} onClick={() => {
                    const next = [...homepageFilters];
                    [next[index], next[index + 1]] = [next[index + 1]!, next[index]!];
                    updateHomepageFilters(next);
                  }}>پایین‌تر</button>
                  <button type="button" className="a-btn a-btn--danger a-btn--xs" onClick={() => updateHomepageFilters(homepageFilters.filter((item) => item.id !== filter.id))}>حذف</button>
                </div>
              </div>
            ))}
            {homepageFilters.length === 0 && <p className="a-note">هیچ فیلتر سریعی برای صفحه اصلی تعریف نشده است.</p>}
          </div>
          <div className="mt-5">
            <button type="button" className="a-btn a-btn--primary" disabled={save.isPending} onClick={() => save.mutate(form)}>
              {save.isPending ? 'در حال ذخیره…' : 'ذخیره فیلترهای صفحه اصلی'}
            </button>
          </div>
        </section>
      )}

      {activeTab === 'general' && (
        <section className="a-card a-fade">
          <div className="a-card-head">
            <h3 className="a-card-title">اطلاعات عمومی فروشگاه</h3>
          </div>
          <div className="a-form-grid a-cols--2">
            {KNOWN_SETTINGS.map((s) => (
                <div className={`a-field ${'textarea' in s && s.textarea ? 'sm:col-span-2' : ''}`} key={s.key}>
                  <label className="a-label">{s.label}</label>
                  {'textarea' in s && s.textarea ? (
                    <textarea
                      className="a-textarea"
                      rows={2}
                      value={form[s.key] ?? ''}
                      onChange={(e) => setForm({ ...form, [s.key]: e.target.value })}
                    />
                  ) : (
                    <input
                      className={`a-input ${'ltr' in s && s.ltr ? 'a-ltr' : ''}`}
                      dir={'ltr' in s && s.ltr ? 'ltr' : 'rtl'}
                      value={form[s.key] ?? ''}
                      onChange={(e) => setForm({ ...form, [s.key]: e.target.value })}
                    />
                  )}
                </div>
            ))}
          </div>
          <p className="a-note mt-3">بنرهای صفحه اصلی از بخش «<Link to="/admin/slides">بنرها (اسلایدر)</Link>» مدیریت می‌شوند.</p>
        </section>
      )}

      {activeTab === 'telegram' && (
        <div className="a-page-stack a-fade">
          <section className="a-card">
            <div className="a-card-head a-card-head--split">
              <div>
                <h3 className="a-card-title">اتصال ربات تلگرام</h3>
                <p className="a-card-desc">توکن BotFather، پروکسی SOCKS اختیاری و مقصدهای اعلان را مدیریت کنید.</p>
              </div>
              <button
                type="button"
                role="switch"
                aria-label="فعال‌سازی ربات تلگرام"
                aria-checked={form.TELEGRAM_ENABLED === 'true'}
                className="a-switch"
                onClick={() => setForm({ ...form, TELEGRAM_ENABLED: form.TELEGRAM_ENABLED === 'true' ? 'false' : 'true' })}
              />
            </div>
            <div className="a-form-grid a-cols--2">
              <div className="a-field">
                <label className="a-label">توکن ربات</label>
                <input
                  className="a-input a-ltr"
                  dir="ltr"
                  type="password"
                  placeholder="123456:ABC…"
                  autoComplete="new-password"
                  value={form.private_TELEGRAM_BOT_TOKEN ?? form.TELEGRAM_BOT_TOKEN ?? ''}
                  onChange={(e) => setForm({ ...form, private_TELEGRAM_BOT_TOKEN: e.target.value })}
                />
              </div>
              <div className="a-field">
                <label className="a-label">پروکسی SOCKS (اختیاری)</label>
                <input
                  className="a-input a-ltr"
                  dir="ltr"
                  placeholder="socks5h://user:pass@127.0.0.1:1080"
                  value={form.TELEGRAM_PROXY_URL ?? ''}
                  onChange={(e) => setForm({ ...form, TELEGRAM_PROXY_URL: e.target.value })}
                />
              </div>
            </div>
            <p className="a-note">ربات را به هر گروه اضافه و اجازه ارسال پیام بدهید. شناسه گروه معمولاً عددی منفی مانند <code>-1001234567890</code> است.</p>
          </section>

          <section className="a-card">
            <div className="a-card-head a-card-head--split">
              <div>
                <h3 className="a-card-title">عملیات مدیریتی داخل ربات</h3>
                <p className="a-card-desc">تأیید مشتری، تغییر وضعیت سفارش و ثبت پرداخت با تأیید دو مرحله‌ای.</p>
              </div>
              <button
                type="button"
                role="switch"
                aria-label="فعال‌سازی عملیات مدیریتی داخل ربات"
                aria-checked={form.TELEGRAM_OPERATIONS_ENABLED === 'true'}
                className="a-switch"
                onClick={() => setForm({
                  ...form,
                  TELEGRAM_OPERATIONS_ENABLED: form.TELEGRAM_OPERATIONS_ENABLED === 'true' ? 'false' : 'true',
                })}
              />
            </div>
            <div className="a-form-grid a-cols--2">
              <div className="a-field">
                <label className="a-label">Telegram User ID مدیران مجاز</label>
                <input
                  className="a-input a-ltr"
                  dir="ltr"
                  placeholder="123456789, 987654321"
                  value={form.TELEGRAM_ALLOWED_USER_IDS ?? ''}
                  onChange={(e) => setForm({ ...form, TELEGRAM_ALLOWED_USER_IDS: e.target.value })}
                />
                <p className="a-note">هر مدیر در ربات دستور <code>/id</code> را بفرستد؛ چند شناسه را با ویرگول جدا کنید.</p>
              </div>
              <div className="a-field">
                <label className="a-label">آدرس Webhook (اختیاری)</label>
                <input
                  className="a-input a-ltr"
                  dir="ltr"
                  placeholder="https://tamasmarket.com/api/telegram/webhook"
                  value={form.TELEGRAM_WEBHOOK_URL ?? ''}
                  onChange={(e) => setForm({ ...form, TELEGRAM_WEBHOOK_URL: e.target.value })}
                />
                <p className="a-note">اگر خالی باشد، آدرس امن سایت به‌صورت خودکار استفاده می‌شود.</p>
              </div>
            </div>
            <div className="flex flex-wrap gap-2 mt-4">
              <button type="button" className="a-btn a-btn--primary" onClick={async () => {
                try {
                  await save.mutateAsync(form);
                  const res = await api.post<{ message: string }>('/admin/telegram/webhook', {
                    ...(form.TELEGRAM_WEBHOOK_URL?.trim() ? { webhookUrl: form.TELEGRAM_WEBHOOK_URL.trim() } : {}),
                  });
                  toast.ok(res.message);
                } catch (err) {
                  toast.error((err as Error).message);
                }
              }}>
                ذخیره و راه‌اندازی عملیات ربات
              </button>
            </div>
            <p className="a-note mt-3">دستورهای ربات: <code>/pending</code> مشتریان در انتظار، <code>/orders</code> آخرین سفارش‌ها و <code>/id</code> شناسه کاربر.</p>
          </section>

          <section className="a-card">
            <div className="a-card-head a-card-head--split">
              <div>
                <h3 className="a-card-title">گروه‌های مقصد</h3>
                <p className="a-card-desc">هر تعداد گروه یا سوپرگروه می‌توانید تعریف کنید.</p>
              </div>
              <button
                type="button"
                className="a-btn a-btn--secondary a-btn--xs"
                onClick={() => updateTelegramGroups([...telegramGroups, { id: `group-${Date.now()}`, name: 'گروه جدید', chatId: '', enabled: true }])}
              >
                + افزودن گروه
              </button>
            </div>

            <div className="a-page-stack">
              {telegramGroups.map((group, index) => (
                <div className="a-card" key={group.id}>
                  <div className="a-form-grid a-cols--2">
                    <div className="a-field">
                      <label className="a-label">نام نمایشی</label>
                      <input className="a-input" value={group.name} onChange={(e) => {
                        const next = [...telegramGroups];
                        next[index] = { ...group, name: e.target.value };
                        updateTelegramGroups(next);
                      }} />
                    </div>
                    <div className="a-field">
                      <label className="a-label">Chat ID</label>
                      <input className="a-input a-ltr" dir="ltr" placeholder="-1001234567890" value={group.chatId} onChange={(e) => {
                        const next = [...telegramGroups];
                        next[index] = { ...group, chatId: e.target.value };
                        updateTelegramGroups(next);
                      }} />
                    </div>
                    <div className="a-field">
                      <label className="a-label">Topic ID (اختیاری)</label>
                      <input className="a-input a-ltr" dir="ltr" type="number" value={group.messageThreadId ?? ''} onChange={(e) => {
                        const next = [...telegramGroups];
                        next[index] = { ...group, messageThreadId: e.target.value ? Number(e.target.value) : undefined };
                        updateTelegramGroups(next);
                      }} />
                    </div>
                    <div className="a-field">
                      <label className="a-label">عملیات</label>
                      <div className="flex flex-wrap gap-2">
                        <button type="button" className={`a-btn a-btn--xs ${group.enabled ? 'a-btn--primary' : 'a-btn--secondary'}`} onClick={() => {
                          const next = [...telegramGroups];
                          next[index] = { ...group, enabled: !group.enabled };
                          updateTelegramGroups(next);
                        }}>{group.enabled ? 'فعال' : 'غیرفعال'}</button>
                        <button type="button" className="a-btn a-btn--secondary a-btn--xs" onClick={async () => {
                          try {
                            await save.mutateAsync(form);
                            const res = await api.post<{ message: string }>('/admin/telegram/test', { groupId: group.id });
                            toast.ok(res.message);
                          } catch (err) {
                            toast.error((err as Error).message);
                          }
                        }}>ذخیره و تست</button>
                        <button type="button" className="a-btn a-btn--danger a-btn--xs" onClick={() => {
                          updateTelegramGroups(telegramGroups.filter((item) => item.id !== group.id));
                          if (form.TELEGRAM_BACKUP_GROUP_ID === group.id) {
                            setForm((current) => ({ ...current, TELEGRAM_BACKUP_GROUP_ID: '' }));
                          }
                          const nextRoutes = { ...telegramRoutes };
                          (Object.keys(nextRoutes) as TelegramEvent[]).forEach((event) => {
                            nextRoutes[event] = nextRoutes[event]?.filter((id) => id !== group.id);
                          });
                          updateTelegramRoutes(nextRoutes);
                        }}>حذف</button>
                      </div>
                    </div>
                  </div>
                </div>
              ))}
              {telegramGroups.length === 0 && <p className="a-note">هنوز گروهی تعریف نشده است.</p>}
            </div>
          </section>

          <section className="a-card">
            <div className="a-card-head a-card-head--split">
              <div>
                <h3 className="a-card-title">بکاپ روزانه دیتابیس (تلگرام و فضای ابری)</h3>
                <p className="a-card-desc">هر روز یک خروجی فشرده و کامل از جداول دیتابیس ساخته می‌شود؛ یک نسخه در فضای ذخیره‌سازی ابری (بخش خصوصی) نگه داشته و یک نسخه به گروه خصوصی تلگرام ارسال می‌شود. این کلید فقط ارسال تلگرام را روشن و خاموش می‌کند.</p>
              </div>
              <button
                type="button"
                role="switch"
                aria-label="فعال‌سازی بکاپ روزانه تلگرام"
                aria-checked={form.TELEGRAM_BACKUP_ENABLED === 'true'}
                className="a-switch"
                onClick={() => setForm({
                  ...form,
                  TELEGRAM_BACKUP_ENABLED: form.TELEGRAM_BACKUP_ENABLED === 'true' ? 'false' : 'true',
                })}
              />
            </div>

            <div className="a-form-grid a-cols--2">
              <div className="a-field">
                <label className="a-label">گروه مقصد بکاپ</label>
                <select
                  className="a-select"
                  value={form.TELEGRAM_BACKUP_GROUP_ID ?? ''}
                  onChange={(event) => setForm({ ...form, TELEGRAM_BACKUP_GROUP_ID: event.target.value })}
                >
                  <option value="">انتخاب گروه خصوصی</option>
                  {telegramGroups.map((group) => (
                    <option value={group.id} key={group.id} disabled={!group.enabled || !group.chatId.trim()}>
                      {group.name}{!group.chatId.trim() ? ' — شناسه گروه وارد نشده' : !group.enabled ? ' — غیرفعال' : ''}
                    </option>
                  ))}
                </select>
                <p className="a-note">همه گروه‌ها نمایش داده می‌شوند. برای ارسال بکاپ، گروه باید فعال و دارای Chat ID باشد. فایل حاوی اطلاعات حساس است؛ مقصد را گروه خصوصی مدیران انتخاب کنید.</p>
                {telegramGroups.filter((group) => !group.enabled && group.chatId.trim()).map((group) => (
                  <button
                    key={group.id}
                    type="button"
                    className="a-btn a-btn--secondary a-btn--xs mt-2"
                    onClick={() => setForm((current) => ({
                      ...current,
                      TELEGRAM_GROUPS: JSON.stringify(parseJsonSetting<TelegramGroup[]>(current.TELEGRAM_GROUPS, []).map((item) =>
                        item.id === group.id ? { ...item, enabled: true } : item,
                      )),
                      TELEGRAM_BACKUP_GROUP_ID: group.id,
                    }))}
                  >
                    فعال‌سازی و انتخاب «{group.name}» برای بکاپ
                  </button>
                ))}
                {form.TELEGRAM_BACKUP_GROUP_ID && !backupTargetReady && (
                  <p className="a-note settings-note--danger" role="alert">گروه انتخاب‌شده آماده ارسال نیست؛ آن را فعال کنید و Chat ID را بررسی کنید.</p>
                )}
              </div>
              <div className="a-field">
                <label className="a-label">زمان ارسال روزانه</label>
                <input
                  className="a-input a-ltr"
                  dir="ltr"
                  type="time"
                  value={form.TELEGRAM_BACKUP_TIME ?? '03:00'}
                  onChange={(event) => setForm({ ...form, TELEGRAM_BACKUP_TIME: event.target.value })}
                />
                <p className="a-note">زمان بر اساس منطقه زمانی تهران محاسبه می‌شود.</p>
              </div>
              <div className="a-field">
                <label className="a-label">نگهداری نسخه محلی (روز)</label>
                <input
                  className="a-input a-ltr"
                  dir="ltr"
                  type="number"
                  min={0}
                  max={30}
                  value={form.TELEGRAM_BACKUP_RETENTION_DAYS ?? '3'}
                  onChange={(event) => setForm({ ...form, TELEGRAM_BACKUP_RETENTION_DAYS: event.target.value })}
                />
                <p className="a-note">بین صفر تا ۳۰ روز؛ صفر یعنی فایل پس از ارسال از سرور حذف شود.</p>
              </div>
              <div className="a-field">
                <label className="a-label">آخرین وضعیت</label>
                <div className="flex flex-wrap items-center gap-2">
                  <span className={`a-badge ${
                    form.TELEGRAM_BACKUP_LAST_STATUS === 'success' ? 'a-badge--success'
                      : form.TELEGRAM_BACKUP_LAST_STATUS === 'error' ? 'a-badge--danger'
                        : form.TELEGRAM_BACKUP_LAST_STATUS === 'running' ? 'a-badge--info'
                          : 'a-badge--neutral'
                  }`}>
                    {form.TELEGRAM_BACKUP_LAST_STATUS === 'success' ? 'موفق'
                      : form.TELEGRAM_BACKUP_LAST_STATUS === 'error' ? 'ناموفق'
                        : form.TELEGRAM_BACKUP_LAST_STATUS === 'running' ? 'در حال اجرا'
                          : 'هنوز اجرا نشده'}
                  </span>
                  {form.TELEGRAM_BACKUP_LAST_SENT_AT && (
                    <span className="a-note">{new Date(form.TELEGRAM_BACKUP_LAST_SENT_AT).toLocaleString('fa-IR')}</span>
                  )}
                </div>
                {form.TELEGRAM_BACKUP_LAST_FILE && (
                  <p className="a-note a-ltr" dir="ltr">
                    {form.TELEGRAM_BACKUP_LAST_FILE} · {Math.max(1, Math.round(Number(form.TELEGRAM_BACKUP_LAST_SIZE ?? 0) / 1024))} KB
                  </p>
                )}
                {form.TELEGRAM_BACKUP_LAST_ERROR && <p className="a-note settings-note--danger">{form.TELEGRAM_BACKUP_LAST_ERROR}</p>}
              </div>
            </div>

            <div className="a-form-grid a-cols--2 mt-4">
              <div className="a-field">
                <div className="a-option-row">
                  <div className="a-option-copy">
                    <div className="a-option-title">نگهداری بکاپ در فضای ابری</div>
                    <div className="a-option-desc">در همان باکت تصاویر سایت، زیر مسیر خصوصی <code dir="ltr">private/backups/database/</code>؛ لینک عمومی ندارد.</div>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-label="نگهداری بکاپ دیتابیس در فضای ابری"
                    aria-checked={storageBackupOn}
                    className="a-switch"
                    onClick={() => setForm({ ...form, DATABASE_BACKUP_STORAGE_ENABLED: storageBackupOn ? 'false' : 'true' })}
                  />
                </div>
              </div>
              <div className="a-field">
                <label className="a-label">نگهداری در فضای ابری (روز)</label>
                <input
                  className="a-input a-ltr"
                  dir="ltr"
                  type="number"
                  min={1}
                  max={365}
                  value={form.DATABASE_BACKUP_STORAGE_RETENTION_DAYS ?? '30'}
                  onChange={(event) => setForm({ ...form, DATABASE_BACKUP_STORAGE_RETENTION_DAYS: event.target.value })}
                />
                <p className="a-note">بکاپ‌های قدیمی‌تر از این تعداد روز از فضای ابری پاک می‌شوند (۱ تا ۳۶۵).</p>
              </div>
              <div className="a-field">
                <label className="a-label">آخرین نسخهٔ فضای ابری</label>
                {form.DATABASE_BACKUP_STORAGE_LAST_KEY ? (
                  <p className="a-note a-ltr" dir="ltr">
                    {form.DATABASE_BACKUP_STORAGE_LAST_KEY.split('/').pop()}
                    {form.DATABASE_BACKUP_STORAGE_LAST_AT ? ` · ${new Date(form.DATABASE_BACKUP_STORAGE_LAST_AT).toLocaleString('fa-IR')}` : ''}
                  </p>
                ) : <p className="a-note">هنوز نسخه‌ای در فضای ابری ذخیره نشده است.</p>}
                {form.DATABASE_BACKUP_STORAGE_LAST_ERROR && <p className="a-note settings-note--danger">{form.DATABASE_BACKUP_STORAGE_LAST_ERROR}</p>}
              </div>
            </div>

            <div className="flex flex-wrap gap-2 mt-4">
              <button
                type="button"
                className="a-btn a-btn--primary"
                disabled={telegramBackupSending || save.isPending || (!backupTargetReady && !storageBackupOn)}
                onClick={async () => {
                  setTelegramBackupSending(true);
                  try {
                    await save.mutateAsync(form);
                    const result = await api.post<{ message: string }>('/admin/telegram/backup/run');
                    toast.ok(result.message);
                    await qc.invalidateQueries({ queryKey: ['admin', 'settings'] });
                  } catch (error) {
                    toast.error((error as Error).message);
                    await qc.invalidateQueries({ queryKey: ['admin', 'settings'] });
                  } finally {
                    setTelegramBackupSending(false);
                  }
                }}
              >
                {telegramBackupSending ? 'در حال ساخت و ارسال…' : 'ذخیره و گرفتن بکاپ الآن'}
              </button>
            </div>
          </section>

          <section className="a-card">
            <div className="a-card-head">
              <h3 className="a-card-title">مسیریابی اعلان‌ها</h3>
              <p className="a-card-desc">برای هر نوع اعلان، یک یا چند گروه را انتخاب کنید.</p>
            </div>
            <div className="a-table-wrap">
              <table className="a-table">
                <thead><tr><th>اعلان</th>{telegramGroups.map((group) => <th key={group.id}>{group.name}</th>)}</tr></thead>
                <tbody>
                  {(Object.keys(TELEGRAM_EVENT_LABELS) as TelegramEvent[]).map((event) => (
                    <tr key={event}>
                      <td>{TELEGRAM_EVENT_LABELS[event]}</td>
                      {telegramGroups.map((group) => {
                        // Until groups are picked for it, this warning goes where new orders go (as on the server).
                        const routed = telegramRoutes[event] ?? (event === 'supplier.list_problem' ? telegramRoutes['order.created'] : undefined) ?? [];
                        const checked = routed.includes(group.id);
                        return <td key={group.id}><input type="checkbox" checked={checked} onChange={() => {
                          const ids = new Set(routed);
                          if (checked) ids.delete(group.id); else ids.add(group.id);
                          updateTelegramRoutes({ ...telegramRoutes, [event]: [...ids] });
                        }} /></td>;
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      )}

      {activeTab === 'customer-telegram' && (
        <div className="a-page-stack a-fade">
          <section className="a-card">
            <div className="a-card-head a-card-head--split">
              <div>
                <h3 className="a-card-title">ربات اختصاصی مشتریان</h3>
                <p className="a-card-desc">ربات مستقل برای اتصال امن حساب مشتری، پیگیری سفارش و دریافت اعلان‌ها.</p>
              </div>
              <button
                type="button"
                role="switch"
                aria-label="فعال‌سازی ربات مشتریان"
                aria-checked={form.CUSTOMER_TELEGRAM_ENABLED === 'true'}
                className="a-switch"
                onClick={() => setForm({ ...form, CUSTOMER_TELEGRAM_ENABLED: form.CUSTOMER_TELEGRAM_ENABLED === 'true' ? 'false' : 'true' })}
              />
            </div>
            <div className="a-grid a-grid--3 a-gap--4">
              <div className="a-stat"><span className="a-stat__label">حساب‌های متصل</span><strong className="a-stat__value">{(customerTelegramStats.data?.linked ?? 0).toLocaleString('fa-IR')}</strong></div>
              <div className="a-stat"><span className="a-stat__label">اعلان فعال</span><strong className="a-stat__value">{(customerTelegramStats.data?.notificationsEnabled ?? 0).toLocaleString('fa-IR')}</strong></div>
              <div className="a-stat"><span className="a-stat__label">وضعیت</span><strong className="a-stat__value">{form.CUSTOMER_TELEGRAM_ENABLED === 'true' ? 'فعال' : 'غیرفعال'}</strong></div>
            </div>
          </section>

          <section className="a-card">
            <div className="a-card-head">
              <h3 className="a-card-title">اتصال به BotFather</h3>
              <p className="a-card-desc">این توکن باید متعلق به ربات مشتریان باشد و با ربات مدیریتی مشترک نباشد.</p>
            </div>
            <div className="a-form-grid a-cols--2">
              <div className="a-field">
                <label className="a-label">توکن ربات مشتریان</label>
                <input className="a-input a-ltr" dir="ltr" type="password" autoComplete="new-password" placeholder="123456:ABC…" value={form.private_CUSTOMER_TELEGRAM_BOT_TOKEN ?? ''} onChange={(e) => setForm({ ...form, private_CUSTOMER_TELEGRAM_BOT_TOKEN: e.target.value })} />
              </div>
              <div className="a-field">
                <label className="a-label">نام کاربری ربات</label>
                <input className="a-input a-ltr" dir="ltr" placeholder="TamasMarketBot" value={form.CUSTOMER_TELEGRAM_BOT_USERNAME ?? ''} onChange={(e) => setForm({ ...form, CUSTOMER_TELEGRAM_BOT_USERNAME: e.target.value.replace(/^@/, '') })} />
                <p className="a-note">هنگام تست یا راه‌اندازی webhook به‌صورت خودکار از تلگرام دریافت می‌شود.</p>
              </div>
              <div className="a-field">
                <label className="a-label">آدرس Webhook</label>
                <input className="a-input a-ltr" dir="ltr" placeholder="https://tamasmarket.com/api/telegram/customer/webhook" value={form.CUSTOMER_TELEGRAM_WEBHOOK_URL ?? ''} onChange={(e) => setForm({ ...form, CUSTOMER_TELEGRAM_WEBHOOK_URL: e.target.value })} />
              </div>
              <div className="a-field">
                <label className="a-label">پروکسی SOCKS (اختیاری)</label>
                <input className="a-input a-ltr" dir="ltr" placeholder="socks5h://127.0.0.1:1080" value={form.CUSTOMER_TELEGRAM_PROXY_URL ?? ''} onChange={(e) => setForm({ ...form, CUSTOMER_TELEGRAM_PROXY_URL: e.target.value })} />
              </div>
              <div className="a-field">
                <label className="a-label">آدرس فروشگاه</label>
                <input className="a-input a-ltr" dir="ltr" placeholder="https://tamasmarket.com" value={form.CUSTOMER_TELEGRAM_SITE_URL ?? ''} onChange={(e) => setForm({ ...form, CUSTOMER_TELEGRAM_SITE_URL: e.target.value })} />
              </div>
              <div className="a-field">
                <label className="a-label">لینک پشتیبانی (اختیاری)</label>
                <input className="a-input a-ltr" dir="ltr" placeholder="https://t.me/tamasmarket_support" value={form.CUSTOMER_TELEGRAM_SUPPORT_URL ?? ''} onChange={(e) => setForm({ ...form, CUSTOMER_TELEGRAM_SUPPORT_URL: e.target.value })} />
              </div>
            </div>
            <div className="flex flex-wrap gap-2 mt-4">
              <button type="button" className="a-btn a-btn--secondary" disabled={save.isPending} onClick={async () => {
                try {
                  await save.mutateAsync(form);
                  const res = await api.post<{ message: string; botUsername: string }>('/admin/customer-telegram/test');
                  setForm((current) => ({ ...current, CUSTOMER_TELEGRAM_BOT_USERNAME: res.botUsername }));
                  toast.ok(res.message);
                } catch (err) { toast.error((err as Error).message); }
              }}>ذخیره و تست اتصال</button>
              <button type="button" className="a-btn a-btn--primary" disabled={save.isPending} onClick={async () => {
                try {
                  await save.mutateAsync(form);
                  const res = await api.post<{ message: string; botUsername: string }>('/admin/customer-telegram/webhook', {
                    ...(form.CUSTOMER_TELEGRAM_WEBHOOK_URL?.trim() ? { webhookUrl: form.CUSTOMER_TELEGRAM_WEBHOOK_URL.trim() } : {}),
                  });
                  setForm((current) => ({ ...current, CUSTOMER_TELEGRAM_BOT_USERNAME: res.botUsername }));
                  toast.ok(res.message);
                  void customerTelegramStats.refetch();
                } catch (err) { toast.error((err as Error).message); }
              }}>ذخیره و راه‌اندازی کامل ربات</button>
            </div>
          </section>

          <section className="a-card">
            <div className="a-card-head a-card-head--split">
              <div><h3 className="a-card-title">ربات داخلی بله</h3><p className="a-card-desc">سرویس داخلی کنار تلگرام؛ اتصال امن حساب، پیگیری سفارش، کیف پول و اعلان‌های مالی.</p></div>
              <button type="button" role="switch" className="a-switch" aria-label="فعال‌سازی ربات بله" aria-checked={form.CUSTOMER_BALE_ENABLED === 'true'} onClick={() => setForm({ ...form, CUSTOMER_BALE_ENABLED: form.CUSTOMER_BALE_ENABLED === 'true' ? 'false' : 'true' })} />
            </div>
            <div className="a-form-grid a-cols--2">
              <div className="a-field"><label className="a-label">توکن ربات بله</label><input className="a-input a-ltr" dir="ltr" type="password" value={form.private_CUSTOMER_BALE_BOT_TOKEN ?? ''} onChange={(event) => setForm({ ...form, private_CUSTOMER_BALE_BOT_TOKEN: event.target.value })} /></div>
              <div className="a-field"><label className="a-label">نام کاربری ربات</label><input className="a-input a-ltr" dir="ltr" value={form.CUSTOMER_BALE_BOT_USERNAME ?? ''} onChange={(event) => setForm({ ...form, CUSTOMER_BALE_BOT_USERNAME: event.target.value.replace(/^@/, '') })} /></div>
              <div className="a-field"><label className="a-label">کلید محرمانه مسیر webhook</label><input className="a-input a-ltr" dir="ltr" type="password" value={form.private_CUSTOMER_BALE_WEBHOOK_SECRET ?? ''} onChange={(event) => setForm({ ...form, private_CUSTOMER_BALE_WEBHOOK_SECRET: event.target.value })} placeholder="یک رشته تصادفی طولانی" /></div>
              <div className="a-field"><label className="a-label">آدرس پایه webhook (اختیاری)</label><input className="a-input a-ltr" dir="ltr" value={form.CUSTOMER_BALE_WEBHOOK_URL ?? ''} onChange={(event) => setForm({ ...form, CUSTOMER_BALE_WEBHOOK_URL: event.target.value })} placeholder="https://.../api/bale/customer/webhook" /><p className="a-note">مسیر محرمانه فقط در سرور افزوده می‌شود و در تنظیمات عمومی نمایش داده نمی‌شود.</p></div>
            </div>
            <div className="mt-4 flex gap-2"><button type="button" className="a-btn a-btn--secondary" onClick={async () => { try { await save.mutateAsync(form); const res = await api.post<{ message: string; botUsername: string }>('/admin/customer-bale/test'); setForm((current) => ({ ...current, CUSTOMER_BALE_BOT_USERNAME: res.botUsername })); toast.ok(res.message); } catch (err) { toast.error((err as Error).message); } }}>ذخیره و تست بله</button><button type="button" className="a-btn a-btn--primary" onClick={async () => { try { await save.mutateAsync(form); const webhookUrl = (form.CUSTOMER_BALE_WEBHOOK_URL ?? '').trim(); const res = await api.post<{ message: string }>('/admin/customer-bale/webhook', webhookUrl ? { webhookUrl } : {}); toast.ok(res.message); } catch (err) { toast.error((err as Error).message); } }}>راه‌اندازی webhook بله</button></div>
          </section>

          <section className="a-card">
            <div className="a-card-head">
              <h3 className="a-card-title">متن‌ها و پاپ‌آپ اتصال</h3>
              <p className="a-card-desc">این پاپ‌آپ پس از ورود مشتری تا زمان اتصال حساب نمایش داده می‌شود.</p>
            </div>
            <div className="a-form-grid a-cols--2">
              <div className="a-field">
                <label className="a-label">عنوان پاپ‌آپ</label>
                <input className="a-input" value={form.CUSTOMER_TELEGRAM_POPUP_TITLE ?? ''} placeholder="اتصال به ربات تلگرام تماس مارکت" onChange={(e) => setForm({ ...form, CUSTOMER_TELEGRAM_POPUP_TITLE: e.target.value })} />
              </div>
              <div className="a-field">
                <label className="a-label">متن دکمه</label>
                <input className="a-input" value={form.CUSTOMER_TELEGRAM_POPUP_BUTTON ?? ''} placeholder="اتصال امن به تلگرام" onChange={(e) => setForm({ ...form, CUSTOMER_TELEGRAM_POPUP_BUTTON: e.target.value })} />
              </div>
              <div className="a-field a-field--full">
                <label className="a-label">توضیح پاپ‌آپ</label>
                <textarea className="a-textarea" rows={3} value={form.CUSTOMER_TELEGRAM_POPUP_TEXT ?? ''} placeholder="برای دریافت وضعیت سفارش، پرداخت و اعتبار…" onChange={(e) => setForm({ ...form, CUSTOMER_TELEGRAM_POPUP_TEXT: e.target.value })} />
              </div>
              <div className="a-field a-field--full">
                <label className="a-label">پیام خوش‌آمدگویی ربات</label>
                <textarea className="a-textarea" rows={3} value={form.CUSTOMER_TELEGRAM_WELCOME ?? ''} placeholder="به ربات مشتریان تماس مارکت خوش آمدید…" onChange={(e) => setForm({ ...form, CUSTOMER_TELEGRAM_WELCOME: e.target.value })} />
              </div>
            </div>
          </section>

          <section className="a-card">
            <div className="a-card-head">
              <h3 className="a-card-title">اعلان‌های قابل ارسال</h3>
              <p className="a-card-desc">خاموش‌کردن هر مورد در اینجا برای همه مشتریان اعمال می‌شود؛ مشتری نیز داخل ربات انتخاب شخصی دارد.</p>
            </div>
            <div className="a-form-grid a-cols--2">
              {(Object.keys(CUSTOMER_TELEGRAM_EVENT_LABELS) as CustomerTelegramEvent[]).map((event) => {
                const enabled = customerTelegramEvents[event] !== false;
                return (
                  <div className="a-card a-card-head--split" key={event}>
                    <div><strong>{CUSTOMER_TELEGRAM_EVENT_LABELS[event]}</strong><div className="a-note a-ltr">{event}</div></div>
                    <button type="button" role="switch" aria-label={CUSTOMER_TELEGRAM_EVENT_LABELS[event]} aria-checked={enabled} className="a-switch" onClick={() => updateCustomerTelegramEvents({ ...customerTelegramEvents, [event]: !enabled })} />
                  </div>
                );
              })}
            </div>
            <div className="mt-4">
              <button type="button" className="a-btn a-btn--primary" disabled={save.isPending} onClick={() => save.mutate(form)}>ذخیره تنظیمات اعلان‌ها</button>
            </div>
          </section>

          <section className="a-card">
            <div className="a-card-head"><h3 className="a-card-title">روش اتصال و امنیت</h3></div>
            <ol className="a-note settings-steps">
              <li>مشتری بعد از ورود، لینک یک‌بارمصرف ۱۰ دقیقه‌ای دریافت می‌کند.</li>
              <li>ربات لینک را به همان حساب سایت متصل می‌کند؛ یا شماره تماس متعلق به خود کاربر را می‌پذیرد.</li>
              <li>هر حساب تلگرام فقط به یک مشتری متصل می‌شود و webhook با کلید محرمانه Telegram اعتبارسنجی می‌شود.</li>
            </ol>
          </section>

          <section className="a-card">
            <div className="a-card-head">
              <h3 className="a-card-title">ارسال اعلان همگانی</h3>
              <p className="a-card-desc">برای جشنواره یا اطلاعیه مهم؛ فقط به مشتریانی می‌رسد که اعلان پیشنهادها را فعال نگه داشته‌اند.</p>
            </div>
            <div className="a-form-grid a-cols--2">
              <div className="a-field">
                <label className="a-label">عنوان اعلان</label>
                <input className="a-input" maxLength={150} value={customerTelegramBroadcast.title} onChange={(e) => setCustomerTelegramBroadcast((current) => ({ ...current, title: e.target.value }))} />
              </div>
              <div className="a-field a-field--full">
                <label className="a-label">متن اعلان</label>
                <textarea className="a-textarea" rows={4} maxLength={3500} value={customerTelegramBroadcast.message} onChange={(e) => setCustomerTelegramBroadcast((current) => ({ ...current, message: e.target.value }))} />
              </div>
            </div>
            <div className="mt-4">
              <button type="button" className="a-btn a-btn--primary" disabled={customerTelegramBroadcasting || customerTelegramBroadcast.title.trim().length < 2 || customerTelegramBroadcast.message.trim().length < 3} onClick={async () => {
                setCustomerTelegramBroadcasting(true);
                try {
                  const res = await api.post<{ message: string }>('/admin/customer-telegram/broadcast', customerTelegramBroadcast);
                  toast.ok(res.message);
                  setCustomerTelegramBroadcast({ title: '', message: '' });
                } catch (err) { toast.error((err as Error).message); }
                finally { setCustomerTelegramBroadcasting(false); }
              }}>{customerTelegramBroadcasting ? 'در حال ارسال…' : 'ارسال به مشتریان متصل'}</button>
            </div>
          </section>
        </div>
      )}

      {activeTab === 'arvan' && (
        <div className="a-page-stack a-fade">
          <section className="a-card">
            <div className="a-card-head a-card-head--split">
              <div>
                <h3 className="a-card-title">اتصال تحلیل کاربران به اروان کلاد</h3>
                <p className="a-card-desc">آمار بازدیدکنندگان و مصرف CDN مستقیماً از API نسخه ۴ اروان دریافت می‌شود.</p>
              </div>
              <span className="a-badge a-badge--brand">CDN API 4.0</span>
            </div>

            <div className="a-form-grid a-cols--2">
              <div className="a-field">
                <label className="a-label">دامنه متصل به CDN</label>
                <input
                  className="a-input a-ltr"
                  dir="ltr"
                  placeholder="tamasmarket.com"
                  value={form.ARVAN_CDN_DOMAIN ?? form.custom_domain ?? ''}
                  onChange={(e) => setForm({ ...form, ARVAN_CDN_DOMAIN: e.target.value })}
                />
              </div>
              <div className="a-field">
                <label className="a-label">آدرس API</label>
                <input
                  className="a-input a-ltr"
                  dir="ltr"
                  placeholder="https://napi.arvancloud.ir/cdn/4.0"
                  value={form.ARVAN_CDN_API_BASE ?? 'https://napi.arvancloud.ir/cdn/4.0'}
                  onChange={(e) => setForm({ ...form, ARVAN_CDN_API_BASE: e.target.value })}
                />
              </div>
              <div className="a-field">
                <label className="a-label">API Key</label>
                <input
                  className="a-input a-ltr"
                  dir="ltr"
                  type="password"
                  autoComplete="new-password"
                  placeholder="کلید ماشین‌کاربر اروان"
                  value={form.private_ARVAN_API_KEY ?? form.ARVAN_API_KEY ?? ''}
                  onChange={(e) => setForm({ ...form, private_ARVAN_API_KEY: e.target.value })}
                />
              </div>
              <div className="a-field">
                <label className="a-label">Secret Key (در صورت وجود)</label>
                <input
                  className="a-input a-ltr"
                  dir="ltr"
                  type="password"
                  autoComplete="new-password"
                  placeholder="اختیاری"
                  value={form.private_ARVAN_SECRET_KEY ?? form.ARVAN_SECRET_KEY ?? ''}
                  onChange={(e) => setForm({ ...form, private_ARVAN_SECRET_KEY: e.target.value })}
                />
              </div>
            </div>

            <div className="mt-5 flex flex-wrap items-center gap-3">
              <button
                type="button"
                className="a-btn a-btn--primary"
                disabled={save.isPending}
                onClick={async () => {
                  try {
                    await save.mutateAsync(form);
                    const result = await api.post<{ message: string }>('/admin/analytics/arvan/test');
                    toast.ok(result.message);
                    void qc.invalidateQueries({ queryKey: ['admin', 'arvan-analytics'] });
                  } catch (error) {
                    toast.error((error as Error).message);
                  }
                }}
              >
                {save.isPending ? 'در حال بررسی…' : 'ذخیره و بررسی اتصال'}
              </button>
              <p className="a-note m-0">کلیدها فقط توسط بک‌اند استفاده می‌شوند و در درخواست‌های مستقیم مرورگر به اروان ارسال نمی‌شوند.</p>
            </div>
          </section>

          <section className="a-card">
            <h3 className="a-card-title">دسترسی لازم در اروان</h3>
            <p className="a-card-desc mt-2 leading-7">
              برای ماشین‌کاربر، دسترسی خواندن دامنه و گزارش‌های CDN را فعال کنید. API رسمی CDN برای هویت‌سنجی یک مقدار
              Authorization می‌گیرد؛ اگر پنل شما یک جفت Key/Secret نمایش می‌دهد، هر دو را وارد کنید تا اتصال به‌صورت خودکار بررسی شود.
            </p>
          </section>

          <section className="a-card">
            <div className="a-card-head a-card-head--split">
              <div>
                <h3 className="a-card-title">لینک‌های قابل رهگیری جذب مشتری</h3>
                <p className="a-card-desc">برای هر کانال یک لینک اختصاصی بسازید؛ سفارش‌های ورودی با همان منبع در داشبورد ثبت می‌شوند.</p>
              </div>
              <button
                type="button"
                className="a-btn a-btn--secondary a-btn--xs"
                onClick={() => updateAttributionChannels([...attributionChannels, { id: `source-${Date.now()}`, label: 'منبع جدید', color: '#a78bfa' }])}
              >
                + افزودن منبع
              </button>
            </div>

            <div className="a-page-stack">
              {attributionChannels.map((channel, index) => {
                const origin = typeof window === 'undefined' ? 'https://tamasmarket.com' : window.location.origin;
                const trackingUrl = `${origin}/?utm_source=${encodeURIComponent(channel.id)}&utm_medium=share`;
                return (
                  <div className="a-card attribution-channel-row" key={`${channel.id}-${index}`}>
                    <div className="a-form-grid a-cols--2">
                      <div className="a-field">
                        <label className="a-label">نام نمایشی</label>
                        <input className="a-input" value={channel.label} onChange={(event) => {
                          const next = [...attributionChannels];
                          next[index] = { ...channel, label: event.target.value };
                          updateAttributionChannels(next);
                        }} />
                      </div>
                      <div className="a-field">
                        <label className="a-label">مقدار utm_source</label>
                        <input className="a-input a-ltr" dir="ltr" value={channel.id} onChange={(event) => {
                          const next = [...attributionChannels];
                          next[index] = { ...channel, id: event.target.value.toLowerCase().replace(/[^a-z0-9_-]/g, '') };
                          updateAttributionChannels(next);
                        }} />
                      </div>
                      <div className="a-field sm:col-span-2">
                        <label className="a-label">لینک اشتراک‌گذاری</label>
                        <div className="flex flex-col gap-2 sm:flex-row">
                          <input className="a-input a-ltr a-grow" dir="ltr" readOnly value={trackingUrl} />
                          <input type="color" className="attribution-color" value={channel.color} aria-label="رنگ نمودار" onChange={(event) => {
                            const next = [...attributionChannels];
                            next[index] = { ...channel, color: event.target.value };
                            updateAttributionChannels(next);
                          }} />
                          <button type="button" className="a-btn a-btn--secondary a-btn--xs" onClick={async () => {
                            await navigator.clipboard.writeText(trackingUrl);
                            toast.ok('لینک رهگیری کپی شد.');
                          }}>کپی لینک</button>
                          {channel.id !== 'direct' && <button type="button" className="a-btn a-btn--danger a-btn--xs" onClick={() => updateAttributionChannels(attributionChannels.filter((_, itemIndex) => itemIndex !== index))}>حذف</button>}
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
            <p className="a-note">پارامترهای استاندارد <code>utm_source</code>، <code>utm_medium</code> و <code>utm_campaign</code> پشتیبانی می‌شوند و انتساب اولین ورودی تا ۹۰ روز نگهداری می‌شود.</p>
          </section>
        </div>
      )}

      {activeTab === 'tools' && (
        <div className="a-page-stack a-fade">
          <p className="a-note">
            تست ارسال پیامک و درگاه‌ها در صفحهٔ <Link to="/admin/sms">پیامک هوشمند</Link> انجام می‌شود.
          </p>

          {/* Extra Config Keys Card */}
          <section className="a-card">
            <div className="a-card-head">
              <h3 className="a-card-title">کلیدهای پیکربندی دلخواه</h3>
            </div>
            <p className="a-note">
              کلیدهای با پیشوند <code>private_</code> فقط در سمت سرور و پنل مدیریت قابل استفاده هستند.
            </p>

            <div className="a-page-stack">
              {extraKeys.map((key) => (
                <div key={key} className="a-key-row">
                  <input className="a-input a-key-row__key a-ltr" dir="ltr" value={key} readOnly aria-label="کلید" />
                  <input
                    className="a-input a-grow"
                    aria-label={`مقدار ${key}`}
                    value={form[key] ?? ''}
                    onChange={(e) => setForm({ ...form, [key]: e.target.value })}
                  />
                  <button
                    type="button"
                    className="a-btn a-btn--danger a-btn--xs"
                    aria-label={`حذف کلید ${key}`}
                    onClick={() => setPendingKeyDelete(key)}
                  >
                    حذف
                  </button>
                </div>
              ))}
              {extraKeys.length === 0 && <AdminState kind="empty" noun="کلید دلخواه" compact />}
            </div>

            <div className="a-key-row a-key-row--new">
              <input
                className="a-input a-key-row__key a-ltr"
                dir="ltr"
                placeholder="کلید جدید"
                aria-label="کلید جدید"
                value={newKey}
                onChange={(e) => setNewKey(e.target.value)}
              />
              <input
                className="a-input a-grow"
                placeholder="مقدار"
                aria-label="مقدار کلید جدید"
                value={newValue}
                onChange={(e) => setNewValue(e.target.value)}
              />
              <button
                type="button"
                className="a-btn a-btn--secondary a-btn--xs"
                onClick={() => {
                  const k = newKey.trim();
                  if (!k) return;
                  setForm({ ...form, [k]: newValue });
                  setNewKey('');
                  setNewValue('');
                }}
              >
                + افزودن
              </button>
            </div>
          </section>
        </div>
      )}

      {activeTab === 'crm' && (
        <div className="a-page-stack a-fade">
          {/* CRM Connection Settings Card */}
          <section className="a-card">
            <div className="a-card-head a-card-head--split">
              <div>
                <h3 className="a-card-title">تنظیمات اتصال CRM (Hesabix/MarkStreet)</h3>
                <p className="a-card-desc">پیکربندی اتصال دوطرفه با سیستم CRM برای همگام‌سازی سفارش‌ها، مشتریان و محصولات</p>
              </div>
              <span className="a-badge a-badge--brand">همگام‌سازی سفارش/مشتری/محصول</span>
            </div>

            <div className="a-form-grid a-cols--2">
              <div className="a-field">
                <label className="a-label">آدرس API پایه CRM</label>
                <input
                  className="a-input a-ltr"
                  dir="ltr"
                  placeholder="https://tamastore.ir"
                  value={form.CRM_API_BASE ?? ''}
                  onChange={(e) => setForm({ ...form, CRM_API_BASE: e.target.value })}
                />
              </div>
              <div className="a-field">
                <label className="a-label">کلید API (Bearer Token)</label>
                <input
                  className="a-input a-ltr"
                  dir="ltr"
                  type="password"
                  placeholder="hsx_xsG3kMYcFToYiVEdc3h1jba9c0bShx7ZREK5JYufTbY"
                  value={form.CRM_API_KEY ?? ''}
                  onChange={(e) => setForm({ ...form, CRM_API_KEY: e.target.value })}
                />
              </div>
              <div className="a-field">
                <label className="a-label">شناسه کسب‌وکار در CRM</label>
                <input
                  className="a-input a-ltr"
                  dir="ltr"
                  type="number"
                  placeholder="1"
                  value={form.CRM_BUSINESS_ID ?? '1'}
                  onChange={(e) => setForm({ ...form, CRM_BUSINESS_ID: e.target.value })}
                />
              </div>
              <div className="a-field">
                <label className="a-label">مخفی رمز وب‌هوک (HMAC-SHA256)</label>
                <input
                  className="a-input a-ltr"
                  dir="ltr"
                  type="password"
                  placeholder="CRM_WEBHOOK_SECRET"
                  value={form.CRM_WEBHOOK_SECRET ?? ''}
                  onChange={(e) => setForm({ ...form, CRM_WEBHOOK_SECRET: e.target.value })}
                />
              </div>
            </div>

            <div className="a-option-row">
              <div className="a-option-copy">
                <div className="a-option-title">فعال‌سازی همگام‌سازی خودکار (سفارش/مشتری/محصول)</div>
                <div className="a-option-desc">پس از ذخیره، همگام‌سازی به صورت خودکار اجرا می‌شود</div>
              </div>
              <button
                type="button"
                role="switch"
                aria-label="فعال‌سازی همگام‌سازی خودکار CRM"
                aria-checked={form.CRM_SYNC_ENABLED === 'true'}
                className="a-switch"
                onClick={() => setForm({ ...form, CRM_SYNC_ENABLED: form.CRM_SYNC_ENABLED === 'true' ? 'false' : 'true' })}
              />
            </div>

            <div className="a-option-row">
              <div className="a-option-copy">
                <div className="a-option-title">دیبانس همگام‌سازی (میلی‌ثانیه)</div>
                <div className="a-option-desc">فاصله زمانی بین اجرای متوالی سینک خودکار</div>
              </div>
              <input
                type="number"
                className="a-input a-input--auto a-ltr"
                dir="ltr"
                min="100"
                max="10000"
                value={parseInt(form.CRM_SYNC_DEBOUNCE_MS ?? '500', 10)}
                onChange={(e) => setForm({ ...form, CRM_SYNC_DEBOUNCE_MS: e.target.value })}
              />
            </div>
          </section>


          {/* Live sync progress bars */}
          {Object.entries(syncProgress).map(([key, p]) => (
            <section className="a-card" key={key}>
              <div className="a-card-head a-card-head--split">
                <div>
                  <h3 className="a-card-title">{p.label}</h3>
                  <p className="a-card-desc">در حال همگام‌سازی با CRM</p>
                </div>
                <span className={`a-badge ${p.error ? 'a-badge--danger' : p.done ? 'a-badge--success' : 'a-badge--info'}`}>
                  {p.error ? 'خطا' : p.done ? 'تکمیل شد' : 'در حال برنامه‌ریزی'}
                </span>
              </div>
              <div className="flex items-center gap-3">
                <div className="settings-progress" role="progressbar" aria-label={p.label} aria-valuemin={0} aria-valuemax={p.total} aria-valuenow={p.current}>
                  <div
                    className={`settings-progress__bar${p.error ? ' is-error' : p.done ? ' is-done' : ''}`}
                    style={{ width: `${Math.min(100, Math.round((p.current / (p.total || 1)) * 100))}%` }}
                  />
                </div>
                <span className="a-num settings-progress__count">
                  {p.current.toLocaleString('fa-IR')}/{p.total.toLocaleString('fa-IR')}
                </span>
                {!p.done && (
                  <svg className="h-4 w-4 animate-spin settings-spin" fill="none" viewBox="0 0 24 24" aria-hidden="true">
                    <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="2" />
                    <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v4a4 4 0 00-4 4H4z" />
                  </svg>
                )}
              </div>
            </section>
          ))}

          {/* CRM Connection Status */}
          <section className="a-card">
            <div className="a-card-head a-card-head--split">
              <div>
                <h3 className="a-card-title">وضعیت اتصال CRM</h3>
                <p className="a-card-desc">مشاهده وضعیت لحظه‌ای اتصال و تنظیمات همگام‌سازی</p>
              </div>
              <div className="flex items-center gap-2">
                <span className={`a-badge ${crmStats.data?.crm.reachable ? 'a-badge--success' : 'a-badge--danger'}`}>
                  {crmStats.data?.crm.reachable ? 'متصل' : 'قطع'}
                </span>
                <button
                  type="button"
                  className="a-btn a-btn--secondary a-btn--xs"
                  onClick={async () => {
                    try {
                      const res = await api.get<{ ok: boolean; crm: { reachable: boolean; baseUrl: string } }>('/crm/health');
                      if (res.crm?.reachable) toast.ok(`CRM قابل دسترسی: ${res.crm.baseUrl}`);
                      else toast.error('CRM در دسترس نیست.');
                      void qc.invalidateQueries({ queryKey: ['admin', 'crm-stats'] });
                    } catch (err) {
                      toast.error(err instanceof Error ? err.message : 'بررسی اتصال انجام نشد؛ دوباره تلاش کنید.');
                    }
                  }}
                >
                  بررسی اتصال
                </button>
              </div>
            </div>

            {crmStats.isLoading ? (
              <AdminState kind="loading" compact />
            ) : crmStats.isError ? (
              <AdminState kind="error" compact title="دریافت وضعیت CRM انجام نشد." error={crmStats.error} onRetry={() => void crmStats.refetch()} />
            ) : crmStats.data && (
              <div className="a-grid a-grid--4 a-gap--4">
                <div className="a-stat-card">
                  <div className="a-stat-label">آدرس CRM</div>
                  <div className="a-stat-value a-ltr a-break-all">{crmStats.data.crm.baseUrl}</div>
                </div>
                <div className="a-stat-card">
                  <div className="a-stat-label">همگام‌سازی خودکار</div>
                  <div className="a-stat-value">
                    <span className={`a-badge ${crmStats.data.crm.syncEnabled ? 'a-badge--success' : 'a-badge--warning'}`}>
                      {crmStats.data.crm.syncEnabled ? 'فعال' : 'غیرفعال'}
                    </span>
                  </div>
                </div>
                <div className="a-stat-card">
                  <div className="a-stat-label">کاربران فعال</div>
                  <div className="a-stat-value">{crmStats.data.local.activeUsers.toLocaleString('fa-IR')}</div>
                </div>
                <div className="a-stat-card">
                  <div className="a-stat-label">کل سفارش‌ها</div>
                  <div className="a-stat-value">{crmStats.data.local.totalOrders.toLocaleString('fa-IR')}</div>
                </div>
                <div className="a-stat-card">
                  <div className="a-stat-label">محصولات فعال</div>
                  <div className="a-stat-value">{crmStats.data.local.activeProducts.toLocaleString('fa-IR')}</div>
                </div>
                <div className="a-stat-card">
                  <div className="a-stat-label">کل همگام‌سازی شده</div>
                  <div className="a-stat-value">{crmStats.data.syncStats?.totalSynced?.toLocaleString('fa-IR') ?? 0}</div>
                </div>
                <div className="a-stat-card">
                  <div className="a-stat-label">خطاهای همگام‌سازی</div>
                  <div className="a-stat-value settings-stat--danger">{crmStats.data.syncStats?.totalErrors?.toLocaleString('fa-IR') ?? 0}</div>
                </div>
                <div className="a-stat-card">
                  <div className="a-stat-label">آخرین همگام‌سازی</div>
                  <div className="a-stat-value a-ltr">
                    {crmStats.data.syncStats?.lastSyncAt
                      ? new Date(crmStats.data.syncStats.lastSyncAt).toLocaleString('fa-IR')
                      : '—'}
                  </div>
                </div>
              </div>
            )}
          </section>

          {/* Product Sync Detail Table */}
          <section className="a-card">
            <div className="a-card-head a-card-head--split">
              <div>
                <h3 className="a-card-title">جزئیات همگام‌سازی محصولات</h3>
                <p className="a-card-desc">مشاهده وضعیت هر محصول، پارامترهای سینک شده و خطاها</p>
              </div>
              <div className="flex gap-2">
                <button
                  type="button"
                  className="a-btn a-btn--secondary"
                  onClick={() => syncProducts.refetch()}
                  disabled={syncProducts.isFetching}
                  aria-busy={syncProducts.isFetching || undefined}
                >
                  {syncProducts.isFetching ? 'در حال دریافت…' : 'بازآوری'}
                </button>
                <button
                  type="button"
                  className="a-btn a-btn--primary"
                  onClick={async () => {
                    try {
                      const res = await api.post<{ ok: boolean; pushed: number; errors: number; errorDetails: string[] }>('/crm/sync/products/push');
                      if (res.ok) toast.ok(`${res.pushed.toLocaleString('fa-IR')} محصول همگام‌سازی شد. خطاها: ${res.errors.toLocaleString('fa-IR')}.`);
                      else toast.error(`همگام‌سازی کامل نشد: ${res.errorDetails?.slice(0, 3).join('، ')}`);
                      syncProducts.refetch();
                    } catch (err) {
                      toast.error(err instanceof Error ? err.message : 'همگام‌سازی محصولات انجام نشد؛ دوباره تلاش کنید.');
                    }
                  }}
                >
                  <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" strokeWidth="1.8" stroke="currentColor" aria-hidden="true">
                    <path strokeLinecap="round" strokeLinejoin="round" d="M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14m-6-6h.01M6 20h12a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z" />
                  </svg>
                  همگام‌سازی همه
                </button>
              </div>
            </div>

            {syncProducts.isLoading ? (
              <AdminState kind="loading" compact />
            ) : syncProducts.isError ? (
              <AdminState kind="error" compact title="دریافت جزئیات محصولات انجام نشد." error={syncProducts.error} onRetry={() => void syncProducts.refetch()} />
            ) : syncProducts.data?.items && syncProducts.data.items.length > 0 ? (
              <div className="a-table-wrap">
                <table className="a-table">
                  <thead>
                    <tr>
                      <th>تصویر</th>
                      <th>محصول / SKU</th>
                      <th className="a-num">قیمت</th>
                      <th>موجودی</th>
                      <th>وضعیت CRM</th>
                      <th>ID در CRM</th>
                      <th>آخرین همگام‌سازی</th>
                      <th>خطا</th>
                    </tr>
                  </thead>
                  <tbody>
                    {syncProducts.data.items.map((p) => (
                      <tr key={p.productId} className={p.syncStatus === 'error' ? 'a-row--error' : ''}>
                        <td>
                          {p.imageUrl && (
                            <img src={p.imageUrl} alt={p.title} className="w-12 h-12 object-cover rounded" />
                          )}
                        </td>
                        <td>
                          <div className="font-medium">{p.title}</div>
                          <div className="a-cell-sub a-ltr">{p.sku ?? '—'}</div>
                          <div className="a-cell-sub a-ltr">ID: {p.productId}</div>
                        </td>
                        <td className="a-num">{p.price.toLocaleString('fa-IR')}</td>
                        <td>
                          {p.kermanStock !== undefined || p.tehranStock !== undefined
                            ? `کرمان: ${(p.kermanStock ?? 0).toLocaleString('fa-IR')} | تهران: ${(p.tehranStock ?? 0).toLocaleString('fa-IR')} | کل: ${p.stock.toLocaleString('fa-IR')}`
                            : `کل: ${p.stock.toLocaleString('fa-IR')}`}
                        </td>
                        <td>
                          <span className={`a-badge ${
                            p.syncStatus === 'synced' ? 'a-badge--success' :
                            p.syncStatus === 'pending' ? 'a-badge--warning' :
                            p.syncStatus === 'error' ? 'a-badge--danger' :
                            'a-badge--neutral'
                          }`}>
                            {p.syncStatus === 'synced' ? 'همگام‌سازی‌شده' :
                             p.syncStatus === 'pending' ? 'در صف' :
                             p.syncStatus === 'error' ? 'خطا' :
                             'هرگز همگام‌سازی نشده'}
                          </span>
                        </td>
                        <td className="a-ltr a-mono">{p.crmId ?? '—'}</td>
                        <td className="a-cell-sub">
                          {p.lastSyncedAt
                            ? new Date(p.lastSyncedAt).toLocaleString('fa-IR')
                            : '—'}
                        </td>
                        <td className="settings-cell-error max-w-xs truncate block" title={p.syncError}>
                          {p.syncError ?? '—'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <AdminState kind="empty" compact title="هنوز محصولی همگام‌سازی نشده است." />
            )}
          </section>

          {/* Sync Logs */}
          <section className="a-card">
            <div className="a-card-head a-card-head--split">
              <div>
                <h3 className="a-card-title">لاگ همگام‌سازی</h3>
                <p className="a-card-desc">تاریخچه کامل عملیات همگام‌سازی با جزئیات درخواست و پاسخ</p>
              </div>
              <button
                type="button"
                className="a-btn a-btn--secondary"
                onClick={() => syncLogs.refetch()}
                disabled={syncLogs.isFetching}
                aria-busy={syncLogs.isFetching || undefined}
              >
                {syncLogs.isFetching ? 'در حال دریافت…' : 'بازآوری'}
              </button>
            </div>

            {syncLogs.isLoading ? (
              <AdminState kind="loading" compact />
            ) : syncLogs.isError ? (
              <AdminState kind="error" compact title="دریافت لاگ‌ها انجام نشد." error={syncLogs.error} onRetry={() => void syncLogs.refetch()} />
            ) : syncLogs.data?.items && syncLogs.data.items.length > 0 ? (
              <div className="a-table-wrap">
                <table className="a-table">
                  <thead>
                    <tr>
                      <th>زمان</th>
                      <th>موجودیت</th>
                      <th>عملیات</th>
                      <th>شناسه</th>
                      <th>وضعیت</th>
                      <th>ID در CRM</th>
                      <th>جزئیات</th>
                    </tr>
                  </thead>
                  <tbody>
                    {syncLogs.data.items.slice(0, 100).map((log) => (
                      <tr key={log.id} className={log.status === 'error' ? 'a-row--error' : ''}>
                        <td className="a-cell-sub">
                          {new Date(log.createdAt).toLocaleString('fa-IR')}
                        </td>
                        <td>
                          {log.entity === 'order' ? 'سفارش' :
                           log.entity === 'product' ? 'محصول' :
                           log.entity === 'person' ? 'مشتری' : 'چت'}
                        </td>
                        <td>
                          <span className={`a-badge ${
                            log.action === 'create' ? 'a-badge--success' :
                            log.action === 'update' ? 'a-badge--info' :
                            log.action === 'delete' ? 'a-badge--danger' :
                            'a-badge--neutral'
                          }`}>
                            {log.action}
                          </span>
                        </td>
                        <td className="a-ltr a-mono">{log.entityKey}</td>
                        <td>
                          <span className={`a-badge ${
                            log.status === 'success' ? 'a-badge--success' :
                            log.status === 'error' ? 'a-badge--danger' :
                            log.status === 'pending' ? 'a-badge--warning' :
                            'a-badge--neutral'
                          }`}>
                            {log.status}
                          </span>
                        </td>
                        <td className="a-ltr a-mono">{log.remoteId ?? '—'}</td>
                        <td className="a-ltr text-xs max-w-md truncate block" title={log.error || JSON.stringify(log.response?.detail ?? log.response)}>
                          {log.error || (log.response ? 'مشاهده پاسخ' : '—')}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <AdminState kind="empty" compact noun="لاگ" />
            )}
          </section>

          {/* Manual Sync Actions */}
          <section className="a-card">
            <div className="a-card-head">
              <h3 className="a-card-title">عملیات همگام‌سازی دستی</h3>
            </div>
            <p className="a-note mb-4">
              این عملیات مستقیماً API را صدا می‌زنند و نتیجه را در جدول لاگ‌ها و آمارها منعکس می‌کنند.
            </p>

            <div className="a-grid a-grid--2 a-gap--4">
              <button
                              type="button"
                              className="a-btn a-btn--secondary a-btn--block"
                              onClick={() => {
                                const total = crmStats.data?.local.activeProducts ?? 10;
                                startSync('products-push', 'همگام‌سازی محصولات', total, async () => {
                                  const res = await api.post<{ ok: boolean; pushed: number; errors: number; errorDetails: string[] }>('/crm/sync/products/push');
                                  if (res.ok) toast.ok(`${res.pushed.toLocaleString('fa-IR')} محصول همگام‌سازی شد. خطاها: ${res.errors.toLocaleString('fa-IR')}.`);
                                  else toast.error(`همگام‌سازی کامل نشد: ${res.errorDetails?.slice(0, 3).join('، ')}`);
                                  syncProducts.refetch();
                                  syncLogs.refetch();
                                  crmStats.refetch();
                                  return res;
                                });
                              }}
                            >
                              <div className="flex items-center justify-center gap-2">
                                <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" strokeWidth="1.8" stroke="currentColor" aria-hidden="true">
                                  <path strokeLinecap="round" strokeLinejoin="round" d="M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14m-6-6h.01M6 20h12a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z" />
                                </svg>
                                <span>همگام‌سازی کامل محصولات</span>
                              </div>
                            </button>

              <button
                type="button"
                className="a-btn a-btn--secondary a-btn--block"
                onClick={() => {
                  const total = crmStats.data?.local.activeProducts ?? 10;
                  startSync('stock-sync', 'همگام‌سازی موجودی (کرمان/تهران)', total, async () => {
                    const res = await api.post<{ ok: boolean; synced: number; errors: number; errorDetails: string[] }>('/crm/sync/stock');
                    if (res.ok) toast.ok(`موجودی ${res.synced.toLocaleString('fa-IR')} محصول همگام‌سازی شد. خطاها: ${res.errors.toLocaleString('fa-IR')}.`);
                    else toast.error(`همگام‌سازی کامل نشد: ${res.errorDetails?.slice(0, 3).join('، ')}`);
                    syncProducts.refetch();
                    syncLogs.refetch();
                    return res;
                  });
                }}
              >
                <div className="flex items-center justify-center gap-2">
                  <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" strokeWidth="1.8" stroke="currentColor" aria-hidden="true">
                    <path strokeLinecap="round" strokeLinejoin="round" d="M9 12l2 2 4-4m5.618-4.016A11.955 11.955 0 0112 2.944a11.955 11.955 0 01-8.618 3.04A12.02 12.02 0 003 9c0 5.591 3.824 10.29 9 11.622 5.176-1.332 9-6.03 9-11.622 0-1.042-.133-2.052-.382-3.016z" />
                  </svg>
                  <span>همگام‌سازی موجودی (کرمان/تهران)</span>
                </div>
              </button>

              <button
                type="button"
                className="a-btn a-btn--secondary a-btn--block"
                onClick={() => {
                  const total = crmStats.data?.local.totalOrders ?? 10;
                  startSync('orders-sync', 'همگام‌سازی سفارش‌های جدید', total, async () => {
                    const res = await api.post<{ ok: boolean; pushed: number; skipped?: number; errors: number; errorDetails: string[] }>('/crm/sync/orders');
                    if (res.ok) toast.ok(`${res.pushed.toLocaleString('fa-IR')} سفارش ارسال شد، ${(res.skipped ?? 0).toLocaleString('fa-IR')} سفارش قبلاً ارسال شده بود. خطاها: ${res.errors.toLocaleString('fa-IR')}.`);
                    else toast.error(`همگام‌سازی کامل نشد: ${res.errorDetails?.slice(0, 3).join('، ')}`);
                    syncLogs.refetch();
                    crmStats.refetch();
                    return res;
                  });
                }}
              >
                <div className="flex items-center justify-center gap-2">
                  <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" strokeWidth="1.8" stroke="currentColor" aria-hidden="true">
                    <path strokeLinecap="round" strokeLinejoin="round" d="M16 11V7a4 4 0 00-8 0v4M5 9h14l1 12H4L5 9z" />
                  </svg>
                  <span>همگام‌سازی سفارش‌های جدید</span>
                </div>
              </button>

              <button
                type="button"
                className="a-btn a-btn--secondary a-btn--block"
                onClick={() => {
                  const total = crmStats.data?.local.activeUsers ?? 10;
                  startSync('persons-sync', 'همگام‌سازی مشتریان', total, async () => {
                    const res = await api.post<{ ok: boolean; pushed: number; errors: number; errorDetails: string[] }>('/crm/sync/persons');
                    if (res.ok) toast.ok(`${res.pushed.toLocaleString('fa-IR')} مشتری همگام‌سازی شد. خطاها: ${res.errors.toLocaleString('fa-IR')}.`);
                    else toast.error(`همگام‌سازی کامل نشد: ${res.errorDetails?.slice(0, 3).join('، ')}`);
                    syncLogs.refetch();
                    crmStats.refetch();
                    return res;
                  });
                }}
              >
                <div className="flex items-center justify-center gap-2">
                  <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" strokeWidth="1.8" stroke="currentColor" aria-hidden="true">
                    <path strokeLinecap="round" strokeLinejoin="round" d="M18 9V6a2 2 0 00-2-2H8a2 2 0 00-2 2v3m8-6v12a2 2 0 01-2 2H8a2 2 0 01-2-2V9m8-6h-6" />
                  </svg>
                  <span>همگام‌سازی مشتریان</span>
                </div>
              </button>
            </div>
          </section>
        </div>
      )}

      {activeTab === 'logs' && (
        <section className="a-card a-card--flush a-fade">
          <div className="a-card-head">
            <h3 className="a-card-title">تاریخچه تغییرات مدیریت (Audit Log)</h3>
          </div>

          <div className="a-table-wrap">
            <table className="a-table">
              <thead>
                <tr>
                  <th>زمان</th>
                  <th>عملیات</th>
                  <th>موضوع</th>
                  <th>شناسه</th>
                </tr>
              </thead>
              <tbody>
                {audit.isLoading ? (
                  <TableState colSpan={4} kind="loading" />
                ) : audit.isError ? (
                  <TableState colSpan={4} kind="error" error={audit.error} onRetry={() => void audit.refetch()} />
                ) : (audit.data?.items ?? []).length === 0 ? (
                  <TableState colSpan={4} kind="empty" title="هنوز تغییر مدیریتی ثبت نشده است." />
                ) : (
                  audit.data?.items.slice(0, 30).map((a) => (
                    <tr key={a.id} className="order-row">
                      <td className="a-cell-sub">
                        {new Date(a.createdAt).toLocaleString('fa-IR')}
                      </td>
                      <td className="a-ltr a-mono a-strong">
                        {a.action}
                      </td>
                      <td className="a-ltr a-mono">
                        {a.entity}
                      </td>
                      <td className="a-ltr a-mono a-cell-sub">
                        {a.entityKey ?? '—'}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </section>
      )}
      </>)}
        </div>
      </div>

      <ConfirmDialog
        open={pendingKeyDelete !== null}
        title="حذف کلید تنظیمات"
        description={pendingKeyDelete ? <>کلید <span className="a-ltr">«{pendingKeyDelete}»</span> و مقدارش حذف می‌شود؛ حذف برگشت ندارد.</> : ''}
        confirmLabel="حذف"
        busy={removeKey.isPending}
        onConfirm={() => {
          const key = pendingKeyDelete;
          if (!key) return;
          removeKey.mutate(key);
          const next = { ...form };
          delete next[key];
          setForm(next);
          setPendingKeyDelete(null);
        }}
        onClose={() => setPendingKeyDelete(null)}
      />
    </div>
  );
}
