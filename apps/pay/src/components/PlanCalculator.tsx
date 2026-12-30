import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft } from 'lucide-react';
import { formatMoney, formatNumber, type ChequePlanPublic } from '@tamas/shared';
import { millionFa, percentFa } from '../lib/chequePlan';
import { INVOICE, PLAN_LIMITS, PLAN_TABS, dayChoices, glideValue, lastDueLabel, phonePreview, type PlanKey } from '../lib/planPreview';
import { PageIcon } from './PageIcon';
import { PlanSlip } from './PlanSlip';
import { Slider, animate, calm } from './Slider';

export const Soon = () => <span className="pl-soon">به‌زودی</span>;

const SHOWN = { invoice: 250_000_000, extraDays: 5 } as const;

/**
 * Amount and days move, the fee follows. It moves once by itself so visitors
 * see it can, and stops for good at the first touch.
 */
export function PlanCalculator({ plan, tab, onTab }: { plan: ChequePlanPublic; tab: PlanKey; onTab: (tab: PlanKey) => void }) {
  const [playing, setPlaying] = useState(() => !calm());
  const [invoice, setInvoice] = useState<number>(playing ? INVOICE.min : SHOWN.invoice);
  const [chosenDays, setDays] = useState(plan.defaultDays);
  const [months, setMonths] = useState<number>(PLAN_LIMITS.months);
  const [weeks, setWeeks] = useState<number>(PLAN_LIMITS.weeks);
  const { defaultDays, maxDays } = plan;
  const days = Math.min(Math.max(chosenDays, defaultDays), maxDays);

  useEffect(() => {
    if (!playing || tab !== 'phone') return undefined;
    return animate(3200, (t) => {
      setInvoice(glideValue(INVOICE.min, SHOWN.invoice, Math.min(1, Math.max(0, t - 0.15) / 0.45), INVOICE.step));
      setDays(glideValue(defaultDays, Math.min(defaultDays + SHOWN.extraDays, maxDays), Math.max(0, t - 0.68) / 0.32, 1));
    }, () => setPlaying(false));
  }, [playing, tab, defaultDays, maxDays]);

  const phone = phonePreview(plan, invoice, days);
  const term = tab === 'cheque' ? months : weeks;
  const slip = tab === 'phone'
    ? { kind: tab, term: days, dueLabel: phone.dueLabel, amount: phone.cheque }
    : { kind: tab, term, dueLabel: lastDueLabel(tab, term) };

  return (
    <div className="pl-desk" id="calculator" onPointerDownCapture={() => setPlaying(false)} onKeyDownCapture={() => setPlaying(false)}>
      <PlanSlip data={slip} />
      <div className="pl-panel">
        <div className="pl-tabs" role="group" aria-label="روش خرید">
          {PLAN_TABS.map((item) => (
            <button key={item.key} type="button" aria-pressed={tab === item.key} onClick={() => onTab(item.key)}>
              <PageIcon name={`plan-${item.key}`} /><span>{item.short}</span>
              {item.key === 'phone' && !plan.enabled && <Soon />}
            </button>
          ))}
        </div>

        {tab === 'phone' ? (
          <>
            <div className="pl-fee">
              <span>کارمزد (هزینهٔ خدمات)</span>
              <strong>{formatMoney(phone.fee)}</strong>
              <small>روزانه {percentFa(plan.dailyFeePercent)} مبلغ چک، برای {formatNumber(days)} روز</small>
            </div>
            <Slider id="pl-invoice" label="مبلغ فاکتور" output={millionFa(invoice)} {...INVOICE} value={invoice} onChange={setInvoice}
              stops={[100, 200, 300, 400, 500].map((n) => ({ value: n * 1_000_000, label: formatNumber(n) }))} />
            <Slider id="pl-days" label="مهلت چک" output={`${formatNumber(days)} روز`} min={defaultDays} max={maxDays} value={days} onChange={setDays}
              stops={dayChoices(plan).map((n) => ({ value: n, label: `${formatNumber(n)} روز` }))} />
            <dl className="pl-sum" aria-live={playing ? 'off' : 'polite'}>
              <div><dt>با چک</dt><dd>{formatMoney(phone.cheque)}</dd></div>
              <div><dt>مازاد نقدی</dt><dd>{phone.cash > 0 ? formatMoney(phone.cash) : 'ندارد'}</dd></div>
              <div className="is-total"><dt>پرداخت هنگام سفارش</dt><dd>{formatMoney(phone.now)}</dd></div>
            </dl>
            <p className="pl-panel__note">برای گوشی سامسونگ و شیائومیِ مشمول طرح، با حداکثر سقف چک ({millionFa(plan.maxLimit)}). سقف شما جدا تعیین می‌شود.{plan.enabled ? '' : ' نرخ‌ها پیش از شروع طرح قطعی می‌شود.'}</p>
            <Link to="/phone-cheque" className="pl-panel__more">محاسبه با سقف خودتان و شرایط چک گوشی <ArrowLeft size={18} /></Link>
          </>
        ) : (
          <>
            <div className="pl-fee">
              <span>آخرین سررسید</span>
              <strong>{slip.dueLabel}</strong>
              <small>{formatNumber(term)} {tab === 'cheque' ? 'ماه پس از خرید امروز' : 'هفته پس از خرید امروز، بدون چک برای هر سررسید'}</small>
            </div>
            {tab === 'cheque'
              ? <Slider id="pl-months" label="مهلت" output={`${formatNumber(months)} ماه`} min={1} max={PLAN_LIMITS.months} value={months} onChange={setMonths}
                  stops={[1, 2, 3, 4, 5, 6].map((n) => ({ value: n, label: formatNumber(n) }))} />
              : <Slider id="pl-weeks" label="مهلت" output={`${formatNumber(weeks)} هفته`} min={1} max={PLAN_LIMITS.weeks} value={weeks} onChange={setWeeks}
                  stops={[4, 8, 12, 16].map((n) => ({ value: n, label: formatNumber(n) }))} />}
            <p className="pl-panel__note">برای لوازم جانبی. مهلت مجاز و هزینهٔ هر کالا فرق دارد و پیش از ثبت سفارش با مبلغ دقیق نمایش داده می‌شود.</p>
          </>
        )}
      </div>
    </div>
  );
}
