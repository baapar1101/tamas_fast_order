import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { ArrowLeft, Check, Plus, X } from 'lucide-react';
import { chequePlanFee, formatMoney, formatNumber, type ChequePlanDashboardDTO, type ChequePlanPublic, type CreditDashboardDTO } from '@tamas/shared';
import { api } from '@web/lib/api';
import { useAuth } from '@web/store/auth';
import { LandingClosing, LandingHeader, useLandingStyles } from '../components/LandingFrame';
import { PlanSlip } from '../components/PlanSlip';
import { Slider } from '../components/Slider';
import { millionFa, percentFa, useChequePlan } from '../lib/chequePlan';
import { INVOICE, LIMIT_MIN, dayChoices, phonePreview } from '../lib/planPreview';
import { shopLink, useSites } from '../lib/sites';

// Every rule here is one the plan already follows (packages/shared/src/tamas-pay-cheque-plan.ts, /terms#phone-cheque).
const PATH = '/phone-cheque';
const CREDIT_LINK = '/login?next=%2Fcredit';
const PHONES = '/shop?cat=Mobile%20phones&brand=Samsung%2CXiaomi';

const ANCHORS = [
  { id: 'calculator', label: 'محاسبه' },
  { id: 'rates', label: 'جدول کارمزد' },
  { id: 'steps', label: 'مراحل' },
  { id: 'rules', label: 'شرایط' },
  { id: 'faq', label: 'سؤالات' },
];

const STEPS = [
  { title: 'گوشی را انتخاب کنید', text: 'گوشی مشمول طرح را در تماس مارکت سفارش دهید و در پرداخت، چک دیجیتال را بزنید.' },
  { title: 'سهم امروز را بپردازید', text: 'کارمزد و مازاد نقدی را بپردازید. از این لحظه کالا برای شما نگه داشته می‌شود.' },
  { title: 'چک را ثبت کنید', text: 'چک را با مبلغ و سررسید سفارش صادر و شناسهٔ ۱۶ رقمی صیاد آن را وارد کنید.' },
  { title: 'قرارداد را امضا کنید', text: 'با تأیید چک و امضای قرارداد همان فاکتور، سفارش نهایی می‌شود.' },
  { title: 'چک را پاس کنید', text: 'حساب را تا روز سررسید شارژ کنید. با وصول چک، سقف شما دوباره آزاد می‌شود.' },
];

const COVERED = [
  'گوشی سامسونگ و شیائومیِ مشمول طرح',
  'مشتریِ دارای پروندهٔ اعتباری تأییدشده',
  'یک چک دیجیتال برای کل سفارش',
  'سقف جدا؛ اعتبار لوازم جانبی شما کم نمی‌شود',
];
const NOT_COVERED = [
  'گوشی برندهای دیگر؛ با فعال شدن طرح فقط نقدی است',
  'لوازم جانبی؛ طرح چکی و هفتگی خودش را دارد',
  'خرید چکی دوم، پیش از وصول چک اول',
  'نوشتن کارمزد در مبلغ چک؛ کارمزد جدا پرداخت می‌شود',
];

function faq(plan: ChequePlanPublic): Array<{ q: string; a: string }> {
  return [
    { q: `مهلت من ${formatNumber(plan.defaultDays)} روز است یا ${formatNumber(plan.maxDays)} روز؟`, a: `شروع با ${formatNumber(plan.defaultDays)} روز است و برای مشتریان خوش‌حساب تا ${formatNumber(plan.maxDays)} روز افزایش می‌یابد. مهلت هر مشتری را تماس پی تعیین می‌کند.` },
    { q: 'اگر فاکتور از سقف چک من بیشتر باشد؟', a: 'تا سقف شما با چک و بقیه هم‌زمان با سفارش نقدی پرداخت می‌شود. بخش نقدی کارمزد ندارد.' },
    { q: 'اگر چک زودتر به بانک واگذار شود، کارمزد کم می‌شود؟', a: 'خیر. کارمزد برای کل مهلت چک حساب می‌شود و واگذاری زودتر چک به بانک آن را کم یا زیاد نمی‌کند.' },
    { q: 'می‌توانم هم‌زمان دو سفارش با چک دیجیتال داشته باشم؟', a: 'خیر. هر مشتری در این طرح یک چک باز دارد. پس از وصول آن می‌توانید سفارش بعدی را ثبت کنید.' },
    { q: 'اگر چک برگشت بخورد چه می‌شود؟', a: 'تا تسویهٔ آن، خرید تازه با چک دیجیتال ممکن نیست. نرخ دیرکرد و هزینه‌های پیگیری هنوز نهایی نشده است و پس از نهایی شدن در صفحهٔ قوانین و متن قرارداد اعلام می‌شود.' },
  ];
}

