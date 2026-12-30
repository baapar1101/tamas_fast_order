import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { formatMoney, formatNumber, normalizeSayadId, type ChequePlanSnapshot, type CreditDashboardDTO, type OrderDTO } from '@tamas/shared';
import { Modal } from '../components/Modal';
import { useToast } from '../components/Toast';
import { api } from '../lib/api';
import { printContract } from '../lib/printContract';
import { useAuth } from '../store/auth';
import './cheque-plan.css';

/** What is written on the cheque and what is paid with the order. */
export function ChequePlanBreakdown({ terms, dueLabel }: { terms: ChequePlanSnapshot; dueLabel?: string }) {
  return (
    <dl className="cplan__rows">
      <div><dt>مبلغ چک دیجیتال (فقط اصل کالا)</dt><dd>{formatMoney(terms.principal)}</dd></div>
      <div><dt>سررسید چک</dt><dd>{dueLabel ?? `${formatNumber(terms.days)} روز پس از ثبت سفارش`}</dd></div>
      {terms.cashExcess > 0 && <div><dt>مازاد بر سقف چک، نقدی</dt><dd>{formatMoney(terms.cashExcess)}</dd></div>}
      <div><dt>هزینهٔ خدمات تماس پی ({terms.feePercentDaily.toLocaleString('fa-IR')}٪ روزانه × {formatNumber(terms.days)} روز)</dt><dd>{formatMoney(terms.fee)}</dd></div>
      <div><dt>پرداخت هنگام سفارش</dt><dd>{formatMoney(terms.cashExcess + terms.fee)}</dd></div>
    </dl>
  );
}

