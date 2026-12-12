import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '../../lib/api';
import { TableState } from '../components/AdminState';

interface PayTotals {
  orders: number;
  baseAmount: number;
  fee: number;
  termDiscount: number;
  restoredDiscount: number;
  net: number;
  realizedFee: number;
  expectedFee: number;
}

interface MarketTotals {
  orders: number;
  listAmount: number;
  revenue: number;
  cost: number;
  profit: number;
  marginPercent: number;
  realizedProfit: number;
  expectedProfit: number;
  missingCostLines: number;
}

interface ProfitResponse {
  days: number;
  pay: {
    totals: PayTotals;
    types: Array<PayTotals & { type: string; label: string }>;
    lines: Array<{ id: number; orderCode: string; createdAt: string; planLabel: string; baseAmount: number; fee: number; termDiscount: number; restoredDiscount: number; realized: boolean }>;
  };
  market: {
    totals: MarketTotals;
    lines: Array<{ id: number; orderCode: string; createdAt: string; listAmount: number; revenue: number; cost: number; profit: number; missingCostLines: number; realized: boolean }>;
  };
}

const PERIODS = [
  { days: 7, label: '۷ روز' },
  { days: 30, label: '۳۰ روز' },
  { days: 90, label: '۹۰ روز' },
  { days: 365, label: 'یک سال' },
  { days: 0, label: 'همه' },
] as const;

const money = (value: number) => value.toLocaleString('fa-IR');
const dateFa = (iso: string) => new Date(iso).toLocaleDateString('fa-IR');

function Stat({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <article className="a-stat-card">
      <span className="a-stat-label">{label}</span>
      <strong className="a-stat-value">{value}</strong>
      {hint && <small className="fin-stat-hint">{hint}</small>}
    </article>
  );
}

function RealizedBadge({ realized }: { realized: boolean }) {
  return <span className={`a-badge ${realized ? 'a-badge--success' : 'a-badge--amber'}`}>{realized ? 'محقق‌شده' : 'در انتظار تسویه'}</span>;
}

function useProfit(days: number) {
  return useQuery({
    queryKey: ['admin', 'financial', 'profit', days],
    queryFn: () => api.get<ProfitResponse>('/admin/financial/profit', { days }),
  });
}

function PeriodPicker({ days, onChange }: { days: number; onChange: (days: number) => void }) {
  return (
    <nav className="a-segmented fin-periods" aria-label="بازهٔ زمانی">
      {PERIODS.map((period) => (
        <button key={period.days} type="button" className={`a-seg${days === period.days ? ' a-seg--on' : ''}`} aria-pressed={days === period.days} onClick={() => onChange(period.days)}>
          {period.label}
        </button>
      ))}
    </nav>
  );
}

