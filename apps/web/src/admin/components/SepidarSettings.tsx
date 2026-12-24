import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { formatNumber, type SepidarConnectionTestDTO, type SepidarSettingsDTO } from '@tamas/shared';
import { api } from '../../lib/api';
import { useAuth } from '../../store/auth';
import { useToast } from '../../components/Toast';
import { AdminState } from './AdminState';
import { ConfirmDialog } from './ConfirmDialog';
import './sepidar-settings.css';

interface FormState {
  host: string;
  port: string;
  user: string;
  password: string;
  encrypt: boolean;
  databases: string;
  syncMinutes: string;
  enabled: boolean;
}

const SOURCE_LABEL: Record<SepidarSettingsDTO['source'], { text: string; tone: string }> = {
  settings: { text: 'از همین تنظیمات', tone: 'success' },
  env: { text: 'از متغیر سرور (هم‌روش)', tone: 'info' },
  none: { text: 'تنظیم نشده', tone: 'warning' },
};

const toAscii = (value: string) => value.replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0));

function formFrom(s: SepidarSettingsDTO): FormState {
  // With the server variable in use, the boxes stay empty: filling them switches to these settings.
  const own = s.source === 'settings';
  return {
    host: own ? s.host : '',
    port: own && s.port ? String(s.port) : '',
    user: own ? s.user : '',
    password: '',
    encrypt: own ? s.encrypt : false,
    databases: s.databases,
    syncMinutes: String(s.syncMinutes),
    enabled: s.enabled,
  };
}

function payload(form: FormState) {
  return {
    host: form.host.trim(),
    port: form.port.trim() ? Number(toAscii(form.port.trim())) || null : null,
    user: form.user.trim(),
    password: form.password,
    encrypt: form.encrypt,
    databases: form.databases.trim(),
    syncMinutes: Math.max(0, Math.min(1440, Number(toAscii(form.syncMinutes)) || 0)),
    enabled: form.enabled,
  };
}

const jDate = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString('fa-IR', { timeZone: 'Asia/Tehran' }) : '—');

/**
 * Settings → «سپیدار»: the SQL Server login the in-store sales sync reads with,
 * its schedule and a connection test. Senior managers only; the saved password
 * never comes back to the browser.
 */
