import { useCallback, useEffect, useRef, useState } from 'react';
import type { CreditApplicationDTO, UserDTO } from '@tamas/shared';
import {
  PROFILE_FIELD_LABELS,
  formatMoney,
  formatNumber,
  isValidJalaliDate,
  isValidPhone,
  joinJalaliDate,
  normalizeJalaliDate,
  normalizePhone,
  splitJalaliDate,
  toAsciiDigits,
} from '@tamas/shared';
import { AuthScreen } from './AuthScreen';
import { PrivateUploadField } from '../components/PrivateUploadField';
import { useToast } from '../components/Toast';
import { ApiRequestError, api } from '../lib/api';
import { useAuth } from '../store/auth';
import { Icon } from '../components/Icon';

type Step = 'phone' | 'code' | 'password-login' | 'password-set' | 'profile' | 'account';

interface Props {
  open: boolean;
  initialStep?: Step;
  onClose: () => void;
  onOpenCredit?: () => void;
  /** Called once the user is signed in *and* has a complete profile. */
  onReady?: () => void;
}

interface OtpRequestResponse {
  resendAfter: number;
  devCode?: string;
}

interface AuthResponse {
  token: string;
  user: UserDTO;
  complete: boolean;
  missing: string[];
  isNew: boolean;
}

interface ProfileResponse {
  user: UserDTO;
  complete: boolean;
  missing: string[];
  message?: string;
}

const PROFILE_FIELDS = [
  { key: 'name', label: 'نام', required: true },
  { key: 'lastName', label: 'نام خانوادگی', required: true },
  { key: 'storeName', label: 'نام فروشگاه', required: true, full: true },
  { key: 'landline', label: 'تلفن ثابت', ltr: true },
  { key: 'postalCode', label: 'کد پستی', ltr: true },
  { key: 'address', label: 'آدرس', required: true, full: true, textarea: true },
] as const;

type ProfileForm = Record<string, string>;

