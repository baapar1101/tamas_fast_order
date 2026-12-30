import { useEffect, useState, type CSSProperties } from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft, CalendarCheck, Check, FileText, Plus, ShieldCheck, Store, UserRound, Wallet, type LucideIcon } from 'lucide-react';
import { ThemeToggle } from '@web/components/ThemeToggle';
import { useInjectedStyles } from '@web/components/ui/useInjectedStyles';
import { formatMoney, formatNumber, type ChequePlanPublic } from '@tamas/shared';
import { PlanSlip } from '../components/PlanSlip';
import { millionFa, percentFa, useChequePlan } from '../lib/chequePlan';
import { INVOICE, PLAN_LIMITS, lastDueLabel, phonePreview, type PlanKey } from '../lib/planPreview';
import { shopLink, useSites } from '../lib/sites';
import landingCss from '../landing.css?inline';

// Every claim below matches how the system works today (see apps/api/src/services).
const CREDIT_LINK = '/login?next=%2Fcredit';

const PLAN_TABS: Array<{ key: PlanKey; label: string }> = [
  { key: 'cheque', label: 'چکی تا ۶ ماه' },
  { key: 'weekly', label: 'هفتگی بدون چک' },
  { key: 'phone', label: 'گوشی با چک دیجیتال' },
];

const STEPS = [
  { title: 'وارد شوید', text: 'با همان شمارهٔ موبایل و حساب تماس مارکت. حساب جدا لازم نیست.' },
  { title: 'پرونده را کامل کنید', text: 'اطلاعات کسب‌وکار، مدارک و گزارش اعتبارسنجی را بارگذاری کنید.' },
  { title: 'نتیجه را ببینید', text: 'واحد مالی پرونده را بررسی و سقف و روش‌های مجاز شما را مشخص می‌کند.' },
  { title: 'با اعتبار بخرید', text: 'کالا را در تماس مارکت انتخاب کنید و در تماس پی روش پرداخت را بزنید.' },
];

const DOCUMENTS = [
  'اطلاعات هویتی و تصویر کارت ملی',
  'اطلاعات کسب‌وکار و فروشگاه',
  'جواز کسب یا اجاره‌نامه',
  'گزارش اعتبارسنجی ICS24 به‌صورت PDF، با اعتبار دو ماه',
];
const CONDITIONS = [
  'حساب فعال در تماس مارکت',
  'تأیید پروندهٔ اعتباری در تماس پی',
  'چک صیادی برای خرید چکی',
  'برای خرید هفتگی، چک ضمانت در صورت درخواست واحد مالی',
];

const TOOLS: Array<{ icon: LucideIcon; title: string; text: string }> = [
  { icon: Wallet, title: 'کیف پول', text: 'از درگاه بانکی شارژ کنید و سفارش را یک‌لحظه‌ای بپردازید. مبلغ سفارش لغوشده خودکار برمی‌گردد.' },
  { icon: CalendarCheck, title: 'سررسیدها و رسیدها', text: 'تاریخ و مبلغ هر سررسید را ببینید، رسید بفرستید و نتیجهٔ بررسی را دنبال کنید.' },
  { icon: FileText, title: 'چک‌ها', text: 'چک هر سفارش را ثبت کنید و وضعیتش را تا وصول ببینید.' },
  { icon: ShieldCheck, title: 'مدارک محرمانه', text: 'مدارک شما خصوصی ذخیره می‌شود و فقط خودتان و کارشناسان مجاز آن را می‌بینند.' },
];

