import { useEffect, useState, type ReactNode } from 'react';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  LOYALTY_GROUP_LABELS,
  LOYALTY_LEVEL_LABELS,
  LOYALTY_SMS_KINDS,
  LOYALTY_SMS_LABELS,
  LOYALTY_TIER_IDS,
  formatLoyaltyAmount,
  formatNumber,
  loyaltyConfigSchema,
  type LoyaltyConfig,
  type LoyaltyEventDTO,
  type LoyaltyLevel,
  type LoyaltyMemberDTO,
  type LoyaltyPhase,
  type LoyaltyReportDTO,
  type LoyaltySmsKind,
  type LoyaltyTier,
  type LoyaltyTierId,
} from '@tamas/shared';
import { Modal } from '../../components/Modal';
import { useToast } from '../../components/Toast';
import { api } from '../../lib/api';
import { useDebounced } from '../../storefront/hooks';
import { AdminState, TableState } from '../components/AdminState';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { IsoMomentInput } from '../components/IsoMomentInput';
import './loyalty-page.css';

interface Overview { config: LoyaltyConfig; report: LoyaltyReportDTO }
interface MemberList { items: LoyaltyMemberDTO[]; total: number }
interface MemberDetail { member: LoyaltyMemberDTO; history: LoyaltyEventDTO[] }
interface SmsPreview { phase: LoyaltyPhase; enabled: boolean; sendingHours: boolean; total: number; items: { userId: number; name: string; phone: string; kind: LoyaltySmsKind; body: string }[] }

const TABS = [['report', 'گزارش'], ['members', 'مشتریان'], ['settings', 'تنظیمات'], ['sms', 'پیامک‌ها']] as const;
type Tab = (typeof TABS)[number][0];
type MemberFilter = LoyaltyLevel | 'near' | 'all';
const FILTERS: { key: MemberFilter; label: string }[] = [
  { key: 'all', label: 'همه' },
  ...LOYALTY_TIER_IDS.map((id) => ({ key: id, label: LOYALTY_LEVEL_LABELS[id] })),
  { key: 'regular', label: LOYALTY_LEVEL_LABELS.regular },
  { key: 'near', label: 'نزدیک سطح بعد' },
];
const PHASES: Record<LoyaltyPhase, { label: string; tone: string }> = {
  off: { label: 'خاموش', tone: 'neutral' },
  upcoming: { label: 'هنوز شروع نشده', tone: 'neutral' },
  running: { label: 'در حال اجرا', tone: 'success' },
  benefits: { label: 'بازهٔ خرید تمام شده؛ مزایا برقرار است', tone: 'success' },
  ended: { label: 'پایان‌یافته', tone: 'neutral' },
};
const PER_PAGE = 20;

const money = (value: number) => `${formatNumber(value)} تومان`;
const when = (iso: string) => new Date(iso).toLocaleString('fa-IR', { timeZone: 'Asia/Tehran', dateStyle: 'short', timeStyle: 'short' });
const day = (iso: string) => new Date(iso).toLocaleDateString('fa-IR', { timeZone: 'Asia/Tehran' });
const customer = (row: { name: string; storeName: string | null }) => row.name || row.storeName || 'بدون نام';
const levelTone: Record<LoyaltyLevel, string> = { vip: 'info', gold: 'warning', silver: 'neutral', bronze: 'neutral', regular: 'neutral' };
const LevelBadge = ({ level }: { level: LoyaltyLevel }) => <span className={`a-badge a-badge--${levelTone[level]}`}>{LOYALTY_LEVEL_LABELS[level]}</span>;

function eventText(event: LoyaltyEventDTO): string {
  const label = (level: LoyaltyLevel | null) => level ? LOYALTY_LEVEL_LABELS[level] : 'خودکار';
  switch (event.kind) {
    case 'level': return `سطح از ${label(event.fromLevel)} به ${label(event.toLevel)} تغییر کرد`;
    case 'purchase': return 'مجموع خرید تغییر کرد';
    case 'adjustment': return 'مجموع خرید دستی اصلاح شد';
    case 'manual_level': return event.toLevel ? `سطح دستی روی ${label(event.toLevel)} گذاشته شد` : 'سطح دستی برداشته شد؛ سطح از روی خرید حساب می‌شود';
    case 'discount': return 'مهلت تخفیف موبایل ثبت شد';
  }
}

function History({ items, showCustomer }: { items: LoyaltyEventDTO[]; showCustomer?: boolean }) {
  if (!items.length) return <AdminState compact kind="empty" title="هنوز تغییری ثبت نشده است." />;
  return (
    <ul className="loy-history">
      {items.map((event) => (
        <li key={event.id}>
          <div>
            <strong>{showCustomer ? `${event.customerName}: ` : ''}{eventText(event)}</strong>
            {event.note && <p>{event.note}</p>}
            <small>موبایل {money(event.spend.mobile)} · غیرموبایلی {money(event.spend.accessory)}{event.actorName ? ` · توسط ${event.actorName}` : ''}</small>
          </div>
          <time dateTime={event.createdAt}>{when(event.createdAt)}</time>
        </li>
      ))}
    </ul>
  );
}

