import { useEffect, useState } from 'react';
import type { CreditApplicationDTO, UserDTO } from '@tamas/shared';
import { formatMoney } from '@tamas/shared';
import { Modal } from '../../components/Modal';
import { useToast } from '../../components/Toast';
import { api } from '../../lib/api';

interface Props {
  /** Customer to grant credit to; when omitted the admin searches for one. */
  initialUser?: Pick<UserDTO, 'id' | 'name' | 'lastName' | 'phone' | 'storeName'> | null;
  /** The customer's current credit file, used to prefill the limit. */
  existing?: CreditApplicationDTO | null;
  applications: CreditApplicationDTO[];
  onClose: () => void;
  onGranted: () => void;
}

type CustomerOption = Pick<UserDTO, 'id' | 'name' | 'lastName' | 'phone' | 'storeName'>;

const customerLabel = (user: CustomerOption) => `${user.name || ''} ${user.lastName || ''}`.trim() || 'بدون نام';

/** Lets an admin give a customer Tamas Pay credit by hand, e.g. against a guarantee cheque held in the shop. */
export function ManualCreditGrantModal({ initialUser = null, existing = null, applications, onClose, onGranted }: Props) {
  const toast = useToast();
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<CustomerOption[]>([]);
  const [searching, setSearching] = useState(false);
  const [customer, setCustomer] = useState<CustomerOption | null>(initialUser);
  const [limit, setLimit] = useState<string>(existing?.assignedCreditLimit ? String(existing.assignedCreditLimit) : '');
  const [guaranteeNote, setGuaranteeNote] = useState('');
  const [nationalId, setNationalId] = useState(existing?.nationalId || '');
  const [allowCheque, setAllowCheque] = useState(existing?.allowCheque ?? true);
  const [allowWeekly, setAllowWeekly] = useState(existing?.allowWeekly ?? true);
  const [touched, setTouched] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (customer) return;
    const q = query.trim();
    if (q.length < 2) {
      setResults([]);
      return;
    }
    let cancelled = false;
    setSearching(true);
    const timer = window.setTimeout(() => {
      api.get<{ ok: true; items: CustomerOption[] }>(`/admin/users?role=customer&perPage=8&q=${encodeURIComponent(q)}`)
        .then((res) => { if (!cancelled) setResults(res.items); })
        .catch((err) => { if (!cancelled) toast.error(err instanceof Error ? err.message : 'جستجوی مشتری انجام نشد.'); })
        .finally(() => { if (!cancelled) setSearching(false); });
    }, 300);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [query, customer, toast]);

  const currentFile = customer ? (existing?.userId === customer.id ? existing : applications.find((item) => item.userId === customer.id)) : null;
  const limitNumber = Number(limit.replace(/[^\d]/g, ''));
  const limitError = touched && !(limitNumber > 0) ? 'سقف اعتبار را به تومان وارد کنید.' : '';
  const noteError = touched && guaranteeNote.trim().length < 3 ? 'مشخصات تضمین یا دلیل اعتبار را بنویسید؛ مثلاً شماره، بانک و مبلغ چک ضمانت، یا «بدون چک ضمانت».' : '';

  const pickCustomer = (user: CustomerOption) => {
    setCustomer(user);
    const file = applications.find((item) => item.userId === user.id);
    if (file?.assignedCreditLimit) setLimit(String(file.assignedCreditLimit));
    if (file?.nationalId) setNationalId(file.nationalId);
    if (file) {
      setAllowCheque(file.allowCheque ?? true);
      setAllowWeekly(file.allowWeekly ?? true);
    }
  };

  const submit = async () => {
    setTouched(true);
    if (!customer || !(limitNumber > 0) || guaranteeNote.trim().length < 3 || !(allowCheque || allowWeekly)) return;
    setSaving(true);
    try {
      const res = await api.post<{ ok: true; message: string }>('/admin/credit-applications/manual', {
        userId: customer.id,
        assignedCreditLimit: limitNumber,
        guaranteeNote: guaranteeNote.trim(),
        nationalId: nationalId.trim() || null,
        allowCheque,
        allowWeekly,
      });
      toast.ok(res.message);
      onGranted();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'ثبت اعتبار دستی انجام نشد؛ دوباره تلاش کنید.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal open={true} onClose={onClose} title="اعتبار دستی تماس پی" wide>
      <div className="ca-review">
        <p className="a-hint">
          برای مشتریانی که چک ضمانت یا تضمین دیگری نزد شما دارند. پروندهٔ اعتباری بدون نیاز به بارگذاری مدارک فعال می‌شود و مشتری
          تا همین سقف می‌تواند با تماس پی خرید کند. اگر حساب فروشگاه مشتری هنوز تأیید نشده باشد، همزمان تأیید می‌شود.
        </p>

        <section className="ca-section">
          <h4 className="ca-section-title">مشتری</h4>
          {customer ? (
            <div className="ca-manual-picked">
              <div>
                <span className="a-strong">{customerLabel(customer)}</span>
                <span className="a-ltr ca-manual-phone">{customer.phone}</span>
                {customer.storeName && <div className="a-cell-sub">{customer.storeName}</div>}
                {currentFile && (
                  <div className="a-cell-sub">
                    پروندهٔ فعلی: {currentFile.status === 'active' ? 'تأییدشده' : 'تأییدنشده'}
                    {currentFile.assignedCreditLimit > 0 ? ` · سقف ${formatMoney(currentFile.assignedCreditLimit)}` : ''}
                  </div>
                )}
              </div>
              {!initialUser && (
                <button type="button" className="a-btn a-btn--ghost a-btn--sm" onClick={() => { setCustomer(null); setResults([]); }}>
                  تغییر مشتری
                </button>
              )}
            </div>
          ) : (
            <>
              <input
                type="search"
                className="a-input"
                placeholder="نام، موبایل یا نام فروشگاه مشتری…"
                aria-label="جستجوی مشتری"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                autoFocus
              />
              {searching && <p className="a-hint">در حال جستجو…</p>}
              {!searching && query.trim().length >= 2 && results.length === 0 && <p className="a-hint">مشتری‌ای پیدا نشد.</p>}
              {results.length > 0 && (
                <ul className="ca-manual-results">
                  {results.map((user) => {
                    const file = applications.find((item) => item.userId === user.id);
                    return (
                      <li key={user.id}>
                        <button type="button" className="ca-manual-result" onClick={() => pickCustomer(user)}>
                          <span className="a-strong">{customerLabel(user)}</span>
                          <span className="a-ltr">{user.phone}</span>
                          {user.storeName && <span className="a-cell-sub">{user.storeName}</span>}
                          {file?.status === 'active' && <span className="a-badge a-badge--success">اعتبار فعال</span>}
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
              {touched && <p className="a-field-error">مشتری را انتخاب کنید.</p>}
            </>
          )}
        </section>

        <section className="ca-section ca-section--divided">
          <div className="ca-form-grid">
            <div className="a-field">
              <label className="a-label" htmlFor="manual-credit-limit">سقف اعتبار (تومان)</label>
              <input
                id="manual-credit-limit"
                type="text"
                inputMode="numeric"
                dir="ltr"
                className="a-input"
                value={limit ? Number(limit.replace(/[^\d]/g, '') || 0).toLocaleString('en-US') : ''}
                onChange={(e) => setLimit(e.target.value.replace(/[^\d۰-۹]/g, '').replace(/[۰-۹]/g, (d) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d))))}
                aria-invalid={Boolean(limitError) || undefined}
              />
              {limitNumber > 0 && <span className="a-hint">{formatMoney(limitNumber)}</span>}
              {limitError && <span className="a-field-error">{limitError}</span>}
            </div>
            <div className="a-field">
              <label className="a-label" htmlFor="manual-credit-national">کد ملی (اختیاری)</label>
              <input
                id="manual-credit-national"
                type="text"
                inputMode="numeric"
                dir="ltr"
                className="a-input"
                value={nationalId}
                onChange={(e) => setNationalId(e.target.value)}
              />
            </div>
          </div>
          <fieldset className="a-field ca-manual-kinds">
            <legend className="a-label">خرید مجاز برای این مشتری</legend>
            <label className="ca-manual-kind">
              <input type="checkbox" checked={allowCheque} onChange={(e) => setAllowCheque(e.target.checked)} />
              <span>
                <span className="a-strong">خرید چکی</span>
                <span className="a-hint">پرداخت با چک صیادی (تا ۶ ماه)</span>
              </span>
            </label>
            <label className="ca-manual-kind">
              <input type="checkbox" checked={allowWeekly} onChange={(e) => setAllowWeekly(e.target.checked)} />
              <span>
                <span className="a-strong">خرید هفتگی بدون چک</span>
                <span className="a-hint">سررسید هفتگی، اعتباری هفتگی و تسویهٔ مدت‌دار؛ فقط برای مشتریانی که چک ضمانت داده‌اند</span>
              </span>
            </label>
            {touched && !(allowCheque || allowWeekly) && <span className="a-field-error">دست‌کم یکی از خرید چکی یا خرید هفتگی را فعال کنید.</span>}
          </fieldset>

          <div className="a-field">
            <label className="a-label" htmlFor="manual-credit-guarantee">تضمین دریافتی یا توضیح</label>
            <textarea
              id="manual-credit-guarantee"
              rows={3}
              className="a-textarea"
              placeholder="مثلاً: چک صیادی ۱۲۳۴۵۶ بانک ملت به مبلغ ۵۰۰ میلیون تومان، نزد دفتر"
              value={guaranteeNote}
              onChange={(e) => setGuaranteeNote(e.target.value)}
              aria-invalid={Boolean(noteError) || undefined}
            />
            <span className="a-hint">فقط برای مدیران؛ در یادداشت داخلی پرونده ذخیره می‌شود.</span>
            {noteError && <span className="a-field-error">{noteError}</span>}
          </div>

          <div className="a-actions a-actions--end">
            <button type="button" className="a-btn a-btn--secondary" onClick={onClose}>انصراف</button>
            <button type="button" className="a-btn a-btn--primary" disabled={saving} aria-busy={saving || undefined} onClick={submit}>
              {saving ? 'در حال ثبت…' : 'فعال کردن اعتبار'}
            </button>
          </div>
        </section>
      </div>
    </Modal>
  );
}
