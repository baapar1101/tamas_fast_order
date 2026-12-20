import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ORDER_STATUSES, ORDER_STATUS_LABELS } from '@tamas/shared';
import { useToast } from '../../components/Toast';
import { api } from '../../lib/api';
import { SmsCampaignPanel } from './SmsCampaignPanel';
import { RankSmsPanel } from './RankSmsPanel';
import { AdminState } from '../components/AdminState';
import './sms-page.css';

interface SmsEventDef {
  /** Unique suffix used to build the enabled key: sms_enabled_<key>. */
  key: string;
  templateKey: string;
  title: string;
  desc: string;
  vars: string[];
  placeholder: string;
}

interface SmsProviderConfig {
  smsProvider: 'rastin' | 'payamresan' | 'melipayamak';
  firstFallback: 'none' | 'melipayamak';
  secondFallback: 'none' | 'smsir';
  rastinUsername: string;
  rastinPasswordSet: boolean;
  rastinSender: string;
  rastinUrl: string;
  payamresanApiKeySet: boolean;
  payamresanSender: string;
  payamresanBaseUrl: string;
  melipayamakUsername: string;
  melipayamakApiKeySet: boolean;
  melipayamakSender: string;
  melipayamakBaseUrl: string;
  melipayamakPatternBaseUrl: string;
  melipayamakOtpBodyId: string;
  smsirApiKeySet: boolean;
  smsirLineNumber: string;
  smsirBaseUrl: string;
  smsirOtpTemplateId: string;
  smsirOtpParameter: string;
}

const EMPTY_PROVIDER_CONFIG: SmsProviderConfig = {
  smsProvider: 'payamresan',
  firstFallback: 'melipayamak',
  secondFallback: 'smsir',
  rastinUsername: '',
  rastinPasswordSet: false,
  rastinSender: '',
  rastinUrl: 'https://www.rastinsms.com/APISend.aspx',
  payamresanApiKeySet: false,
  payamresanSender: '',
  payamresanBaseUrl: 'https://api.sms-webservice.com/api/V3',
  melipayamakUsername: '',
  melipayamakApiKeySet: false,
  melipayamakSender: '',
  melipayamakBaseUrl: 'https://rest.payamak-panel.com/api/SendSMS',
  melipayamakPatternBaseUrl: 'https://rest.payamak-panel.com/api/SendSMS/BaseServiceNumber',
  melipayamakOtpBodyId: '556182',
  smsirApiKeySet: false,
  smsirLineNumber: '',
  smsirBaseUrl: 'https://api.sms.ir',
  smsirOtpTemplateId: '',
  smsirOtpParameter: 'PARAMETER1',
};

const NEW_ORDER_EVENTS: SmsEventDef[] = [
  {
    key: 'order_new',
    templateKey: 'sms_template_order_new',
    title: 'ثبت سفارش',
    desc: 'همین که مشتری سفارش جدیدی ثبت می‌کند',
    vars: ['name', 'order_code'],
    placeholder: 'سلام {name} عزیز، سفارش شما با کد {order_code} با موفقیت ثبت شد.',
  },
  {
    key: 'payment_paid',
    templateKey: 'sms_template_payment_paid',
    title: 'پرداخت موفق سفارش',
    desc: 'هنگامی که مبلغ سفارش به صورت آنلاین پرداخت شود',
    vars: ['name', 'order_code'],
    placeholder: 'سلام {name}، پرداخت سفارش {order_code} با موفقیت انجام شد. متشکریم.',
  },
];

const STATUS_EVENTS: SmsEventDef[] = ORDER_STATUSES.map((status) => ({
  key: `order_${status}`,
  templateKey: `sms_template_order_${status}`,
  title: `وضعیت: ${ORDER_STATUS_LABELS[status]}`,
  desc: 'هنگامی که وضعیت سفارش توسط اپراتور تغییر کند',
  vars: ['name', 'order_code', 'status'],
  placeholder: 'سلام {name}، وضعیت سفارش {order_code} به «{status}» تغییر کرد.',
}));