/** This page's own title, description and address for search engines; the site's are put back on leaving. */
function usePageHead(title: string, description: string) {
  useEffect(() => {
    const meta = document.querySelector<HTMLMetaElement>('meta[name="description"]');
    const canonical = document.querySelector<HTMLLinkElement>('link[rel="canonical"]');
    const before = { title: document.title, description: meta?.content, href: canonical?.href };
    document.title = title;
    if (meta) meta.content = description;
    if (canonical) canonical.href = new URL(PATH, canonical.href).href;
    return () => {
      document.title = before.title;
      if (meta) meta.content = before.description ?? '';
      if (canonical) canonical.href = before.href ?? '';
    };
  }, [title, description]);
}

/** Invoice, limit and term on one side; on the other what is paid today, the days between, and the cheque. */
function Calculator({ plan, mine }: { plan: ChequePlanPublic; mine?: ChequePlanDashboardDTO }) {
  const [invoice, setInvoice] = useState(350_000_000);
  const [chosenLimit, setLimit] = useState<number | null>(null);
  const [chosenDays, setDays] = useState<number | null>(null);
  // A customer who has a limit starts from their own figures.
  const own = mine && mine.limit > 0 ? mine : undefined;
  const limit = Math.min(chosenLimit ?? own?.limit ?? plan.maxLimit, plan.maxLimit);
  const minDays = Math.min(plan.defaultDays, own?.days ?? plan.defaultDays);
  const days = Math.min(Math.max(chosenDays ?? own?.days ?? plan.defaultDays, minDays), plan.maxDays);
  const result = phonePreview(plan, invoice, days, undefined, limit);
  const millions = (values: number[]) => values.map((n) => ({ value: n * 1_000_000, label: formatNumber(n) }));

  return (
    <div className="ph-desk" id="calculator">
      <div className="pl-panel">
        <div className="pl-fee">
          <span>کارمزد (هزینهٔ خدمات)</span>
          <strong>{formatMoney(result.fee)}</strong>
          <small>روزانه {percentFa(plan.dailyFeePercent)} مبلغ چک، برای {formatNumber(days)} روز</small>
        </div>
        <Slider id="ph-invoice" label="مبلغ فاکتور" output={millionFa(invoice)} {...INVOICE} value={invoice} onChange={setInvoice}
          stops={millions([100, 200, 300, 400, 500])} />
        <Slider id="ph-limit" label={own ? 'سقف چک شما' : 'سقف چک'} output={millionFa(limit)} min={LIMIT_MIN} max={plan.maxLimit} step={INVOICE.step} value={limit} onChange={setLimit}
          stops={millions([50, 100, 200, 300].filter((n) => n * 1_000_000 <= plan.maxLimit))} />
        <Slider id="ph-days" label="مهلت چک" output={`${formatNumber(days)} روز`} min={minDays} max={plan.maxDays} value={days} onChange={setDays}
          stops={dayChoices(plan).map((n) => ({ value: n, label: `${formatNumber(n)} روز` }))} />
        <p className="pl-panel__note">سقف و مهلت هر مشتری را تماس پی تعیین می‌کند.{plan.enabled ? '' : ' نرخ‌ها پیش از شروع طرح قطعی می‌شود.'}</p>
      </div>

      <div className="ph-papers">
        <section className="ph-now" aria-labelledby="ph-now-title">
          <h2 id="ph-now-title">امروز می‌پردازید</h2>
          <dl>
            <div><dt>کارمزد</dt><dd>{formatMoney(result.fee)}</dd></div>
            <div><dt>مازاد بر سقف، نقدی</dt><dd>{result.cash > 0 ? formatMoney(result.cash) : 'ندارد'}</dd></div>
            <div className="is-total"><dt>جمع</dt><dd>{formatMoney(result.now)}</dd></div>
          </dl>
        </section>
        <div className="ph-days" aria-hidden="true">
          <b>{formatNumber(days)} روز بعد</b>
          <span>{Array.from({ length: plan.maxDays }, (_, i) => <i key={i} className={i < days ? 'is-on' : ''} />)}</span>
        </div>
        <PlanSlip data={{ kind: 'phone', term: days, dueLabel: result.dueLabel, amount: result.cheque }} />
        <p className="ph-sr" aria-live="polite">{`چک دیجیتال ${formatMoney(result.cheque)}، سررسید ${result.dueLabel}. پرداخت امروز ${formatMoney(result.now)}.`}</p>
      </div>
    </div>
  );
}