const FAQ: Array<{ q: string; a: string }> = [
  { q: 'تماس پی چیست؟', a: 'سامانهٔ پرداخت و اعتبار مشتریان تماس مارکت است: کیف پول، پروندهٔ اعتباری، چک‌ها، سررسیدها و پرداخت سفارش‌های فروشگاه در یک‌جا.' },
  { q: 'برای استفاده باید حساب جدیدی بسازم؟', a: 'خیر. حساب شما همان حساب تماس مارکت است. از فروشگاه با یک کلیک وارد می‌شوید، یا مستقیم با شمارهٔ موبایل و کد پیامکی.' },
  { q: 'هزینهٔ خرید چکی و هفتگی لوازم جانبی چقدر است؟', a: 'به کالا و مهلتی که انتخاب می‌کنید بستگی دارد. مبلغ نهایی، تعداد و تاریخ همهٔ سررسیدها پیش از ثبت سفارش نمایش داده می‌شود.' },
  { q: 'اعتبار هفتگی چطور تسویه می‌شود؟', a: 'خریدهای اعتباری هفتگی، پس از تأیید واحد مالی، هر پنجشنبه تسویه می‌شوند.' },
  { q: 'گزارش اعتبارسنجی تا کی معتبر است؟', a: 'هر گزارش ICS24 تا دو ماه پس از بارگذاری معتبر است. پس از آن برای درخواست یا تمدید اعتبار باید گزارش تازه بارگذاری کنید.' },
];

const ANCHORS = [
  { id: 'plans', label: 'طرح‌ها' },
  { id: 'credit', label: 'مراحل' },
  { id: 'documents', label: 'شرایط و مدارک' },
  { id: 'faq', label: 'سؤالات' },
];

/** Questions about the phone cheque plan, answered for its state today. */
function phonePlanFaq(plan: ChequePlanPublic): Array<{ q: string; a: string }> {
  return [
    { q: 'گوشی موبایل را چطور با چک بخرم؟', a: `${plan.enabled ? '' : 'این طرح به‌زودی فعال می‌شود. '}فقط گوشی سامسونگ و شیائومیِ مشمول طرح، با یک چک دیجیتال ${formatNumber(plan.defaultDays)} روزه که برای خوش‌حساب‌ها تا ${formatNumber(plan.maxDays)} روز افزایش می‌یابد. سقف چک هر مشتری حداکثر ${millionFa(plan.maxLimit)} است و جدا تعیین می‌شود.` },
    { q: 'اگر فاکتور گوشی از سقف چک من بیشتر باشد؟', a: 'تا سقف شما با چک و بقیه هم‌زمان با سفارش نقدی پرداخت می‌شود. تا وصول این چک، خرید چکی تازه در این طرح ممکن نیست.' },
  ];
}

const Soon = () => <span className="pl-soon">به‌زودی</span>;

function Header({ shop }: { shop: string }) {
  const [scrolled, setScrolled] = useState(false);
  useEffect(() => {
    // On narrow screens <body> scrolls instead of the window.
    const onScroll = () => setScrolled(Math.max(window.scrollY, document.body.scrollTop) > 24);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true, capture: true });
    return () => window.removeEventListener('scroll', onScroll, { capture: true });
  }, []);
  return (
    <header data-theme="dark" className={`tg-store pl-header${scrolled ? ' is-scrolled' : ''}`}>
      <div className="pl-wrap">
        <Link to="/" className="pl-logo" aria-label="تماس پی">
          <img src="/brand/T-mark-white.svg" alt="" /><img src="/brand/logotype-fa-white.svg" alt="" />
        </Link>
        <nav aria-label="بخش‌های صفحه">{ANCHORS.map((anchor) => <a key={anchor.id} href={`#${anchor.id}`}>{anchor.label}</a>)}</nav>
        <div className="pl-header__end">
          <ThemeToggle />
          <a href={shopLink(shop, '/')} className="pl-header__shop"><Store size={18} /> فروشگاه</a>
          <Link to="/login" className="pl-header__login"><UserRound size={18} /> ورود</Link>
        </div>
      </div>
    </header>
  );
}

function Slider({ id, label, output, min, max, step = 1, value, onChange, ends }: {
  id: string; label: string; output: string; min: number; max: number; step?: number; value: number; onChange: (value: number) => void; ends: [string, string];
}) {
  return (
    <div className="pl-slider">
      <div><label htmlFor={id}>{label}</label><output htmlFor={id}>{output}</output></div>
      <input id={id} type="range" min={min} max={max} step={step} value={value} aria-valuetext={output}
        style={{ '--fill': `${((value - min) / (max - min)) * 100}%` } as CSSProperties}
        onChange={(event) => onChange(Number(event.target.value))} />
      <div className="pl-slider__ends"><span>{ends[0]}</span><span>{ends[1]}</span></div>
    </div>
  );
}