const ENTRIES_EVENTS: SmsEventDef[] = [
  {
    key: 'user_approved',
    templateKey: 'sms_template_user_approved',
    title: 'تأیید حساب کاربری',
    desc: 'هنگامی که مدیر حساب مشتری را تأیید و فعال می‌کند',
    vars: [],
    placeholder: 'حساب کاربری شما در تماس مارکت تایید شد',
  },
  {
    key: 'otp',
    templateKey: 'sms_template_otp',
    title: 'کد تایید ورود',
    desc: 'کد یکبارمصرف برای ورود، ثبت‌نام و بازنشانی رمز',
    vars: ['code'],
    placeholder: 'کد تایید شما در تماس مارکت: {code}',
  },
  {
    key: 'installment_receipt_reminder',
    templateKey: 'sms_template_installment_receipt_reminder',
    title: 'یادآوری رسید قسط',
    desc: 'سه نوبت در روز برای اقساط سررسیدشده‌ای که رسید ندارند',
    vars: ['name', 'count', 'amount', 'order'],
    placeholder: 'سلام {name}، رسید {count} قسط سررسیدشده سفارش {order} به مبلغ {amount} تومان ثبت نشده است. لطفاً رسید را در پنل اعتباری بارگذاری کنید.',
  },
];

const ALL_EVENTS = [...NEW_ORDER_EVENTS, ...STATUS_EVENTS, ...ENTRIES_EVENTS];

const FALSY = new Set(['0', 'false', 'disabled', 'off', 'no']);

function enabledKeyFor(def: SmsEventDef): string {
  return `sms_enabled_${def.key}`;
}

/** The sms.ir template used when a message falls back to sms.ir. */
function smsIrKeyFor(def: SmsEventDef): string {
  return `sms_smsir_template_${def.key}`;
}

function getInitialDrafts(): Record<string, string> {
  const initial: Record<string, string> = {};
  for (const def of ALL_EVENTS) {
    initial[def.templateKey] = def.placeholder;
  }
  return initial;
}