/* ---- Fields ---- */

/** A toman amount: Persian digits with separators while typing, and its size in words underneath. */
function AmountField({ id, label, value, onChange, signed, hint }: { id: string; label: string; value: number; onChange: (value: number) => void; signed?: boolean; hint?: string }) {
  // A minus typed before any digit has no amount to sit on yet.
  const [minus, setMinus] = useState(value < 0);
  const negative = signed && (minus || value < 0);
  return (
    <div className="a-field">
      <label className="a-label" htmlFor={id}>{label}</label>
      <input
        id={id} className="a-input a-input--num" inputMode={signed ? 'text' : 'numeric'} dir="ltr" value={`${negative ? '−' : ''}${value ? formatNumber(Math.abs(value)) : ''}`}
        placeholder="۰"
        onChange={(event) => {
          const text = event.target.value;
          const digits = text.replace(/[۰-۹]/g, (digit) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(digit))).replace(/\D/g, '').slice(0, 13);
          const below = Boolean(signed) && /[-−]/.test(text);
          setMinus(below);
          onChange(Number(digits) ? (below ? -1 : 1) * Number(digits) : 0);
        }}
      />
      <span className="a-note">{value ? `${value < 0 ? 'منهای ' : ''}${formatLoyaltyAmount(Math.abs(value))}` : hint ?? 'تومان'}</span>
    </div>
  );
}

function NumberField({ id, label, value, onChange, min = 0, max, step = 1, hint }: { id: string; label: string; value: number; onChange: (value: number) => void; min?: number; max: number; step?: number; hint?: string }) {
  return (
    <div className="a-field">
      <label className="a-label" htmlFor={id}>{label}</label>
      <input id={id} className="a-input a-input--num" type="number" inputMode="decimal" dir="ltr" min={min} max={max} step={step} value={value} onChange={(event) => onChange(Number(event.target.value))} />
      {hint && <span className="a-note">{hint}</span>}
    </div>
  );
}

