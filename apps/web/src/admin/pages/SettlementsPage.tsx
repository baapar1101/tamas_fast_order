import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../../lib/api';
import { useToast } from '../../components/Toast';
import { useAuth } from '../../store/auth';
import { AdminState } from '../components/AdminState';

type Status = 'open' | 'settled' | 'expired' | 'cancelled' | 'all';
interface Invoice { orderId: number; orderCode: string; status: string; total: number; upfrontDue: number; depositPaid: number; planLabel: string }
interface ScheduleItem { index: number; amount: number; dueLabel: string; registered: { chequeNumber: string; bankName: string; status: string } | null }
interface Group {
  id: number; status: string; deadline: string; firstReservedAt: string; settledAt: string | null; closedAt: string | null;
  closeReason: string | null; refundDueAt: string | null; refundedAt: string | null; refundAmount: number; termsVersion: string; termsAcceptedAt: string;
  invoices: Invoice[]; invoiceTotal: number; upfrontDue: number; paid: number; remainingUpfront: number; excessPaid: number;
  chequeTotal: number; schedule: ScheduleItem[]; chequesRegistered: number; readyForApproval: boolean;
  customer: { name: string; phone: string; storeName: string | null };
}
interface Detail extends Group {
  payments: { id: number; kind: string; method: string; amount: number; status: string; reference: string | null; note: string | null; createdAt: string; allocations: { orderId: number; amount: number }[] }[];
  extensions: { id: number; reason: string; oldDeadline: string; newDeadline: string; createdAt: string }[];
  cheques: { id: number; chequeNumber: string; bankName: string; accountHolder: string; amount: number; dueDate: string; status: string }[];
}
interface Ban { userId: number; name: string; phone: string; groupId: number | null; reason: string; bannedAt: string; liftedAt: string | null; liftReason: string | null; active: boolean }