export function SmsPage() {
  const toast = useToast();
  const qc = useQueryClient();

  const [drafts, setDrafts] = useState<Record<string, string>>(getInitialDrafts);
  const [toggles, setToggles] = useState<Record<string, boolean>>({});
  const [smsIrIds, setSmsIrIds] = useState<Record<string, string>>({});
  const [testPhone, setTestPhone] = useState('');
  const [providerDraft, setProviderDraft] = useState<SmsProviderConfig>(EMPTY_PROVIDER_CONFIG);
  const [secretDrafts, setSecretDrafts] = useState({
    rastinPassword: '',
    payamresanApiKey: '',
    melipayamakApiKey: '',
    smsirApiKey: '',
  });

  const settings = useQuery({
    queryKey: ['admin', 'settings'],
    queryFn: () => api.get<{ settings: Record<string, string> }>('/admin/settings'),
  });

  const providers = useQuery({
    queryKey: ['admin', 'sms', 'providers'],
    queryFn: () => api.get<{ config: SmsProviderConfig }>('/admin/sms/providers'),
  });

  useEffect(() => {
    if (providers.data?.config) setProviderDraft(providers.data.config);
  }, [providers.data]);

  // Sync the local editable state from the server once loaded (and after saves).
  useEffect(() => {
    const all = settings.data?.settings;
    if (!all) return;
    const nextText: Record<string, string> = {};
    const nextToggles: Record<string, boolean> = {};
    const nextSmsIr: Record<string, string> = {};
    for (const def of ALL_EVENTS) {
      nextSmsIr[def.templateKey] = all[smsIrKeyFor(def)] ?? '';
      const serverVal = all[def.templateKey];
      nextText[def.templateKey] = serverVal && serverVal.trim() !== '' ? serverVal : def.placeholder;
      nextToggles[def.templateKey] = !FALSY.has((all[enabledKeyFor(def)] ?? '1').trim().toLowerCase());
    }
    setDrafts(nextText);
    setToggles(nextToggles);
    setSmsIrIds(nextSmsIr);
  }, [settings.data]);

  const save = useMutation({
    mutationFn: () => {
      const payload: Record<string, string> = {};
      for (const def of ALL_EVENTS) {
        payload[def.templateKey] = drafts[def.templateKey] ?? def.placeholder;
        payload[enabledKeyFor(def)] = toggles[def.templateKey] !== false ? '1' : '0';
        if (def.key !== 'otp') payload[smsIrKeyFor(def)] = (smsIrIds[def.templateKey] ?? '').replace(/[^\d]/g, '');
      }
      return api.put<{ message: string }>('/admin/settings', payload);
    },
    onSuccess: (res) => {
      toast.ok(res.message ?? 'پیامک‌ها ذخیره شد.');
      void qc.invalidateQueries({ queryKey: ['admin', 'settings'] });
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const test = useMutation({
    mutationFn: ({ def, text }: { def: SmsEventDef; text: string }) =>
      api.post<{ ok: boolean }>('/admin/sms/test', {
        phone: testPhone.trim(),
        templateKey: def.templateKey,
        text,
      }),
    onSuccess: () => toast.ok(`پیامک تست به ${testPhone.trim()} ارسال شد.`),
    onError: (err: Error) => toast.error(err.message),
  });

  const saveProviders = useMutation({
    mutationFn: () => api.put<{ message: string; config: SmsProviderConfig }>('/admin/sms/providers', {
      ...providerDraft,
      ...Object.fromEntries(Object.entries(secretDrafts).filter(([, value]) => value.trim())),
    }),
    onSuccess: (res) => {
      toast.ok(res.message);
      setSecretDrafts({ rastinPassword: '', payamresanApiKey: '', melipayamakApiKey: '', smsirApiKey: '' });
      void qc.invalidateQueries({ queryKey: ['admin', 'sms', 'providers'] });
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const testProvider = useMutation({
    mutationFn: (provider: 'rastin' | 'payamresan' | 'melipayamak' | 'melipayamak-otp' | 'smsir' | 'chain') =>
      api.post<{ ok: boolean; message: string }>('/admin/sms/providers/test', {
        phone: testPhone.trim(),
        provider,
      }),
    onSuccess: (res) => toast.ok(res.message),
    onError: (err: Error) => toast.error(err.message),
  });

  const updateProvider = <K extends keyof SmsProviderConfig>(key: K, value: SmsProviderConfig[K]) => {
    setProviderDraft((prev) => ({ ...prev, [key]: value }));
  };

  const providerTestButton = (provider: 'rastin' | 'payamresan' | 'melipayamak' | 'smsir') => (
    <button
      type="button"
      className="a-btn a-btn--secondary a-btn--xs"
      disabled={!testPhone.trim() || testProvider.isPending}
      aria-busy={(testProvider.isPending && testProvider.variables === provider) || undefined}
      onClick={() => testProvider.mutate(provider)}
    >
      {testProvider.isPending && testProvider.variables === provider ? 'در حال تست…' : 'تست مستقل'}
    </button>
  );

  const savedCount = useMemo(
    () => ALL_EVENTS.filter((def) => toggles[def.templateKey] !== false && (drafts[def.templateKey] ?? def.placeholder).trim()).length,
    [drafts, toggles],
  );

  const renderEvent = (def: SmsEventDef, first: boolean) => {
    const enabled = toggles[def.templateKey] !== false;
    const text = drafts[def.templateKey] ?? def.placeholder;
    return (
      <div key={def.templateKey} className={`space-y-3 py-4 ${first ? '' : 'sms-event--divided'}`}>
        <div className="a-option-row">
          <div className="a-option-copy">
            <div className="a-option-title">{def.title}</div>
            <div className="a-option-desc">
              {def.desc}
              {def.vars.length > 0 && (
                <>
                  {' — متغیرها: '}
                  {def.vars.map((v) => (
                    <code key={v} className="sms-var" dir="ltr">
                      {'{'}
                      {v}
                      {'}'}
                    </code>
                  ))}
                </>
              )}
            </div>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={enabled}
            className="a-switch"
            onClick={() => setToggles((prev) => ({ ...prev, [def.templateKey]: !enabled }))}
            aria-label={`فعال یا غیرفعال کردن ${def.title}`}
          />
        </div>

        <textarea
          className="a-textarea"
          rows={2}
          dir="rtl"
          aria-label={`متن پیامک ${def.title}`}
          value={text}
          placeholder={def.placeholder}
          disabled={!enabled}
          onChange={(e) => setDrafts((prev) => ({ ...prev, [def.templateKey]: e.target.value }))}
        />

        {def.key !== 'otp' && (
          <div className="flex flex-wrap items-center gap-2">
            <label className="a-note" htmlFor={`smsir-${def.key}`}>شناسهٔ قالب sms.ir (برای ارسال از جایگزین دوم)</label>
            <input
              id={`smsir-${def.key}`}
              className="a-input a-ltr w-28"
              inputMode="numeric"
              placeholder="مثلاً 383196"
              value={smsIrIds[def.templateKey] ?? ''}
              disabled={!enabled}
              onChange={(e) => setSmsIrIds((prev) => ({ ...prev, [def.templateKey]: e.target.value.replace(/[^\d]/g, '') }))}
            />
            <span className="a-note">
              متغیرهای قالب:{' '}
              {(def.vars.length ? def.vars : ['name']).map((v) => <code key={v} className="sms-var" dir="ltr">#{v.toUpperCase()}#</code>)}
            </span>
          </div>
        )}

        <div className="flex items-center justify-between gap-3">
          <span className="a-note">
            {enabled ? (text.trim() ? 'الگوی ذخیره‌شده ارسال می‌شود.' : 'در صورت خالی بودن، پیامکی ارسال نمی‌شود.') : 'پیامک این رویداد غیرفعال است.'}
          </span>
          <button
            type="button"
            className="a-btn a-btn--secondary a-btn--xs"
            disabled={!enabled || !text.trim() || !testPhone.trim() || test.isPending}
            aria-busy={(test.isPending && test.variables?.def.templateKey === def.templateKey) || undefined}
            onClick={() => test.mutate({ def, text })}
          >
            {test.isPending && test.variables?.def.templateKey === def.templateKey ? 'در حال ارسال…' : 'ارسال تست'}
          </button>
        </div>
      </div>
    );
  };

  return (
    <div className="a-page a-fade">
      {/* Header */}
      <section className="a-page-head">
        <div className="a-titles">
          <h2 className="a-title">پیامک به مشتریان و پیامک هوشمند</h2>
          <p className="a-subtitle">ارسال دستی به مشتریان، پیگیری ارسال و تنظیم پیامک‌های خودکار</p>
        </div>
        <div className="a-page-actions">
          <span className="a-badge a-badge--brand">{savedCount.toLocaleString('fa-IR')} پیامک فعال</span>
          <button
            type="button"
            className="a-btn a-btn--primary"
            disabled={save.isPending}
            aria-busy={save.isPending || undefined}
            onClick={() => save.mutate()}
          >
            {save.isPending ? 'در حال ذخیره…' : 'ذخیره همه پیامک‌ها'}
          </button>
        </div>
      </section>

      {settings.isError ? (
        <AdminState kind="error" title="تنظیمات پیامک دریافت نشد." error={settings.error} onRetry={() => void settings.refetch()} />
      ) : settings.isLoading ? (
        <AdminState compact kind="loading" title="در حال دریافت تنظیمات پیامک…" />
      ) : null}

      <RankSmsPanel />
      <SmsCampaignPanel />

      {/* SMS providers */}
      <section className="a-card">
        <div className="a-card-head a-card-head--split">
          <div>
            <h3 className="a-card-title">درگاه‌ها و ترتیب fallback</h3>
            <p className="a-card-desc">کلیدها هرگز از سرور به مرورگر برگردانده نمی‌شوند؛ کادر خالی یعنی کلید فعلی حفظ شود.</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              className="a-btn a-btn--secondary"
              disabled={!testPhone.trim() || testProvider.isPending}
              aria-busy={(testProvider.isPending && testProvider.variables === 'chain') || undefined}
              onClick={() => testProvider.mutate('chain')}
            >
              {testProvider.isPending && testProvider.variables === 'chain' ? 'در حال تست…' : 'تست زنجیره کامل'}
            </button>
            <button
              type="button"
              className="a-btn a-btn--primary"
              disabled={saveProviders.isPending}
              aria-busy={saveProviders.isPending || undefined}
              onClick={() => saveProviders.mutate()}
            >
              {saveProviders.isPending ? 'در حال ذخیره…' : 'ذخیره تنظیمات درگاه‌ها'}
            </button>
          </div>
        </div>

        {providers.isError ? (
          <AdminState compact kind="error" title="تنظیمات درگاه‌ها دریافت نشد." error={providers.error} onRetry={() => void providers.refetch()} />
        ) : providers.isLoading ? (
          <AdminState compact kind="loading" />
        ) : null}

        <div className="grid gap-3 md:grid-cols-3">
          <label className="space-y-2 text-xs glass-text-t2">
            <span>درگاه اصلی</span>
            <select className="a-input w-full" value={providerDraft.smsProvider} onChange={(e) => updateProvider('smsProvider', e.target.value as SmsProviderConfig['smsProvider'])}>
              <option value="payamresan">پیام‌رسان</option>
              <option value="melipayamak">ملی‌پیامک</option>
              <option value="rastin">راستین</option>
            </select>
          </label>
          <label className="space-y-2 text-xs glass-text-t2">
            <span>fallback اول</span>
            <select className="a-input w-full" value={providerDraft.firstFallback} onChange={(e) => updateProvider('firstFallback', e.target.value as SmsProviderConfig['firstFallback'])}>
              <option value="melipayamak">ملی‌پیامک</option>
              <option value="none">غیرفعال</option>
            </select>
          </label>
          <label className="space-y-2 text-xs glass-text-t2">
            <span>fallback دوم</span>
            <select className="a-input w-full" value={providerDraft.secondFallback} onChange={(e) => updateProvider('secondFallback', e.target.value as SmsProviderConfig['secondFallback'])}>
              <option value="smsir">sms.ir</option>
              <option value="none">غیرفعال</option>
            </select>
          </label>
        </div>

        <div className="mt-5 grid gap-4 xl:grid-cols-2">
          <div className="sms-box sms-box--provider p-4 space-y-3">
            <div className="flex items-center justify-between"><strong>پیام‌رسان</strong>{providerTestButton('payamresan')}</div>
            <input aria-label="شماره فرستنده پیام‌رسان" className="a-input w-full a-ltr" dir="ltr" value={providerDraft.payamresanSender} onChange={(e) => updateProvider('payamresanSender', e.target.value)} placeholder="شماره فرستنده" />
            <input aria-label="Base URL پیام‌رسان" className="a-input w-full a-ltr" dir="ltr" value={providerDraft.payamresanBaseUrl} onChange={(e) => updateProvider('payamresanBaseUrl', e.target.value)} placeholder="Base URL" />
            <input aria-label="API Key پیام‌رسان" className="a-input w-full a-ltr" dir="ltr" type="password" value={secretDrafts.payamresanApiKey} onChange={(e) => setSecretDrafts((prev) => ({ ...prev, payamresanApiKey: e.target.value }))} placeholder={providerDraft.payamresanApiKeySet ? 'API Key تنظیم شده — برای تغییر مقدار جدید وارد کنید' : 'API Key'} autoComplete="new-password" />
          </div>

          <div className="sms-box sms-box--provider p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <strong>ملی‌پیامک</strong>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  className="a-btn a-btn--secondary a-btn--xs"
                  disabled={!testPhone.trim() || testProvider.isPending}
                  aria-busy={(testProvider.isPending && testProvider.variables === 'melipayamak-otp') || undefined}
                  onClick={() => testProvider.mutate('melipayamak-otp')}
                >
                  {testProvider.isPending && testProvider.variables === 'melipayamak-otp' ? 'در حال تست…' : 'تست الگوی OTP'}
                </button>
                {providerTestButton('melipayamak')}
              </div>
            </div>
            <input aria-label="نام کاربری ملی‌پیامک" className="a-input w-full a-ltr" dir="ltr" value={providerDraft.melipayamakUsername} onChange={(e) => updateProvider('melipayamakUsername', e.target.value)} placeholder="نام کاربری" />
            <input aria-label="خط فرستنده ملی‌پیامک" className="a-input w-full a-ltr" dir="ltr" value={providerDraft.melipayamakSender} onChange={(e) => updateProvider('melipayamakSender', e.target.value)} placeholder="خط فرستنده" />
            <input aria-label="Base URL ملی‌پیامک" className="a-input w-full a-ltr" dir="ltr" value={providerDraft.melipayamakBaseUrl} onChange={(e) => updateProvider('melipayamakBaseUrl', e.target.value)} placeholder="Base URL" />
            <input aria-label="Pattern Base URL ملی‌پیامک" className="a-input w-full a-ltr" dir="ltr" value={providerDraft.melipayamakPatternBaseUrl} onChange={(e) => updateProvider('melipayamakPatternBaseUrl', e.target.value)} placeholder="Pattern Base URL" />
            <input aria-label="کد الگوی OTP ملی‌پیامک" className="a-input w-full a-ltr" dir="ltr" value={providerDraft.melipayamakOtpBodyId} onChange={(e) => updateProvider('melipayamakOtpBodyId', e.target.value)} placeholder="کد الگوی OTP" inputMode="numeric" />
            <input aria-label="API Key ملی‌پیامک" className="a-input w-full a-ltr" dir="ltr" type="password" value={secretDrafts.melipayamakApiKey} onChange={(e) => setSecretDrafts((prev) => ({ ...prev, melipayamakApiKey: e.target.value }))} placeholder={providerDraft.melipayamakApiKeySet ? 'API Key تنظیم شده — برای تغییر مقدار جدید وارد کنید' : 'API Key'} autoComplete="new-password" />
          </div>

          <div className="sms-box sms-box--provider p-4 space-y-3">
            <div className="flex items-center justify-between"><strong>sms.ir</strong>{providerTestButton('smsir')}</div>
            <input aria-label="خط ارسال sms.ir" className="a-input w-full a-ltr" dir="ltr" value={providerDraft.smsirLineNumber} onChange={(e) => updateProvider('smsirLineNumber', e.target.value)} placeholder="خط ارسال" />
            <input aria-label="Base URL sms.ir" className="a-input w-full a-ltr" dir="ltr" value={providerDraft.smsirBaseUrl} onChange={(e) => updateProvider('smsirBaseUrl', e.target.value)} placeholder="Base URL" />
            <div className="grid gap-3 sm:grid-cols-2">
              <input aria-label="شناسه قالب OTP (اختیاری) sms.ir" className="a-input w-full a-ltr" dir="ltr" value={providerDraft.smsirOtpTemplateId} onChange={(e) => updateProvider('smsirOtpTemplateId', e.target.value)} placeholder="شناسه قالب OTP (اختیاری)" />
              <input aria-label="نام پارامتر OTP sms.ir" className="a-input w-full a-ltr" dir="ltr" value={providerDraft.smsirOtpParameter} onChange={(e) => updateProvider('smsirOtpParameter', e.target.value)} placeholder="نام پارامتر OTP" />
            </div>
            <input aria-label="API Key sms.ir" className="a-input w-full a-ltr" dir="ltr" type="password" value={secretDrafts.smsirApiKey} onChange={(e) => setSecretDrafts((prev) => ({ ...prev, smsirApiKey: e.target.value }))} placeholder={providerDraft.smsirApiKeySet ? 'API Key تنظیم شده — برای تغییر مقدار جدید وارد کنید' : 'API Key'} autoComplete="new-password" />
          </div>

          <div className="sms-box sms-box--provider p-4 space-y-3">
            <div className="flex items-center justify-between"><strong>راستین (قدیمی)</strong>{providerTestButton('rastin')}</div>
            <input aria-label="نام کاربری راستین (قدیمی)" className="a-input w-full a-ltr" dir="ltr" value={providerDraft.rastinUsername} onChange={(e) => updateProvider('rastinUsername', e.target.value)} placeholder="نام کاربری" />
            <input aria-label="خط فرستنده راستین (قدیمی)" className="a-input w-full a-ltr" dir="ltr" value={providerDraft.rastinSender} onChange={(e) => updateProvider('rastinSender', e.target.value)} placeholder="خط فرستنده" />
            <input aria-label="URL راستین (قدیمی)" className="a-input w-full a-ltr" dir="ltr" value={providerDraft.rastinUrl} onChange={(e) => updateProvider('rastinUrl', e.target.value)} placeholder="URL" />
            <input aria-label="رمز عبور راستین (قدیمی)" className="a-input w-full a-ltr" dir="ltr" type="password" value={secretDrafts.rastinPassword} onChange={(e) => setSecretDrafts((prev) => ({ ...prev, rastinPassword: e.target.value }))} placeholder={providerDraft.rastinPasswordSet ? 'رمز تنظیم شده — برای تغییر مقدار جدید وارد کنید' : 'رمز عبور'} autoComplete="new-password" />
          </div>
        </div>
      </section>

      {/* Test phone */}
      <section className="a-card">
        <div className="a-card-head a-card-head--split">
          <div>
            <h3 className="a-card-title">شماره تست</h3>
            <p className="a-card-desc">پیامکی که با دکمه «ارسال تست» هر رویداد می‌زنید، به این شماره ارسال می‌شود.</p>
          </div>
        </div>
        <input
          className="a-input a-input--auto sm:w-72 a-ltr"
          dir="ltr"
          inputMode="numeric"
          aria-label="شماره موبایل تست"
          placeholder="09130000000"
          value={testPhone}
          onChange={(e) => setTestPhone(e.target.value)}
        />
      </section>

      {/* Order registration & payment */}
      <section className="a-card">
        <div className="a-card-head">
          <h3 className="a-card-title">ثبت سفارش و پرداخت</h3>
        </div>
        {NEW_ORDER_EVENTS.map((def, i) => renderEvent(def, i === 0))}
      </section>

      {/* Order status changes */}
      <section className="a-card">
        <div className="a-card-head">
          <h3 className="a-card-title">تغییر وضعیت سفارش</h3>
          <p className="a-card-desc">هنگامی که اپراتور وضعیت یک سفارش را تغییر می‌دهد</p>
        </div>
        {STATUS_EVENTS.map((def, i) => renderEvent(def, i === 0))}
      </section>

      {/* OTP */}
      <section className="a-card a-container-md">
        <div className="a-card-head">
          <h3 className="a-card-title">کد تأیید ورود</h3>
        </div>
        {ENTRIES_EVENTS.map((def, i) => renderEvent(def, i === 0))}
      </section>
    </div>
  );
}
