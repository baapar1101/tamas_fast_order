import { useEffect, useState } from 'react';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  CHEQUE_PLAN_COSTS,
  formatNumber,
  type AdminChequePlanCustomerDTO,
  type AdminChequePlanOrderDTO,
  type ChequePlanConfig,
  type ChequePlanCost,
  type ChequeStatus,
} from '@tamas/shared';
import { Modal } from '../../components/Modal';
import { useToast } from '../../components/Toast';
import { api } from '../../lib/api';
import { printContract } from '../../lib/printContract';
import { useDebounced } from '../../storefront/hooks';
import { AdminState, TableState } from '../components/AdminState';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { IsoMomentInput } from '../components/IsoMomentInput';
import './cheque-plan-page.css';

type Config = ChequePlanConfig & { brandIds: number[] };
interface Overview {
  config: Config;
  brands: Array<{ id: number; name: string; faName: string }>;
  orders: AdminChequePlanOrderDTO[];
  limits: { maxLimit: number; maxDays: number };
  openDecisions: string[];
  costLabels: Record<ChequePlanCost, string>;
}
interface Report {
  from: string; to: string; orders: number; principal: number; cashExcess: number; serviceFees: number;
  costs: Partial<Record<ChequePlanCost, number>>; net: number; investorShare: number; tamasPayShare: number; outstandingAdvances: number;
}
interface HistoryItem { id: number; action: string; key: string; detail: unknown; createdAt: string; actor: string }

const TABS = [['orders', 'سفارش‌ها و چک‌ها'], ['customers', 'سقف مشتریان'], ['report', 'سود و زیان هفتگی'], ['settings', 'تنظیمات طرح'], ['history', 'تاریخچه']] as const;
type Tab = (typeof TABS)[number][0];
const KEY = ['admin', 'cheque-plan'];

const CHEQUE_STATUS: Record<ChequeStatus, [string, string]> = {
  pending: ['در انتظار وصول', 'amber'], passed: ['وصول‌شده', 'green'], bounced: ['برگشتی', 'red'], returned: ['عودت‌شده', 'neutral'],
};
const ENTRY_LABELS: Record<string, string> = {
  credit_locked: 'قفل سقف چک', credit_released: 'آزاد شدن سقف چک', upfront_paid: 'دریافت هزینهٔ خدمات و نقدی',
  duplicate_payment: 'پرداخت تکراری', late_payment: 'پرداخت پس از لغو', cheque_registered: 'ثبت چک', cheque_verified: 'تأیید چک',
  contract_signed: 'امضای قرارداد', cheque_assigned: 'واگذاری به بانک (خالص دریافتی)', cheque_pending: 'بازگشت به انتظار وصول',
  cheque_passed: 'وصول چک', cheque_bounced: 'برگشت چک', cheque_returned: 'عودت چک',
};
const ACTION_LABELS: Record<string, string> = {
  cheque_plan_config: 'تغییر تنظیمات طرح', cheque_plan_profile: 'تغییر سقف یا مهلت مشتری', cheque_plan_upfront: 'ثبت دستی دریافت هزینهٔ خدمات',
  cheque_plan_verify: 'تأیید چک', cheque_plan_sign: 'ثبت امضای قرارداد', cheque_plan_assign: 'واگذاری چک به بانک', cheque_plan_entry: 'ثبت هزینه یا وصولی',
};

const money = (value: number) => `${formatNumber(value)} تومان`;
const day = (iso: string) => new Date(iso).toLocaleDateString('fa-IR', { timeZone: 'Asia/Tehran' });
const when = (iso: string) => new Date(iso).toLocaleString('fa-IR', { timeZone: 'Asia/Tehran', dateStyle: 'short', timeStyle: 'short' });
const digits = (text: string) => Number(text.replace(/[۰-۹]/g, (digit) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(digit))).replace(/\D/g, '').slice(0, 12));

function MoneyInput({ id, label, value, onChange, hint }: { id: string; label: string; value: number; onChange: (value: number) => void; hint?: string }) {
  return (
    <div className="a-field">
      <label className="a-label" htmlFor={id}>{label}</label>
      <input id={id} className="a-input a-input--num" dir="ltr" inputMode="numeric" placeholder="۰" value={value ? formatNumber(value) : ''} onChange={(event) => onChange(digits(event.target.value))} />
      <span className="a-note">{hint ?? 'تومان'}</span>
    </div>
  );
}