/** Where this visitor stands in the plan, and the one next thing to do. */
function Mine({ plan, mine, failed }: { plan: ChequePlanPublic; mine?: ChequePlanDashboardDTO; failed: boolean }) {
  const { user } = useAuth();
  const open = mine?.orders.find((order) => !order.released);
  let title = 'سقف چک خودتان را ببینید';
  let text = 'وارد حساب شوید تا سقف، مهلت و وضعیت شما در این طرح نمایش داده شود.';
  let action = { to: `/login?next=${encodeURIComponent(PATH)}`, label: 'ورود به حساب' };
  if (user) {
    action = { to: '/dashboard', label: 'رفتن به پیشخوان' };
    if (failed) {
      title = 'وضعیت شما دریافت نشد';
      text = 'صفحه را دوباره باز کنید یا وضعیت طرح را در پیشخوان ببینید.';
    } else if (!mine) {
      title = 'در حال دریافت وضعیت شما…';
      text = 'سقف و مهلت چک شما همین‌جا نمایش داده می‌شود.';
    } else if (open) {
      title = `یک چک باز دارید: ${formatMoney(open.principal)}`;
      text = `سفارش ${open.orderCode}، سررسید ${open.dueLabel}. ${mine.refusal ?? ''}`;
    } else if (mine.limit > 0) {
      title = `سقف چک شما ${formatMoney(mine.limit)}، مهلت ${formatNumber(mine.days)} روز`;
      text = mine.refusal ?? (plan.enabled ? 'آمادهٔ خرید هستید.' : 'با فعال شدن طرح می‌توانید با همین سقف خرید کنید.');
    } else {
      title = 'سقف چک شما هنوز تعیین نشده است';
      text = mine.refusal ?? 'برای تعیین سقف با تماس مارکت هماهنگ کنید.';
      action = { to: '/credit', label: 'پروندهٔ اعتباری' };
    }
  }
  return (
    <section className="ph-mine" aria-label="وضعیت شما در طرح">
      <div className="pl-wrap">
        <div><h2>{title}</h2><p>{text}</p></div>
        <Link to={action.to} className="pl-btn">{action.label} <ArrowLeft size={20} /></Link>
      </div>
    </section>
  );
}

