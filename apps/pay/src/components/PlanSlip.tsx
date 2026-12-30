import { formatMoney, formatNumber } from '@tamas/shared';
import type { PlanKey } from '../lib/planPreview';

export interface SlipData {
  kind: PlanKey;
  /** Months, weeks or days, by kind. */
  term: number;
  dueLabel: string;
  amount?: number;
}

/** Fine security-print waves behind the slip, as on a bank's paper. */
function Guilloche() {
  return (
    <svg className="slip__print" viewBox="0 0 600 260" preserveAspectRatio="none" aria-hidden="true">
      {Array.from({ length: 13 }, (_, i) => (
        <path key={i} d={`M0 ${20 + i * 18} C 100 ${-30 + i * 22}, 200 ${70 + i * 14}, 300 ${20 + i * 18} S 500 ${-30 + i * 22}, 600 ${20 + i * 18}`} />
      ))}
    </svg>
  );
}

/**
 * The paper the visitor's choices are written on: a cheque for the cheque
 * plans, a tear-off strip of weeks for the plan that needs none.
 */
export function PlanSlip({ data }: { data: SlipData }) {
  const { kind, term, dueLabel, amount } = data;
  const title = kind === 'weekly' ? 'برگهٔ سررسید هفتگی' : kind === 'phone' ? 'چک دیجیتال' : 'چک صیادی';
  return (
    <div className={`slip slip--${kind}`} aria-hidden="true">
      <Guilloche />
      <div className="slip__top">
        <span className="slip__brand"><img src="/brand/T-mark.svg" alt="" /> {title}</span>
        <span className="slip__sample">نمونه</span>
      </div>

      {kind === 'weekly' ? (
        <>
          <div className="slip__figure">{formatNumber(term)} <small>هفته، بدون چک</small></div>
          <div className="slip__weeks">
            {Array.from({ length: 16 }, (_, i) => <i key={i} className={i < term ? 'is-on' : ''}>{formatNumber(i + 1)}</i>)}
          </div>
        </>
      ) : (
        <>
          <div className="slip__line"><span>مبلغ</span><b>{amount ? formatMoney(amount) : 'برابر سررسید هر سفارش'}</b></div>
          <div className="slip__line"><span>مهلت</span><b>{formatNumber(term)} {kind === 'phone' ? 'روز' : 'ماه'}</b></div>
          <div className="slip__foot">
            <span className="slip__id">شناسهٔ صیاد <em>•••• •••• ••••</em></span>
            <svg viewBox="0 0 120 44" className="slip__sign"><path d="M4 30c14-26 24-28 22-10s-8 20 4 6 18-18 18-4 8 8 16-4 12-10 14 0 14 4 38-8M20 40c30-6 60-8 92-6" /></svg>
          </div>
        </>
      )}
      <div className="slip__due"><span>{kind === 'phone' ? 'سررسید' : 'آخرین سررسید'}</span><b>{dueLabel}</b></div>
    </div>
  );
}