function RateInput({ id, label, value, onChange, hint, max, step = 0.01, min = 0 }: { id: string; label: string; value: number | null; onChange: (value: number | null) => void; hint?: string; max: number; step?: number; min?: number }) {
  return (
    <div className="a-field">
      <label className="a-label" htmlFor={id}>{label}</label>
      <input id={id} className="a-input a-input--num" type="number" dir="ltr" min={min} max={max} step={step} value={value ?? ''} onChange={(event) => onChange(event.target.value === '' ? null : Number(event.target.value))} />
      {hint && <span className="a-note">{hint}</span>}
    </div>
  );
}

function TextInput({ id, label, value, onChange, hint }: { id: string; label: string; value: string; onChange: (value: string) => void; hint?: string }) {
  return (
    <div className="a-field">
      <label className="a-label" htmlFor={id}>{label}</label>
      <input id={id} className="a-input" maxLength={1000} value={value} onChange={(event) => onChange(event.target.value)} />
      {hint && <span className="a-note">{hint}</span>}
    </div>
  );
}

/** One request, a toast for its result, and fresh data everywhere on the page. */
function useAction(onDone?: () => void) {
  const toast = useToast();
  const client = useQueryClient();
  return useMutation({
    mutationFn: (run: () => Promise<{ message?: string }>) => run(),
    onSuccess: async (result) => {
      toast.ok(result.message ?? 'ثبت شد.');
      onDone?.();
      await client.invalidateQueries({ queryKey: KEY });
    },
    onError: (error: Error) => toast.error(error.message),
  });
}

/* ---- Orders ---- */

type StepKind = 'upfront' | 'sign' | 'assign' | 'cost';

function StepDialog({ kind, order, costLabels, onClose }: { kind: StepKind; order: AdminChequePlanOrderDTO; costLabels: Record<ChequePlanCost, string>; onClose: () => void }) {
  const action = useAction(onClose);
  const [method, setMethod] = useState<'card_to_card' | 'cash'>('card_to_card');
  const [text, setText] = useState('');
  const [bank, setBank] = useState('');
  const [amount, setAmount] = useState(0);
  const [cost, setCost] = useState<ChequePlanCost>('bank_penalty');
  const [note, setNote] = useState('');
  const [date, setDate] = useState<string | null>(() => new Date().toISOString());
  const base = `/admin/cheque-plan/orders/${order.orderId}`;
  const titles: Record<StepKind, string> = { upfront: 'ثبت دستی دریافت', sign: 'ثبت امضای قرارداد', assign: 'واگذاری چک به بانک', cost: 'ثبت هزینه یا وصولی' };
  const save = () => action.mutate(() => {
    if (kind === 'upfront') return api.post(`${base}/upfront`, { method, reference: text });
    if (kind === 'sign') return api.post(`${base}/sign`, { evidence: text });
    if (kind === 'assign') return api.post(`${base}/assign`, { bank, assignedAt: date, netFunded: amount, document: text });
    return api.post('/admin/cheque-plan/entries', { orderId: order.orderId, kind: cost, amount, occurredAt: date, document: text, note: note || null });
  });
  return (
    <Modal
      open title={`${titles[kind]} — ${order.orderCode}`} busy={action.isPending} onClose={onClose}
      footer={<><button type="button" className="a-btn a-btn--primary" disabled={action.isPending || !text.trim()} onClick={save}>{action.isPending ? 'در حال ثبت…' : 'ثبت'}</button><button type="button" className="a-btn a-btn--secondary" disabled={action.isPending} onClick={onClose}>انصراف</button></>}
    >
      <div className="cpp-form">
        {kind === 'upfront' && <>
          <p className="a-note">مبلغ {money(order.upfront)}: {money(order.fee)} هزینهٔ خدمات{order.cashExcess > 0 && ` و ${money(order.cashExcess)} نقدی مازاد بر سقف`}.</p>
          <div className="a-field">
            <label className="a-label" htmlFor="cpp-method">روش دریافت</label>
            <select id="cpp-method" className="a-select" value={method} onChange={(event) => setMethod(event.target.value as typeof method)}><option value="card_to_card">کارت به کارت یا واریز</option><option value="cash">نقدی</option></select>
          </div>
        </>}
        {kind === 'sign' && <p className="a-note">سامانهٔ امضای الکترونیکی هنوز انتخاب نشده است. مدرک امضای مشتری را ثبت کنید؛ مثلاً شمارهٔ نسخهٔ کاغذی امضاشده یا کد پیگیری سامانهٔ امضا.</p>}
        {kind === 'assign' && <>
          <TextInput id="cpp-bank" label="بانک" value={bank} onChange={setBank} />
          <MoneyInput id="cpp-net" label="خالص دریافتی از بانک" value={amount} onChange={setAmount} hint={`مبلغ چک ${money(order.principal)} است. تفاوت آن با خالص دریافتی، هزینهٔ واقعی بانک ثبت می‌شود (برآورد: ${money(order.estimatedBankCost)}).`} />
        </>}
        {kind === 'cost' && <>
          <div className="a-field">
            <label className="a-label" htmlFor="cpp-cost">نوع</label>
            <select id="cpp-cost" className="a-select" value={cost} onChange={(event) => setCost(event.target.value as ChequePlanCost)}>{CHEQUE_PLAN_COSTS.map((item) => <option key={item} value={item}>{costLabels[item]}</option>)}</select>
            <span className="a-note">جریمهٔ بانک و هزینهٔ پیگیری جدا از هم ثبت می‌شوند و تا وصول از مشتری در فهرست مغایرت می‌مانند.</span>
          </div>
          <MoneyInput id="cpp-amount" label="مبلغ واقعی" value={amount} onChange={setAmount} />
        </>}
        {(kind === 'assign' || kind === 'cost') && <IsoMomentInput id="cpp-date" label="تاریخ" iso={date} defaultTime="12:00" onChange={setDate} />}
        <TextInput id="cpp-doc" label={kind === 'sign' ? 'مدرک امضا' : kind === 'upfront' ? 'شمارهٔ پیگیری یا رسید' : 'شماره یا مشخصات سند'} value={text} onChange={setText} />
        {kind === 'cost' && <TextInput id="cpp-note" label="توضیح (اختیاری)" value={note} onChange={setNote} />}
      </div>
    </Modal>
  );
}