const fa = (n: number) => n.toLocaleString('fa-IR');
const money = (n: number) => `${fa(n)} تومان`;
const when = (value: string) => new Date(value).toLocaleString('fa-IR', { timeZone: 'Asia/Tehran', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
const TABS: { key: Status | 'bans'; label: string }[] = [
  { key: 'open', label: 'سبدهای باز' }, { key: 'settled', label: 'تسویه‌شده' }, { key: 'expired', label: 'منقضی' },
  { key: 'cancelled', label: 'لغوشده' }, { key: 'all', label: 'همه' }, { key: 'bans', label: 'محرومان' },
];
const STATUS: Record<string, string> = { open: 'باز', settled: 'تسویه‌شده', expired: 'منقضی', cancelled: 'لغوشده' };
const KIND: Record<string, string> = { deposit: 'بیعانه', settlement: 'پیش‌پرداخت', refund: 'بازگشت وجه' };
const METHOD: Record<string, string> = { gateway: 'درگاه', wallet: 'کیف پول', cash: 'نقد', card_to_card: 'کارت‌به‌کارت' };
const ORDER_STATUS: Record<string, string> = { new: 'جدید', confirmed: 'تأییدشده', preparing: 'در حال آماده‌سازی', shipped: 'ارسال‌شده', delivered: 'تحویل‌شده', cancelled: 'لغوشده' };
const CHEQUE_STATUS: Record<string, string> = { pending: 'ثبت‌شده', passed: 'وصول‌شده', bounced: 'برگشتی', returned: 'عودت‌شده' };
const PAY_STATUS: Record<string, string> = { pending: 'در انتظار', success: 'موفق', failed: 'ناموفق', refunded: 'برگشت‌خورده' };

function left(deadline: string): string {
  const ms = new Date(deadline).getTime() - Date.now();
  if (ms <= 0) return 'گذشته';
  const hours = Math.floor(ms / 3_600_000);
  return hours >= 1 ? `${fa(hours)} ساعت` : `${fa(Math.floor(ms / 60_000))} دقیقه`;
}

function stateBadge(group: Group) {
  if (group.status !== 'open') return <span className={`a-badge a-badge--${group.status === 'settled' ? 'success' : 'neutral'}`}>{STATUS[group.status] ?? group.status}</span>;
  if (group.readyForApproval) return <span className="a-badge a-badge--info">آمادهٔ تأیید مالی</span>;
  return <span className="a-badge a-badge--warning">در انتظار مشتری</span>;
}

/** Consolidated reservation baskets: follow-up, payments, approval, extension and bans. */
export function SettlementsPage() {
  const [tab, setTab] = useState<Status | 'bans'>('open');
  const [selected, setSelected] = useState<number | null>(null);
  const groups = useQuery({
    queryKey: ['admin', 'settlements', tab],
    queryFn: () => api.get<{ groups: Group[] }>(`/admin/settlements?status=${tab}`),
    enabled: tab !== 'bans',
    refetchInterval: 60_000,
  });

  return (
    <div className="a-page a-fade">
      <section className="a-page-head">
        <div className="a-titles">
          <h2 className="a-title">رزرو و تسویهٔ تجمیعی</h2>
          <p className="a-subtitle">
            مشتری با بیعانهٔ ۱۰٪ پیش‌پرداخت، فاکتورهای غیرموبایل را ۷۲ ساعت رزرو می‌کند و همه را با یک پیش‌پرداخت و یک دسته چک تسویه می‌کند.
            اگر در مهلت تسویه نشود، فاکتورها لغو، کالا آزاد و مبلغ ۷ روز بعد به کیف پول برمی‌گردد.
          </p>
        </div>
      </section>

      <div className="a-tabs mb-4 flex flex-wrap gap-1">
        {TABS.map((item) => (
          <button key={item.key} type="button" className={`a-tab${tab === item.key ? ' a-tab--on' : ''}`} aria-pressed={tab === item.key}
            onClick={() => { setTab(item.key); setSelected(null); }}>
            {item.label}
          </button>
        ))}
      </div>

      {tab === 'bans' ? <BansTable /> : (
        <section className="a-card">
          {groups.isError ? <AdminState compact kind="error" error={groups.error} onRetry={() => void groups.refetch()} />
            : !groups.data ? <AdminState compact kind="loading" />
            : groups.data.groups.length === 0 ? <AdminState compact kind="empty" title="سبدی در این بخش نیست." />
            : (
              <div className="a-table-wrap">
                <table className="a-table">
                  <thead><tr><th>سبد</th><th>مشتری</th><th>فاکتور</th><th>جمع</th><th>پیش‌پرداخت</th><th>پرداخت‌شده</th><th>مانده</th><th>چک</th><th>مهلت</th><th>وضعیت</th></tr></thead>
                  <tbody>
                    {groups.data.groups.map((group) => (
                      <tr key={group.id} className="cursor-pointer" aria-selected={selected === group.id} onClick={() => setSelected(group.id)}>
                        <td>{fa(group.id)}</td>
                        <td>{group.customer.name || '—'}<div className="a-note a-ltr">{group.customer.phone}</div></td>
                        <td>{fa(group.invoices.length)}</td>
                        <td>{money(group.invoiceTotal)}</td>
                        <td>{money(group.upfrontDue)}</td>
                        <td>{money(group.paid)}</td>
                        <td>{money(group.remainingUpfront)}</td>
                        <td>{fa(group.chequesRegistered)} / {fa(group.schedule.length)}</td>
                        <td>{group.status === 'open' ? `${left(group.deadline)} · ${when(group.deadline)}` : when(group.closedAt ?? group.deadline)}</td>
                        <td>{stateBadge(group)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
        </section>
      )}

      {selected != null && tab !== 'bans' && <GroupDetail id={selected} onClose={() => setSelected(null)} />}
    </div>
  );
}

function GroupDetail({ id, onClose }: { id: number; onClose: () => void }) {
  const toast = useToast();
  const client = useQueryClient();
  const { isAdmin } = useAuth();
  const detail = useQuery({ queryKey: ['admin', 'settlement', id], queryFn: () => api.get<{ group: Detail }>(`/admin/settlements/${id}`) });
  const [payment, setPayment] = useState({ method: 'card_to_card' as 'cash' | 'card_to_card', amount: '', reference: '' });
  const [extension, setExtension] = useState({ hours: '24', reason: '' });
  useEffect(() => {
    const remaining = detail.data?.group.remainingUpfront;
    if (remaining) setPayment((current) => current.amount ? current : { ...current, amount: String(remaining) });
  }, [detail.data?.group.remainingUpfront]);

  const done = (message: string) => {
    toast.ok(message);
    void client.invalidateQueries({ queryKey: ['admin', 'settlement'] });
    void client.invalidateQueries({ queryKey: ['admin', 'settlements'] });
  };
  const fail = (error: Error) => toast.error(error.message);
  const pay = useMutation({
    mutationFn: () => api.post(`/admin/settlements/${id}/payments`, { method: payment.method, amount: Number(payment.amount), reference: payment.reference || undefined }),
    onSuccess: () => { setPayment((current) => ({ ...current, amount: '', reference: '' })); done('پرداخت ثبت شد.'); },
    onError: fail,
  });
  const approve = useMutation({ mutationFn: () => api.post(`/admin/settlements/${id}/approve`, {}), onSuccess: () => done('سبد تسویه و فاکتورها تأیید شد.'), onError: fail });
  const extend = useMutation({
    mutationFn: () => api.post(`/admin/settlements/${id}/extend`, { hours: Number(extension.hours), reason: extension.reason }),
    onSuccess: () => { setExtension({ hours: '24', reason: '' }); done('مهلت تمدید شد.'); },
    onError: fail,
  });

  if (detail.isError) return <section className="a-card"><AdminState compact kind="error" error={detail.error} onRetry={() => void detail.refetch()} /></section>;
  if (!detail.data) return <section className="a-card"><AdminState compact kind="loading" /></section>;
  const group = detail.data.group;
  const open = group.status === 'open';

  return (
    <section className="a-card space-y-3" aria-label={`سبد رزرو ${group.id}`}>
      <div className="a-card-head a-card-head--split">
        <div>
          <h3 className="a-card-title">سبد {fa(group.id)} · {group.customer.name} {group.customer.storeName ? `(${group.customer.storeName})` : ''}</h3>
          <p className="a-card-desc">
            شروع {when(group.firstReservedAt)} · مهلت {when(group.deadline)} · پذیرش قوانین {group.termsVersion} در {when(group.termsAcceptedAt)}
            {group.closeReason ? ` · ${group.closeReason}` : ''}
            {group.refundDueAt ? ` · بازگشت وجه ${group.refundedAt ? `انجام شد (${money(group.refundAmount)})` : `از ${when(group.refundDueAt)}`}` : ''}
          </p>
        </div>
        <div className="flex gap-2">
          {stateBadge(group)}
          <button type="button" className="a-btn a-btn--secondary a-btn--sm" onClick={onClose}>بستن</button>
        </div>
      </div>

      <div className="a-table-wrap">
        <table className="a-table">
          <thead><tr><th>فاکتور</th><th>شرایط</th><th>مبلغ</th><th>پیش‌پرداخت</th><th>بیعانه</th><th>وضعیت سفارش</th></tr></thead>
          <tbody>{group.invoices.map((invoice) => (
            <tr key={invoice.orderId}><td>{invoice.orderCode}</td><td>{invoice.planLabel}</td><td>{money(invoice.total)}</td><td>{money(invoice.upfrontDue)}</td><td>{money(invoice.depositPaid)}</td><td>{ORDER_STATUS[invoice.status] ?? invoice.status}</td></tr>
          ))}</tbody>
        </table>
      </div>

      <p className="a-note">
        پیش‌پرداخت تجمیعی {money(group.upfrontDue)} · پرداخت‌شده {money(group.paid)} · مانده {money(group.remainingUpfront)}
        {group.excessPaid > 0 ? ` · مازاد ${money(group.excessPaid)} (با تأیید به کیف پول برمی‌گردد)` : ''} · جمع چک‌ها {money(group.chequeTotal)}
      </p>

      {group.schedule.length > 0 && (
        <div className="a-table-wrap">
          <table className="a-table">
            <thead><tr><th>#</th><th>مبلغ چک تجمیعی</th><th>سررسید</th><th>شماره صیادی</th><th>بانک</th><th>وضعیت</th></tr></thead>
            <tbody>{group.schedule.map((item) => (
              <tr key={item.index}><td>{fa(item.index + 1)}</td><td>{money(item.amount)}</td><td>{item.dueLabel}</td>
                <td className="a-ltr">{item.registered?.chequeNumber ?? '—'}</td><td>{item.registered?.bankName ?? '—'}</td><td>{item.registered ? CHEQUE_STATUS[item.registered.status] ?? item.registered.status : 'ثبت‌نشده'}</td></tr>
            ))}</tbody>
          </table>
        </div>
      )}

      <div className="a-table-wrap">
        <table className="a-table">
          <thead><tr><th>تراکنش</th><th>نوع</th><th>روش</th><th>مبلغ</th><th>وضعیت</th><th>مرجع</th><th>زمان</th></tr></thead>
          <tbody>{detail.data.group.payments.map((item) => (
            <tr key={item.id}><td>{fa(item.id)}</td><td>{KIND[item.kind] ?? item.kind}</td><td>{METHOD[item.method] ?? item.method}</td><td>{money(item.amount)}</td>
              <td>{PAY_STATUS[item.status] ?? item.status}</td><td className="a-ltr">{item.reference ?? '—'}</td><td>{when(item.createdAt)}</td></tr>
          ))}</tbody>
        </table>
      </div>

      {detail.data.group.extensions.length > 0 && (
        <ul className="a-note">{detail.data.group.extensions.map((item) => (
          <li key={item.id}>تمدید از {when(item.oldDeadline)} تا {when(item.newDeadline)}: {item.reason}</li>
        ))}</ul>
      )}

      {open && (
        <div className="a-form-grid a-cols--2">
          <div className="a-field">
            <span className="a-label">ثبت پرداخت دستی (نقد یا کارت‌به‌کارت)</span>
            <div className="flex flex-wrap gap-2">
              <select className="a-input" value={payment.method} aria-label="روش پرداخت" onChange={(event) => setPayment({ ...payment, method: event.target.value as 'cash' | 'card_to_card' })}>
                <option value="card_to_card">کارت‌به‌کارت</option>
                <option value="cash">نقد</option>
              </select>
              <input className="a-input a-ltr" inputMode="numeric" placeholder="مبلغ (تومان)" aria-label="مبلغ" value={payment.amount} onChange={(event) => setPayment({ ...payment, amount: event.target.value.replace(/[^\d]/g, '') })} />
              <input className="a-input" placeholder="کد پیگیری" aria-label="کد پیگیری" value={payment.reference} onChange={(event) => setPayment({ ...payment, reference: event.target.value })} />
              <button type="button" className="a-btn a-btn--secondary" disabled={pay.isPending || !Number(payment.amount)} onClick={() => pay.mutate()}>ثبت پرداخت</button>
            </div>
          </div>
          <div className="a-field">
            <span className="a-label">تأیید تسویه</span>
            <span className="a-note">وقتی پیش‌پرداخت کامل شد و همهٔ چک‌ها ثبت و تحویل شد، با تأیید، فاکتورها تأیید و کالا قطعی می‌شود.</span>
            <button type="button" className="a-btn a-btn--primary" disabled={approve.isPending || !group.readyForApproval} onClick={() => approve.mutate()}>
              {group.readyForApproval ? 'چک‌ها دریافت شد؛ تسویه را تأیید کن' : 'هنوز آمادهٔ تأیید نیست'}
            </button>
          </div>
          {isAdmin && (
            <div className="a-field">
              <span className="a-label">تمدید مهلت (فقط مدیر ارشد، حداکثر ۴۸ ساعت)</span>
              <div className="flex flex-wrap gap-2">
                <input className="a-input a-ltr w-24" inputMode="numeric" aria-label="ساعت تمدید" value={extension.hours} onChange={(event) => setExtension({ ...extension, hours: event.target.value.replace(/[^\d]/g, '') })} />
                <input className="a-input flex-1" placeholder="دلیل تمدید" aria-label="دلیل تمدید" value={extension.reason} onChange={(event) => setExtension({ ...extension, reason: event.target.value })} />
                <button type="button" className="a-btn a-btn--secondary" disabled={extend.isPending || extension.reason.trim().length < 3} onClick={() => extend.mutate()}>تمدید</button>
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
}

function BansTable() {
  const toast = useToast();
  const client = useQueryClient();
  const { isAdmin } = useAuth();
  const bans = useQuery({ queryKey: ['admin', 'settlement-bans'], queryFn: () => api.get<{ bans: Ban[] }>('/admin/settlements/bans') });
  const [reasons, setReasons] = useState<Record<number, string>>({});
  const lift = useMutation({
    mutationFn: (userId: number) => api.post(`/admin/settlements/bans/${userId}/lift`, { reason: reasons[userId] ?? '' }),
    onSuccess: () => { toast.ok('محرومیت برداشته شد.'); void client.invalidateQueries({ queryKey: ['admin', 'settlement-bans'] }); },
    onError: (error: Error) => toast.error(error.message),
  });
  if (bans.isError) return <section className="a-card"><AdminState compact kind="error" error={bans.error} onRetry={() => void bans.refetch()} /></section>;
  if (!bans.data) return <section className="a-card"><AdminState compact kind="loading" /></section>;
  if (!bans.data.bans.length) return <section className="a-card"><AdminState compact kind="empty" title="هیچ مشتری‌ای محروم نشده است." /></section>;
  return (
    <section className="a-card">
      <div className="a-table-wrap">
        <table className="a-table">
          <thead><tr><th>مشتری</th><th>سبد</th><th>دلیل</th><th>از</th><th>وضعیت</th><th /></tr></thead>
          <tbody>{bans.data.bans.map((ban) => (
            <tr key={ban.userId}>
              <td>{ban.name || '—'}<div className="a-note a-ltr">{ban.phone}</div></td>
              <td>{ban.groupId ? fa(ban.groupId) : '—'}</td>
              <td>{ban.reason}</td>
              <td>{when(ban.bannedAt)}</td>
              <td>{ban.active ? <span className="a-badge a-badge--danger">محروم</span> : <span className="a-badge a-badge--neutral">رفع شد: {ban.liftReason}</span>}</td>
              <td>{ban.active && isAdmin && (
                <div className="flex gap-2">
                  <input className="a-input" placeholder="دلیل رفع محرومیت" aria-label="دلیل رفع محرومیت" value={reasons[ban.userId] ?? ''} onChange={(event) => setReasons({ ...reasons, [ban.userId]: event.target.value })} />
                  <button type="button" className="a-btn a-btn--secondary a-btn--sm" disabled={lift.isPending || (reasons[ban.userId] ?? '').trim().length < 3} onClick={() => lift.mutate(ban.userId)}>رفع</button>
                </div>
              )}</td>
            </tr>
          ))}</tbody>
        </table>
      </div>
    </section>
  );
}