export function SepidarSettings() {
  const { user } = useAuth();
  const senior = user?.role === 'admin';
  const toast = useToast();
  const queryClient = useQueryClient();
  const settings = useQuery({
    queryKey: ['admin', 'sepidar', 'settings'],
    queryFn: () => api.get<{ settings: SepidarSettingsDTO }>('/admin/sepidar/settings'),
    enabled: senior,
  });
  const [form, setForm] = useState<FormState | null>(null);
  const [test, setTest] = useState<SepidarConnectionTestDTO | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);

  useEffect(() => {
    if (settings.data && !form) setForm(formFrom(settings.data.settings));
  }, [settings.data, form]);

  const afterSave = (data: { settings: SepidarSettingsDTO; message?: string }) => {
    setForm(formFrom(data.settings));
    queryClient.setQueryData(['admin', 'sepidar', 'settings'], { settings: data.settings });
    void queryClient.invalidateQueries({ queryKey: ['admin', 'sepidar', 'status'] });
    if (data.message) toast.ok(data.message);
  };

  const save = useMutation({
    mutationFn: (f: FormState) => api.put<{ settings: SepidarSettingsDTO; message?: string }>('/admin/sepidar/settings', payload(f)),
    onSuccess: afterSave,
    onError: (err: Error) => toast.error(err.message),
  });
  const clear = useMutation({
    mutationFn: () => api.del<{ settings: SepidarSettingsDTO; message?: string }>('/admin/sepidar/settings/connection'),
    onSuccess: (data) => { setConfirmClear(false); setTest(null); afterSave(data); },
    onError: (err: Error) => toast.error(err.message),
  });
  const runTest = useMutation({
    mutationFn: (f: FormState) => {
      const p = payload(f);
      return api.post<{ test: SepidarConnectionTestDTO }>('/admin/sepidar/settings/test', {
        host: p.host, port: p.port, user: p.user, password: p.password, encrypt: p.encrypt, databases: p.databases,
      });
    },
    onMutate: () => setTest(null),
    onSuccess: (data) => setTest(data.test),
    onError: (err: Error) => toast.error(err.message),
  });

  if (!senior) {
    return (
      <div className="a-page-stack a-fade">
        <section className="a-card">
          <h3 className="a-card-title">اتصال سپیدار</h3>
          <p className="a-card-desc">این بخش نام کاربری و رمز پایگاه دادهٔ حسابداری را نگه می‌دارد و فقط مدیر ارشد به آن دسترسی دارد.</p>
        </section>
      </div>
    );
  }
  if (settings.isError) return <section className="a-card"><AdminState compact kind="error" error={settings.error} onRetry={() => void settings.refetch()} /></section>;
  if (!settings.data || !form) return <section className="a-card"><AdminState compact kind="loading" /></section>;

  const current = settings.data.settings;
  const source = SOURCE_LABEL[current.source];
  const set = (patch: Partial<FormState>) => setForm((f) => (f ? { ...f, ...patch } : f));
  const ownConnection = current.source === 'settings';
  const typingConnection = Boolean(form.host.trim());
  const busy = save.isPending || runTest.isPending || clear.isPending;

  return (
    <div className="a-page-stack a-fade">
      <section className="a-card sps">
        <div className="a-card-head a-card-head--split">
          <div>
            <h3 className="a-card-title">اتصال به سپیدار</h3>
            <p className="a-card-desc">
              فاکتورها، برگشتی‌ها، دریافت‌ها و ماندهٔ مشتریان از پایگاه دادهٔ سپیدار (SQL Server) خوانده می‌شود و در بخش «فروش‌های حضوری» پنل مشتری نمایش داده می‌شود.
              سایت فقط می‌خواند و چیزی در سپیدار نمی‌نویسد.
            </p>
          </div>
          <Link className="a-btn a-btn--ghost a-btn--sm" to="/admin/sepidar">وضعیت و مشتریان</Link>
        </div>

        <div className="sps-source">
          <span className="a-label">اتصال فعلی</span>
          <span className={`a-badge a-badge--${source.tone}`}>{source.text}</span>
          {current.source !== 'none' && (
            <span className="sps-source-detail a-ltr" dir="ltr">
              {current.user ? `${current.user} @ ` : ''}{current.host}{current.port ? `:${current.port}` : ''}
            </span>
          )}
        </div>
        {current.source === 'env' && (
          <p className="a-note">
            اکنون از متغیر <code className="a-ltr">SEPIDAR_DATABASE_URL</code> سرور استفاده می‌شود. اگر سرور، نام کاربری و رمز را این‌جا وارد و ذخیره کنید، این تنظیمات جایگزین آن می‌شود.
          </p>
        )}

        <div className="sps-grid">
          <label className="a-field sps-host"><span className="a-label">آدرس سرور</span>
            <input className="a-input a-ltr" dir="ltr" autoComplete="off" spellCheck={false} placeholder="sql.example.com"
              value={form.host} onChange={(e) => set({ host: e.target.value })} />
          </label>
          <label className="a-field"><span className="a-label">پورت</span>
            <input className="a-input a-ltr" dir="ltr" inputMode="numeric" placeholder="1433"
              value={form.port} onChange={(e) => set({ port: e.target.value })} />
          </label>
          <label className="a-field"><span className="a-label">نام کاربری</span>
            <input className="a-input a-ltr" dir="ltr" autoComplete="off" spellCheck={false}
              value={form.user} onChange={(e) => set({ user: e.target.value })} />
          </label>
          <label className="a-field"><span className="a-label">رمز عبور</span>
            <input className="a-input a-ltr" dir="ltr" type="password" autoComplete="new-password"
              placeholder={ownConnection && current.hasPassword ? 'ذخیره شده؛ برای تغییر وارد کنید' : ''}
              value={form.password} onChange={(e) => set({ password: e.target.value })} />
          </label>
        </div>
        <p className="a-note">
          برای امنیت بیشتر یک کاربر جدا در SQL Server بسازید که فقط دسترسی خواندن (<span className="a-ltr">db_datareader</span>) روی دیتابیس‌های سپیدار دارد؛ از کاربر <span className="a-ltr">sa</span> استفاده نکنید.
          رمز رمزنگاری‌شده ذخیره می‌شود و دیگر به مرورگر برنمی‌گردد.
        </p>

        <div className="sps-grid">
          <label className="a-field sps-wide"><span className="a-label">دیتابیس‌ها (اختیاری)</span>
            <input className="a-input a-ltr" dir="ltr" spellCheck={false} placeholder="Sepidar, Sepidar01"
              value={form.databases} onChange={(e) => set({ databases: e.target.value })} />
            <span className="a-hint">خالی بگذارید تا خودکار پیدا شوند. اگر می‌نویسید، از قدیمی‌ترین سیستم شروع کنید؛ آخری سیستم فعلی است.</span>
          </label>
          <label className="a-field"><span className="a-label">فاصلهٔ همگام‌سازی (دقیقه)</span>
            <input className="a-input a-ltr" dir="ltr" inputMode="numeric"
              value={form.syncMinutes} onChange={(e) => set({ syncMinutes: e.target.value })} />
            <span className="a-hint">صفر: فقط با دکمهٔ «همگام‌سازی الان».</span>
          </label>
        </div>

        <div className="sps-switches">
          <label className="sps-switch">
            <button type="button" role="switch" className="a-switch" aria-checked={form.enabled} aria-label="همگام‌سازی سپیدار" onClick={() => set({ enabled: !form.enabled })} />
            <span><strong>همگام‌سازی روشن</strong><small>خاموش: داده‌های قبلی برای مشتری می‌ماند، ولی به‌روز نمی‌شود.</small></span>
          </label>
          <label className="sps-switch">
            <button type="button" role="switch" className="a-switch" aria-checked={form.encrypt} aria-label="رمزنگاری اتصال" disabled={!typingConnection} onClick={() => set({ encrypt: !form.encrypt })} />
            <span><strong>رمزنگاری اتصال (Encrypt)</strong><small>اگر سرور سپیدار TLS را پشتیبانی می‌کند روشن کنید.</small></span>
          </label>
        </div>

        <div className="sps-actions">
          <button type="button" className="a-btn a-btn--primary" disabled={busy} aria-busy={save.isPending || undefined} onClick={() => save.mutate(form)}>
            {save.isPending ? 'در حال ذخیره…' : 'ذخیره'}
          </button>
          <button type="button" className="a-btn a-btn--ghost" disabled={busy || (!typingConnection && current.source === 'none')} aria-busy={runTest.isPending || undefined} onClick={() => runTest.mutate(form)}>
            {runTest.isPending ? 'در حال تست…' : typingConnection ? 'تست اتصال' : 'تست اتصال فعلی'}
          </button>
          {ownConnection && (
            <button type="button" className="a-btn a-btn--ghost sps-danger" disabled={busy} onClick={() => setConfirmClear(true)}>
              حذف اتصال ذخیره‌شده
            </button>
          )}
        </div>

        {test && (
          <div className={`sps-test ${test.ok ? 'sps-test--ok' : 'sps-test--fail'}`} role="status">
            <div>
              <strong>{test.message}</strong>
              <span className="a-note"> ({formatNumber(Math.round(test.elapsedMs / 100) / 10)} ثانیه)</span>
            </div>
            {test.databases.length > 0 && (
              <ul className="sps-dbs">
                {test.databases.map((db) => (
                  <li key={db.name}>
                    <span className="a-ltr" dir="ltr">{db.name}</span>
                    <span className={`a-badge a-badge--${db.role === 'current' ? 'success' : 'neutral'}`}>{db.role === 'current' ? 'سیستم فعلی' : 'آرشیو'}</span>
                    <span className="a-note">سال مالی {db.fiscalYears.map((y) => formatNumber(Number(y) || 0) || y).join('، ')} · فاکتورها از {jDate(db.firstDocumentAt)} تا {jDate(db.lastDocumentAt)}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </section>

      <ConfirmDialog
        open={confirmClear}
        title="حذف اتصال ذخیره‌شده؟"
        description={current.env
          ? 'نام کاربری و رمز ذخیره‌شده پاک می‌شود و همگام‌سازی دوباره از متغیر سرور (هم‌روش) استفاده می‌کند.'
          : 'نام کاربری و رمز ذخیره‌شده پاک می‌شود و تا اتصال تازه‌ای وارد نکنید، همگام‌سازی انجام نمی‌شود. داده‌های قبلی برای مشتریان می‌ماند.'}
        confirmLabel="حذف"
        tone="danger"
        busy={clear.isPending}
        onConfirm={() => clear.mutate()}
        onClose={() => setConfirmClear(false)}
      />
    </div>
  );
}