function JalaliBirthDateField({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const monthRef = useRef<HTMLInputElement>(null);
  const dayRef = useRef<HTMLInputElement>(null);
  const parts = splitJalaliDate(value);
  const normalized = normalizeJalaliDate(value);
  const isComplete = /^\d{4}-\d{2}-\d{2}$/.test(normalized);
  const isInvalid = isComplete && !isValidJalaliDate(normalized);

  const updatePart = (
    key: 'year' | 'month' | 'day',
    rawValue: string,
    maxLength: number,
    next?: React.RefObject<HTMLInputElement | null>,
  ) => {
    const digits = toAsciiDigits(rawValue).replace(/\D/g, '');
    if (key === 'year' && digits.length >= 8) {
      onChange(normalizeJalaliDate(digits.slice(0, 8)));
      window.requestAnimationFrame(() => dayRef.current?.focus());
      return;
    }

    const nextValue = digits.slice(0, maxLength);
    onChange(joinJalaliDate({ ...parts, [key]: nextValue }));
    if (nextValue.length === maxLength && next) {
      window.requestAnimationFrame(() => next.current?.focus());
    }
  };

  const padPart = (key: 'month' | 'day') => {
    const current = parts[key];
    if (current.length === 1) onChange(joinJalaliDate({ ...parts, [key]: `0${current}` }));
  };

  return (
    <div className="field jalali-birth-field">
      <label id="inquiry-birth-label">تاریخ تولد شمسی</label>
      <div
        className={`jalali-date-control${isInvalid ? ' invalid' : ''}`}
        role="group"
        aria-labelledby="inquiry-birth-label"
        aria-describedby="inquiry-birth-help"
        aria-invalid={isInvalid}
      >
        <label className="jalali-date-part">
          <span>سال</span>
          <input
            id="inquiry-birth-year"
            inputMode="numeric"
            autoComplete="bday-year"
            maxLength={8}
            placeholder="۱۳۷۷"
            value={parts.year}
            aria-label="سال تولد شمسی"
            onChange={(event) => updatePart('year', event.target.value, 4, monthRef)}
          />
        </label>
        <span className="jalali-date-separator" aria-hidden="true">/</span>
        <label className="jalali-date-part">
          <span>ماه</span>
          <input
            ref={monthRef}
            inputMode="numeric"
            autoComplete="bday-month"
            maxLength={2}
            placeholder="۰۹"
            value={parts.month}
            aria-label="ماه تولد شمسی"
            onChange={(event) => updatePart('month', event.target.value, 2, dayRef)}
            onBlur={() => padPart('month')}
          />
        </label>
        <span className="jalali-date-separator" aria-hidden="true">/</span>
        <label className="jalali-date-part">
          <span>روز</span>
          <input
            ref={dayRef}
            inputMode="numeric"
            autoComplete="bday-day"
            maxLength={2}
            placeholder="۳۰"
            value={parts.day}
            aria-label="روز تولد شمسی"
            onChange={(event) => updatePart('day', event.target.value, 2)}
            onBlur={() => padPart('day')}
          />
        </label>
      </div>
      <span id="inquiry-birth-help" className={`jalali-date-help${isInvalid ? ' invalid' : ''}`}>
        {isInvalid ? 'تاریخ واردشده معتبر نیست.' : 'مثال: ۱۳۷۷ / ۰۹ / ۳۰ — اعداد فارسی و انگلیسی پذیرفته می‌شوند.'}
      </span>
    </div>
  );
}

const emptyProfile = (user: UserDTO | null): ProfileForm => ({
  name: user?.name ?? '',
  lastName: user?.lastName ?? '',
  storeName: user?.storeName ?? '',
  landline: user?.landline ?? '',
  postalCode: user?.postalCode ?? '',
  address: user?.address ?? '',
  certificateFileUrl: user?.certificateFileUrl ?? '',
});

export function AuthDialog({ open, initialStep = 'phone', onClose, onOpenCredit, onReady }: Props) {
  const toast = useToast();
  const { user, complete, missing, applyLogin, applyProfile, logout } = useAuth();

  const [step, setStep] = useState<Step>(initialStep);
  const [phone, setPhone] = useState('');
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [oldPassword, setOldPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [documentBusy, setDocumentBusy] = useState(false);
  const [cooldown, setCooldown] = useState(0);
  const [form, setForm] = useState<ProfileForm>(emptyProfile(null));
  const [invalid, setInvalid] = useState<string[]>([]);
  const timerRef = useRef<number | null>(null);
  const [nationalCode, setNationalCode] = useState(user?.nationalCode ?? '');
  const [birthDate, setBirthDate] = useState(user?.birthDate ?? '');
  const [inquiryBusy, setInquiryBusy] = useState(false);
  const [inquirySuccess, setInquirySuccess] = useState(Boolean(user?.isVerifiedIdentity));
  const [verifiedInfo, setVerifiedInfo] = useState<{ firstName?: string; lastName?: string; fatherName?: string } | null>(
    user?.isVerifiedIdentity ? { firstName: user.name, lastName: user.lastName, fatherName: user.fatherName } : null,
  );
  const [creditApp, setCreditApp] = useState<CreditApplicationDTO | null>(null);

  // Reopening the dialog must not show whatever was left on screen last time.
  useEffect(() => {
    if (!open) return;
    setError('');
    setCode('');
    setPassword('');
    setNewPassword('');
    setOldPassword('');
    setInvalid([]);
    if (user) {
      setForm(emptyProfile(user));
      setNationalCode(user.nationalCode ?? '');
      setBirthDate(user.birthDate ?? '');
      setInquirySuccess(Boolean(user.isVerifiedIdentity));
      setVerifiedInfo(user.isVerifiedIdentity ? { firstName: user.name, lastName: user.lastName, fatherName: user.fatherName } : null);
      setStep(complete ? (initialStep === 'profile' ? 'profile' : 'account') : 'profile');
      setInvalid(complete ? [] : missing);

      api
        .get<{ ok: true; application: CreditApplicationDTO | null }>('/credit/my-application')
        .then((res) => {
          if (res.ok) setCreditApp(res.application);
        })
        .catch(() => {});
    } else {
      setStep('phone');
    }
  }, [open, user, complete, missing, initialStep]);

  useEffect(() => {
    if (cooldown <= 0) return undefined;
    timerRef.current = window.setInterval(() => setCooldown((c: number) => Math.max(0, c - 1)), 1000);
    return () => {
      if (timerRef.current) window.clearInterval(timerRef.current);
    };
  }, [cooldown]);

  const requestCode = useCallback(
    async (resend: boolean) => {
      const clean = normalizePhone(phone);
      if (!isValidPhone(clean)) {
        setError('شماره موبایل را درست وارد کنید (مثل 09121234567).');
        return;
      }
      setError('');
      setBusy(true);
      try {
        const res = await api.post<OtpRequestResponse>('/auth/otp/request', { phone: clean });
        setCooldown(res.resendAfter);
        setStep('code');
        // In development the API returns the code so the field can be prefilled.
        if (res.devCode) {
          setCode(res.devCode);
          toast.show(`کد تست: ${res.devCode}`);
        } else {
          toast.ok(resend ? 'کد جدید ارسال شد.' : 'کد تایید برای شما پیامک شد.');
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : 'ارسال کد ناموفق بود.');
      } finally {
        setBusy(false);
      }
    },
    [phone, toast],
  );

  const verify = useCallback(async () => {
    const digits = toAsciiDigits(code).replace(/\D/g, '');
    if (digits.length < 4) {
      setError('کد تایید را کامل وارد کنید.');
      return;
    }
    setError('');
    setBusy(true);
    try {
      const data = await api.post<AuthResponse>('/auth/otp/verify', { phone: normalizePhone(phone), code: digits });
      applyLogin(data);
      setForm(emptyProfile(data.user));
      if (!data.complete) {
        setInvalid(data.missing);
        setStep('profile');
        toast.show(data.isNew ? 'ثبت‌نام انجام شد. اطلاعات خود را کامل کنید.' : 'اطلاعات حساب شما کامل نیست.');
      } else {
        toast.ok('با موفقیت وارد شدید.');
        onReady?.();
        onClose();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'ورود ناموفق بود.');
    } finally {
      setBusy(false);
    }
  }, [code, phone, applyLogin, toast, onReady, onClose]);

  // Android Chrome: read the login code from the SMS itself (WebOTP), even when
  // the phone filed the message under spam or unknown senders. The SMS ends
  // with «@tamasmarket.com #code» for this (see the API's OTP text).
  const [autoCode, setAutoCode] = useState(false);
  useEffect(() => {
    if (step !== 'code' || typeof window === 'undefined' || !('OTPCredential' in window)) return undefined;
    const controller = new AbortController();
    navigator.credentials
      .get({ otp: { transport: ['sms'] }, signal: controller.signal } as CredentialRequestOptions)
      .then((credential) => {
        const received = (credential as (Credential & { code?: string }) | null)?.code;
        if (!received) return;
        setCode(toAsciiDigits(received).replace(/\D/g, ''));
        setAutoCode(true);
      })
      .catch(() => undefined);
    return () => controller.abort();
  }, [step]);
  useEffect(() => {
    if (!autoCode) return;
    setAutoCode(false);
    void verify();
  }, [autoCode, verify]);

  const loginWithPassword = useCallback(async () => {
    if (!password) {
      setError('رمز عبور را وارد کنید.');
      return;
    }
    setError('');
    setBusy(true);
    try {
      const data = await api.post<AuthResponse>('/auth/password/login', { phone: normalizePhone(phone), password });
      applyLogin(data);
      setForm(emptyProfile(data.user));
      if (!data.complete) {
        setInvalid(data.missing);
        setStep('profile');
        toast.show('اطلاعات حساب شما کامل نیست.');
      } else {
        toast.ok('با موفقیت وارد شدید.');
        onReady?.();
        onClose();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'ورود با رمز عبور ناموفق بود.');
    } finally {
      setBusy(false);
    }
  }, [password, phone, applyLogin, toast, onReady, onClose]);

  const savePassword = useCallback(async () => {
    if (!newPassword || newPassword.length < 6) {
      setError('رمز عبور جدید باید حداقل ۶ کاراکتر باشد.');
      return;
    }
    setError('');
    setBusy(true);
    try {
      const data = await api.post<{ ok: true; message: string }>('/auth/password/set', { oldPassword, newPassword });
      toast.ok(data.message);
      setStep('account');
      setNewPassword('');
      setOldPassword('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تغییر رمز عبور ناموفق بود.');
    } finally {
      setBusy(false);
    }
  }, [oldPassword, newPassword, toast]);

  const inquireIdentity = useCallback(async () => {
    const cleanNational = toAsciiDigits(nationalCode).replace(/\D/g, '');
    const cleanBirth = normalizeJalaliDate(birthDate).trim();

    if (!cleanNational || cleanNational.length < 10) {
      setError('کد ملی را ۱۰ رقمی و کامل وارد کنید (مثلاً 2080819925).');
      return;
    }
    if (!isValidJalaliDate(cleanBirth)) {
      setError('تاریخ تولد شمسی معتبر را با سال، ماه و روز کامل وارد کنید.');
      return;
    }

    setError('');
    setInquiryBusy(true);
    try {
      const res = await api.post<{
        user: UserDTO;
        identity: { firstName: string; lastName: string; fatherName: string };
        message: string;
      }>('/auth/inquiry-identity', {
        national_code: cleanNational,
        birth_date: cleanBirth,
      });

      applyProfile({ user: res.user, complete: true, missing: [] });
      setForm((prev: ProfileForm) => ({
        ...prev,
        name: res.identity.firstName || prev.name || '',
        lastName: res.identity.lastName || prev.lastName || '',
      }));
      setInquirySuccess(true);
      setVerifiedInfo({
        firstName: res.identity.firstName,
        lastName: res.identity.lastName,
        fatherName: res.identity.fatherName,
      });
      toast.ok(res.message);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'استعلام اطلاعات هویتی ناموفق بود.');
    } finally {
      setInquiryBusy(false);
    }
  }, [nationalCode, birthDate, applyProfile, toast]);

  const saveProfile = useCallback(async () => {
    setError('');
    setBusy(true);
    try {
      const data = await api.put<ProfileResponse>('/auth/profile', form);
      applyProfile(data);
      setInvalid([]);
      toast.ok(data.message ?? 'اطلاعات شما ذخیره شد.');
      onReady?.();
      onClose();
    } catch (err) {
      if (err instanceof ApiRequestError) {
        setInvalid(err.missingFields);
        setError(
          err.missingFields.length > 0
            ? `تکمیل این موارد الزامی است: ${err.missingFields.map((f) => PROFILE_FIELD_LABELS[f] ?? f).join('، ')}`
            : err.message,
        );
      } else {
        setError('ذخیره اطلاعات ناموفق بود.');
      }
    } finally {
      setBusy(false);
    }
  }, [form, applyProfile, toast, onReady, onClose]);

  const title =
    step === 'phone'
      ? 'ورود / ثبت نام'
      : step === 'code'
        ? 'تایید شماره موبایل'
        : step === 'password-login'
          ? 'ورود با رمز عبور'
          : step === 'password-set'
            ? 'تعیین رمز عبور'
            : step === 'profile'
              ? complete
                ? 'ویرایش اطلاعات'
                : 'تکمیل اطلاعات'
              : 'حساب کاربری';

  return (
    <AuthScreen open={open} title={title} onClose={onClose} busy={busy}>
      {error && (
        <div className="alert error" style={{ marginBottom: 14 }}>
          {error}
        </div>
      )}

      {step === 'phone' && (
        <div className="stack">
          <p className="muted" style={{ margin: "var(--ds-space-0)" }}>
            شماره موبایل خود را وارد کنید. کد تایید پیامک می‌شود.
          </p>
          <div className="field">
            <label htmlFor="auth-phone">شماره موبایل</label>
            <input
              id="auth-phone"
              className="input ltr"
              inputMode="numeric"
              autoComplete="tel"
              maxLength={13}
              placeholder="09xxxxxxxxx"
              value={phone}
              onChange={(e) => setPhone(toAsciiDigits(e.target.value).replace(/\D/g, ''))}
              onKeyDown={(e) => {
                if (e.key === 'Enter') void requestCode(false);
              }}
            />
          </div>
          <button type="button" className="btn primary block" disabled={busy} onClick={() => void requestCode(false)}>
            {busy ? 'در حال ارسال…' : 'ارسال کد تایید پیامکی'}
          </button>
          <button type="button" className="btn block" onClick={() => {
            const clean = normalizePhone(phone);
            if (!isValidPhone(clean)) {
              setError('شماره موبایل را درست وارد کنید (مثل 09121234567).');
              return;
            }
            setError('');
            setStep('password-login');
          }}>
            ورود با رمز عبور
          </button>
        </div>
      )}

      {step === 'password-login' && (
        <div className="stack">
          <p className="muted" style={{ margin: "var(--ds-space-0)" }}>
            رمز عبور حساب کاربری خود را وارد کنید.
            <button type="button" className="btn ghost sm" onClick={() => setStep('phone')}>
              بازگشت
            </button>
          </p>
          <div className="field">
            <label htmlFor="auth-password">رمز عبور</label>
            <input
              id="auth-password"
              type="password"
              className="input ltr"
              value={password}
              autoFocus
              onChange={(e) => setPassword(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') void loginWithPassword();
              }}
            />
          </div>
          <button type="button" className="btn primary block" disabled={busy} onClick={() => void loginWithPassword()}>
            {busy ? 'در حال بررسی…' : 'ورود'}
          </button>
          <button type="button" className="btn ghost block" onClick={() => void requestCode(false)}>
            رمز عبور را فراموش کرده‌ام (ارسال پیامک)
          </button>
        </div>
      )}

      {step === 'code' && (
        <div className="stack">
          <p className="muted" style={{ margin: "var(--ds-space-0)" }}>
            کد پیامک‌شده به <b className="ltr-inline">{phone}</b> را وارد کنید.
            <button type="button" className="btn ghost sm" onClick={() => setStep('phone')}>
              تغییر شماره
            </button>
          </p>
          <input
            className="input otp-input"
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={8}
            value={code}
            autoFocus
            onChange={(e) => setCode(toAsciiDigits(e.target.value).replace(/\D/g, ''))}
            onKeyDown={(e) => {
              if (e.key === 'Enter') void verify();
            }}
          />
          <button type="button" className="btn primary block" disabled={busy} onClick={() => void verify()}>
            {busy ? 'در حال بررسی…' : 'تایید و ورود'}
          </button>
          <button
            type="button"
            className="btn block"
            disabled={busy || cooldown > 0}
            onClick={() => void requestCode(true)}
          >
            {cooldown > 0 ? `ارسال مجدد تا ${formatNumber(cooldown)} ثانیه` : 'ارسال مجدد کد'}
          </button>
        </div>
      )}

      {step === 'profile' && (
        <div className="stack">
          <div className="phone-chip">
            شماره تاییدشده: <b className="ltr-inline">{user?.phone}</b>
          </div>

          {/* Advanced Validation: National Identity Inquiry */}
          <div className="card" style={{ padding: 14, background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 8 }}>
            <div style={{ fontWeight: 700, fontSize: "var(--ds-text-sm)", marginBottom: "var(--ds-space-2)", display: 'flex', alignItems: 'center', gap: 6, color: 'var(--primary)' }}>
              <Icon name="shield" /> <span>استعلام و تایید اطلاعات هویتی (ثبت احوال)</span>
              {!inquirySuccess && <span className="badge" style={{ marginInlineStart: 'auto' }}>اختیاری</span>}
              {inquirySuccess && <span className="badge success" style={{ marginInlineStart: 'auto' }}>✓ هویتی تاییدشده</span>}
            </div>
            {inquirySuccess && verifiedInfo ? (
              <div className="alert success" style={{ fontSize: 12.5, margin: "var(--ds-space-0)" }}>
                اطلاعات هویتی تایید شد: <b>{verifiedInfo.firstName} {verifiedInfo.lastName}</b> {verifiedInfo.fatherName ? `(فرزند ${verifiedInfo.fatherName})` : ''}
              </div>
            ) : (
              <div className="stack" style={{ gap: "var(--ds-space-2)" }}>
                <p className="muted" style={{ margin: "var(--ds-space-0)", fontSize: "var(--ds-text-caption)" }}>
                  این مرحله اختیاری است و می‌توانید بدون انجام آن ثبت‌نام را کامل کنید. اعداد فارسی و انگلیسی هر دو پذیرفته می‌شوند.
                </p>
                <div className="identity-inquiry-fields">
                  <div className="field">
                    <label htmlFor="inquiry-national">کد ملی</label>
                    <input
                      id="inquiry-national"
                      className="input ltr"
                      maxLength={10}
                      placeholder="2080819925"
                      value={nationalCode}
                      onChange={(e) => setNationalCode(toAsciiDigits(e.target.value).replace(/\D/g, ''))}
                    />
                  </div>
                  <JalaliBirthDateField value={birthDate} onChange={setBirthDate} />
                </div>
                <button
                  type="button"
                  className="btn teal sm"
                  style={{ width: '100%', marginTop: 2 }}
                  disabled={inquiryBusy}
                  onClick={() => void inquireIdentity()}
                >
                  {inquiryBusy ? 'در حال استعلام از ثبت احوال…' : 'استعلام اطلاعات هویتی'}
                </button>
              </div>
            )}
          </div>

          <p className="muted" style={{ margin: "var(--ds-space-0)" }}>
            {complete
              ? 'می‌توانید اطلاعات حساب خود را به‌روزرسانی کنید.'
              : 'برای ثبت سفارش، فیلدهای ستاره‌دار را کامل کنید.'}
          </p>

          <div className="auth-grid">
            {PROFILE_FIELDS.map((f) => (
              <div className={`field${'full' in f && f.full ? ' full' : ''}`} key={f.key}>
                <label htmlFor={`p-${f.key}`}>
                  {f.label}
                  {'required' in f && f.required ? ' *' : ''}
                </label>
                {'textarea' in f && f.textarea ? (
                  <textarea
                    id={`p-${f.key}`}
                    className={`textarea${invalid.includes(f.key) ? ' invalid' : ''}`}
                    rows={3}
                    value={form[f.key] ?? ''}
                    onChange={(e) => setForm({ ...form, [f.key]: e.target.value })}
                  />
                ) : (
                  <input
                    id={`p-${f.key}`}
                    className={`input${'ltr' in f && f.ltr ? ' ltr' : ''}${invalid.includes(f.key) ? ' invalid' : ''}`}
                    inputMode={'ltr' in f && f.ltr ? 'numeric' : undefined}
                    value={form[f.key] ?? ''}
                    onChange={(e) =>
                      setForm({
                        ...form,
                        [f.key]: 'ltr' in f && f.ltr ? toAsciiDigits(e.target.value).replace(/\D/g, '') : e.target.value,
                      })
                    }
                  />
                )}
              </div>
            ))}
          </div>

          <PrivateUploadField label="جواز کسب (اختیاری)" value={form.certificateFileUrl ?? ''}
            onChange={(url) => setForm((previous) => ({ ...previous, certificateFileUrl: url }))} onBusyChange={setDocumentBusy} />
          <button type="button" className="btn primary block" disabled={busy || documentBusy} onClick={() => void saveProfile()}>
            {busy ? 'در حال ذخیره…' : 'ذخیره اطلاعات'}
          </button>
          <button type="button" className="btn block" onClick={onClose} disabled={busy}>
            {complete ? 'بستن' : 'بعداً'}
          </button>
        </div>
      )}

      {step === 'account' && user && (
        <div className="stack">
          <div className="card" style={{ padding: 14 }}>
            <div className="stack" style={{ gap: 7 }}>
              <div className="row">
                <span className="muted">نام</span>
                <span className="spacer" />
                <b>
                  {user.name} {user.lastName}
                </b>
              </div>
              <div className="row">
                <span className="muted">فروشگاه</span>
                <span className="spacer" />
                <b>{user.storeName || '—'}</b>
              </div>
              <div className="row">
                <span className="muted">موبایل</span>
                <span className="spacer" />
                <b className="ltr-inline">{user.phone}</b>
              </div>
              <div className="row">
                <span className="muted">وضعیت</span>
                <span className="spacer" />
                <span className={`badge ${user.isActive ? 'success' : 'warn'}`}>
                  {user.isActive ? 'تایید شده' : 'در انتظار تایید'}
                </span>
              </div>
              <div className="row">
                <span className="muted">وضعیت اعتبارسنجی</span>
                <span className="spacer" />
                {creditApp ? (
                  <span
                    style={{
                      padding: "var(--ds-space-1) 10px",
                      borderRadius: '12px',
                      fontSize: "var(--ds-text-caption)",
                      fontWeight: 800,
                      backgroundColor:
                        creditApp.status === 'active'
                          ? "var(--ds-success-soft)"
                          : creditApp.status === 'action_required'
                          ? "var(--ds-danger-soft)"
                          : "var(--ds-warning-soft)",
                      color:
                        creditApp.status === 'active'
                          ? "var(--ds-success)"
                          : creditApp.status === 'action_required'
                          ? "var(--ds-danger)"
                          : "var(--ds-warning)",
                    }}
                  >
                    ● {creditApp.status === 'active'
                        ? 'تأیید شده'
                        : creditApp.status === 'action_required'
                        ? 'رد شده (نیازمند اصلاح)'
                        : 'در حال بررسی'}
                  </span>
                ) : (
                  <span className="muted" style={{ fontSize: "var(--ds-text-caption)" }}>ثبت نشده</span>
                )}
              </div>
              {creditApp?.status === 'active' && creditApp.assignedCreditLimit > 0 && (
                <div className="row">
                  <span className="muted">سقف اعتبار خرید</span>
                  <span className="spacer" />
                  <b style={{ color: 'var(--tamas-accent)' }}>{formatMoney(creditApp.assignedCreditLimit)}</b>
                </div>
              )}
            </div>
          </div>

          <button
            type="button"
            className="btn primary block"
            onClick={() => {
              onClose();
              if (onOpenCredit) onOpenCredit();
            }}
          >
            💳 {creditApp ? 'مدیریت و تضامین پرونده اعتباری' : 'درخواست فعال‌سازی پنل اعتباری'}
          </button>
          <button type="button" className="btn block" onClick={() => setStep('profile')}>
            ویرایش اطلاعات
          </button>
          <button type="button" className="btn block" onClick={() => setStep('password-set')}>
            تغییر / تعیین رمز عبور
          </button>
          <button
            type="button"
            className="btn danger block"
            onClick={async () => {
              await logout();
              toast.ok('از حساب خود خارج شدید.');
              onClose();
            }}
          >
            خروج از حساب
          </button>
        </div>
      )}

      {step === 'password-set' && user && (
        <div className="stack">
          <p className="muted" style={{ margin: "var(--ds-space-0)" }}>
            با تعیین رمز عبور می‌توانید در مراجعات بعدی سریع‌تر وارد حساب شوید.
          </p>
          <div className="field">
            <label htmlFor="auth-old-password">رمز عبور فعلی (در صورت وجود)</label>
            <input
              id="auth-old-password"
              type="password"
              className="input ltr"
              placeholder="اگر رمز عبور ندارید خالی بگذارید"
              value={oldPassword}
              onChange={(e) => setOldPassword(e.target.value)}
            />
          </div>
          <div className="field">
            <label htmlFor="auth-new-password">رمز عبور جدید</label>
            <input
              id="auth-new-password"
              type="password"
              className="input ltr"
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
            />
          </div>
          <button type="button" className="btn primary block" disabled={busy} onClick={() => void savePassword()}>
            {busy ? 'در حال ذخیره…' : 'ذخیره رمز عبور'}
          </button>
          <button type="button" className="btn block" onClick={() => setStep('account')} disabled={busy}>
            انصراف
          </button>
        </div>
      )}
    </AuthScreen>
  );
}
