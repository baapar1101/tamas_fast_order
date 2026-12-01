import { useState } from 'react';
import { Link } from 'react-router-dom';
import { formatMoney, toLatinDigits } from '@tamas/shared';
import { api } from '../../lib/api';
import { useToast } from '../../components/Toast';

interface Schedule {
  orderCode: string;
  customerName: string;
  version: string;
  enableReminders: boolean;
  installments: { index: number; dueDate: string | null; amount: number; locked: boolean }[];
}

export function InstallmentSchedulesPage() {
  const toast = useToast();
  const [code, setCode] = useState('');
  const [schedule, setSchedule] = useState<Schedule | null>(null);
  const [busy, setBusy] = useState(false);
  const [originalTotal, setOriginalTotal] = useState(0);
  const endpoint = (value: string) => `/admin/installment-schedules/${encodeURIComponent(value)}`;

  const load = async (value: string) => {
    const data = await api.get<Schedule>(endpoint(value));
    setSchedule(data);
    setOriginalTotal(data.installments.reduce((sum, item) => sum + item.amount, 0));
  };

  const search = async () => {
    setBusy(true);
    setSchedule(null);
    try {
      await load(toLatinDigits(code.trim()));
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'سفارش پیدا نشد.');
    } finally {
      setBusy(false);
    }
  };

  const edit = (index: number, change: { amount?: number; dueDate?: string }) => {
    setSchedule((current) => current ? {
      ...current,
      installments: current.installments.map((item) => item.index === index ? { ...item, ...change } : item),
    } : null);
  };

  const total = schedule?.installments.reduce((sum, item) => sum + item.amount, 0) ?? 0;
  const save = async () => {
    if (!schedule) return;
    setBusy(true);
    try {
      const { orderCode, version, enableReminders, installments } = schedule;
      await api.put(endpoint(orderCode), {
        version, enableReminders, installments: installments.map(({ index, amount, dueDate }) => ({ index, amount, dueDate })),
      });
      toast.ok('سررسیدها در پنل اعتباری مشتری ثبت شدند.');
      setSchedule(null);
      await load(orderCode);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'ذخیره انجام نشد.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="a-page a-fade">
      <section className="a-page-head">
        <h2 className="a-title">سررسید اقساط اعتباری</h2>
        <Link className="a-btn a-btn--secondary" to="/admin/orders">بازگشت به سفارش‌ها</Link>
      </section>
      <section className="a-card">
        <form onSubmit={(event) => { event.preventDefault(); void search(); }}>
          <label className="a-label" htmlFor="installment-order-code">کد سفارش</label>
          <input id="installment-order-code" className="a-input" dir="ltr" value={code} maxLength={40} onChange={(event) => setCode(event.target.value)} required />
          <button type="submit" className="a-btn a-btn--primary" disabled={busy || !code.trim()}>بارگیری سفارش</button>
        </form>
      </section>
      {schedule && (
        <section className="a-card">
          <h3 className="a-card-title">{schedule.customerName} · <bdi>{schedule.orderCode}</bdi></h3>
          <form onSubmit={(event) => { event.preventDefault(); void save(); }}>
            <div className="a-table-wrap">
              <table className="a-table">
                <thead><tr><th>قسط</th><th>سررسید (میلادی)</th><th>مبلغ (تومان)</th></tr></thead>
                <tbody>{schedule.installments.map((item) => (
                  <tr key={item.index}>
                    <td>{(item.index + 1).toLocaleString('fa-IR')}{item.locked && ' · رسید یا چک ثبت شده'}</td>
                    <td><input className="a-input" type="date" required aria-label={`سررسید قسط ${item.index + 1}`} disabled={busy || item.locked} value={item.dueDate ?? ''} onChange={(event) => edit(item.index, { dueDate: event.target.value })} /></td>
                    <td><input className="a-input" type="number" min={1} step={1} required aria-label={`مبلغ قسط ${item.index + 1}`} disabled={busy || item.locked} value={item.amount || ''} onChange={(event) => edit(item.index, { amount: Number(event.target.value) })} /></td>
                  </tr>
                ))}</tbody>
              </table>
            </div>
            <p>جمع اقساط {formatMoney(total)} · جمع ثبت‌شده {formatMoney(originalTotal)}</p>
            <label>
              <input type="checkbox" checked={schedule.enableReminders} disabled={busy} onChange={(event) => setSchedule({ ...schedule, enableReminders: event.target.checked })} />
              پس از ذخیره، یادآوری خودکار سررسید برای این سفارش فعال شود
            </label>
            <div>
              <button type="submit" className="a-btn a-btn--primary" disabled={busy || total !== originalTotal || schedule.installments.some((item) => !item.dueDate || item.amount <= 0)}>ذخیره در پنل مشتری</button>
            </div>
          </form>
        </section>
      )}
    </div>
  );
}