function OrderCard({ order, costLabels }: { order: AdminChequePlanOrderDTO; costLabels: Record<ChequePlanCost, string> }) {
  const toast = useToast();
  const action = useAction(() => setConfirming(null));
  const [step, setStep] = useState<StepKind | null>(null);
  const [confirming, setConfirming] = useState<{ title: string; text: string; label: string; danger?: boolean; run: () => Promise<{ message?: string }> } | null>(null);
  const cancelled = order.orderStatus === 'cancelled';
  const { readiness, cheque } = order;
  const chequeStatus = (status: ChequeStatus, title: string, text: string, danger = false) => setConfirming({
    title, text, label: CHEQUE_STATUS[status][0], danger, run: () => api.patch(`/admin/credit-cheques/${cheque!.id}/status`, { status }),
  });
  return (
    <article className="a-card cpp-order">
      <div className="cpp-head">
        <div><b className="a-ltr">{order.orderCode}</b> · {order.customerName}{order.storeName && ` · ${order.storeName}`}<div className="a-note">{order.phone} · {when(order.createdAt)}</div></div>
        {cancelled ? <span className="a-badge a-badge--red">لغوشده</span>
          : order.missing.length > 0 ? <span className="a-badge a-badge--amber">مانده: {order.missing.join('، ')}</span>
          : <span className="a-badge a-badge--green">نهایی</span>}
        {cheque && <span className={`a-badge a-badge--${CHEQUE_STATUS[cheque.status][1]}`}>چک {CHEQUE_STATUS[cheque.status][0]}</span>}
        <span className={`a-badge a-badge--${order.released ? 'green' : 'neutral'}`}>{order.released ? 'سقف آزاد' : 'سقف قفل'}</span>
      </div>
      <dl className="cpp-facts">
        <div><dt>مبلغ چک</dt><dd>{money(order.principal)}</dd></div>
        <div><dt>سررسید ({formatNumber(order.days)} روزه)</dt><dd>{order.dueLabel}</dd></div>
        <div><dt>هزینهٔ خدمات ({order.feePercentDaily.toLocaleString('fa-IR')}٪ روزانه)</dt><dd>{money(order.fee)}</dd></div>
        <div><dt>نقدی مازاد بر سقف</dt><dd>{money(order.cashExcess)}</dd></div>
        <div><dt>پرداخت هنگام سفارش</dt><dd>{order.upfrontPaidAt ? `${day(order.upfrontPaidAt)} · ${order.upfrontReference ?? ''}` : 'پرداخت نشده'}</dd></div>
        <div><dt>چک</dt><dd>{cheque ? <><span className="a-ltr">{cheque.number}</span> · {cheque.bank}</> : 'ثبت نشده'}</dd></div>
        <div><dt>امضای قرارداد</dt><dd>{order.signatureEvidence ?? 'ثبت نشده'}</dd></div>
        <div><dt>واگذاری به بانک</dt><dd>{order.assignment ? `${order.assignment.bank ?? ''} · ${day(order.assignment.at)} · خالص ${money(order.assignment.netFunded ?? 0)}` : `انجام نشده · هزینهٔ برآوردی ${money(order.estimatedBankCost)}`}</dd></div>
        {order.lateDays > 0 && <div><dt>دیرکرد ({formatNumber(order.lateDays)} روز)</dt><dd>{order.estimatedLateCharge == null ? 'نرخ تعیین نشده؛ محاسبه نمی‌شود' : `${money(order.estimatedLateCharge)} (برآورد)`}</dd></div>}
      </dl>
      {order.issues.length > 0 && <ul className="cpp-issues">{order.issues.map((issue) => <li key={issue}>{issue}</li>)}</ul>}
      <div className="cpp-actions">
        {!cancelled && !readiness.upfrontPaid && <button type="button" className="a-btn a-btn--secondary a-btn--sm" onClick={() => setStep('upfront')}>ثبت دستی دریافت</button>}
        {!cancelled && readiness.chequeRegistered && !readiness.chequeVerified && <button type="button" className="a-btn a-btn--primary a-btn--sm" onClick={() => setConfirming({ title: 'تأیید چک؟', text: `مبلغ ${money(order.principal)}، سررسید ${order.dueLabel}، صادرکننده و شناسهٔ صیاد را در سامانهٔ صیاد بررسی کرده‌اید؟`, label: 'تأیید چک', run: () => api.post(`/admin/cheque-plan/orders/${order.orderId}/verify-cheque`, {}) })}>تأیید چک</button>}
        {!cancelled && !readiness.contractSigned && <button type="button" className="a-btn a-btn--secondary a-btn--sm" onClick={() => setStep('sign')}>ثبت امضای قرارداد</button>}
        {!cancelled && order.missing.length === 0 && !order.assignment && !order.released && <button type="button" className="a-btn a-btn--secondary a-btn--sm" onClick={() => setStep('assign')}>واگذاری به بانک</button>}
        {cheque && (cheque.status === 'pending' || cheque.status === 'bounced') && <>
          <button type="button" className="a-btn a-btn--secondary a-btn--sm" onClick={() => chequeStatus('passed', 'چک وصول شد؟', 'سفارش تسویه‌شده و سقف چک مشتری آزاد می‌شود.')}>وصول شد</button>
          {cheque.status === 'pending' && <button type="button" className="a-btn a-btn--danger a-btn--sm" onClick={() => chequeStatus('bounced', 'چک برگشت خورد؟', 'سقف مشتری قفل می‌ماند. جریمهٔ بانک و هزینهٔ پیگیری را جدا ثبت کنید.', true)}>برگشت خورد</button>}
          <button type="button" className="a-btn a-btn--ghost a-btn--sm" onClick={() => chequeStatus('returned', 'چک عودت داده شد؟', 'سقف چک مشتری آزاد می‌شود.')}>عودت به مشتری</button>
        </>}
        <button type="button" className="a-btn a-btn--ghost a-btn--sm" onClick={() => setStep('cost')}>ثبت هزینه یا وصولی</button>
        <button type="button" className="a-btn a-btn--ghost a-btn--sm" onClick={() => { if (!printContract(`قرارداد سفارش ${order.orderCode}`, order.contract.lines)) toast.error('مرورگر پنجرهٔ چاپ را باز نکرد.'); }}>چاپ قرارداد</button>
      </div>
      <details>
        <summary>رویدادها ({formatNumber(order.entries.length)})</summary>
        <ul className="cpp-entries">
          {order.entries.map((entry) => <li key={entry.id}>{when(entry.occurredAt)} · {ENTRY_LABELS[entry.kind] ?? costLabels[entry.kind as ChequePlanCost] ?? entry.kind} · {money(entry.amount)}{entry.document && ` · ${entry.document}`}{entry.note && ` · ${entry.note}`}</li>)}
        </ul>
      </details>
      {step && <StepDialog kind={step} order={order} costLabels={costLabels} onClose={() => setStep(null)} />}
      <ConfirmDialog
        open={confirming != null} title={confirming?.title ?? ''} description={confirming?.text ?? ''} confirmLabel={confirming?.label} hint={null}
        tone={confirming?.danger ? 'danger' : 'primary'} busy={action.isPending}
        onConfirm={() => confirming && action.mutate(confirming.run)} onClose={() => setConfirming(null)}
      />
    </article>
  );
}