function Rates({ plan }: { plan: ChequePlanPublic }) {
  const days = dayChoices(plan);
  const amounts = [50, 100, 150, 200, 250, 300].map((n) => n * 1_000_000).filter((amount) => amount <= plan.maxLimit);
  return (
    <section id="rates" className="pl-section pl-wrap">
      <h2>کارمزد هر چک، پیش از خرید معلوم است</h2>
      <p className="pl-lead">کارمزد فقط روی مبلغ چک حساب می‌شود: روزی {percentFa(plan.dailyFeePercent)}، برای کل مهلت.{plan.enabled ? '' : ' نرخ قطعی پیش از شروع طرح اعلام می‌شود.'}</p>
      <table className="ph-rates">
        <thead><tr><th scope="col">مبلغ چک</th>{days.map((n) => <th key={n} scope="col">{formatNumber(n)} روز</th>)}</tr></thead>
        <tbody>
          {amounts.map((amount) => (
            <tr key={amount}>
              <th scope="row">{formatNumber(amount / 1_000_000)} میلیون</th>
              {days.map((n) => <td key={n}>{formatNumber(chequePlanFee(amount, plan.dailyFeePercent, n))}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
      <p className="ph-example">همهٔ مبلغ‌ها به تومان است.</p>
    </section>
  );
}

function Steps() {
  return (
    <section id="steps" className="pl-band">
      <div className="pl-section pl-wrap">
        <h2>از سفارش تا وصول چک</h2>
        <ol className="pl-steps pl-steps--5">
          {STEPS.map((step, i) => <li key={step.title}><span>{formatNumber(i + 1)}</span><h3>{step.title}</h3><p>{step.text}</p></li>)}
        </ol>
      </div>
    </section>
  );
}

function Rules({ plan }: { plan: ChequePlanPublic }) {
  return (
    <section id="rules" className="pl-section pl-wrap pl-docs ph-rules">
      <div className="pl-docs__intro">
        <h2>چه خریدی مشمول این طرح است؟</h2>
        <p className="pl-lead">{plan.enabled ? 'متن کامل شرایط و قرارداد در صفحهٔ قوانین است.' : 'بعضی شرایط، مثل دیرکرد و مرجوعی، هنوز نهایی نشده است. فهرست آن‌ها در صفحهٔ قوانین است.'}</p>
        <Link to={plan.enabled ? '/terms#phone-cheque' : '/terms#undecided'} className="pl-more">{plan.enabled ? 'قوانین چک گوشی' : 'موارد نهایی‌نشده'} <ArrowLeft size={18} /></Link>
      </div>
      <div><h3>مشمول طرح</h3><ul>{COVERED.map((item) => <li key={item}><Check size={20} aria-hidden="true" /> {item}</li>)}</ul></div>
      <div className="is-out"><h3>خارج از طرح</h3><ul>{NOT_COVERED.map((item) => <li key={item}><X size={20} aria-hidden="true" /> {item}</li>)}</ul></div>
    </section>
  );
}

/** tamaspay.com/phone-cheque: the phone cheque plan on its own, for visitors and signed-in customers. */
export function PhoneChequePage() {
  const ready = useLandingStyles();
  const { shop } = useSites();
  const { user } = useAuth();
  const plan = useChequePlan();
  const dashboard = useQuery({
    queryKey: ['credit-dashboard', user?.id ?? null],
    queryFn: () => api.get<CreditDashboardDTO>('/credit/dashboard'),
    enabled: Boolean(user),
  });
  const mine = user ? dashboard.data?.chequePlan : undefined;
  usePageHead('خرید گوشی با چک دیجیتال | تماس پی', `خرید گوشی سامسونگ و شیائومی با یک چک دیجیتال ${formatNumber(plan.defaultDays)} تا ${formatNumber(plan.maxDays)} روزه: محاسبهٔ کارمزد، سقف چک، مراحل و شرایط.`);
  if (!ready) return null;
  return (
    <div className="tg-root tg-store pay-lp">
      <LandingHeader shop={shop} anchors={ANCHORS} />
      <main>
        <section data-theme="dark" className="tg-store ph-hero">
          <div className="pl-wrap">
            <div className="ph-hero__copy">
              {!plan.enabled && <span className="ph-state">این طرح به‌زودی فعال می‌شود</span>}
              <h1>گوشی را با یک چک دیجیتال بخرید</h1>
              <p>سامسونگ و شیائومی، با مهلت {formatNumber(plan.defaultDays)} تا {formatNumber(plan.maxDays)} روز. مبلغ‌ها را جابه‌جا کنید تا سهم امروز و مبلغ چک را ببینید.</p>
            </div>
            <Calculator plan={plan} mine={mine} />
          </div>
        </section>
        <Mine plan={plan} mine={mine} failed={dashboard.isError || (dashboard.isSuccess && !mine)} />
        <Rates plan={plan} />
        <Steps />
        <Rules plan={plan} />
        <section id="faq" className="pl-section pl-wrap pl-faq">
          <h2>سؤالات چک گوشی</h2>
          <div>
            {faq(plan).map((item) => (
              <details key={item.q}><summary>{item.q}<Plus size={22} aria-hidden="true" /></summary><p>{item.a}</p></details>
            ))}
          </div>
        </section>
      </main>
      <LandingClosing shop={shop} title={plan.enabled ? 'گوشی بعدی را با چک بخرید' : 'تا شروع طرح، پرونده‌تان را آماده کنید'}>
        {plan.enabled && <a href={shopLink(shop, PHONES)} className="pl-btn pl-btn--mint">دیدن گوشی‌ها <ArrowLeft size={20} /></a>}
        <Link to={CREDIT_LINK} className={`pl-btn pl-btn--${plan.enabled ? 'line' : 'mint'}`}>درخواست اعتبار {!plan.enabled && <ArrowLeft size={20} />}</Link>
        <Link to="/guide" className="pl-btn pl-btn--line">روش‌های دیگر خرید</Link>
      </LandingClosing>
    </div>
  );
}
