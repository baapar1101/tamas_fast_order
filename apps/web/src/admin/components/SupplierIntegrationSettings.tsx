import { useEffect, useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../../lib/api';
import { useToast } from '../../components/Toast';
import { AdminState } from './AdminState';
import { ConfirmDialog } from './ConfirmDialog';
import '../pages/suppliers-page.css';

type Source = 'panel' | 'env' | 'default' | null;
type ProviderId = 'anthropic' | 'openai' | 'gemini' | 'openai_compatible';
interface ProviderView {
  id: ProviderId;
  label: string;
  defaultModel: string;
  defaultBaseUrl: string;
  baseUrl: string;
  baseUrlSource: Source;
  hasKey: boolean;
  keySource: Source;
  keyHint: string;
  ready: boolean;
}
interface ConfigView {
  provider: ProviderId | null;
  model: string;
  providers: ProviderView[];
  aiProxy: { set: boolean; source: Source; hint: string };
  telegram: {
    apiId: string;
    apiIdSource: Source;
    hasApiHash: boolean;
    apiHashSource: Source;
    hasSession: boolean;
    sessionSource: Source;
    proxy: { set: boolean; source: Source; hint: string };
  };
}
type Patch = Record<string, unknown>;

const SOURCE_LABEL: Record<Exclude<Source, null>, string> = { panel: 'از پنل', env: 'از env سرور', default: 'پیش‌فرض' };
const sourceText = (source: Source) => (source ? SOURCE_LABEL[source] : 'تنظیم نشده');
const QUERY_KEY = ['admin', 'settings', 'suppliers'];

/**
 * Settings → «هوش مصنوعی و تامین‌کنندگان». Every key is write-only: the server
 * answers with «set / last four characters», so a saved secret is never shown.
 */
export function SupplierIntegrationSettings() {
  const config = useQuery({ queryKey: QUERY_KEY, queryFn: () => api.get<{ config: ConfigView }>('/admin/settings/suppliers') });
  if (config.isPending) return <AdminState kind="loading" title="در حال دریافت تنظیمات…" />;
  if (config.isError) return <AdminState kind="error" error={config.error} onRetry={() => void config.refetch()} />;
  return (
    <div className="space-y-6">
      <AiSection config={config.data.config} />
      <TelegramSection config={config.data.config} />
    </div>
  );
}

function useSave() {
  const toast = useToast();
  const client = useQueryClient();
  return useMutation({
    mutationFn: (patch: Patch) => api.put<{ config: ConfigView; message: string }>('/admin/settings/suppliers', patch),
    onSuccess: (res) => {
      toast.ok(res.message);
      client.setQueryData(QUERY_KEY, { config: res.config });
      void client.invalidateQueries({ queryKey: ['admin', 'suppliers'] });
    },
    onError: (err: Error) => toast.error(err.message),
  });
}

/* ------------------------------ AI ------------------------------ */

function AiSection({ config }: { config: ConfigView }) {
  const save = useSave();
  const [provider, setProvider] = useState<ProviderId | ''>(config.provider ?? '');
  const [model, setModel] = useState(config.model);
  const [keys, setKeys] = useState<Partial<Record<ProviderId, string>>>({});
  const [urls, setUrls] = useState<Partial<Record<ProviderId, string>>>({});
  const [proxy, setProxy] = useState('');
  const [results, setResults] = useState<Partial<Record<ProviderId, { ok: boolean; text: string }>>>({});
  useEffect(() => { setProvider(config.provider ?? ''); setModel(config.model); }, [config.provider, config.model]);

  const test = useMutation({
    // The typed model goes with the test of the provider it was typed for, saved or not.
    mutationFn: (id: ProviderId) => api.post<{ message: string }>('/admin/settings/suppliers/test-ai', { provider: id, ...(id === provider && model.trim() ? { model: model.trim() } : {}) }),
    onSuccess: (res, id) => setResults((r) => ({ ...r, [id]: { ok: true, text: res.message } })),
    onError: (err: Error, id) => setResults((r) => ({ ...r, [id]: { ok: false, text: err.message } })),
  });

  const changedKeys = Object.fromEntries(Object.entries(keys).filter(([, v]) => v?.trim()));
  const changedUrls = Object.fromEntries(Object.entries(urls).filter(([id, v]) => v !== undefined && v.trim() !== config.providers.find((p) => p.id === id)?.baseUrl));
  const dirty = Boolean(Object.keys(changedKeys).length || Object.keys(changedUrls).length || proxy.trim()
    || (provider || null) !== config.provider || model !== config.model);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const patch: Patch = {};
    if ((provider || null) !== config.provider) patch.provider = provider || null;
    if (model !== config.model) patch.model = model;
    if (Object.keys(changedKeys).length) patch.apiKeys = changedKeys;
    if (Object.keys(changedUrls).length) patch.baseUrls = Object.fromEntries(Object.entries(changedUrls).map(([id, v]) => [id, v?.trim() ? v.trim() : null]));
    if (proxy.trim()) patch.aiProxyUrl = proxy.trim();
    save.mutate(patch, { onSuccess: () => { setKeys({}); setUrls({}); setProxy(''); } });
  };
  const chosen = config.providers.find((p) => p.id === provider);

  return (
    <form className="a-card space-y-5" onSubmit={submit} aria-labelledby="ai-settings-title">
      <div className="a-card-head"><div>
        <h2 id="ai-settings-title" className="a-card-title">هوش مصنوعی خواندن لیست قیمت</h2>
        <p className="a-card-desc">کلیدها فقط روی سرور نگه داشته می‌شوند و بعد از ذخیره دیگر نمایش داده نمی‌شوند (فقط چهار نویسهٔ آخر). اگر اینجا خالی باشد، مقدار env سرور استفاده می‌شود.</p>
      </div></div>

      <div className="grid gap-3 md:grid-cols-2">
        <label className="a-field"><span className="a-label">سرویس فعال</span>
          <select className="a-select" value={provider} onChange={(e) => { setProvider(e.target.value as ProviderId | ''); setModel(''); }}>
            <option value="">اولین سرویس آماده</option>
            {config.providers.map((p) => <option key={p.id} value={p.id}>{p.label}{p.ready ? '' : ' (کلید یا آدرس ندارد)'}</option>)}
          </select>
        </label>
        <label className="a-field"><span className="a-label">مدل</span>
          <input className="a-input a-ltr" dir="ltr" value={model} onChange={(e) => setModel(e.target.value)} placeholder={chosen?.defaultModel || 'نام مدل از فهرست سرویس (الزامی)'} />
        </label>
      </div>

      <div className="space-y-4">
        {config.providers.map((p) => {
          const result = results[p.id];
          return (
            <fieldset key={p.id} className="supplier-provider">
              <legend className="flex flex-wrap items-center gap-2">
                <strong>{p.label}</strong>
                <span className={`a-badge ${p.ready ? 'a-badge--success' : 'a-badge--neutral'}`}>{p.ready ? 'آماده' : p.hasKey ? 'آدرس ندارد' : 'کلید ندارد'}</span>
              </legend>
              <div className="grid gap-3 md:grid-cols-2">
                <label className="a-field"><span className="a-label">کلید API {p.hasKey && <span className="a-note">({sourceText(p.keySource)}: <span className="a-ltr">{p.keyHint}</span>)</span>}</span>
                  <input className="a-input a-ltr" dir="ltr" type="password" autoComplete="new-password" value={keys[p.id] ?? ''} onChange={(e) => setKeys({ ...keys, [p.id]: e.target.value })} placeholder={p.hasKey ? 'برای عوض کردن، کلید جدید را وارد کنید' : 'YOUR_API_KEY'} />
                </label>
                <label className="a-field"><span className="a-label">آدرس API (Base URL) <span className="a-note">({sourceText(p.baseUrlSource)})</span></span>
                  <input className="a-input a-ltr" dir="ltr" value={urls[p.id] ?? p.baseUrl} onChange={(e) => setUrls({ ...urls, [p.id]: e.target.value })} placeholder={p.defaultBaseUrl || 'https://api.example.ir/v1'} />
                </label>
              </div>
              <div className="mt-3 flex flex-wrap items-center gap-2">
                <button type="button" className="a-btn a-btn--secondary a-btn--sm" disabled={!p.ready || (test.isPending && test.variables === p.id)} aria-busy={(test.isPending && test.variables === p.id) || undefined} onClick={() => test.mutate(p.id)}>
                  {test.isPending && test.variables === p.id ? 'در حال تست…' : 'تست اتصال'}
                </button>
                {p.keySource === 'panel' && <button type="button" className="a-btn a-btn--ghost a-btn--sm supplier-danger" disabled={save.isPending} onClick={() => save.mutate({ apiKeys: { [p.id]: null } })}>حذف کلید پنل</button>}
                {p.baseUrlSource === 'panel' && <button type="button" className="a-btn a-btn--ghost a-btn--sm" disabled={save.isPending} onClick={() => { setUrls({ ...urls, [p.id]: undefined }); save.mutate({ baseUrls: { [p.id]: null } }); }}>آدرس پیش‌فرض</button>}
                {result && <span role="status" className={result.ok ? 'supplier-ok' : 'supplier-error-wrap'}>{result.text}</span>}
              </div>
              {!p.ready && !p.hasKey && <p className="a-note mt-2">برای تست، اول کلید را ذخیره کنید.</p>}
            </fieldset>
          );
        })}
      </div>

      <label className="a-field"><span className="a-label">پروکسی هوش مصنوعی <span className="a-note">({config.aiProxy.set ? `${sourceText(config.aiProxy.source)}: ${config.aiProxy.hint}` : 'بدون پروکسی'})</span></span>
        <input className="a-input a-ltr" dir="ltr" type="password" autoComplete="off" value={proxy} onChange={(e) => setProxy(e.target.value)} placeholder="socks5://host:port یا http://host:port" />
      </label>
      <div className="flex flex-wrap justify-end gap-2">
        {config.aiProxy.source === 'panel' && <button type="button" className="a-btn a-btn--ghost supplier-danger" disabled={save.isPending} onClick={() => save.mutate({ aiProxyUrl: null })}>حذف پروکسی پنل</button>}
        <button type="submit" className="a-btn a-btn--primary" disabled={!dirty || save.isPending} aria-busy={save.isPending || undefined}>
          {save.isPending ? 'در حال ذخیره…' : 'ذخیرهٔ تنظیمات هوش مصنوعی'}
        </button>
      </div>
    </form>
  );
}