function OrdersTab({ data }: { data: Overview }) {
  const [filter, setFilter] = useState<'open' | 'issues' | 'all'>('open');
  const shown = data.orders.filter((order) => filter === 'all' || (filter === 'issues' ? order.issues.length > 0 : !order.released));
  const options = [['open', 'در جریان'], ['issues', 'مغایرت‌ها'], ['all', 'همه']] as const;
  return (
    <div className="cpp-orders">
      <div className="a-tabs" role="group" aria-label="فیلتر سفارش‌ها">
        {options.map(([key, label]) => <button key={key} type="button" aria-pressed={filter === key} className={`a-tab${filter === key ? ' a-tab--on' : ''}`} onClick={() => setFilter(key)}>{label}</button>)}
      </div>
      {shown.length === 0 && <section className="a-card"><AdminState kind="empty" title={filter === 'issues' ? 'مغایرتی نیست.' : 'سفارشی با چک دیجیتال نیست.'} /></section>}
      {shown.map((order) => <OrderCard key={order.orderId} order={order} costLabels={data.costLabels} />)}
    </div>
  );
}

/* ---- Customers ---- */

function ProfileDialog({ customer, data, onClose }: { customer: AdminChequePlanCustomerDTO; data: Overview; onClose: () => void }) {
  const action = useAction(onClose);
  const [limit, setLimit] = useState(customer.profile?.creditLimit ?? 0);
  const [days, setDays] = useState<number | null>(customer.profile?.allowedDays ?? data.config.defaultDays);
  const [blocked, setBlocked] = useState(customer.profile?.blocked ?? false);
  const [note, setNote] = useState(customer.profile?.note ?? '');
  return (
    <Modal
      open title={`سقف چک دیجیتال — ${customer.name}`} busy={action.isPending} onClose={onClose}
      footer={<><button type="button" className="a-btn a-btn--primary" disabled={action.isPending || !days} onClick={() => action.mutate(() => api.put(`/admin/cheque-plan/customers/${customer.userId}`, { creditLimit: limit, allowedDays: days, blocked, note: note || null }))}>{action.isPending ? 'در حال ذخیره…' : 'ذخیره'}</button><button type="button" className="a-btn a-btn--secondary" disabled={action.isPending} onClick={onClose}>انصراف</button></>}
    >
      <div className="cpp-form">
        {!customer.creditApproved && <div className="a-alert">پروندهٔ اعتباری این مشتری تأیید نشده است؛ تا تأیید آن نمی‌تواند با چک دیجیتال بخرد.</div>}
        <MoneyInput id="cpp-limit" label="سقف چک" value={limit} onChange={setLimit} hint={`حداکثر ${money(data.limits.maxLimit)}. صفر یعنی این طرح برای مشتری فعال نیست.`} />
        <RateInput id="cpp-days" label="مهلت (روز)" value={days} onChange={setDays} min={1} max={data.limits.maxDays} step={1} hint={`شروع با ${formatNumber(data.config.defaultDays)} روز؛ حداکثر ${formatNumber(data.limits.maxDays)} روز برای خوش‌حساب‌ها.`} />
        <label><input type="checkbox" checked={blocked} onChange={(event) => setBlocked(event.target.checked)} /> خرید با چک دیجیتال برای این مشتری بسته باشد</label>
        <TextInput id="cpp-profile-note" label="یادداشت (اختیاری)" value={note} onChange={setNote} />
      </div>
    </Modal>
  );
}