function ChoiceField<T extends string>({ id, label, value, options, onChange, hint }: { id: string; label: string; value: T; options: { value: T; label: string }[]; onChange: (value: T) => void; hint?: ReactNode }) {
  return (
    <div className="a-field">
      <label className="a-label" htmlFor={id}>{label}</label>
      <select id={id} className="a-select" value={value} onChange={(event) => onChange(event.target.value as T)}>
        {options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
      </select>
      {hint && <span className="a-note">{hint}</span>}
    </div>
  );
}

/* ---- Tabs ---- */

function ReportTab({ report }: { report: LoyaltyReportDTO }) {
  const history = useQuery({ queryKey: ['admin', 'loyalty', 'history'], queryFn: () => api.get<{ items: LoyaltyEventDTO[] }>('/admin/loyalty/history') });
  const cards: [string, string, string][] = [
    ...LOYALTY_TIER_IDS.map((id): [string, string, string] => [`سطح ${LOYALTY_LEVEL_LABELS[id]}`, formatNumber(report.counts[id]), 'مشتری']),
    ['نزدیک سطح بعد', formatNumber(report.near), 'مشتری'],
    ['ارتقاها', formatNumber(report.upgrades), 'بار'],
  ];
  const sums: [string, string][] = [
    ['خرید موبایل مشتریان در بازه', money(report.spend.mobile)],
    ['خرید غیرموبایلی مشتریان در بازه', money(report.spend.accessory)],
    ['سفارش‌هایی که مزایای باشگاه گرفته‌اند', formatNumber(report.orders)],
    ['مجموع تخفیف باشگاه', money(report.discountAmount)],
  ];
  return (
    <>
      <section className="a-stat-strip loy-stats" aria-label="خلاصهٔ باشگاه">
        {cards.map(([label, value, unit]) => <article className="a-stat-card" key={label}><span className="a-stat-label">{label}</span><strong className="a-stat-value">{value}</strong><small className="a-stat-caption">{unit}</small></article>)}
      </section>
      <section className="a-card">
        <dl className="loy-sums">{sums.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
      </section>
      <section className="a-card">
        <div className="a-card-head"><div><h3 className="a-card-title">آخرین تغییر سطح‌ها و اصلاح‌ها</h3><p className="a-card-desc">تاریخچهٔ خرید هر مشتری در پنجرهٔ خود اوست.</p></div></div>
        {history.isError ? <AdminState compact kind="error" error={history.error} onRetry={() => void history.refetch()} />
          : !history.data ? <AdminState compact kind="loading" /> : <History items={history.data.items} showCustomer />}
      </section>
    </>
  );
}

function MemberDialog({ userId, onClose }: { userId: number; onClose: () => void }) {
  const toast = useToast();
  const client = useQueryClient();
  const key = ['admin', 'loyalty', 'member', userId];
  const query = useQuery({ queryKey: key, queryFn: () => api.get<MemberDetail>(`/admin/loyalty/members/${userId}`) });
  const [form, setForm] = useState<{ mobile: number; accessory: number; manual: LoyaltyLevel | ''; reason: string } | null>(null);
  const member = query.data?.member;
  useEffect(() => {
    if (member && !form) setForm({ mobile: member.adjustment.mobile, accessory: member.adjustment.accessory, manual: member.manualLevel ?? '', reason: '' });
  }, [member, form]);
  const save = useMutation({
    mutationFn: () => api.put<MemberDetail>(`/admin/loyalty/members/${userId}`, {
      mobileAdjustment: form!.mobile, accessoryAdjustment: form!.accessory, manualLevel: form!.manual || null, reason: form!.reason.trim(),
    }),
    onSuccess: async (data) => {
      client.setQueryData(key, data);
      setForm((current) => current && { ...current, reason: '' });
      toast.ok('اصلاح ثبت شد.');
      await client.invalidateQueries({ queryKey: ['admin', 'loyalty'], predicate: (item) => item.queryKey[2] !== 'member' });
    },
    onError: (error: Error) => toast.error(error.message),
  });
  const changed = Boolean(member && form && (form.mobile !== member.adjustment.mobile || form.accessory !== member.adjustment.accessory || (form.manual || null) !== member.manualLevel));
  return (
    <Modal open size="lg" busy={save.isPending} onClose={onClose} title={member ? `باشگاه: ${customer(member)}` : 'باشگاه مشتری'} footer={<>
      <button type="button" className="a-btn a-btn--secondary" disabled={save.isPending} onClick={onClose}>بستن</button>
      <button type="submit" form="loyalty-correction" className="a-btn a-btn--primary" disabled={!changed || (form?.reason.trim().length ?? 0) < 3 || save.isPending} aria-busy={save.isPending || undefined}>{save.isPending ? 'در حال ثبت…' : 'ثبت اصلاح'}</button>
    </>}>
      {query.isError && !query.data ? <AdminState compact kind="error" error={query.error} onRetry={() => void query.refetch()} />
        : !member || !form ? <AdminState compact kind="loading" /> : (
          <div className="a-dialog-stack">
            <section className="a-dialog-summary loy-summary">
              <div><span>سطح</span><strong>{LOYALTY_LEVEL_LABELS[member.level]}</strong><small>{member.manualLevel ? 'دستی' : member.levelSince ? `از ${day(member.levelSince)}` : 'خودکار'}</small></div>
              <div><span>خرید موبایل</span><strong className="a-money">{money(member.spend.mobile)}</strong><small>{member.progress ? member.progress.mobile.done ? `برای ${LOYALTY_LEVEL_LABELS[member.progress.next]} کامل است` : `${money(member.progress.mobile.remaining)} تا ${LOYALTY_LEVEL_LABELS[member.progress.next]}` : 'بالاترین سطح'}</small></div>
              <div><span>خرید غیرموبایلی</span><strong className="a-money">{money(member.spend.accessory)}</strong><small>{member.progress ? member.progress.accessory.done ? `برای ${LOYALTY_LEVEL_LABELS[member.progress.next]} کامل است` : `${money(member.progress.accessory.remaining)} تا ${LOYALTY_LEVEL_LABELS[member.progress.next]}` : 'بالاترین سطح'}</small></div>
            </section>
            {member.mobileDiscountStartsAt && member.mobileDiscountEndsAt && <p className="a-note">مهلت تخفیف موبایل: از {day(member.mobileDiscountStartsAt)} تا {day(member.mobileDiscountEndsAt)}</p>}
            <form id="loyalty-correction" className="a-form" onSubmit={(event) => { event.preventDefault(); save.mutate(); }}>
              <div className="a-card-head"><div><h4 className="a-card-title">اصلاح دستی</h4><p className="a-card-sub">با نام مدیر و دلیل در تاریخچه می‌ماند. مبلغ اصلاحی به خرید حساب‌شده اضافه می‌شود؛ برای کم کردن، منفی بنویسید.</p></div></div>
              <div className="a-form-grid">
                <AmountField id="loy-adj-mobile" label="اصلاح خرید موبایل" signed value={form.mobile} onChange={(mobile) => setForm({ ...form, mobile })} hint="بدون اصلاح" />
                <AmountField id="loy-adj-accessory" label="اصلاح خرید غیرموبایلی" signed value={form.accessory} onChange={(accessory) => setForm({ ...form, accessory })} hint="بدون اصلاح" />
                <ChoiceField id="loy-manual" label="سطح" value={form.manual} onChange={(manual) => setForm({ ...form, manual })} options={[
                  { value: '', label: 'خودکار از روی خرید' },
                  ...[...LOYALTY_TIER_IDS, 'regular' as const].map((id) => ({ value: id, label: `دستی: ${LOYALTY_LEVEL_LABELS[id]}` })),
                ]} />
                <label className="a-field a-span-2"><span className="a-label">دلیل اصلاح <span className="a-req">*</span></span><textarea className="a-textarea" rows={2} maxLength={500} required minLength={3} value={form.reason} onChange={(event) => setForm({ ...form, reason: event.target.value })} /></label>
              </div>
            </form>
            <section><h4 className="a-card-title">تاریخچه</h4><History items={query.data!.history} /></section>
          </div>
        )}
    </Modal>
  );
}

function MembersTab() {
  const [search, setSearch] = useState('');
  const [level, setLevel] = useState<MemberFilter>('all');
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<number | null>(null);
  const q = useDebounced(search.trim(), 300);
  useEffect(() => setPage(1), [q, level]);
  const list = useQuery({
    queryKey: ['admin', 'loyalty', 'members', q, level, page],
    queryFn: () => api.get<MemberList>('/admin/loyalty/members', { q, level, page, perPage: PER_PAGE }),
    placeholderData: keepPreviousData,
  });
  const pages = Math.max(1, Math.ceil((list.data?.total ?? 0) / PER_PAGE));
  const remaining = (member: LoyaltyMemberDTO) => {
    if (!member.progress) return 'بالاترین سطح';
    const left = (['mobile', 'accessory'] as const).filter((group) => !member.progress![group].done);
    return left.map((group) => `${LOYALTY_GROUP_LABELS[group]} ${money(member.progress![group].remaining)}`).join(' · ');
  };
  return (
    <section className="a-card a-card--flush">
      <div className="a-filterbar loy-filters">
        <div className="a-searchbar"><input className="a-input" type="search" placeholder="جست‌وجوی نام، فروشگاه یا موبایل…" aria-label="جست‌وجوی مشتری" value={search} onChange={(event) => setSearch(event.target.value)} /></div>
        <div className="a-tabs" role="group" aria-label="فیلتر سطح">
          {FILTERS.map((item) => <button key={item.key} type="button" aria-pressed={level === item.key} className={`a-tab${level === item.key ? ' a-tab--on' : ''}`} onClick={() => setLevel(item.key)}>{item.label}</button>)}
        </div>
      </div>
      <div className="a-table-wrap"><table className="a-table">
        <thead><tr><th>مشتری</th><th>سطح</th><th className="a-num">خرید موبایل</th><th className="a-num">خرید غیرموبایلی</th><th>مانده تا سطح بعد</th><th>عملیات</th></tr></thead>
        <tbody>
          {list.isError && !list.data ? <TableState colSpan={6} kind="error" error={list.error} onRetry={() => void list.refetch()} />
            : !list.data ? <TableState colSpan={6} kind="loading" />
            : list.data.items.length === 0 ? <TableState colSpan={6} kind={q || level !== 'all' ? 'filtered' : 'empty'} noun="مشتری" />
            : list.data.items.map((member) => (
              <tr key={member.userId}>
                <td><strong className="a-strong">{customer(member)}</strong><small className="a-cell-sub">{member.name && member.storeName ? `${member.storeName} · ` : ''}<bdi dir="ltr">{member.phone}</bdi></small></td>
                <td><LevelBadge level={member.level} />{member.manualLevel && <small className="a-cell-sub">دستی</small>}{member.near && <small className="a-cell-sub">نزدیک سطح بعد</small>}</td>
                <td className="a-num a-money">{formatNumber(member.spend.mobile)}</td>
                <td className="a-num a-money">{formatNumber(member.spend.accessory)}</td>
                <td className="loy-remaining">{remaining(member)}</td>
                <td><button type="button" className="a-btn a-btn--secondary a-btn--sm" aria-label={`جزئیات باشگاه ${customer(member)}`} onClick={() => setSelected(member.userId)}>جزئیات</button></td>
              </tr>
            ))}
        </tbody>
      </table></div>
      {pages > 1 && <div className="a-pager">
        <button type="button" className="a-btn a-btn--secondary a-btn--sm" disabled={page <= 1} onClick={() => setPage(page - 1)}>قبلی</button>
        <span className="a-pager-info">صفحهٔ {formatNumber(page)} از {formatNumber(pages)}</span>
        <button type="button" className="a-btn a-btn--secondary a-btn--sm" disabled={page >= pages} onClick={() => setPage(page + 1)}>بعدی</button>
      </div>}
      {selected != null && <MemberDialog key={selected} userId={selected} onClose={() => setSelected(null)} />}
    </section>
  );
}

function TierFields({ id, tier, onChange }: { id: LoyaltyTierId; tier: LoyaltyTier; onChange: (tier: LoyaltyTier) => void }) {
  const set = <K extends keyof LoyaltyTier>(field: K) => (value: LoyaltyTier[K]) => onChange({ ...tier, [field]: value });
  const key = (field: string) => `loy-${id}-${field}`;
  return (
    <fieldset className="loy-tier">
      <legend>سطح {LOYALTY_LEVEL_LABELS[id]}</legend>
      <div className="a-form-grid a-form-grid--3">
        <AmountField id={key('mobile')} label="حد نصاب خرید موبایل" value={tier.mobileThreshold} onChange={set('mobileThreshold')} />
        <AmountField id={key('accessory')} label="حد نصاب خرید غیرموبایلی" value={tier.accessoryThreshold} onChange={set('accessoryThreshold')} />
        <NumberField id={key('days')} label="روز بیشتر برای تسویهٔ موبایل" max={60} value={tier.mobileExtraDays} onChange={set('mobileExtraDays')} />
        <NumberField id={key('mdisc')} label="تخفیف موبایل (درصد)" max={50} step={0.1} value={tier.mobileDiscountPercent} onChange={set('mobileDiscountPercent')} />
        <NumberField id={key('mdays')} label="مدت تخفیف موبایل (روز)" max={366} value={tier.mobileDiscountDays} onChange={set('mobileDiscountDays')} hint="صفر یعنی تا پایان مزایا" />
        <NumberField id={key('adisc')} label="تخفیف غیرموبایلی (درصد)" max={50} step={0.1} value={tier.accessoryDiscountPercent} onChange={set('accessoryDiscountPercent')} />
        <NumberField id={key('months')} label="ماه بیشتر برای چک غیرموبایلی" max={12} value={tier.accessoryExtraMonths} onChange={set('accessoryExtraMonths')} />
        <NumberField id={key('weeks')} label="هفتهٔ بیشتر برای سررسید هفتگی" max={52} value={tier.accessoryExtraWeeks} onChange={set('accessoryExtraWeeks')} />
        <NumberField id={key('adays')} label="روز بیشتر برای غیرموبایلی روزشمار" max={366} value={tier.accessoryExtraDays} onChange={set('accessoryExtraDays')} hint="کالاهای غیرموبایلی با تسویهٔ چندروزه" />
        <ChoiceField id={key('ship')} label="ارسال رایگان ماهکس" value={tier.freeShipping} onChange={set('freeShipping')} options={[{ value: 'all', label: 'همهٔ سفارش‌ها' }, { value: 'over', label: 'سفارش‌های بالای یک مبلغ' }, { value: 'none', label: 'ندارد' }]} />
        {tier.freeShipping === 'over' && <AmountField id={key('shipmin')} label="ارسال رایگان بالای" value={tier.freeShippingMinimum} onChange={set('freeShippingMinimum')} />}
      </div>
    </fieldset>
  );
}

function SettingsTab({ draft, onChange }: { draft: LoyaltyConfig; onChange: (config: LoyaltyConfig) => void }) {
  const set = <K extends keyof LoyaltyConfig>(field: K) => (value: LoyaltyConfig[K]) => onChange({ ...draft, [field]: value });
  return (
    <>
      <section className="a-card">
        <div className="a-card-head a-card-head--split">
          <div><h3 className="a-card-title">روشن بودن باشگاه</h3><p className="a-card-desc">با روشن شدن، سطح‌ها حساب و قیمت، مهلت و ارسال رایگان هر سطح خودکار اعمال می‌شود. بنر باشگاه را در «اسلایدها» به نشانی <bdi dir="ltr">/club</bdi> وصل کنید.</p></div>
          <button type="button" role="switch" className="a-switch" aria-checked={draft.enabled} aria-label="روشن بودن باشگاه مشتریان" onClick={() => onChange({ ...draft, enabled: !draft.enabled })} />
        </div>
      </section>

      <section className="a-card">
        <div className="a-card-head"><div><h3 className="a-card-title">بازه و محاسبهٔ خرید</h3><p className="a-card-desc">ساعت‌ها به وقت تهران است. پایان بازه، لحظهٔ بسته شدن آن است: برای «تا ۲۵ بهمن» ساعت ۰۰:۰۰ روز ۲۶ بهمن را بگذارید.</p></div></div>
        <div className="a-form-grid">
          <IsoMomentInput id="loy-starts" label="شروع بازهٔ خرید" defaultTime="00:00" iso={draft.startsAt} onChange={(iso) => iso && set('startsAt')(iso)} />
          <IsoMomentInput id="loy-ends" label="پایان بازهٔ خرید" defaultTime="00:00" iso={draft.endsAt} onChange={(iso) => iso && set('endsAt')(iso)} />
          <IsoMomentInput id="loy-benefits" label="پایان اعتبار سطح و مزایا" defaultTime="00:00" iso={draft.benefitsEndAt} onChange={set('benefitsEndAt')} />
          <ChoiceField id="loy-basis" label="سفارش از چه زمانی حساب شود" value={draft.orderBasis} onChange={set('orderBasis')} options={[{ value: 'confirmed', label: 'از تأیید سفارش به بعد' }, { value: 'paid_or_delivered', label: 'پس از پرداخت یا تحویل' }, { value: 'paid', label: 'فقط پس از پرداخت' }]} hint="سفارش لغوشده هرگز حساب نمی‌شود." />
          <ChoiceField id="loy-inclusive" label="رسیدن به حد نصاب" value={draft.thresholdInclusive ? 'yes' : 'no'} onChange={(value) => set('thresholdInclusive')(value === 'yes')} options={[{ value: 'no', label: 'باید بیشتر از حد نصاب باشد' }, { value: 'yes', label: 'خودِ حد نصاب کافی است' }]} />
          <ChoiceField id="loy-downgrade" label="با لغو یا کم شدن خرید" value={draft.downgrade} onChange={set('downgrade')} options={[{ value: 'immediate', label: 'سطح همان لحظه پایین بیاید' }, { value: 'keep', label: 'سطح به‌دست‌آمده بماند' }]} />
        </div>
        <label className="a-option-row loy-check">
          <input type="checkbox" checked={draft.includeSepidar} onChange={(event) => set('includeSepidar')(event.target.checked)} />
          <span><strong>خریدهای حضوری سپیدار هم حساب شود</strong><small>فاکتورهای مشتریان وصل‌شده، منهای برگشتی‌ها. فاکتوری که همان سفارش سایت باشد دوباره حساب نمی‌شود.</small></span>
        </label>
      </section>

      <section className="a-card">
        <div className="a-card-head"><h3 className="a-card-title">قانون مزایا</h3></div>
        <div className="a-form-grid">
          <ChoiceField id="loy-activation" label="فعال شدن مزایا" value={draft.activation} onChange={set('activation')} options={[{ value: 'immediate', label: 'همان لحظهٔ رسیدن به سطح' }, { value: 'after_period', label: 'پس از پایان بازهٔ خرید' }]} />
          <ChoiceField id="loy-stacking" label="همراهی با تخفیف‌های دیگر" value={draft.stacking} onChange={set('stacking')} options={[{ value: 'best', label: 'فقط تخفیف بیشتر؛ بدون کد تخفیف' }, { value: 'best_with_code', label: 'فقط تخفیف بیشتر؛ کد تخفیف هم مجاز' }, { value: 'all', label: 'همه با هم جمع شوند' }]} />
          <ChoiceField id="loy-credit" label="تخفیف باشگاه در خرید چکی و اعتباری" value={draft.discountOnCredit} onChange={set('discountOnCredit')} options={[{ value: 'both', label: 'نقدی و اعتباری' }, { value: 'cash', label: 'فقط خرید نقدی' }]} />
          <ChoiceField id="loy-extra" label="مهلت بیشتر غیرموبایلی" value={draft.accessoryExtraMode} onChange={set('accessoryExtraMode')} options={[{ value: 'shift', label: 'همهٔ سررسیدها عقب بروند' }, { value: 'extra_cheque', label: 'مبلغ روی چک‌های بیشتر پخش شود' }]} hint="مبلغ و کارمزد طرح تغییر نمی‌کند." />
          <ChoiceField id="loy-mstart" label="شروع مهلت تخفیف موبایل" value={draft.mobileDiscountStart} onChange={set('mobileDiscountStart')} options={[{ value: 'entry', label: 'از روز ورود هر مشتری به سطح' }, { value: 'shared', label: 'یک تاریخ برای همه' }]} />
          {draft.mobileDiscountStart === 'shared' && <IsoMomentInput id="loy-mstart-at" label="تاریخ مشترک شروع" defaultTime="00:00" iso={draft.mobileDiscountStartsAt} onChange={set('mobileDiscountStartsAt')} />}
        </div>
      </section>

      <section className="a-card">
        <div className="a-card-head"><div><h3 className="a-card-title">سطح‌ها</h3><p className="a-card-desc">متن صفحهٔ باشگاه با همین عددها ساخته می‌شود.</p></div></div>
        <div className="loy-tiers">
          {LOYALTY_TIER_IDS.map((id) => <TierFields key={id} id={id} tier={draft.tiers[id]} onChange={(tier) => onChange({ ...draft, tiers: { ...draft.tiers, [id]: tier } })} />)}
        </div>
      </section>
    </>
  );
}

const SMS_HINTS: Record<LoyaltySmsKind, string> = {
  start: 'یک بار برای همهٔ مشتریان فعال؛ ارسال انبوه است.',
  upgrade: 'با رسیدن به هر سطح تازه. متغیر: {نام_سطح}',
  near: 'وقتی هر دو گروه به درصد نزدیکی رسیده باشند. متغیرها: {سطح_بعدی}، {مانده_موبایل}، {مانده_غیرموبایل}',
  oneGroup: 'وقتی فقط یکی از دو گروه کامل شده باشد. متغیرها: {گروه_کالا}، {سطح_هدف}',
  ending: 'چند روز مانده به پایان بازه، برای مشتریانی که خرید دارند و هنوز VIP نیستند.',
};

function SmsTab({ draft, saved, onChange }: { draft: LoyaltyConfig; saved: LoyaltyConfig; onChange: (config: LoyaltyConfig) => void }) {
  const preview = useQuery({ queryKey: ['admin', 'loyalty', 'sms-preview'], queryFn: () => api.get<SmsPreview>('/admin/loyalty/sms-preview') });
  const sms = draft.sms;
  const set = (patch: Partial<LoyaltyConfig['sms']>) => onChange({ ...draft, sms: { ...sms, ...patch } });
  return (
    <>
      <section className="a-card">
        <div className="a-card-head a-card-head--split">
          <div><h3 className="a-card-title">پیامک‌های خودکار باشگاه</h3><p className="a-card-desc">هر پیام برای هر مشتری یک بار در دوره و حداکثر یک پیامک باشگاه در ۲۴ ساعت فرستاده می‌شود. با خاموش بودن این کلید هیچ پیامکی ارسال نمی‌شود.</p></div>
          <button type="button" role="switch" className="a-switch" aria-checked={sms.enabled} aria-label="روشن بودن پیامک‌های باشگاه" onClick={() => set({ enabled: !sms.enabled })} />
        </div>
        <div className="a-form-grid">
          {LOYALTY_SMS_KINDS.map((kind) => (
            <div key={kind} className="a-field">
              <div className="loy-sms-head">
                <label className="a-label" htmlFor={`loy-sms-${kind}`}>{LOYALTY_SMS_LABELS[kind]}</label>
                <button type="button" role="switch" className="a-switch" aria-checked={sms.messages[kind].enabled} aria-label={`ارسال پیامک ${LOYALTY_SMS_LABELS[kind]}`} onClick={() => set({ messages: { ...sms.messages, [kind]: { ...sms.messages[kind], enabled: !sms.messages[kind].enabled } } })} />
              </div>
              <textarea id={`loy-sms-${kind}`} className="a-textarea" rows={4} maxLength={500} value={sms.messages[kind].body} onChange={(event) => set({ messages: { ...sms.messages, [kind]: { ...sms.messages[kind], body: event.target.value } } })} />
              <span className="a-note">{SMS_HINTS[kind]}</span>
            </div>
          ))}
          <NumberField id="loy-sms-from" label="ارسال از ساعت" max={23} value={sms.startHour} onChange={(startHour) => set({ startHour })} />
          <NumberField id="loy-sms-to" label="تا ساعت" min={1} max={24} value={sms.endHour} onChange={(endHour) => set({ endHour })} />
          <NumberField id="loy-sms-near" label="نزدیک سطح بعد از چند درصد" min={50} max={99} value={sms.nearPercent} onChange={(nearPercent) => set({ nearPercent })} hint="در گزارش و فهرست مشتریان هم همین ملاک است." />
          <NumberField id="loy-sms-ending" label="یادآوری پایان، چند روز مانده" min={1} max={30} value={sms.endingDays} onChange={(endingDays) => set({ endingDays })} />
        </div>
      </section>
      <section className="a-card">
        <div className="a-card-head"><div>
          <h3 className="a-card-title">پیامک‌های نوبت بعدی{preview.data ? ` (${formatNumber(preview.data.total)})` : ''}</h3>
          <p className="a-card-desc">
            {!saved.sms.enabled ? 'ارسال خاموش است؛ این پیامک‌ها فقط با روشن کردن کلید و ذخیره ارسال می‌شوند.'
              : preview.data && !preview.data.sendingHours ? 'اکنون خارج از ساعت ارسال است؛ از شروع ساعت ارسال فرستاده می‌شوند.' : 'در بررسی بعدی، حداکثر دو دقیقهٔ دیگر، در صف ارسال قرار می‌گیرند.'}
            {' '}فهرست با تنظیمات ذخیره‌شده ساخته می‌شود.
          </p>
        </div></div>
        {preview.isError && !preview.data ? <AdminState compact kind="error" error={preview.error} onRetry={() => void preview.refetch()} />
          : !preview.data ? <AdminState compact kind="loading" />
          : preview.data.items.length === 0 ? <AdminState compact kind="empty" title="فعلاً پیامکی در نوبت نیست." />
          : <div className="a-table-wrap"><table className="a-table"><thead><tr><th>مشتری</th><th>پیام</th><th>متن</th></tr></thead><tbody>
            {preview.data.items.map((item) => <tr key={item.userId}><td>{item.name || 'بدون نام'}<small className="a-cell-sub"><bdi dir="ltr">{item.phone}</bdi></small></td><td>{LOYALTY_SMS_LABELS[item.kind]}</td><td className="max-w-96 whitespace-normal">{item.body}</td></tr>)}
          </tbody></table></div>}
      </section>
    </>
  );
}

/** The customer club: report, members and corrections, every rule of it, and its texts. */
export function LoyaltyPage() {
  const toast = useToast();
  const client = useQueryClient();
  const [tab, setTab] = useState<Tab>('report');
  const [draft, setDraft] = useState<LoyaltyConfig | null>(null);
  const [confirming, setConfirming] = useState<string | null>(null);
  const overview = useQuery({ queryKey: ['admin', 'loyalty', 'overview'], queryFn: () => api.get<Overview>('/admin/loyalty') });
  const saved = overview.data?.config;
  useEffect(() => { if (saved && !draft) setDraft(saved); }, [saved, draft]);
  const save = useMutation({
    mutationFn: (config: LoyaltyConfig) => api.put<Overview>('/admin/loyalty', config),
    onSuccess: async (data) => {
      client.setQueryData(['admin', 'loyalty', 'overview'], data);
      setDraft(data.config);
      toast.ok('تنظیمات باشگاه ذخیره شد.');
      await client.invalidateQueries({ queryKey: ['admin', 'loyalty'], predicate: (item) => item.queryKey[2] !== 'overview' });
    },
    onError: (error: Error) => toast.error(error.message),
    onSettled: () => setConfirming(null),
  });
  const dirty = Boolean(saved && draft && JSON.stringify(saved) !== JSON.stringify(draft));

  const submit = () => {
    if (!draft || !saved) return;
    const checked = loyaltyConfigSchema.safeParse(draft);
    if (!checked.success) return toast.error(checked.error.issues[0]?.message ?? 'تنظیمات کامل نیست.');
    const asks = [
      ...(draft.enabled && !saved.enabled ? ['باشگاه برای همهٔ مشتریان روشن می‌شود و قیمت‌های اعضا تغییر می‌کند.'] : []),
      ...(!draft.enabled && saved.enabled ? ['باشگاه خاموش می‌شود و قیمت و مزایای اعضا برای سفارش‌های بعدی برداشته می‌شود.'] : []),
      ...(draft.sms.enabled && !saved.sms.enabled ? ['پیامک‌های خودکار برای مشتریان ارسال می‌شود.'] : []),
      ...(draft.sms.enabled && draft.sms.messages.start.enabled && !(saved.sms.enabled && saved.sms.messages.start.enabled) ? ['پیامک شروع باشگاه یک بار به همهٔ مشتریان فعال ارسال می‌شود.'] : []),
    ];
    if (asks.length) setConfirming(asks.join(' ')); else save.mutate(draft);
  };

  return (
    <div className="a-page a-fade loy-page">
      <section className="a-page-head">
        <div className="a-titles">
          <h2 className="a-title">باشگاه مشتریان</h2>
          <p className="a-subtitle">سطح‌بندی خودکار از خرید موبایل و غیرموبایلی، مزایا و پیامک‌ها</p>
        </div>
        {overview.data && <div className="a-page-actions">
          <div><span className={`a-badge a-badge--${PHASES[overview.data.report.phase].tone}`}>{PHASES[overview.data.report.phase].label}</span></div>
          <a className="a-btn a-btn--secondary" href="/club" target="_blank" rel="noreferrer">مشاهدهٔ صفحهٔ باشگاه <span aria-hidden="true">↗</span></a>
        </div>}
      </section>
      <div className="a-tabs" role="group" aria-label="بخش‌های باشگاه">
        {TABS.map(([key, label]) => <button key={key} type="button" aria-pressed={tab === key} className={`a-tab${tab === key ? ' a-tab--on' : ''}`} onClick={() => setTab(key)}>{label}</button>)}
      </div>

      {overview.isError && !overview.data ? <section className="a-card"><AdminState kind="error" error={overview.error} onRetry={() => void overview.refetch()} /></section>
        : !overview.data || !draft ? <section className="a-card"><AdminState kind="loading" /></section>
        : tab === 'report' ? <ReportTab report={overview.data.report} />
        : tab === 'members' ? <MembersTab />
        : tab === 'settings' ? <SettingsTab draft={draft} onChange={setDraft} />
        : <SmsTab draft={draft} saved={overview.data.config} onChange={setDraft} />}

      {draft && saved && (tab === 'settings' || tab === 'sms') && (
        <div className="loy-actions">
          <button type="button" className="a-btn a-btn--primary" disabled={!dirty || save.isPending} aria-busy={save.isPending || undefined} onClick={submit}>{save.isPending ? 'در حال ذخیره…' : 'ذخیرهٔ تنظیمات'}</button>
          {dirty && <button type="button" className="a-btn a-btn--secondary" disabled={save.isPending} onClick={() => setDraft(saved)}>بازگردانی</button>}
          {dirty && <span className="a-note" role="status">تغییرات هنوز ذخیره نشده‌اند.</span>}
        </div>
      )}
      <ConfirmDialog
        open={confirming != null} title="ذخیرهٔ تنظیمات باشگاه؟" description={confirming} confirmLabel="ذخیره" tone="primary"
        busy={save.isPending} onConfirm={() => draft && save.mutate(draft)} onClose={() => setConfirming(null)}
      />
    </div>
  );
}
