import { useEffect, useState } from 'react';
import { readToken } from '../../lib/api';
import { ANDROID_APP } from '../../storefront/androidApp';
import { useToast } from '../../components/Toast';

/** Must match APK_CHUNK_BYTES in apps/api/src/services/android-release.ts. */
const CHUNK_BYTES = 4 * 1024 * 1024;
const fa = (value: number) => value.toLocaleString('fa-IR');

async function sha256Hex(buffer: ArrayBuffer): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', buffer);
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

async function call(path: string, init: RequestInit): Promise<Record<string, unknown>> {
  const token = readToken();
  const res = await fetch(`/api${path}`, {
    ...init,
    headers: { ...(init.headers as Record<string, string>), ...(token ? { authorization: `Bearer ${token}` } : {}) },
    credentials: 'same-origin',
  });
  const data = await res.json().catch(() => ({})) as Record<string, unknown>;
  if (!res.ok || data.ok === false) throw new Error(typeof data.error === 'string' ? data.error : `خطای سرور (${res.status})`);
  return data;
}

type Status = 'checking' | 'live' | 'missing';

/**
 * Publishes the APK that the website's download link points to. The file goes
 * up in chunks (the proxies refuse one 60 MB request) and the server checks the
 * SHA-256 computed here before it replaces anything.
 */
export function AndroidReleaseSettings() {
  const toast = useToast();
  const [status, setStatus] = useState<Status>('checking');
  const [file, setFile] = useState<File | null>(null);
  const [version, setVersion] = useState<string>(ANDROID_APP.version);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<{ bytes: number; sha256: string } | null>(null);

  const check = () => {
    setStatus('checking');
    fetch(ANDROID_APP.url, { method: 'HEAD', cache: 'no-store' })
      .then((res) => setStatus(res.ok ? 'live' : 'missing'))
      .catch(() => setStatus('missing'));
  };
  useEffect(check, []);

  const pick = (next: File | null) => {
    setFile(next);
    setResult(null);
    setError(null);
    const match = next?.name.match(/(\d+\.\d+\.\d+)\.apk$/i);
    if (match) setVersion(match[1]!);
  };

  const upload = async () => {
    if (!file) return;
    setBusy(true);
    setError(null);
    setResult(null);
    try {
      const buffer = await file.arrayBuffer();
      const sha256 = await sha256Hex(buffer);
      const total = Math.ceil(buffer.byteLength / CHUNK_BYTES);
      setProgress({ done: 0, total });
      for (let index = 0; index < total; index++) {
        const query = `version=${encodeURIComponent(version)}&index=${index}&total=${total}`;
        const body = buffer.slice(index * CHUNK_BYTES, (index + 1) * CHUNK_BYTES);
        let lastError: unknown = null;
        for (let attempt = 0; attempt < 3; attempt++) {
          try {
            await call(`/admin/android-release/chunk?${query}`, { method: 'PUT', headers: { 'content-type': 'application/octet-stream' }, body });
            lastError = null;
            break;
          } catch (err) {
            lastError = err;
          }
        }
        if (lastError) throw lastError;
        setProgress({ done: index + 1, total });
      }
      const done = await call('/admin/android-release/finish', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ version, total, sha256 }),
      });
      setResult({ bytes: Number(done.bytes), sha256: String(done.sha256) });
      toast.ok(`نسخهٔ ${version} منتشر شد.`);
      check();
    } catch (err) {
      setError((err as Error).message || 'بارگذاری ناموفق بود.');
    } finally {
      setBusy(false);
    }
  };

  const matchesSite = version === ANDROID_APP.version;
  const shaMismatch = result && matchesSite && result.sha256 !== ANDROID_APP.sha256;

  return (
    <section className="a-card">
      <div className="a-card-head a-card-head--split">
        <div>
          <h3 className="a-card-title">اپلیکیشن اندروید</h3>
          <p className="a-card-desc">فایل APK را اینجا منتشر کنید تا دکمهٔ «دانلود اپلیکیشن اندروید» سایت آن را بدهد.</p>
        </div>
        <span className={status === 'live' ? 'a-badge a-badge--green' : status === 'missing' ? 'a-badge a-badge--amber' : 'a-badge a-badge--neutral'}>
          {status === 'live' ? 'قابل دانلود' : status === 'missing' ? 'منتشر نشده' : 'در حال بررسی'}
        </span>
      </div>
      <p className="a-note" role="status">
        لینک سایت: <bdi dir="ltr">{ANDROID_APP.url}</bdi> · نسخهٔ {ANDROID_APP.version} · حدود {fa(Math.ceil(ANDROID_APP.bytes / 1_000_000))} مگابایت
      </p>

      <div className="a-form-grid a-cols--2">
        <div className="a-field">
          <label className="a-label" htmlFor="android-apk">فایل APK</label>
          <input id="android-apk" className="a-input" type="file" accept=".apk,application/vnd.android.package-archive" disabled={busy} onChange={(event) => pick(event.target.files?.[0] ?? null)} />
          <span className="a-hint">فقط فایل امضاشدهٔ نسخهٔ انتشار (tamas-market-x.y.z.apk).</span>
        </div>
        <div className="a-field">
          <label className="a-label" htmlFor="android-version">نسخه</label>
          <input id="android-version" className="a-input" dir="ltr" value={version} disabled={busy} onChange={(event) => setVersion(event.target.value.trim())} />
          {!matchesSite && <span className="a-hint">لینک سایت به نسخهٔ {ANDROID_APP.version} است؛ این نسخه جدا ذخیره می‌شود.</span>}
        </div>
      </div>

      {progress && (
        <p className="a-note" role="status">
          {busy ? 'در حال بارگذاری' : 'بارگذاری'}: {fa(progress.done)} از {fa(progress.total)} قسمت
          <progress value={progress.done} max={progress.total} style={{ width: '100%', display: 'block', marginTop: 6 }} />
        </p>
      )}
      {error && <div className="a-alert a-alert--error" role="alert">{error}</div>}
      {result && (
        <div className={shaMismatch ? 'a-alert a-alert--error' : 'a-alert'} role="status">
          {fa(result.bytes)} بایت منتشر شد. SHA-256: <bdi dir="ltr">{result.sha256}</bdi>
          {shaMismatch && ' — با SHA-256 ثبت‌شده در سایت یکی نیست؛ فایل درست را دوباره بارگذاری کنید.'}
        </div>
      )}

      <div className="a-actions">
        <button type="button" className="a-btn a-btn--primary" disabled={!file || busy || !/^\d+\.\d+\.\d+$/.test(version)} onClick={upload}>
          {busy ? 'در حال انتشار…' : 'انتشار فایل'}
        </button>
      </div>
    </section>
  );
}