function CustomersTab({ data }: { data: Overview }) {
  const [search, setSearch] = useState('');
  const q = useDebounced(search, 300);
  const [editing, setEditing] = useState<AdminChequePlanCustomerDTO | null>(null);
  const list = useQuery({
    queryKey: [...KEY, 'customers', q],
    queryFn: () => api.get<{ items: AdminChequePlanCustomerDTO[] }>(`/admin/cheque-plan/customers?q=${encodeURIComponent(q)}`),
    placeholderData: keepPreviousData,
  });
  const items = list.data?.items ?? [];
  return (
    <section className="a-card a-page-stack">
      <p className="a-note">سقف چک جدا از اعتبار عمومی تماس پی است. تا سقف مشتری را تعیین نکنید، این طرح برای او فعال نمی‌شود.</p>
      <input className="a-input" type="search" aria-label="جستجوی مشتری" placeholder="نام، موبایل یا فروشگاه" value={search} onChange={(event) => setSearch(event.target.value)} />
      <div className="a-table-wrap">
        <table className="a-table">
          <thead><tr><th>مشتری</th><th>پروندهٔ اعتباری</th><th>سقف چک</th><th>استفاده‌شده</th><th>باقی‌مانده</th><th>مهلت</th><th>وضعیت</th><th /></tr></thead>
          <tbody>
            {list.isError ? <TableState colSpan={8} kind="error" error={list.error} onRetry={() => void list.refetch()} />
              : list.isLoading ? <TableState colSpan={8} kind="loading" />
              : items.length === 0 ? <TableState colSpan={8} kind="empty" title="مشتری پیدا نشد." />
              : items.map((row) => {
                const limit = row.profile?.creditLimit ?? 0;
                return (
                  <tr key={row.userId}>
                    <td><b>{row.name}</b><div className="a-note">{row.phone}{row.storeName && ` · ${row.storeName}`}</div></td>
                    <td><span className={`a-badge a-badge--${row.creditApproved ? 'green' : 'neutral'}`}>{row.creditApproved ? 'تأییدشده' : 'تأییدنشده'}</span></td>
                    <td>{limit ? money(limit) : 'تعیین نشده'}</td>
                    <td>{row.used ? <>{money(row.used)}<div className="a-note">{row.openOrderCode}</div></> : '—'}</td>
                    {/* One open cheque locks new purchases, whatever is left of the limit. */}
                    <td>{limit ? money(row.used ? 0 : limit) : '—'}</td>
                    <td>{row.profile ? `${formatNumber(row.profile.allowedDays)} روز` : '—'}</td>
                    <td>{row.profile?.blocked ? <span className="a-badge a-badge--red">بسته</span> : limit ? <span className="a-badge a-badge--green">فعال</span> : '—'}</td>
                    <td><button type="button" className="a-btn a-btn--secondary a-btn--sm" onClick={() => setEditing(row)}>تعیین سقف</button></td>
                  </tr>
                );
              })}
          </tbody>
        </table>
      </div>
      {editing && <ProfileDialog customer={editing} data={data} onClose={() => setEditing(null)} />}
    </section>
  );
}