/** A phone cheque plan order after checkout: pay the cash part and fee, register the cheque, read the contract. */
export function ChequePlanActions({ order }: { order: OrderDTO }) {
  const toast = useToast();
  const client = useQueryClient();
  const user = useAuth((state) => state.user);
  const [busy, setBusy] = useState(false);
  const [formOpen, setFormOpen] = useState(false);
  const [contractOpen, setContractOpen] = useState(false);
  const [sayadId, setSayadId] = useState('');
  const [bank, setBank] = useState('');
  const dashboard = useQuery({
    queryKey: ['credit-dashboard', user?.id ?? null],
    queryFn: () => api.get<CreditDashboardDTO>('/credit/dashboard'),
    enabled: Boolean(user),
  });
  const state = dashboard.data?.chequePlan?.orders.find((item) => item.orderId === order.id);
  if (order.status === 'cancelled') return null;
  if (!state) return dashboard.isError ? <span className="badge warn">وضعیت چک دیجیتال دریافت نشد</span> : null;
  const { readiness } = state;
  const awaitingAccount = order.paymentInstructions?.status === 'pending';

  const pay = async () => {
    setBusy(true);
    try {
      const res = await api.post<{ url: string }>('/payment/create', { orderId: order.id });
      window.location.href = res.url;
      return;
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'اتصال به درگاه پرداخت ناموفق بود.');
    }
    setBusy(false);
  };

  const registerCheque = async () => {
    const id = normalizeSayadId(sayadId);
    if (!id) return toast.error('شناسهٔ صیاد باید ۱۶ رقم باشد.');
    if (!bank.trim()) return toast.error('نام بانک را وارد کنید.');
    setBusy(true);
    try {
      const res = await api.post<{ ok: boolean; message: string }>('/orders/payment-info', {
        orderId: order.id, paymentMethod: order.paymentMethod ?? 'cheque', checkNumber: id, checkBankName: bank.trim(),
      });
      if (!res.ok) throw new Error(res.message);
      toast.ok('چک ثبت شد و پس از بررسی تأیید می‌شود.');
      setFormOpen(false);
      await Promise.all([
        client.invalidateQueries({ queryKey: ['credit-dashboard'] }),
        client.invalidateQueries({ queryKey: ['my-orders'] }),
      ]);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'ثبت چک ناموفق بود.');
    } finally {
      setBusy(false);
    }
  };

  const steps: Array<[string, boolean]> = [
    ['پرداخت هزینهٔ خدمات و نقدی', readiness.upfrontPaid],
    ['ثبت چک', readiness.chequeRegistered],
    ['تأیید چک', readiness.chequeVerified],
    ['امضای قرارداد', readiness.contractSigned],
  ];

  return (
    <div className="cplan">
      <ol className="cplan__steps" aria-label="مراحل نهایی شدن سفارش">
        {steps.map(([label, done]) => <li key={label} className={done ? 'is-done' : undefined}>{done ? '✓ ' : ''}{label}</li>)}
      </ol>
      {state.missing.length === 0 && (
        <p className="cplan__note">
          {state.cheque?.status === 'passed' ? 'چک این سفارش وصول شد و سقف چک شما آزاد است.'
            : state.cheque?.status === 'bounced' ? 'چک این سفارش برگشت خورده است؛ برای تسویه با تماس مارکت هماهنگ کنید.'
            : state.cheque?.status === 'returned' ? 'چک این سفارش به شما عودت داده شده است.'
            : `چک ${formatMoney(state.principal)} در ${state.dueLabel} سررسید می‌شود.`}
        </p>
      )}
      {!readiness.upfrontPaid && order.paymentInstructions?.status === 'sent' && order.paymentInstructions.instructions && (
        <p className="cplan__note" style={{ whiteSpace: 'pre-line' }}>{`مبلغ ${formatMoney(state.upfront)} را به این حساب واریز کنید یا آنلاین بپردازید:\n${order.paymentInstructions.instructions}`}</p>
      )}
      <div className="cplan__actions">
        {!readiness.upfrontPaid && (awaitingAccount
          ? <span className="badge warn">اطلاعات پرداخت به‌زودی برای شما ارسال می‌شود</span>
          : <button type="button" className="btn primary sm" disabled={busy} onClick={() => void pay()}>{busy ? 'در حال اتصال به درگاه…' : `پرداخت ${formatMoney(state.upfront)}`}</button>)}
        {readiness.upfrontPaid && !readiness.chequeRegistered && !formOpen && (
          <button type="button" className="btn primary sm" onClick={() => setFormOpen(true)}>ثبت چک دیجیتال</button>
        )}
        <button type="button" className="btn sm" onClick={() => setContractOpen(true)}>مشاهدهٔ قرارداد</button>
      </div>
      {formOpen && !readiness.chequeRegistered && (
        <div className="cplan__form">
          <p className="cplan__note">چک دیجیتال را به مبلغ <b>{formatMoney(state.principal)}</b> و سررسید <b>{state.dueLabel}</b> صادر کنید، سپس مشخصات آن را وارد کنید.</p>
          <div className="field">
            <label htmlFor={`sayad-${order.id}`}>شناسهٔ صیاد (۱۶ رقم)</label>
            <input id={`sayad-${order.id}`} className="input" dir="ltr" inputMode="numeric" maxLength={24} value={sayadId} onChange={(event) => setSayadId(event.target.value)} />
          </div>
          <div className="field">
            <label htmlFor={`sayad-bank-${order.id}`}>نام بانک</label>
            <input id={`sayad-bank-${order.id}`} className="input" maxLength={100} value={bank} onChange={(event) => setBank(event.target.value)} />
          </div>
          <div className="cplan__actions">
            <button type="button" className="btn primary sm" disabled={busy} onClick={() => void registerCheque()}>{busy ? 'در حال ثبت…' : 'ثبت چک'}</button>
            <button type="button" className="btn ghost sm" disabled={busy} onClick={() => setFormOpen(false)}>انصراف</button>
          </div>
        </div>
      )}
      <Modal
        open={contractOpen}
        title={`قرارداد سفارش ${state.orderCode}`}
        onClose={() => setContractOpen(false)}
        footer={(
          <button type="button" className="btn" onClick={() => { if (!printContract(`قرارداد سفارش ${state.orderCode}`, state.contract.lines)) toast.error('مرورگر پنجرهٔ چاپ را باز نکرد.'); }}>چاپ قرارداد</button>
        )}
      >
        <div className="cplan">
          <p className="cplan__note">{state.contract.signedAt ? 'امضای شما برای این قرارداد ثبت شده است.' : 'برای امضای این قرارداد، تماس مارکت با شما هماهنگ می‌کند.'}</p>
          <ol className="cplan__contract">{state.contract.lines.map((line) => <li key={line}>{line}</li>)}</ol>
        </div>
      </Modal>
    </div>
  );
}