/* ------------------------------ Telegram ------------------------------ */

type LoginStep = 'phone' | 'code' | 'password';

function TelegramSection({ config }: { config: ConfigView }) {
  const toast = useToast();
  const client = useQueryClient();
  const save = useSave();
  const tg = config.telegram;
  const [apiId, setApiId] = useState(tg.apiId);
  const [apiHash, setApiHash] = useState('');
  const [proxy, setProxy] = useState('');
  const [step, setStep] = useState<LoginStep>('phone');
  const [phone, setPhone] = useState('');
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [channel, setChannel] = useState('fardadhamrah');
  const [testResult, setTestResult] = useState<{ ok: boolean; text: string } | null>(null);
  const [confirmLogout, setConfirmLogout] = useState(false);
  useEffect(() => setApiId(tg.apiId), [tg.apiId]);

  const refresh = () => { void client.invalidateQueries({ queryKey: QUERY_KEY }); void client.invalidateQueries({ queryKey: ['admin', 'suppliers'] }); };
  const login = useMutation({
    mutationFn: async (): Promise<{ step: string; message: string }> => {
      if (step === 'phone') return api.post('/admin/settings/suppliers/telegram/login/start', { phone: phone.replace(/[\s-]/g, '') });
      if (step === 'code') return api.post('/admin/settings/suppliers/telegram/login/code', { code: code.trim() });
      return api.post('/admin/settings/suppliers/telegram/login/password', { password });
    },
    onSuccess: (res) => {
      toast.ok(res.message);
      setPassword('');
      if (res.step === 'code') setStep('code');
      else if (res.step === 'password') setStep('password');
      else { setStep('phone'); setCode(''); setPhone(''); refresh(); }
    },
    onError: (err: Error) => { setPassword(''); toast.error(err.message); },
  });
  const logout = useMutation({
    mutationFn: () => api.post<{ message: string }>('/admin/settings/suppliers/telegram/logout', {}),
    onSuccess: (res) => { toast.ok(res.message); setConfirmLogout(false); refresh(); },
    onError: (err: Error) => toast.error(err.message),
  });
  const test = useMutation({
    mutationFn: () => api.post<{ message: string }>('/admin/settings/suppliers/test-telegram', channel.trim() ? { channel: channel.trim() } : {}),
    onSuccess: (res) => setTestResult({ ok: true, text: res.message }),
    onError: (err: Error) => setTestResult({ ok: false, text: err.message }),
  });

  const credentialsReady = Boolean(tg.apiId) && tg.hasApiHash;
  const saveCredentials = (event: FormEvent) => {
    event.preventDefault();
    const patch: Patch = {};
    if (apiId.trim() !== tg.apiId) patch.telegramApiId = apiId.trim() || null;
    if (apiHash.trim()) patch.telegramApiHash = apiHash.trim();
    if (proxy.trim()) patch.telegramProxyUrl = proxy.trim();
    if (!Object.keys(patch).length) { toast.show('تغییری برای ذخیره نیست.'); return; }
    save.mutate(patch, { onSuccess: () => { setApiHash(''); setProxy(''); } });
  };

  return (
    <section className="a-card space-y-5" aria-labelledby="tg-settings-title">
      <div className="a-card-head"><div>
        <h2 id="tg-settings-title" className="a-card-title">حساب تلگرام خواندن کانال تامین‌کنندگان</h2>
        <p className="a-card-desc">ربات نمی‌تواند کانال دیگران را بخواند؛ برای همین یک حساب تلگرام (بهتر است حساب جداگانه) عضو کانال‌ها می‌شود. api_id و api_hash را از my.telegram.org بگیرید.</p>
      </div></div>

      <form className="space-y-3" onSubmit={saveCredentials}>
        <div className="grid gap-3 md:grid-cols-3">
          <label className="a-field"><span className="a-label">api_id <span className="a-note">({sourceText(tg.apiIdSource)})</span></span>
            <input className="a-input a-ltr" dir="ltr" inputMode="numeric" value={apiId} onChange={(e) => setApiId(e.target.value.replace(/\D/g, ''))} placeholder="1234567" />
          </label>
          <label className="a-field"><span className="a-label">api_hash <span className="a-note">({tg.hasApiHash ? sourceText(tg.apiHashSource) : 'تنظیم نشده'})</span></span>
            <input className="a-input a-ltr" dir="ltr" type="password" autoComplete="new-password" value={apiHash} onChange={(e) => setApiHash(e.target.value)} placeholder={tg.hasApiHash ? 'برای عوض کردن وارد کنید' : 'api_hash'} />
          </label>
          <label className="a-field"><span className="a-label">پروکسی تلگرام <span className="a-note">({tg.proxy.set ? `${sourceText(tg.proxy.source)}: ${tg.proxy.hint}` : 'همان پروکسی ربات مدیران'})</span></span>
            <input className="a-input a-ltr" dir="ltr" type="password" autoComplete="off" value={proxy} onChange={(e) => setProxy(e.target.value)} placeholder="socks5://host:port" />
          </label>
        </div>
        <div className="flex flex-wrap justify-end gap-2">
          {tg.proxy.source === 'panel' && <button type="button" className="a-btn a-btn--ghost supplier-danger" disabled={save.isPending} onClick={() => save.mutate({ telegramProxyUrl: null })}>حذف پروکسی پنل</button>}
          <button type="submit" className="a-btn a-btn--primary" disabled={save.isPending} aria-busy={save.isPending || undefined}>{save.isPending ? 'در حال ذخیره…' : 'ذخیرهٔ api_id و api_hash'}</button>
        </div>
      </form>

      <div className="supplier-provider space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <strong>ورود به حساب</strong>
          <span className={`a-badge ${tg.hasSession ? 'a-badge--success' : 'a-badge--warning'}`}>{tg.hasSession ? `وارد شده (${sourceText(tg.sessionSource)})` : 'وارد نشده'}</span>
        </div>
        {tg.hasSession ? (
          tg.sessionSource === 'panel'
            ? <div className="flex flex-wrap gap-2"><button type="button" className="a-btn a-btn--ghost supplier-danger" onClick={() => setConfirmLogout(true)}>خروج از حساب</button></div>
            : <p className="a-note">نشست از env سرور می‌آید؛ برای ورود از پنل، TELEGRAM_USER_SESSION را از env بردارید.</p>
        ) : !credentialsReady ? (
          <p className="a-note">اول api_id و api_hash را ذخیره کنید.</p>
        ) : (
          <form className="grid gap-3 md:grid-cols-[minmax(0,1fr)_auto] md:items-end" onSubmit={(e) => { e.preventDefault(); login.mutate(); }}>
            {step === 'phone' && (
              <label className="a-field"><span className="a-label">شمارهٔ موبایل حساب تلگرام</span>
                <input className="a-input a-ltr" dir="ltr" inputMode="tel" autoComplete="off" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="+989121234567" required />
              </label>
            )}
            {step === 'code' && (
              <label className="a-field"><span className="a-label">کدی که تلگرام فرستاد</span>
                <input className="a-input a-ltr" dir="ltr" inputMode="numeric" autoComplete="one-time-code" value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} placeholder="12345" required autoFocus />
              </label>
            )}
            {step === 'password' && (
              <label className="a-field"><span className="a-label">رمز دومرحله‌ای حساب تلگرام</span>
                <input className="a-input a-ltr" dir="ltr" type="password" autoComplete="off" value={password} onChange={(e) => setPassword(e.target.value)} required autoFocus />
              </label>
            )}
            <div className="flex gap-2">
              {step !== 'phone' && <button type="button" className="a-btn a-btn--secondary" onClick={() => { setStep('phone'); setCode(''); setPassword(''); }}>از اول</button>}
              <button type="submit" className="a-btn a-btn--primary" disabled={login.isPending} aria-busy={login.isPending || undefined}>
                {login.isPending ? 'در حال ارسال…' : step === 'phone' ? 'دریافت کد ورود' : step === 'code' ? 'ورود' : 'تأیید رمز'}
              </button>
            </div>
          </form>
        )}
        {step === 'password' && !tg.hasSession && <p className="a-note">رمز فقط برای همین ورود به تلگرام فرستاده می‌شود و جایی ذخیره نمی‌شود.</p>}
      </div>

      <div className="supplier-provider space-y-3">
        <strong>تست خواندن کانال</strong>
        <div className="grid gap-3 md:grid-cols-[minmax(0,1fr)_auto] md:items-end">
          <label className="a-field"><span className="a-label">نام کانال (اختیاری)</span>
            <input className="a-input a-ltr" dir="ltr" value={channel} onChange={(e) => setChannel(e.target.value.replace(/^https?:\/\/t\.me\/(s\/)?/i, ''))} placeholder="fardadhamrah" />
          </label>
          <button type="button" className="a-btn a-btn--secondary" disabled={!tg.hasSession || test.isPending} aria-busy={test.isPending || undefined} onClick={() => test.mutate()}>
            {test.isPending ? 'در حال تست…' : 'تست اتصال تلگرام'}
          </button>
        </div>
        {testResult && <p role="status" className={testResult.ok ? 'supplier-ok' : 'supplier-error-wrap'}>{testResult.text}</p>}
      </div>

      <ConfirmDialog
        open={confirmLogout}
        title="خروج از حساب تلگرام"
        description="نشست این حساب در تلگرام بسته و از سرور پاک می‌شود. تا دوباره وارد نشوید، کانال تامین‌کنندگان خوانده نمی‌شود."
        confirmLabel="خروج"
        busy={logout.isPending}
        onConfirm={() => logout.mutate()}
        onClose={() => setConfirmLogout(false)}
      />
    </section>
  );
}