/* ---- Report ---- */

function ReportTab({ costLabels }: { costLabels: Record<ChequePlanCost, string> }) {
  const [week, setWeek] = useState(0);
  const report = useQuery({ queryKey: [...KEY, 'report', week], queryFn: () => api.get<{ report: Report }>(`/admin/cheque-plan/report?week=${week}`) });
  const data = report.data?.report;
  return (
    <section className="a-card a-page-stack">
      <div className="cpp-head">
        <b>{data ? `هفتهٔ ${day(data.from)} تا ${day(new Date(Date.parse(data.to) - 1).toISOString())}` : 'گزارش هفته'}</b>
        <button type="button" className="a-btn a-btn--secondary a-btn--sm" onClick={() => setWeek(week + 1)}>هفتهٔ قبل</button>
        <button type="button" className="a-btn a-btn--secondary a-btn--sm" disabled={week === 0} onClick={() => setWeek(week - 1)}>هفتهٔ بعد</button>
      </div>
      {report.isError ? <AdminState kind="error" error={report.error} onRetry={() => void report.refetch()} />
        : !data ? <AdminState kind="loading" />
        : (
          <>
            <dl className="cpp-facts">
              <div><dt>سفارش‌های پرداخت‌شده</dt><dd>{formatNumber(data.orders)}</dd></div>
              <div><dt>جمع چک‌ها</dt><dd>{money(data.principal)}</dd></div>
              <div><dt>نقدی مازاد بر سقف</dt><dd>{money(data.cashExcess)}</dd></div>
            </dl>
            <div className="a-table-wrap">
              <table className="a-table">
                <tbody>
                  <tr><th scope="row">درآمد هزینهٔ خدمات تماس پی</th><td>{money(data.serviceFees)}</td></tr>
                  {(['bank_cost', 'direct_cost', 'loss', 'reserve'] as const).map((kind) => <tr key={kind}><th scope="row">منهای {costLabels[kind]}</th><td>{money(data.costs[kind] ?? 0)}</td></tr>)}
                  <tr><th scope="row"><b>سود یا زیان خالص</b></th><td><b>{money(data.net)}</b></td></tr>
                  <tr><th scope="row">سهم سرمایه‌گذار (۵۰٪)</th><td>{money(data.investorShare)}</td></tr>
                  <tr><th scope="row">سهم تماس پی (۵۰٪)</th><td>{money(data.tamasPayShare)}</td></tr>
                </tbody>
              </table>
            </div>
            <p className="a-note">فقط مبالغ واقعیِ ثبت‌شده در همین هفته حساب شده‌اند. جریمهٔ بانک ({money(data.costs.bank_penalty ?? 0)}) و هزینهٔ پیگیری ({money(data.costs.collection_cost ?? 0)}) طلب از مشتری‌اند و تا ثبت «{costLabels.loss}» از سود کم نمی‌شوند؛ وصولی هفته: {money(data.costs.recovery ?? 0)}.</p>
          </>
        )}
    </section>
  );
}

