import type { OrderDTO } from '@tamas/shared';
import { formatNumber } from '@tamas/shared';
import { Price } from '../../components/Price';
import { settlementSummary } from '../../lib/settlement';

const dueDate = (value: string | null) => {
  if (!value) return '—';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '—' : date.toLocaleDateString('fa-IR');
};

/** The upfront payment and each cheque or due amount of a credit invoice. */
export function OrderSettlementCard({ order }: { order: OrderDTO }) {
  const summary = settlementSummary(order.paymentPlan, order.total);
  if (!summary) return null;
  const hasDates = summary.rows.some((row) => row.dueDate);
  return (
    <div className="a-card">
      <div className="a-card-head">
        <div>
          <h3 className="a-card-title">برنامهٔ تسویه</h3>
          <p className="a-card-sub">{summary.planLabel}</p>
        </div>
      </div>
      <div className="order-settlement-stats">
        <div><span>مبلغ کل</span><strong><Price amount={summary.total} /></strong></div>
        <div className="order-settlement-upfront">
          <span>پیش‌پرداخت{summary.upfrontPercent != null ? ` (${formatNumber(summary.upfrontPercent)}٪)` : ''}</span>
          <strong>{summary.upfrontAmount > 0 ? <Price amount={summary.upfrontAmount} /> : 'بدون پیش‌پرداخت'}</strong>
        </div>
        <div><span>تعداد سررسید</span><strong>{formatNumber(summary.rows.length)}</strong></div>
      </div>
      {summary.rows.length > 0 && (
        <table className="order-settlement-table" data-excel-export="off">
          <thead>
            <tr><th>سررسید</th>{hasDates && <th>تاریخ</th>}<th>مبلغ</th></tr>
          </thead>
          <tbody>
            {summary.rows.map((row, index) => (
              <tr key={`${row.label}-${index}`}>
                <td>{row.label}</td>
                {hasDates && <td>{dueDate(row.dueDate)}</td>}
                <td>{row.amount == null ? 'اختیاری' : <Price amount={row.amount} />}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
