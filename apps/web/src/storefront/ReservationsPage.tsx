import { useEffect, useMemo, useState } from 'react';
import { Navigate, useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../lib/api';
import { useAuth } from '../store/auth';
import { useToast } from '../components/Toast';
import './reservations.css';

interface Invoice {
  orderId: number; orderCode: string; status: string; total: number; upfrontDue: number;
  minimumDeposit: number; depositPaid: number; planLabel: string;
}
interface ScheduleItem {
  index: number; amount: number; dueDate: string; dueLabel: string;
  registered: { chequeNumber: string; bankName: string; status: string } | null;
}
export interface SettlementGroup {
  id: number; status: string; deadline: string; firstReservedAt: string;
  invoices: Invoice[]; invoiceTotal: number; upfrontDue: number; paid: number; remainingUpfront: number;
  excessPaid: number; chequeTotal: number; schedule: ScheduleItem[]; chequesRegistered: number;
  readyForApproval: boolean; canJoin: boolean; msLeft: number;
}
interface Eligible {
  id: number; orderCode: string; total: number; upfrontDue: number; minimumDeposit: number;
  planLabel: string; createdAt: string; blockedReason: string | null; depositPending: boolean;
}
interface HistoryRow { id: number; status: string; firstReservedAt: string; settledAt: string | null; refundDueAt: string | null; refundedAt: string | null; refundAmount: number }
interface SettlementView {
  rules: { depositPercent: number; reservationHours: number; joinMinRemainingHours: number; refundDelayDays: number };
  terms: string[];
  banned: { reason: string; bannedAt: string } | null;
  group: SettlementGroup | null;
  eligibleOrders: Eligible[];
  history: HistoryRow[];
}

const money = (value: number) => `${value.toLocaleString('fa-IR')} تومان`;
const when = (value: string) => new Date(value).toLocaleString('fa-IR', { timeZone: 'Asia/Tehran', month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit' });
const STATUS: Record<string, string> = { open: 'در حال تسویه', settled: 'تسویه‌شده', expired: 'منقضی', cancelled: 'لغوشده' };
const CHEQUE_STATUS: Record<string, string> = { pending: 'ثبت شد', passed: 'وصول شد', bounced: 'برگشتی', returned: 'عودت' };

function useNow(intervalMs = 30_000) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), intervalMs);
    return () => window.clearInterval(id);
  }, [intervalMs]);
  return now;
}

function timeLeft(deadline: string, now: number): { text: string; tone: '' | 'calm' | 'late' } {
  const ms = new Date(deadline).getTime() - now;
  if (ms <= 0) return { text: 'مهلت تمام شد', tone: 'late' };
  const hours = Math.floor(ms / 3_600_000);
  const minutes = Math.floor((ms % 3_600_000) / 60_000);
  const text = hours >= 24
    ? `${Math.floor(hours / 24).toLocaleString('fa-IR')} روز و ${(hours % 24).toLocaleString('fa-IR')} ساعت مانده`
    : `${hours.toLocaleString('fa-IR')} ساعت و ${minutes.toLocaleString('fa-IR')} دقیقه مانده`;
  return { text, tone: hours >= 24 ? 'calm' : hours < 12 ? 'late' : '' };
}

