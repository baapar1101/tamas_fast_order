import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft, Check, CirclePlay, Plus, Smartphone, Store, UserRound } from 'lucide-react';
import { ThemeToggle } from '@web/components/ThemeToggle';
import { useInjectedStyles } from '@web/components/ui/useInjectedStyles';
import { formatNumber, type ChequePlanPublic } from '@tamas/shared';
import { useAuth } from '@web/store/auth';
import { PageIcon, type PageIconName } from '../components/PageIcon';
import { PlanCalculator, Soon } from '../components/PlanCalculator';
import { TutorialPlayer } from '../components/TutorialPlayer';
import { millionFa, percentFa, useChequePlan } from '../lib/chequePlan';
import { startShopSignIn } from '../lib/handoff';
import { PLAN_TABS, type PlanKey } from '../lib/planPreview';
import { shopLink, useSites } from '../lib/sites';
import landingCss from '../landing.css?inline';

// Every claim below matches how the system works today (see apps/api/src/services).
const CREDIT_LINK = '/login?next=%2Fcredit';

const STEPS: Array<{ icon: PageIconName; title: string; text: string }> = [
  { icon: 'step-login', title: 'وارد شوید', text: 'با همان شمارهٔ موبایل و حساب تماس مارکت. حساب جدا لازم نیست.' },
  { icon: 'step-file', title: 'پرونده را کامل کنید', text: 'اطلاعات کسب‌وکار، مدارک و گزارش اعتبارسنجی را بارگذاری کنید.' },
  { icon: 'step-review', title: 'نتیجه را ببینید', text: 'واحد مالی پرونده را بررسی و سقف و روش‌های مجاز شما را مشخص می‌کند.' },
  { icon: 'step-buy', title: 'با اعتبار بخرید', text: 'کالا را در تماس مارکت انتخاب کنید و در تماس پی روش پرداخت را بزنید.' },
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

const TOOLS: Array<{ icon: PageIconName; title: string; text: string }> = [
  { icon: 'tool-wallet', title: 'کیف پول', text: 'از درگاه بانکی شارژ کنید و سفارش را یک‌لحظه‌ای بپردازید. مبلغ سفارش لغوشده خودکار برمی‌گردد.' },
  { icon: 'tool-dues', title: 'سررسیدها و رسیدها', text: 'تاریخ و مبلغ هر سررسید را ببینید، رسید بفرستید و نتیجهٔ بررسی را دنبال کنید.' },
  { icon: 'tool-cheques', title: 'چک‌ها', text: 'چک هر سفارش را ثبت کنید و وضعیتش را تا وصول ببینید.' },
  { icon: 'tool-documents', title: 'مدارک محرمانه', text: 'مدارک شما خصوصی ذخیره می‌شود و فقط خودتان و کارشناسان مجاز آن را می‌بینند.' },
];

const FAQ: Array<{ q: string; a: string }> = [
  { q: 'تماس پی چیست؟', a: 'سامانهٔ پرداخت و اعتبار مشتریان تماس مارکت است: کیف پول، پروندهٔ اعتباری، چک‌ها، سررسیدها و پرداخت سفارش‌های فروشگاه در یک‌جا.' },
  { q: 'برای استفاده باید حساب جدیدی بسازم؟', a: 'خیر. حساب شما همان حساب تماس مارکت است. از فروشگاه با یک کلیک وارد می‌شوید، یا مستقیم با شمارهٔ موبایل و کد پیامکی.' },
  { q: 'هزینهٔ خرید چکی و هفتگی لوازم جانبی چقدر است؟', a: 'به کالا و مهلتی که انتخاب می‌کنید بستگی دارد. مبلغ نهایی، تعداد و تاریخ همهٔ سررسیدها پیش از ثبت سفارش نمایش داده می‌شود.' },
  { q: 'اعتبار هفتگی چطور تسویه می‌شود؟', a: 'خریدهای اعتباری هفتگی، پس از تأیید واحد مالی، هر پنجشنبه تسویه می‌شوند.' },
  { q: 'گزارش اعتبارسنجی تا کی معتبر است؟', a: 'هر گزارش ICS24 تا دو ماه پس از بارگذاری معتبر است. پس از آن برای درخواست یا تمدید اعتبار باید گزارش تازه بارگذاری کنید.' },
];

const ANCHORS = [
  { id: 'tutorial', label: 'آموزش' },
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

function Header({ shop }: { shop: string }) {
  const { user } = useAuth();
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
          <Link to={user ? '/dashboard' : '/login'} className="pl-header__login"><UserRound size={18} /> {user ? 'پیشخوان' : 'ورود'}</Link>
        </div>
      </div>
    </header>
  );
}

function Hero({ plan, tab, onTab }: { plan: ChequePlanPublic; tab: PlanKey; onTab: (tab: PlanKey) => void }) {
  return (
    <section data-theme="dark" className="tg-store pl-hero">
      <div className="pl-wrap pl-hero__grid">
        <div className="pl-hero__copy">
          <h1>امروز بخرید، سر{'\u00a0'}موعد بپردازید</h1>
          <p>مبلغ و مهلت را جابه‌جا کنید و همان لحظه کارمزدتان را ببینید.</p>
        </div>
        <PlanCalculator plan={plan} tab={tab} onTab={onTab} />
        <div className="pl-actions pl-hero__actions">
          <Link to={CREDIT_LINK} className="pl-btn pl-btn--mint">درخواست اعتبار <ArrowLeft size={20} /></Link>
          <a href="#tutorial" className="pl-btn pl-btn--line"><CirclePlay size={22} /> آموزش استفاده</a>
        </div>
      </div>
    </section>
  );
}

/** The two ways into an account, as on /login; a signed-in customer gets the dashboard instead. */
function Account({ shop }: { shop: string }) {
  const { user } = useAuth();
  const [leaving, setLeaving] = useState(false);
  return (
    <aside id="account" data-theme="dark" className="tg-store pl-account">
      <h2>{user ? 'وارد حسابتان هستید' : 'ورود به حساب'}</h2>
      <p>{user ? 'سررسیدها، چک‌ها، کیف پول و پروندهٔ اعتباری در پیشخوان شماست.' : 'حساب شما همان حساب تماس مارکت است؛ ثبت‌نام جدا لازم نیست.'}</p>
      {user ? <Link to="/dashboard" className="pl-btn pl-btn--mint">رفتن به پیشخوان <ArrowLeft size={20} /></Link> : (
        <>
          <Link to="/login?otp=1&next=%2Fdashboard" className="pl-btn pl-btn--mint"><Smartphone size={20} /> ورود با شمارهٔ موبایل</Link>
          <button type="button" className="pl-btn pl-btn--line" disabled={leaving} aria-busy={leaving || undefined}
            onClick={() => { setLeaving(true); void startShopSignIn(shop, '/dashboard'); }}>
            <Store size={20} /> {leaving ? 'در حال انتقال…' : 'ورود با حساب تماس مارکت'}
          </button>
        </>
      )}
    </aside>
  );
}

function Tutorial({ shop }: { shop: string }) {
  return (
    <section id="tutorial" className="pl-section pl-wrap">
      <h2>آموزش را ببینید و وارد شوید</h2>
      <div className="pl-learn"><TutorialPlayer /><Account shop={shop} /></div>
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
    ['کالا', 'گوشی سامسونگ و شیائومیِ مشمول طرح', 'لوازم جانبی', 'لوازم جانبی'],
    ['مهلت', `${formatNumber(plan.defaultDays)} تا ${formatNumber(plan.maxDays)} روز`, 'تا ۶ ماه', 'تا ۱۶ هفته'],
    ['تضمین پرداخت', 'یک چک دیجیتال', 'چک صیادی', 'بدون چک برای هر سررسید'],
    ['سقف', `سقف جدا، حداکثر ${millionFa(plan.maxLimit)}`, 'اعتبار عمومی شما', 'اعتبار عمومی شما'],
    ['کارمزد', `روزانه ${percentFa(plan.dailyFeePercent)} مبلغ چک، جدا از چک`, 'پیش از ثبت سفارش اعلام می‌شود', 'پیش از ثبت سفارش اعلام می‌شود'],
    ['خرید بعدی', 'پس از وصول چک قبلی', 'تا باقی‌ماندهٔ اعتبار', 'تا باقی‌ماندهٔ اعتبار'],
  ];
  return (
    <section id="plans" className="pl-section pl-wrap">
      <h2>کدام روش به خرید شما می‌خورد؟</h2>
      <p className="pl-lead">لوازم جانبی و گوشی قاعدهٔ جدا دارند. هر سه روش پس از تأیید پروندهٔ اعتباری فعال می‌شوند.</p>
      <table className="pl-table">
        <thead><tr><td />{head.map((label, i) => <th key={label} scope="col">{label}{i === 0 && !plan.enabled && <Soon />}</th>)}</tr></thead>
        <tbody>
          {rows.map(([label, ...cells]) => (
            <tr key={label}><th scope="row">{label}</th>{cells.map((cell, i) => <td key={i} data-plan={i === 0 && !plan.enabled ? `${head[i]} (به‌زودی)` : head[i]}>{cell}</td>)}</tr>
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
          {STEPS.map((step, i) => <li key={step.title}><span>{formatNumber(i + 1)}</span><h3><PageIcon name={step.icon} /> {step.title}</h3><p>{step.text}</p></li>)}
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
        {TOOLS.map((tool) => <li key={tool.title}><PageIcon name={tool.icon} /><h3>{tool.title}</h3><p>{tool.text}</p></li>)}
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

/** tamaspay.com for visitors, and /guide for everyone: work out the fee, watch how it is used, sign in. */
export function LandingPage() {
  const ready = useInjectedStyles('pay-landing', landingCss);
  const { shop } = useSites();
  const plan = useChequePlan();
  // First, the one plan whose fee is the same for everyone, so there is a fee to see move.
  const [tab, setTab] = useState<PlanKey>('phone');
  useEffect(() => {
    // The sections exist only once the styles are in, after the browser looked for the link's target.
    if (ready && window.location.hash) document.getElementById(window.location.hash.slice(1))?.scrollIntoView();
  }, [ready]);
  if (!ready) return null;
  return (
    <div className="tg-root tg-store pay-lp">
      <Header shop={shop} />
      <main>
        <Hero plan={plan} tab={tab} onTab={setTab} />
        <Figures plan={plan} tab={tab} />
        <Tutorial shop={shop} />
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