function Hero({ plan, tab, onTab }: { plan: ChequePlanPublic; tab: PlanKey; onTab: (tab: PlanKey) => void }) {
  const [months, setMonths] = useState<number>(PLAN_LIMITS.months);
  const [weeks, setWeeks] = useState<number>(PLAN_LIMITS.weeks);
  const [invoice, setInvoice] = useState(250_000_000);
  const [days, setDays] = useState(plan.defaultDays);
  const phone = phonePreview(plan, invoice, days);
  const slip = tab === 'phone' ? { kind: tab, term: days, dueLabel: phone.dueLabel, amount: phone.cheque }
    : { kind: tab, term: tab === 'cheque' ? months : weeks, dueLabel: lastDueLabel(tab, tab === 'cheque' ? months : weeks) };

  return (
    <section data-theme="dark" className="tg-store pl-hero">
      <div className="pl-wrap pl-hero__grid">
        <div className="pl-hero__copy">
          <h1>امروز بخرید، سر{'\u00a0'}موعد بپردازید</h1>
          <p>اعتبار خرید عمده برای همکاران تماس مارکت؛ با چک، سررسید هفتگی یا کیف پول.</p>
          <div className="pl-actions">
            <Link to={CREDIT_LINK} className="pl-btn pl-btn--mint">درخواست اعتبار <ArrowLeft size={20} /></Link>
            <a href="#credit" className="pl-btn pl-btn--line">مراحل دریافت</a>
          </div>
        </div>

        <div className="pl-desk">
          <PlanSlip data={slip} />
          <div className="pl-panel">
            <div className="pl-tabs" role="group" aria-label="روش خرید">
              {PLAN_TABS.map((item) => (
                <button key={item.key} type="button" aria-pressed={tab === item.key} onClick={() => onTab(item.key)}>
                  {item.label}{item.key === 'phone' && !plan.enabled && <Soon />}
                </button>
              ))}
            </div>
            {tab === 'cheque' && (
              <>
                <Slider id="pl-months" label="مهلت" output={`${formatNumber(months)} ماه`} min={1} max={PLAN_LIMITS.months} value={months} onChange={setMonths} ends={['۱ ماه', '۶ ماه']} />
                <p className="pl-panel__note">برای لوازم جانبی. مهلت مجاز و هزینهٔ هر کالا پیش از ثبت سفارش نمایش داده می‌شود.</p>
              </>
            )}
            {tab === 'weekly' && (
              <>
                <Slider id="pl-weeks" label="مهلت" output={`${formatNumber(weeks)} هفته`} min={1} max={PLAN_LIMITS.weeks} value={weeks} onChange={setWeeks} ends={['۱ هفته', '۱۶ هفته']} />
                <p className="pl-panel__note">برای لوازم جانبی. مهلت مجاز و هزینهٔ هر کالا پیش از ثبت سفارش نمایش داده می‌شود.</p>
              </>
            )}
            {tab === 'phone' && (
              <>
                <Slider id="pl-invoice" label="مبلغ فاکتور" output={millionFa(invoice)} {...INVOICE} value={invoice} onChange={setInvoice} ends={['۵۰ میلیون', '۵۰۰ میلیون']} />
                <Slider id="pl-days" label="مهلت چک" output={`${formatNumber(days)} روز`} min={plan.defaultDays} max={plan.maxDays} value={days} onChange={setDays} ends={[`${formatNumber(plan.defaultDays)} روز`, `${formatNumber(plan.maxDays)} روز`]} />
                <dl className="pl-sum" aria-live="polite">
                  <div><dt>هزینهٔ خدمات</dt><dd>{formatMoney(phone.fee)}</dd></div>
                  {phone.cash > 0 && <div><dt>مازاد نقدی</dt><dd>{formatMoney(phone.cash)}</dd></div>}
                  <div className="is-total"><dt>پرداخت هنگام سفارش</dt><dd>{formatMoney(phone.now)}</dd></div>
                </dl>
                <p className="pl-panel__note">محاسبه با حداکثر سقف چک، {millionFa(plan.maxLimit)}. سقف شما جدا تعیین می‌شود.{plan.enabled ? '' : ' نرخ‌ها برنامهٔ فعلی است و پیش از شروع طرح قطعی می‌شود.'}</p>
              </>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}

/** The chosen plan in four figures. */
function Figures({ plan, tab }: { plan: ChequePlanPublic; tab: PlanKey }) {
  const figures: Record<PlanKey, Array<[string, string, string]>> = {
    cheque: [['۶', 'ماه', 'بیشترین مهلت'], ['۱', 'ماه', 'فاصلهٔ چک‌ها'], ['۴', 'قدم', 'از پرونده تا خرید'], ['۲', 'ماه', 'اعتبار گزارش ICS24']],
    weekly: [['۱۶', 'هفته', 'بیشترین مهلت'], ['۷', 'روز', 'فاصلهٔ سررسیدها'], ['۴', 'قدم', 'از پرونده تا خرید'], ['۲', 'ماه', 'اعتبار گزارش ICS24']],
    phone: [
      [formatNumber(plan.maxLimit / 1_000_000), 'میلیون تومان', 'بیشترین سقف چک'],
      [formatNumber(plan.maxDays), 'روز', 'بیشترین مهلت'],
      [percentFa(plan.dailyFeePercent), 'روزانه', 'هزینهٔ خدمات، روی مبلغ چک'],
      ['۲', 'برند', 'سامسونگ و شیائومی'],
    ],
  };
  return (
    <section className="pl-figures" aria-label={`${PLAN_TABS.find((item) => item.key === tab)!.label} در یک نگاه`}>
      <dl className="pl-wrap">
        {figures[tab].map(([value, unit, label]) => <div key={label}><dt>{label}</dt><dd><b>{value}</b> {unit}</dd></div>)}
      </dl>
    </section>
  );
}

/** All three plans in one table, so their rules are never mixed up. */
function Plans({ plan }: { plan: ChequePlanPublic }) {
  const head = PLAN_TABS.map((item) => item.label);
  const rows: Array<[string, string, string, string]> = [
    ['کالا', 'لوازم جانبی', 'لوازم جانبی', 'گوشی سامسونگ و شیائومیِ مشمول طرح'],
    ['مهلت', 'تا ۶ ماه', 'تا ۱۶ هفته', `${formatNumber(plan.defaultDays)} تا ${formatNumber(plan.maxDays)} روز`],
    ['تضمین پرداخت', 'چک صیادی', 'بدون چک برای هر سررسید', 'یک چک دیجیتال'],
    ['سقف', 'اعتبار عمومی شما', 'اعتبار عمومی شما', `سقف جدا، حداکثر ${millionFa(plan.maxLimit)}`],
    ['هزینه', 'پیش از ثبت سفارش اعلام می‌شود', 'پیش از ثبت سفارش اعلام می‌شود', `روزانه ${percentFa(plan.dailyFeePercent)} مبلغ چک، جدا از چک`],
    ['خرید بعدی', 'تا باقی‌ماندهٔ اعتبار', 'تا باقی‌ماندهٔ اعتبار', 'پس از وصول چک قبلی'],
  ];
  return (
    <section id="plans" className="pl-section pl-wrap">
      <h2>کدام روش به خرید شما می‌خورد؟</h2>
      <p className="pl-lead">لوازم جانبی و گوشی قاعدهٔ جدا دارند. هر سه روش پس از تأیید پروندهٔ اعتباری فعال می‌شوند.</p>
      <table className="pl-table">
        <thead><tr><td />{head.map((label, i) => <th key={label} scope="col">{label}{i === 2 && !plan.enabled && <Soon />}</th>)}</tr></thead>
        <tbody>
          {rows.map(([label, ...cells]) => (
            <tr key={label}><th scope="row">{label}</th>{cells.map((cell, i) => <td key={i} data-plan={i === 2 && !plan.enabled ? `${head[i]} (به‌زودی)` : head[i]}>{cell}</td>)}</tr>
          ))}
        </tbody>
      </table>
      <Link to="/terms" className="pl-more">متن کامل قوانین تماس پی <ArrowLeft size={18} /></Link>
    </section>
  );
}

function Steps() {
  return (
    <section id="credit" className="pl-band">
      <div className="pl-section pl-wrap">
        <h2>از پرونده تا خرید، چهار قدم</h2>
        <ol className="pl-steps">
          {STEPS.map((step, i) => <li key={step.title}><span>{formatNumber(i + 1)}</span><h3>{step.title}</h3><p>{step.text}</p></li>)}
        </ol>
      </div>
    </section>
  );
}

function Documents() {
  const list = (title: string, items: string[]) => (
    <div><h3>{title}</h3><ul>{items.map((item) => <li key={item}><Check size={20} aria-hidden="true" /> {item}</li>)}</ul></div>
  );
  return (
    <section id="documents" className="pl-section pl-wrap pl-docs">
      <div className="pl-docs__intro">
        <h2>پیش از شروع، این‌ها را آماده کنید</h2>
        <p className="pl-lead">این مدارک را هنگام تشکیل پرونده بارگذاری می‌کنید. ممکن است واحد مالی مدرک تکمیلی هم بخواهد.</p>
        <Link to={CREDIT_LINK} className="pl-btn pl-btn--teal">شروع تشکیل پرونده <ArrowLeft size={20} /></Link>
      </div>
      {list('مدارک', DOCUMENTS)}
      {list('شرایط', CONDITIONS)}
    </section>
  );
}

function Tools() {
  return (
    <section className="pl-section pl-wrap">
      <h2>همهٔ حساب‌وکتاب خرید در یک پیشخوان</h2>
      <ul className="pl-tools">
        {TOOLS.map((tool) => <li key={tool.title}><tool.icon size={28} strokeWidth={1.75} aria-hidden="true" /><h3>{tool.title}</h3><p>{tool.text}</p></li>)}
      </ul>
    </section>
  );
}

function Faq({ plan }: { plan: ChequePlanPublic }) {
  return (
    <section id="faq" className="pl-section pl-wrap pl-faq">
      <h2>سؤالات رایج</h2>
      <div>
        {[...FAQ.slice(0, 3), ...phonePlanFaq(plan), ...FAQ.slice(3)].map((item) => (
          <details key={item.q}><summary>{item.q}<Plus size={22} aria-hidden="true" /></summary><p>{item.a}</p></details>
        ))}
      </div>
    </section>
  );
}

function Closing({ shop }: { shop: string }) {
  return (
    <footer data-theme="dark" className="tg-store pl-closing">
      <div className="pl-wrap pl-closing__cta">
        <h2>پرونده‌تان را امروز شروع کنید</h2>
        <div className="pl-actions">
          <Link to={CREDIT_LINK} className="pl-btn pl-btn--mint">درخواست اعتبار <ArrowLeft size={20} /></Link>
          <a href={shopLink(shop, '/')} className="pl-btn pl-btn--line">رفتن به فروشگاه</a>
        </div>
      </div>
      <div className="pl-wrap pl-closing__foot">
        <img src="/brand/logo-reversed-for-navy.svg" alt="تماس پی" />
        <nav aria-label="پیوندهای پایین صفحه">
          <a href={shopLink(shop, '/')}>فروشگاه تماس مارکت</a>
          <Link to="/terms">قوانین و مقررات</Link>
          <Link to="/login">ورود به تماس پی</Link>
        </nav>
        <span>© {new Date().toLocaleDateString('fa-IR', { year: 'numeric' })} تماس مارکت</span>
      </div>
    </footer>
  );
}

/** tamaspay.com for visitors: pick a way to pay and see it written on the slip, then what it takes to get it. */
export function LandingPage() {
  const ready = useInjectedStyles('pay-landing', landingCss);
  const { shop } = useSites();
  const plan = useChequePlan();
  const [chosen, setChosen] = useState<PlanKey | null>(null);
  // A plan that is not open yet is there to try, but never the first thing offered.
  const tab = chosen ?? (plan.enabled ? 'phone' : 'cheque');
  if (!ready) return null;
  return (
    <div className="tg-root tg-store pay-lp">
      <Header shop={shop} />
      <main>
        <Hero plan={plan} tab={tab} onTab={setChosen} />
        <Figures plan={plan} tab={tab} />
        <Plans plan={plan} />
        <Steps />
        <Documents />
        <Tools />
        <Faq plan={plan} />
      </main>
      <Closing shop={shop} />
    </div>
  );
}