/** Tamas Pay: the fee customers pay for non-cash settlement. */
export function PayProfitTab() {
  const [days, setDays] = useState(30);
  const query = useProfit(days);
  const totals = query.data?.pay.totals;
  return (
    <>
      <div className="fin-profit-head">
        <p className="fin-profit-note">سود تماس پی کارمزد پرداخت غیرنقدی است: سود اقساط چک، سررسید هفتگی و هزینهٔ خدمات تسویهٔ مدت‌دار، طبق طرحی که مشتری هنگام سفارش پذیرفته است. سفارش‌های لغوشده حساب نمی‌شوند.</p>
        <PeriodPicker days={days} onChange={setDays} />
      </div>
      {totals && (
        <div className="a-stats fin-stats fin-profit-stats">
          <Stat label="سود تماس پی (کارمزد)" value={`${money(totals.fee)} تومان`} hint={`${money(totals.orders)} سفارش غیرنقدی`} />
          <Stat label="محقق‌شده" value={`${money(totals.realizedFee)} تومان`} hint="سفارش پرداخت‌شده یا تحویل‌شده" />
          <Stat label="در انتظار تسویه" value={`${money(totals.expectedFee)} تومان`} />
          <Stat label="تخفیف شرایط پرداخت" value={`${money(totals.termDiscount)} تومان`} hint={`خالص: ${money(totals.net)} تومان`} />
          <Stat label="مبلغ کالاهای غیرنقدی" value={`${money(totals.baseAmount)} تومان`} />
          <Stat label="حذف تخفیف کالا" value={`${money(totals.restoredDiscount)} تومان`} hint="جزو قیمت فروش تماس مارکت است، نه کارمزد" />
        </div>
      )}

      <section className="a-card a-card--flush">
        <div className="a-table-wrap">
          <table className="a-table">
            <thead><tr><th>روش تسویه</th><th className="a-num">سفارش</th><th className="a-num">مبلغ کالا</th><th className="a-num">کارمزد</th><th className="a-num">محقق‌شده</th><th className="a-num">تخفیف شرایط</th></tr></thead>
            <tbody>
              {query.isLoading ? <TableState colSpan={6} kind="loading" />
                : query.isError ? <TableState colSpan={6} kind="error" error={query.error} onRetry={() => void query.refetch()} />
                : !query.data?.pay.types.length ? <TableState colSpan={6} kind="empty" noun="سفارش غیرنقدی" />
                : query.data.pay.types.map((row) => (
                  <tr key={row.type}>
                    <td><strong className="a-strong">{row.label}</strong></td>
                    <td className="a-num">{money(row.orders)}</td>
                    <td className="a-num">{money(row.baseAmount)}</td>
                    <td className="a-num a-money">{money(row.fee)}</td>
                    <td className="a-num">{money(row.realizedFee)}</td>
                    <td className="a-num">{money(row.termDiscount)}</td>
                  </tr>
                ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="a-card a-card--flush fin-profit-lines">
        <h3 className="a-card-title fin-profit-lines__title">سفارش‌ها</h3>
        <div className="a-table-wrap">
          <table className="a-table">
            <thead><tr><th>سفارش</th><th>تاریخ</th><th>طرح پرداخت</th><th className="a-num">مبلغ کالا</th><th className="a-num">کارمزد</th><th>وضعیت</th></tr></thead>
            <tbody>
              {query.isLoading ? <TableState colSpan={6} kind="loading" />
                : !query.data?.pay.lines.length ? <TableState colSpan={6} kind="empty" noun="سفارش غیرنقدی" />
                : query.data.pay.lines.map((line) => (
                  <tr key={line.id}>
                    <td className="a-ltr">{line.orderCode}</td>
                    <td>{dateFa(line.createdAt)}</td>
                    <td>{line.planLabel}</td>
                    <td className="a-num">{money(line.baseAmount)}</td>
                    <td className="a-num a-money">{line.termDiscount > 0 ? `−${money(line.termDiscount)}` : money(line.fee)}</td>
                    <td><RealizedBadge realized={line.realized} /></td>
                  </tr>
                ))}
            </tbody>
          </table>
        </div>
      </section>
    </>
  );
}

/** Tamas Market: sale price less the cost of the goods. */
export function MarketProfitTab() {
  const [days, setDays] = useState(30);
  const query = useProfit(days);
  const totals = query.data?.market.totals;
  return (
    <>
      <div className="fin-profit-head">
        <p className="fin-profit-note">سود تماس مارکت اختلاف قیمت فروش و بهای تمام شده است. قیمت فروش مبلغ سفارش پس از تخفیف‌ها و بدون کارمزد تماس پی است؛ بهای تمام شده همان قیمت خریدی است که هنگام ثبت سفارش روی هر ردیف ثبت شده. سفارش‌های لغوشده حساب نمی‌شوند.</p>
        <PeriodPicker days={days} onChange={setDays} />
      </div>
      {totals && totals.missingCostLines > 0 && (
        <div className="a-alert fin-profit-alert" role="status">
          {money(totals.missingCostLines)} ردیف سفارش بدون بهای تمام شده فروخته شده است؛ سود این ردیف‌ها بیشتر از واقع نشان داده می‌شود. قیمت خرید کالاها را در برگهٔ «قیمت خرید کالا» ثبت کنید.
        </div>
      )}
      {totals && (
        <div className="a-stats fin-stats fin-profit-stats">
          <Stat label="سود تماس مارکت" value={`${money(totals.profit)} تومان`} hint={`حاشیهٔ سود ${totals.marginPercent.toLocaleString('fa-IR')}٪`} />
          <Stat label="محقق‌شده" value={`${money(totals.realizedProfit)} تومان`} hint="سفارش پرداخت‌شده یا تحویل‌شده" />
          <Stat label="در انتظار تسویه" value={`${money(totals.expectedProfit)} تومان`} />
          <Stat label="فروش" value={`${money(totals.revenue)} تومان`} hint={`${money(totals.orders)} سفارش`} />
          <Stat label="بهای تمام شده" value={`${money(totals.cost)} تومان`} />
          <Stat label="جمع قیمت کاتالوگ" value={`${money(totals.listAmount)} تومان`} hint="پیش از تخفیف‌ها" />
        </div>
      )}

      <section className="a-card a-card--flush fin-profit-lines">
        <h3 className="a-card-title fin-profit-lines__title">سفارش‌ها</h3>
        <div className="a-table-wrap">
          <table className="a-table">
            <thead><tr><th>سفارش</th><th>تاریخ</th><th className="a-num">فروش</th><th className="a-num">بهای تمام شده</th><th className="a-num">سود</th><th>وضعیت</th></tr></thead>
            <tbody>
              {query.isLoading ? <TableState colSpan={6} kind="loading" />
                : query.isError ? <TableState colSpan={6} kind="error" error={query.error} onRetry={() => void query.refetch()} />
                : !query.data?.market.lines.length ? <TableState colSpan={6} kind="empty" noun="سفارش" />
                : query.data.market.lines.map((line) => (
                  <tr key={line.id}>
                    <td className="a-ltr">{line.orderCode}</td>
                    <td>{dateFa(line.createdAt)}</td>
                    <td className="a-num">{money(line.revenue)}</td>
                    <td className="a-num">
                      {money(line.cost)}
                      {line.missingCostLines > 0 && <small className="a-cell-sub fin-missing-cost">{money(line.missingCostLines)} ردیف بدون قیمت خرید</small>}
                    </td>
                    <td className={`a-num a-money${line.profit < 0 ? ' fin-negative' : ''}`}>{money(line.profit)}</td>
                    <td><RealizedBadge realized={line.realized} /></td>
                  </tr>
                ))}
            </tbody>
          </table>
        </div>
      </section>
    </>
  );
}