/* ---- Settings and history ---- */

function SettingsTab({ data }: { data: Overview }) {
  const [draft, setDraft] = useState<Config>(data.config);
  const [confirming, setConfirming] = useState(false);
  const action = useAction(() => setConfirming(false));
  useEffect(() => setDraft(data.config), [data.config]);
  const set = (patch: Partial<Config>) => setDraft((current) => ({ ...current, ...patch }));
  const dirty = JSON.stringify(draft) !== JSON.stringify(data.config);
  const save = () => action.mutate(() => api.put('/admin/cheque-plan/config', draft));
  return (
    <section className="a-card cpp-form">
      <label><input type="checkbox" checked={draft.enabled} onChange={(event) => set({ enabled: event.target.checked })} /> <b>طرح چک دیجیتال گوشی روشن باشد</b></label>
      <p className="a-note">با روشن شدن طرح، گوشی‌های برندهای انتخاب‌شده فقط نقدی یا با چک دیجیتال و گوشی‌های برندهای دیگر فقط نقدی فروخته می‌شوند. گوشی‌های انبار تهران مثل قبل فقط نقدی‌اند. شرایط لوازم جانبی تغییر نمی‌کند.</p>
      <fieldset className="a-field">
        <legend className="a-label">برندهای مجاز</legend>
        <div className="cpp-brands">
          {data.brands.map((brand) => (
            <label key={brand.id}><input type="checkbox" checked={draft.brandIds.includes(brand.id)} onChange={(event) => set({ brandIds: event.target.checked ? [...draft.brandIds, brand.id] : draft.brandIds.filter((id) => id !== brand.id) })} /> {brand.faName || brand.name}</label>
          ))}
        </div>
      </fieldset>
      <div className="cpp-facts">
        <RateInput id="cpp-fee" label="هزینهٔ خدمات روزانه (٪)" value={draft.dailyFeePercent} onChange={(value) => set({ dailyFeePercent: value ?? 0 })} max={5} hint="درصد مبلغ چک برای هر روز" />
        <RateInput id="cpp-default-days" label="مهلت شروع (روز)" value={draft.defaultDays} onChange={(value) => set({ defaultDays: value ?? 1 })} min={1} max={data.limits.maxDays} step={1} hint={`حداکثر ${formatNumber(data.limits.maxDays)} روز`} />
        <RateInput id="cpp-funding" label="نرخ سالانهٔ بانک (٪)" value={draft.fundingAnnualPercent} onChange={(value) => set({ fundingAnnualPercent: value ?? 0 })} max={200} step={0.1} hint="فقط برای برآورد هزینهٔ بانک" />
        <RateInput id="cpp-late" label="نرخ سالانهٔ دیرکرد (٪)" value={draft.lateAnnualPercent} onChange={(value) => set({ lateAnnualPercent: value })} max={200} step={0.1} hint="خالی = هنوز تصمیم‌گیری نشده و محاسبه نمی‌شود" />
      </div>
      <p className="a-note">تغییر نرخ‌ها فقط روی سفارش‌های بعدی اثر دارد؛ شرایط سفارش‌های ثبت‌شده ثابت می‌ماند.</p>
      <div className="a-alert">
        <b>تصمیم‌های باز پیش از روشن کردن طرح</b>
        <ol className="cpp-decisions">{data.openDecisions.map((item) => <li key={item}>{item}</li>)}</ol>
      </div>
      <div className="cpp-actions">
        <button type="button" className="a-btn a-btn--primary" disabled={!dirty || action.isPending} onClick={() => draft.enabled && !data.config.enabled ? setConfirming(true) : save()}>{action.isPending ? 'در حال ذخیره…' : 'ذخیرهٔ تنظیمات'}</button>
        {dirty && <button type="button" className="a-btn a-btn--secondary" disabled={action.isPending} onClick={() => setDraft(data.config)}>بازگردانی</button>}
      </div>
      <ConfirmDialog
        open={confirming} title="روشن کردن طرح چک دیجیتال؟" confirmLabel="روشن کردن طرح" tone="primary" busy={action.isPending} hint={null}
        description="طرح برای مشتریانِ دارای سقف فعال می‌شود و گوشی‌های برندهای دیگر فقط نقدی فروخته می‌شوند. متن قرارداد هنوز پیش‌نویس است؛ پیش از روشن کردن، تأیید حقوقی و تصمیم‌های باز را نهایی کنید."
        onConfirm={save} onClose={() => setConfirming(false)}
      />
    </section>
  );
}