export function ReservationsPage() {
  const { user, ready } = useAuth();
  const toast = useToast();
  const queryClient = useQueryClient();
  const [params, setParams] = useSearchParams();
  const now = useNow();
  const query = useQuery({
    queryKey: ['settlement', user?.id ?? null],
    queryFn: () => api.get<SettlementView>('/settlement'),
    enabled: Boolean(user),
  });
  const [picked, setPicked] = useState<number[]>([]);
  const [accepted, setAccepted] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [cheque, setCheque] = useState({ chequeNumber: '', bankName: '', accountHolder: '' });

  useEffect(() => {
    const status = params.get('status');
    if (!status) return;
    if (status === 'success') toast.ok('پرداخت با موفقیت ثبت شد.');
    else toast.error('پرداخت ناموفق بود. اگر مبلغی کم شده، طبق روال بانک برمی‌گردد.');
    setParams({}, { replace: true });
  }, [params, setParams, toast]);

  const data = query.data;
  const selectable = useMemo(() => (data?.eligibleOrders ?? []).filter((order) => !order.blockedReason), [data]);
  const depositTotal = selectable.filter((order) => picked.includes(order.id)).reduce((sum, order) => sum + order.minimumDeposit, 0);

  if (!ready) return <div className="rsv-card" role="status">در حال بارگذاری…</div>;
  if (!user) return <Navigate to="/account" replace />;

  const refresh = () => queryClient.invalidateQueries({ queryKey: ['settlement'] });
  const run = async (key: string, action: () => Promise<{ url?: string | null }>, success: string) => {
    setBusy(key);
    try {
      const result = await action();
      if (result.url) {
        window.location.href = result.url;
        return;
      }
      toast.ok(success);
      await refresh();
      void queryClient.invalidateQueries({ queryKey: ['wallet'] });
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'درخواست انجام نشد.');
    }
    setBusy(null);
  };

  const payDeposit = (method: 'gateway' | 'wallet') => run(
    `deposit-${method}`,
    () => api.post<{ url: string | null }>('/settlement/deposit', { orderIds: picked, method, acceptTerms: accepted }),
    'بیعانه پرداخت شد و فاکتورها رزرو شدند.',
  ).then(() => { setPicked([]); setAccepted(false); });

  const payRest = (method: 'gateway' | 'wallet') => run(
    `pay-${method}`,
    () => api.post<{ url: string | null }>('/settlement/pay', { method }),
    'پیش‌پرداخت تجمیعی پرداخت شد.',
  );

  const registerCheque = () => run(
    'cheque',
    () => api.post<{ url?: null }>('/settlement/cheques', cheque),
    'چک ثبت شد.',
  ).then(() => setCheque((current) => ({ ...current, chequeNumber: '' })));

  const group = data?.group ?? null;
  const clock = group ? timeLeft(group.deadline, now) : null;
  const nextCheque = group?.schedule.find((item) => !item.registered) ?? null;
  const toggle = (id: number) => setPicked((current) => current.includes(id) ? current.filter((item) => item !== id) : [...current, id]);
  const joinBlocked = group != null && !group.canJoin;

  return (
    <div className="rsv-page" dir="rtl">
      <section className="rsv-card">
        <h2>سبد رزروهای من</h2>
        <p>
          چند فاکتور را با بیعانه رزرو کنید و همه را با هم تسویه کنید: یک پیش‌پرداخت تجمیعی و یک دسته چک برای همهٔ فاکتورها،
          به‌جای چک جدا برای هر فاکتور. فاکتورهای موبایل در این طرح نیستند.
        </p>
      </section>

      {query.isLoading && <div className="rsv-card" role="status">در حال دریافت سبد رزرو…</div>}
      {query.isError && <div className="rsv-note danger">{(query.error as Error).message}</div>}

      {data?.banned && (
        <div className="rsv-note danger">
          امکان تسویهٔ تجمیعی برای حساب شما غیرفعال است ({data.banned.reason}). خرید عادی شما مثل قبل انجام می‌شود؛ برای بررسی با پشتیبانی تماس بگیرید.
        </div>
      )}

      {group && clock && (
        <section className="rsv-card" aria-label="سبد رزرو فعال">
          <div className="rsv-head">
            <h2>سبد رزرو فعال</h2>
            <span className={`rsv-clock ${clock.tone}`}>{clock.text} · تا {when(group.deadline)}</span>
          </div>
          <div className="rsv-stats">
            <div><span>جمع فاکتورها</span><strong>{money(group.invoiceTotal)}</strong></div>
            <div><span>پیش‌پرداخت تجمیعی</span><strong>{money(group.upfrontDue)}</strong></div>
            <div><span>پرداخت‌شده (با بیعانه)</span><strong>{money(group.paid)}</strong></div>
            <div className={group.remainingUpfront > 0 ? 'due' : ''}><span>ماندهٔ پیش‌پرداخت</span><strong>{money(group.remainingUpfront)}</strong></div>
          </div>

          <table className="rsv-table">
            <thead><tr><th>فاکتور</th><th>مبلغ</th><th>شرایط</th><th>پیش‌پرداخت</th><th>بیعانه</th></tr></thead>
            <tbody>
              {group.invoices.map((invoice) => (
                <tr key={invoice.orderId} className={invoice.status === 'cancelled' ? 'off' : ''}>
                  <td>{invoice.orderCode}</td>
                  <td>{money(invoice.total)}</td>
                  <td>{invoice.planLabel}</td>
                  <td>{money(invoice.upfrontDue)}</td>
                  <td>{money(invoice.depositPaid)}</td>
                </tr>
              ))}
            </tbody>
          </table>

          {group.remainingUpfront > 0 && (
            <div className="rsv-actions">
              <button type="button" className="btn primary" disabled={busy != null} onClick={() => void payRest('gateway')}>
                {busy === 'pay-gateway' ? 'در حال اتصال…' : `پرداخت آنلاین ${money(group.remainingUpfront)}`}
              </button>
              <button type="button" className="btn" disabled={busy != null} onClick={() => void payRest('wallet')}>
                {busy === 'pay-wallet' ? 'در حال پرداخت…' : 'پرداخت از کیف پول'}
              </button>
            </div>
          )}

          {group.schedule.length > 0 && (
            <>
              <h2>چک‌های تجمیعی ({group.chequesRegistered.toLocaleString('fa-IR')} از {group.schedule.length.toLocaleString('fa-IR')})</h2>
              <table className="rsv-table">
                <thead><tr><th>#</th><th>مبلغ</th><th>سررسید</th><th>وضعیت</th></tr></thead>
                <tbody>
                  {group.schedule.map((item) => (
                    <tr key={item.index}>
                      <td>{(item.index + 1).toLocaleString('fa-IR')}</td>
                      <td>{money(item.amount)}</td>
                      <td>{item.dueLabel}</td>
                      <td>{item.registered ? `${CHEQUE_STATUS[item.registered.status] ?? item.registered.status} · ${item.registered.bankName}` : 'ثبت‌نشده'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {nextCheque && (
                <div className="rsv-form">
                  <div className="field">
                    <label htmlFor="rsv-cheque">شماره صیادی چک {(nextCheque.index + 1).toLocaleString('fa-IR')} ({money(nextCheque.amount)})</label>
                    <input id="rsv-cheque" className="input" dir="ltr" inputMode="numeric" maxLength={20} placeholder="۱۶ رقم" value={cheque.chequeNumber} onChange={(event) => setCheque({ ...cheque, chequeNumber: event.target.value })} />
                  </div>
                  <div className="field">
                    <label htmlFor="rsv-bank">نام بانک</label>
                    <input id="rsv-bank" className="input" placeholder="مثال: بانک ملت" value={cheque.bankName} onChange={(event) => setCheque({ ...cheque, bankName: event.target.value })} />
                  </div>
                  <div className="field">
                    <label htmlFor="rsv-holder">صاحب حساب (اختیاری)</label>
                    <input id="rsv-holder" className="input" value={cheque.accountHolder} onChange={(event) => setCheque({ ...cheque, accountHolder: event.target.value })} />
                  </div>
                  <button type="button" className="btn primary" disabled={busy != null || !cheque.chequeNumber.trim() || !cheque.bankName.trim()} onClick={() => void registerCheque()}>
                    {busy === 'cheque' ? 'در حال ثبت…' : 'ثبت چک'}
                  </button>
                </div>
              )}
            </>
          )}

          {group.readyForApproval && (
            <div className="rsv-note success">
              پیش‌پرداخت کامل و همهٔ چک‌ها ثبت شده است. پس از تحویل چک‌ها و تأیید واحد مالی، فاکتورها تأیید می‌شوند.
              {group.excessPaid > 0 && ` مازاد بیعانه (${money(group.excessPaid)}) پس از تأیید به کیف پول شما برمی‌گردد.`}
            </div>
          )}
        </section>
      )}

      {data && !data.banned && (
        <section className="rsv-card" aria-label="رزرو فاکتور تازه">
          <h2>{group ? 'افزودن فاکتور به همین سبد' : 'رزرو فاکتور با بیعانه'}</h2>
          {joinBlocked ? (
            <div className="rsv-note">
              کمتر از {data.rules.joinMinRemainingHours.toLocaleString('fa-IR')} ساعت از مهلت این سبد مانده است. فاکتور تازه را بعد از تسویهٔ این سبد رزرو کنید.
            </div>
          ) : data.eligibleOrders.length === 0 ? (
            <p>فاکتور بازی برای رزرو ندارید. پس از ثبت سفارش، فاکتور آن اینجا نمایش داده می‌شود.</p>
          ) : (
            <>
              <p>
                بیعانهٔ هر فاکتور {data.rules.depositPercent.toLocaleString('fa-IR')}٪ مبلغ پیش‌پرداخت آن است و از پیش‌پرداخت کم می‌شود.
                {group ? ' افزودن فاکتور مهلت سبد را تمدید نمی‌کند.' : ` با پرداخت بیعانه، کالاها ${data.rules.reservationHours.toLocaleString('fa-IR')} ساعت برای شما رزرو می‌شود.`}
              </p>
              {data.eligibleOrders.map((order) => {
                const blocked = Boolean(order.blockedReason);
                const on = picked.includes(order.id);
                return (
                  <label key={order.id} className={`rsv-pick${on ? ' on' : ''}${blocked ? ' blocked' : ''}`}>
                    <input type="checkbox" checked={on} disabled={blocked} onChange={() => toggle(order.id)} />
                    <div>
                      <strong>فاکتور {order.orderCode}</strong>
                      <small>{order.planLabel} · مبلغ {money(order.total)} · پیش‌پرداخت {money(order.upfrontDue)}</small>
                      {blocked && <small>{order.blockedReason}</small>}
                      {!blocked && order.depositPending && <small>یک پرداخت بیعانهٔ ناتمام برای این فاکتور در جریان است.</small>}
                    </div>
                    <b>بیعانه {money(order.minimumDeposit)}</b>
                  </label>
                );
              })}
              <ul className="rsv-terms">{data.terms.map((line) => <li key={line}>{line}</li>)}</ul>
              <label className="rsv-accept">
                <input type="checkbox" checked={accepted} onChange={(event) => setAccepted(event.target.checked)} />
                قوانین تسویهٔ تجمیعی را خواندم و می‌پذیرم.
              </label>
              <div className="rsv-actions">
                <button type="button" className="btn primary" disabled={busy != null || picked.length === 0 || !accepted} onClick={() => void payDeposit('gateway')}>
                  {busy === 'deposit-gateway' ? 'در حال اتصال…' : `پرداخت آنلاین بیعانه ${depositTotal ? money(depositTotal) : ''}`}
                </button>
                <button type="button" className="btn" disabled={busy != null || picked.length === 0 || !accepted} onClick={() => void payDeposit('wallet')}>
                  {busy === 'deposit-wallet' ? 'در حال پرداخت…' : 'پرداخت از کیف پول'}
                </button>
              </div>
            </>
          )}
        </section>
      )}

      {data && data.history.length > 0 && (
        <section className="rsv-card" aria-label="سبدهای قبلی">
          <h2>سبدهای قبلی</h2>
          <table className="rsv-table">
            <thead><tr><th>سبد</th><th>شروع</th><th>وضعیت</th><th>بازگشت وجه</th></tr></thead>
            <tbody>
              {data.history.map((row) => (
                <tr key={row.id}>
                  <td>{row.id.toLocaleString('fa-IR')}</td>
                  <td>{when(row.firstReservedAt)}</td>
                  <td>{STATUS[row.status] ?? row.status}</td>
                  <td>{row.refundedAt ? money(row.refundAmount) : row.refundDueAt ? `از ${when(row.refundDueAt)}` : '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}
    </div>
  );
}