function HistoryTab() {
  const history = useQuery({ queryKey: [...KEY, 'history'], queryFn: () => api.get<{ items: HistoryItem[] }>('/admin/cheque-plan/history') });
  if (history.isError) return <section className="a-card"><AdminState kind="error" error={history.error} onRetry={() => void history.refetch()} /></section>;
  if (!history.data) return <section className="a-card"><AdminState kind="loading" /></section>;
  if (history.data.items.length === 0) return <section className="a-card"><AdminState kind="empty" title="هنوز تغییری ثبت نشده است." /></section>;
  return (
    <section className="a-card a-table-wrap">
      <table className="a-table">
        <thead><tr><th>زمان</th><th>کاربر</th><th>کار</th><th>مورد</th><th>جزئیات</th></tr></thead>
        <tbody>{history.data.items.map((item) => (
          <tr key={item.id}><td>{when(item.createdAt)}</td><td>{item.actor}</td><td>{ACTION_LABELS[item.action] ?? item.action}</td><td className="a-ltr">{item.key}</td><td><details><summary>نمایش</summary><code className="a-ltr">{JSON.stringify(item.detail)}</code></details></td></tr>
        ))}</tbody>
      </table>
    </section>
  );
}

export function ChequePlanPage() {
  const [tab, setTab] = useState<Tab>('orders');
  const overview = useQuery({ queryKey: [...KEY, 'overview'], queryFn: () => api.get<Overview>('/admin/cheque-plan') });
  const data = overview.data;
  return (
    <div className="a-page a-fade">
      <section className="a-page-head">
        <div className="a-titles">
          <h2 className="a-title">چک دیجیتال تماس پی</h2>
          <p className="a-subtitle">خرید گوشی سامسونگ و شیائومی با چک دیجیتال ۱۰ تا ۲۰ روزه</p>
        </div>
        {data && <div className="a-page-actions"><span className={`a-badge a-badge--${data.config.enabled ? 'green' : 'neutral'}`}>{data.config.enabled ? 'طرح روشن است' : 'طرح خاموش است'}</span></div>}
      </section>
      <div className="a-tabs" role="group" aria-label="بخش‌های چک دیجیتال">
        {TABS.map(([key, label]) => <button key={key} type="button" aria-pressed={tab === key} className={`a-tab${tab === key ? ' a-tab--on' : ''}`} onClick={() => setTab(key)}>{label}</button>)}
      </div>
      {overview.isError && !data ? <section className="a-card"><AdminState kind="error" error={overview.error} onRetry={() => void overview.refetch()} /></section>
        : !data ? <section className="a-card"><AdminState kind="loading" /></section>
        : tab === 'orders' ? <OrdersTab data={data} />
        : tab === 'customers' ? <CustomersTab data={data} />
        : tab === 'report' ? <ReportTab costLabels={data.costLabels} />
        : tab === 'settings' ? <SettingsTab data={data} />
        : <HistoryTab />}
    </div>
  );
}
