import { useEffect, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowLeft,
  CalendarClock,
  ChartLine,
  ChevronDown,
  CircleCheck,
  CreditCard,
  FileText,
  Landmark,
  LockKeyhole,
  Receipt,
  ShieldCheck,
  ShoppingBag,
  Smartphone,
  Store,
  UserRound,
  Wallet,
  type LucideIcon,
} from 'lucide-react';
import { ThemeToggle } from '@web/components/ThemeToggle';
import { cn } from '@web/components/ui/cn';
import { useInjectedStyles } from '@web/components/ui/useInjectedStyles';
// The shop home page's own motion and pointer effects, so both landings feel the same.
import { FlipWords, GlowCard, Marquee, Reveal, SpotCard, TiltFrame } from '@web/storefront/landing/effects';
import { chequePlanFee, formatMoney, formatNumber, type ChequePlanPublic } from '@tamas/shared';
import { millionFa, percentFa, useChequePlan } from '../lib/chequePlan';
import { shopLink, useSites } from '../lib/sites';
import landingCss from '../landing.css?inline';

// Every claim below matches how the system works today (see apps/api/src/services).
const SERVICES: Array<{ icon: LucideIcon; title: string; text: string; phonePlan?: boolean }> = [
  { icon: Wallet, title: 'کیف پول', text: 'موجودی را از درگاه بانکی شارژ کنید و سفارش‌ها را در یک لحظه بپردازید. اگر سفارشی لغو شود، مبلغش خودکار به کیف پول برمی‌گردد.' },
  { icon: FileText, title: 'خرید چکی تا ۶ ماه', text: 'لوازم جانبی را با چک صیادی تا شش ماهه بخرید. تاریخ و مبلغ هر چک پیش از ثبت سفارش مشخص است.' },
  { icon: CalendarClock, title: 'سررسید هفتگی بدون چک', text: 'مبلغ خرید لوازم جانبی را بدون چک، در سررسیدهای هفتگی تا ۱۶ هفته بپردازید. سقف و باقی‌ماندهٔ اعتبار همیشه جلوی چشمتان است.' },
  { icon: Smartphone, title: 'چک دیجیتال گوشی', text: 'گوشی سامسونگ و شیائومی را با یک چک دیجیتال ۱۰ تا ۲۰ روزه بخرید. مبلغ چک فقط اصل کالاست و هزینهٔ خدمات جدا و شفاف پرداخت می‌شود.', phonePlan: true },
  { icon: Receipt, title: 'اقساط و رسیدها', text: 'سررسید اقساط را ببینید، رسید پرداخت را بارگذاری کنید و وضعیت بررسی هر قسط را دنبال کنید.' },
  { icon: ChartLine, title: 'گزارش اعتبارسنجی', text: 'گزارش رسمی ICS24 را بارگذاری کنید. اطلاعاتش خودکار خوانده می‌شود و تا دو ماه برای پرونده‌تان معتبر است.' },
];

/** The headline credit offers, shown as a banner in the hero. */
const OFFERS: Array<{ icon: LucideIcon; title: string; text: string; phonePlan?: boolean }> = [
  { icon: FileText, title: 'خرید چکی تا ۶ ماه', text: 'لوازم جانبی، با چک صیادی' },
  { icon: CalendarClock, title: 'سررسید هفتگی تا ۱۶ هفته', text: 'لوازم جانبی، بدون چک' },
  { icon: Smartphone, title: 'چک دیجیتال گوشی', text: 'سامسونگ و شیائومی، ۱۰ تا ۲۰ روزه', phonePlan: true },
];

const PAYMENT_METHODS = ['کیف پول تماس پی', 'درگاه بانکی', 'خرید چکی تا ۶ ماه', 'سررسید هفتگی بدون چک تا ۱۶ هفته', 'اعتبار هفتگی', 'پرداخت اقساط', 'شارژ آنلاین کیف پول'];

const CHECKOUT_FLOW = [
  { title: 'سبد خرید در فروشگاه', text: 'کالاها را در تماس مارکت انتخاب کنید.' },
  { title: 'انتخاب روش پرداخت در تماس پی', text: 'کیف پول، درگاه بانکی، چکی یا اعتباری.' },
  { title: 'ثبت سفارش و بازگشت', text: 'پیگیری سفارش در حساب تماس مارکت.' },
];

const CREDIT_STEPS = [
  { title: 'ورود با حساب تماس مارکت', text: 'حساب جدا لازم نیست؛ با همان شمارهٔ موبایل و حساب فروشگاه وارد می‌شوید.' },
  { title: 'تشکیل پروندهٔ اعتباری', text: 'اطلاعات کسب‌وکار، مدارک و گزارش اعتبارسنجی ICS24 را بارگذاری کنید.' },
  { title: 'بررسی واحد مالی', text: 'کارشناسان تماس مارکت پرونده را بررسی می‌کنند و وضعیت آن را همین‌جا می‌بینید.' },
  { title: 'خرید با اعتبار', text: 'پس از تأیید، سقف و روش‌های مجاز شما مشخص و هنگام خرید فعال می‌شود.' },
];

const SECURITY: Array<{ icon: LucideIcon; title: string; text: string }> = [
  { icon: ShieldCheck, title: 'ورود یکپارچه و یک‌بارمصرف', text: 'ورود از فروشگاه با یک کد کوتاه‌مدت انجام می‌شود که فقط در همان مرورگر و فقط یک بار قابل استفاده است.' },
  { icon: LockKeyhole, title: 'مدارک محرمانه', text: 'مدارک و گزارش‌های اعتباری خصوصی ذخیره می‌شوند و فقط شما و کارشناسان مجاز به آن‌ها دسترسی دارید.' },
  { icon: Landmark, title: 'پرداخت از درگاه بانکی', text: 'شارژ کیف پول و پرداخت آنلاین سفارش‌ها از درگاه پرداخت بانکی انجام می‌شود.' },
];

const FAQ: Array<{ q: string; a: string }> = [
  { q: 'تماس پی چیست؟', a: 'سامانهٔ پرداخت و اعتبار مشتریان تماس مارکت است: کیف پول، پروندهٔ اعتباری، چک‌ها، اقساط و پرداخت سفارش‌های فروشگاه در یک‌جا.' },
  { q: 'برای استفاده باید حساب جدیدی بسازم؟', a: 'خیر. حساب شما همان حساب تماس مارکت است. از فروشگاه با یک کلیک وارد تماس پی می‌شوید، یا مستقیم با شمارهٔ موبایل و کد پیامکی وارد شوید.' },
  { q: 'برای خرید چکی یا اعتباری چه مدارکی لازم است؟', a: 'اطلاعات هویتی و کسب‌وکار، تصویر کارت ملی و جواز کسب یا اجاره‌نامه، و گزارش اعتبارسنجی ICS24 به‌صورت فایل PDF. واحد مالی ممکن است مدارک تکمیلی هم بخواهد.' },
  { q: 'گزارش اعتبارسنجی تا کی معتبر است؟', a: 'هر گزارش ICS24 تا دو ماه پس از بارگذاری معتبر است. پس از آن برای درخواست یا تمدید اعتبار باید گزارش تازه بارگذاری کنید.' },
  { q: 'خرید چکی و سررسید هفتگی تا چه مدتی است؟', a: 'خرید لوازم جانبی با چک تا ۶ ماه و با سررسید هفتگی بدون چک تا ۱۶ هفته، برای مشتریانی که پروندهٔ اعتباری‌شان تأیید شده است. شرایط دقیق هر سفارش پیش از پرداخت نمایش داده می‌شود.' },
  { q: 'اعتبار هفتگی چطور تسویه می‌شود؟', a: 'خریدهای اعتباری هفتگی، پس از تأیید واحد مالی، هر پنجشنبه تسویه می‌شوند.' },
  { q: 'اگر سفارشی که با کیف پول پرداخت کرده‌ام لغو شود چه می‌شود؟', a: 'مبلغ سفارش لغوشده خودکار به موجودی کیف پول شما برمی‌گردد.' },
  { q: 'اطلاعات و مدارک من کجا نگهداری می‌شود؟', a: 'مدارک و گزارش‌های اعتباری به‌صورت محرمانه ذخیره می‌شوند و فقط خود شما و کارشناسان مجاز تماس مارکت به آن‌ها دسترسی دارند.' },
];

const ROTATING_WORDS = ['خرید چکی', 'سررسید هفتگی', 'کیف پول', 'اقساط'];

const ANCHORS = [
  { id: 'services', label: 'خدمات' },
  { id: 'plans', label: 'طرح‌ها و شرایط' },
  { id: 'checkout', label: 'پرداخت سفارش' },
  { id: 'credit', label: 'خرید اعتباری' },
  { id: 'faq', label: 'سؤالات رایج' },
];

/** Questions about the phone cheque plan, answered for its state today. */
function phonePlanFaq(plan: ChequePlanPublic): Array<{ q: string; a: string }> {
  return [
    { q: 'گوشی موبایل را چطور با چک بخرم؟', a: `${plan.enabled ? '' : 'این طرح به‌زودی فعال می‌شود. '}فقط گوشی سامسونگ و شیائومیِ مشمول طرح، با یک چک دیجیتال ${formatNumber(plan.defaultDays)} روزه که برای خوش‌حساب‌ها تا ${formatNumber(plan.maxDays)} روز بیشتر می‌شود. سقف چک هر مشتری حداکثر ${millionFa(plan.maxLimit)} است و جدا تعیین می‌شود.` },
    { q: 'هزینهٔ خدمات تماس پی در طرح گوشی چقدر است؟', a: `${plan.enabled ? '' : 'در برنامهٔ فعلی، '}${percentFa(plan.dailyFeePercent)} مبلغ چک برای هر روز. این هزینه هنگام سفارش و جدا از چک پرداخت می‌شود و روی بخش نقدی فاکتور حساب نمی‌شود.${plan.enabled ? '' : ' نرخ قطعی پیش از شروع طرح اعلام می‌شود.'}` },
    { q: 'اگر فاکتور گوشی از سقف چک من بیشتر باشد؟', a: 'تا سقف شما با چک و بقیه هم‌زمان با سفارش نقدی پرداخت می‌شود. تا وصول این چک، خرید چکی تازه در این طرح ممکن نیست.' },
  ];
}

const SoonBadge = () => <span className="rounded-full bg-amber-400/20 px-2.5 py-0.5 text-xs font-bold text-amber-600 ring-1 ring-amber-500/40 in-data-[theme=dark]:text-amber-300">به‌زودی</span>;

/** The shop's "خرید عمده" button: a light running around its border. */
function PrimaryButton({ to, label, size = 'md', className }: { to: string; label: string; size?: 'md' | 'lg'; className?: string }) {
  return (
    <Link to={to} className={cn('lp-moving-border group shadow-[0_0_40px_-8px_rgba(19,166,160,.55)]', className)}>
      <span
        className={cn(
          'flex w-full items-center justify-center gap-3 bg-pay-ink-2 font-extrabold text-white transition group-hover:bg-pay-navy',
          size === 'lg' ? 'whitespace-nowrap px-5 py-4 text-base sm:px-8 sm:py-5 sm:text-lg md:text-xl' : 'whitespace-nowrap px-6 py-3.5 text-base',
        )}
      >
        <CreditCard className={size === 'lg' ? 'size-6' : 'size-5'} />
        {label}
        <ArrowLeft className="size-5 transition group-hover:-translate-x-1" />
      </span>
    </Link>
  );
}

function SectionHeading({ title, subtitle }: { title: string; subtitle?: string }) {
  return (
    <div className="mb-8 flex flex-wrap items-end justify-between gap-4">
      <div>
        <h2 className="text-2xl font-black text-title-50 md:text-4xl">{title}</h2>
        {subtitle && <p className="mt-2 text-text-100 md:text-lg">{subtitle}</p>}
      </div>
    </div>
  );
}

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
    <header
      data-theme="dark"
      className={cn(
        'tg-store fixed inset-x-0 top-0 z-[60] transition-all duration-300',
        scrolled ? 'border-b border-white/10 bg-pay-ink/80 py-2 shadow-lg backdrop-blur-xl' : 'bg-transparent py-4',
      )}
    >
      <div className="mx-auto flex max-w-7xl items-center gap-4 px-4">
        <Link to="/" className="flex shrink-0 items-center gap-2" aria-label="تماس پی">
          <img src="/brand/T-mark-white.svg" alt="" className="h-9 w-auto md:h-10" />
          <img src="/brand/logotype-fa-white.svg" alt="تماس پی" className="h-7 w-auto md:h-8" />
        </Link>
        <nav className="hidden items-center gap-1 lg:flex" aria-label="بخش‌های صفحه">
          {ANCHORS.map((anchor) => (
            <a key={anchor.id} href={`#${anchor.id}`} className="whitespace-nowrap rounded-lg px-3 py-2 text-sm font-medium text-slate-300 transition hover:bg-white/5 hover:text-white">{anchor.label}</a>
          ))}
        </nav>
        <div className="ms-auto flex items-center gap-2">
          <div className="hidden sm:block"><ThemeToggle /></div>
          <a href={shopLink(shop, '/')} className="hidden items-center gap-2 whitespace-nowrap rounded-xl border border-white/10 bg-white/5 px-3 py-2.5 text-sm font-medium text-white transition hover:bg-white/10 xl:flex">
            <Store className="size-4" /> فروشگاه تماس مارکت
          </a>
          <Link to="/login" className="lp-moving-border shrink-0">
            <span className="flex items-center gap-2 whitespace-nowrap bg-pay-ink-2 px-4 py-2.5 text-sm font-extrabold text-white"><UserRound className="size-4" /> ورود به تماس پی</span>
          </Link>
        </div>
      </div>
    </header>
  );
}

/** Decorative wallet and credit preview under the hero, laid at an angle and tilting towards the pointer. */
function Showcase() {
  return (
    <Reveal delay={0.15} className="mx-auto mt-14 max-w-5xl md:mt-20">
      <TiltFrame>
        {/* A tilted wallet card with the credit and cheque cards floating in front of it. */}
        <div aria-hidden="true" className="relative mx-auto aspect-[36/31] w-full max-w-[22rem] text-start sm:max-w-[30rem] md:max-w-[34rem]">
          <span className="absolute -top-6 end-0 text-[10px] text-slate-500">نمای نمونه</span>

          <div className="pay-lp-wallet absolute start-[5%] top-0 h-[62%] w-[86%] overflow-hidden rounded-[1.4rem] border border-white/15 bg-[linear-gradient(140deg,#1d3d6b_0%,#142b4f_45%,#0c2a3f_100%)] p-5 shadow-[0_40px_90px_-30px_rgba(19,166,160,.55)] sm:p-7">
            <div className="pointer-events-none absolute -bottom-20 -end-16 size-60 rounded-full bg-pay-teal/30 blur-3xl" />
            <div className="pointer-events-none absolute inset-x-[15%] top-0 h-px bg-gradient-to-l from-transparent via-pay-mint/70 to-transparent" />
            <div className="relative flex items-start justify-between text-sm text-slate-200">
              <span className="flex items-center gap-2 font-bold"><Wallet className="size-4" /> موجودی کیف پول</span>
              <img src="/brand/T-mark-white.svg" alt="" className="h-7 w-auto" />
            </div>
            <div className="relative mt-[8%] text-3xl font-black text-white sm:text-4xl md:text-5xl">۲۴٬۵۰۰٬۰۰۰ <span className="text-sm font-bold text-slate-300 sm:text-base">تومان</span></div>
            <div className="relative mt-[6%] text-sm text-slate-300">تماس پی</div>
            <span className="absolute bottom-4 end-5 rounded-full bg-pay-teal/20 px-3 py-1 text-xs font-bold text-pay-mist ring-1 ring-pay-teal/30 sm:bottom-6 sm:end-7">آماده پرداخت</span>
          </div>

          <div className="absolute end-0 top-[58%] w-[64%] rounded-2xl bg-white p-4 text-slate-900 shadow-[0_24px_60px_-20px_rgba(4,12,28,.65)] sm:p-5">
            <span className="flex items-center gap-2 text-xs font-bold text-slate-500"><CreditCard className="size-4" /> اعتبار خرید</span>
            <div className="mt-2 text-sm font-black sm:text-lg">۱۸۰٬۰۰۰٬۰۰۰ تومان باقی‌مانده</div>
            <div className="mt-3 h-2 overflow-hidden rounded-full bg-slate-200"><div className="h-full w-[64%] rounded-full bg-gradient-to-l from-pay-mint to-pay-teal" /></div>
          </div>

          <div className="absolute start-0 top-[80%] flex items-center gap-3 rounded-2xl border border-white/15 bg-pay-navy/70 px-4 py-3 shadow-[0_20px_50px_-20px_rgba(4,12,28,.8)] backdrop-blur-md">
            <span className="lp-pulse size-3 shrink-0 rounded-full bg-emerald-400 shadow-[0_0_0_6px_rgba(52,211,153,.18)]" />
            <div>
              <div className="whitespace-nowrap text-sm font-black text-white">چک دوم · ثبت شد</div>
              <div className="text-xs text-slate-400">طرح چکی شش ماهه</div>
            </div>
          </div>
        </div>
      </TiltFrame>
    </Reveal>
  );
}

function Hero({ plan }: { plan: ChequePlanPublic }) {
  return (
    <section data-theme="dark" className="tg-store pay-lp-hero relative overflow-hidden pb-16 pt-28 md:pb-28 md:pt-36">
      <div className="lp-grid pointer-events-none absolute inset-0" />
      <div className="lp-beam animate-lp-drift -top-24 -start-40 bg-[radial-gradient(closest-side,#13a6a0,transparent)]" />
      <div className="lp-beam animate-lp-drift-rev -top-10 -end-48 bg-[radial-gradient(closest-side,#2f62a8,transparent)] opacity-35" />
      <div className="pointer-events-none absolute inset-x-0 bottom-0 h-40 bg-gradient-to-t from-pay-ink to-transparent" />

      <div className="relative mx-auto max-w-7xl px-4">
        <Reveal className="mx-auto max-w-4xl text-center">
          <span className="inline-flex items-center gap-2 rounded-full border border-pay-teal/25 bg-pay-teal/10 px-4 py-1.5 text-sm font-medium text-pay-mist">
            <span className="lp-pulse size-2 rounded-full bg-pay-teal" />
            سامانهٔ پرداخت و اعتبار تماس مارکت
          </span>
          <h1 className="mt-6 text-4xl font-black leading-[1.35] text-white md:text-6xl md:leading-[1.3]">
            خرید عمده با{' '}
            <span className="block md:inline"><FlipWords words={ROTATING_WORDS} className="lp-gradient-text" /></span>
            <br className="hidden md:block" /> با اعتبار و آرامش
          </h1>
          <p className="mx-auto mt-6 max-w-2xl text-base leading-8 text-slate-300 md:text-lg">
            خرید چکی تا ۶ ماه، سررسید هفتگی بدون چک تا ۱۶ هفته، چک دیجیتال گوشی و کیف پول همکاران تماس مارکت، در یک سامانه. با همان حساب فروشگاه وارد شوید و همهٔ پرداخت‌ها و تعهدات مالی‌تان را یک‌جا مدیریت کنید.
          </p>

          <ul className="mx-auto mt-8 grid max-w-4xl gap-3 md:grid-cols-3" aria-label="شرایط خرید اعتباری">
            {OFFERS.map((offer) => (
              <li key={offer.title} className="relative flex items-center gap-4 overflow-hidden rounded-2xl border border-pay-teal/30 bg-[linear-gradient(135deg,rgba(19,166,160,.22),rgba(20,43,79,.55))] px-5 py-4 text-start shadow-[0_20px_50px_-24px_rgba(19,166,160,.7)]">
                <span className="grid size-12 shrink-0 place-items-center rounded-xl bg-pay-teal/25 text-pay-mint ring-1 ring-pay-teal/40">
                  <offer.icon className="size-6" />
                </span>
                <span>
                  <span className="flex flex-wrap items-center gap-2 text-base font-black text-white">{offer.title}{offer.phonePlan && !plan.enabled && <SoonBadge />}</span>
                  <span className="block text-sm text-pay-mist">{offer.text}</span>
                </span>
              </li>
            ))}
          </ul>

          <div className="mt-9 flex flex-col items-stretch justify-center gap-3 sm:flex-row sm:items-center">
            <PrimaryButton to="/login?next=%2Fcredit" label="درخواست اعتبار خرید" size="lg" />
            <Link to="/login" className="rounded-2xl border border-white/15 bg-white/5 px-7 py-5 text-base font-bold text-white transition hover:border-white/30 hover:bg-white/10">
              ورود با حساب تماس مارکت
            </Link>
          </div>

          <div className="lp-hide-scrollbar mt-7 flex gap-2 overflow-x-auto pb-1 md:flex-wrap md:justify-center">
            {SERVICES.map((service) => (
              <a key={service.title} href="#services" className="shrink-0 rounded-full border border-white/10 bg-white/5 px-4 py-2 text-sm text-slate-200 transition hover:border-pay-teal/40 hover:text-white">
                {service.title}
              </a>
            ))}
          </div>

          <dl className="mx-auto mt-8 flex max-w-xl flex-wrap justify-center gap-x-8 gap-y-4 text-center">
            <div><dt className="text-xs text-slate-400">خرید چکی</dt><dd className="text-xl font-black text-white">تا ۶ ماه</dd></div>
            <div><dt className="text-xs text-slate-400">سررسید هفتگی بدون چک</dt><dd className="text-xl font-black text-white">تا ۱۶ هفته</dd></div>
            <div><dt className="text-xs text-slate-400">اعتبار گزارش ICS24</dt><dd className="text-xl font-black text-white">۲ ماه</dd></div>
          </dl>
        </Reveal>

        <Showcase />
      </div>
    </section>
  );
}

function ServicesSection({ plan }: { plan: ChequePlanPublic }) {
  return (
    <section id="services" className="mx-auto max-w-7xl scroll-mt-24 px-4 py-14">
      <Reveal><SectionHeading title="هر آن‌چه برای پرداخت و اعتبار خرید لازم دارید" subtitle="از شارژ کیف پول تا مدیریت چک‌ها و اقساط، بدون رفت‌وآمد و تماس تلفنی." /></Reveal>
      <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
        {SERVICES.map((item, index) => (
          <Reveal key={item.title} delay={index * 0.06} className="h-full">
            <SpotCard className="h-full overflow-hidden rounded-2xl border border-base-100 bg-card-background-50 p-6 transition hover:border-primary-400">
              <span className="grid size-12 place-items-center rounded-xl bg-gradient-to-br from-primary-500 to-pay-teal text-white shadow-lg shadow-primary-500/25"><item.icon className="size-6" /></span>
              <h3 className="mt-5 flex flex-wrap items-center gap-2 text-lg font-black text-title-50">{item.title}{item.phonePlan && !plan.enabled && <SoonBadge />}</h3>
              <p className="mt-2 text-sm leading-7 text-text-100">{item.text}</p>
            </SpotCard>
          </Reveal>
        ))}
      </div>
    </section>
  );
}

/** The two credit plans side by side, so their rules are never mixed up. */
function PlansSection({ plan }: { plan: ChequePlanPublic }) {
  const principal = 200_000_000;
  const fee = chequePlanFee(principal, plan.dailyFeePercent, plan.defaultDays);
  const accessory = [
    'خرید با چک صیادی، سررسید تا ۶ ماه',
    'سررسید هفتگی بدون چک، تا ۱۶ هفته',
    'از اعتبار عمومی تماس پی شما استفاده می‌کند',
    'مبلغ و تاریخ هر سررسید پیش از ثبت سفارش مشخص است',
  ];
  const phone = [
    'فقط گوشی سامسونگ و شیائومیِ مشمول طرح',
    `یک چک دیجیتال، شروع از ${formatNumber(plan.defaultDays)} روز و حداکثر ${formatNumber(plan.maxDays)} روز`,
    `سقف چک جدا برای هر مشتری، حداکثر ${millionFa(plan.maxLimit)}`,
    `هزینهٔ خدمات${plan.enabled ? '' : ' (برنامهٔ فعلی)'}: روزانه ${percentFa(plan.dailyFeePercent)} مبلغ چک، جدا از چک`,
    'خرید چکی بعدی پس از وصول چک قبلی',
  ];
  const example: Array<[string, string]> = [
    ['مبلغ چک دیجیتال', formatMoney(principal)],
    ['مازاد بر سقف، نقدی', formatMoney(50_000_000)],
    [`هزینهٔ خدمات ${formatNumber(plan.defaultDays)} روز`, formatMoney(fee)],
    ['پرداخت هنگام سفارش', formatMoney(50_000_000 + fee)],
  ];
  const card = 'h-full rounded-2xl border border-base-100 bg-card-background-50 p-6 md:p-8';
  const list = (items: string[]) => (
    <ul className="mt-5 grid gap-3">
      {items.map((item) => <li key={item} className="flex gap-3 text-sm leading-7 text-text-100"><CircleCheck className="mt-1 size-5 shrink-0 text-primary-500" /> {item}</li>)}
    </ul>
  );
  return (
    <section id="plans" className="mx-auto max-w-7xl scroll-mt-24 px-4 py-14">
      <Reveal><SectionHeading title="دو طرح جدا، با شرایط روشن" subtitle="شرایط لوازم جانبی و گوشی موبایل با هم فرق دارد؛ هر کدام سقف و قاعدهٔ خودش را دارد." /></Reveal>
      <div className="grid gap-4 lg:grid-cols-2">
        <Reveal className="h-full">
          <div className={card}>
            <h3 className="flex items-center gap-3 text-xl font-black text-title-50"><FileText className="size-6 text-primary-500" /> لوازم جانبی</h3>
            {list(accessory)}
          </div>
        </Reveal>
        <Reveal delay={0.08} className="h-full">
          <div className={card}>
            <h3 className="flex flex-wrap items-center gap-3 text-xl font-black text-title-50"><Smartphone className="size-6 text-primary-500" /> گوشی موبایل با چک دیجیتال {!plan.enabled && <SoonBadge />}</h3>
            {list(phone)}
            <div className="mt-6 rounded-xl bg-background-soft-50 p-4">
              <p className="text-sm font-bold text-title-50">مثال: فاکتور ۲۵۰ میلیون تومانی با سقف چک ۲۰۰ میلیون</p>
              <dl className="mt-3 grid gap-2 text-sm">
                {example.map(([label, value]) => <div key={label} className="flex flex-wrap justify-between gap-x-4"><dt className="text-text-100">{label}</dt><dd className="font-bold text-title-50">{value}</dd></div>)}
              </dl>
            </div>
          </div>
        </Reveal>
      </div>
      <Reveal className="mt-6"><Link to="/terms" className="inline-flex items-center gap-2 font-bold text-primary-500">متن کامل قوانین تماس پی <ArrowLeft className="size-4" /></Link></Reveal>
    </section>
  );
}

function MethodsMarquee() {
  return (
    <section aria-label="روش‌های پرداخت" className="py-6">
      <Marquee seconds={30}>
        {PAYMENT_METHODS.map((method) => (
          <span key={method} className="flex h-16 min-w-44 items-center justify-center gap-3 rounded-2xl border border-base-100 bg-card-background-50 px-5 text-sm font-black text-title-50">
            <CircleCheck className="size-5 shrink-0 text-primary-500" /> {method}
          </span>
        ))}
      </Marquee>
    </section>
  );
}

function CheckoutSection() {
  return (
    <section id="checkout" className="mx-auto max-w-7xl scroll-mt-24 px-4 py-14 md:py-20">
      <Reveal>
        <GlowCard className="overflow-hidden rounded-[2rem] border border-base-100 bg-card-background-50 shadow-xl">
          <div className="pointer-events-none absolute -end-24 -top-24 size-80 rounded-full bg-primary-500/20 blur-3xl" />
          <div className="pointer-events-none absolute -bottom-32 -start-16 size-72 rounded-full bg-pay-teal/10 blur-3xl" />
          <div className="relative grid gap-10 p-7 md:grid-cols-[1.15fr_1fr] md:p-12">
            <div>
              <span className="inline-flex items-center gap-2 rounded-full bg-primary-50 px-3 py-1 text-sm font-bold text-primary-500"><ShoppingBag className="size-4" /> پرداخت سفارش‌های تماس مارکت</span>
              <h2 className="mt-4 text-3xl font-black leading-tight text-title-50 md:text-5xl">سبد را در فروشگاه بچینید، پرداخت را به تماس پی بسپارید.</h2>
              <p className="mt-4 text-base leading-8 text-text-100 md:text-lg">هنگام خرید در تماس مارکت، برای انتخاب روش پرداخت به تماس پی می‌آیید و پس از ثبت سفارش، به فروشگاه برمی‌گردید. مبلغ نهایی هر روش، پیش از ثبت سفارش نمایش داده می‌شود.</p>
            </div>
            <ol className="flex flex-col justify-center gap-3">
              {CHECKOUT_FLOW.map((step, index) => (
                <li key={step.title} className="flex items-center gap-4 rounded-2xl border border-base-100 bg-background-soft-50 p-4">
                  <span className="grid size-11 shrink-0 place-items-center rounded-xl bg-gradient-to-br from-primary-500 to-pay-teal text-lg font-black text-white shadow-lg shadow-primary-500/25">{(index + 1).toLocaleString('fa-IR')}</span>
                  <div>
                    <div className="font-black text-title-50">{step.title}</div>
                    <div className="text-sm text-text-100">{step.text}</div>
                  </div>
                </li>
              ))}
            </ol>
          </div>
        </GlowCard>
      </Reveal>
    </section>
  );
}

function CreditStepsSection() {
  return (
    <section id="credit" className="mx-auto max-w-7xl scroll-mt-24 px-4 py-14">
      <Reveal><SectionHeading title="در چهار قدم به اعتبار خرید برسید" /></Reveal>
      <div className="relative grid gap-6 md:grid-cols-2 lg:grid-cols-4">
        <div className="pointer-events-none absolute inset-x-[12%] top-8 hidden h-px bg-gradient-to-l from-transparent via-primary-500 to-transparent lg:block" />
        {CREDIT_STEPS.map((item, index) => (
          <Reveal key={item.title} delay={index * 0.12} className="relative text-center">
            <div className="mx-auto grid size-16 place-items-center rounded-2xl border border-primary-400/40 bg-card-background-50 text-2xl font-black text-primary-500 shadow-lg shadow-primary-500/15">{(index + 1).toLocaleString('fa-IR')}</div>
            <h3 className="mt-5 text-lg font-black text-title-50">{item.title}</h3>
            <p className="mx-auto mt-2 max-w-xs text-sm leading-7 text-text-100">{item.text}</p>
          </Reveal>
        ))}
      </div>
      <Reveal className="mt-10 flex justify-center">
        <PrimaryButton to="/login?next=%2Fcredit" label="شروع تشکیل پرونده" />
      </Reveal>
    </section>
  );
}

function SecuritySection() {
  return (
    <section id="security" className="mx-auto max-w-7xl scroll-mt-24 px-4 py-14">
      <Reveal><SectionHeading title="اطلاعات مالی شما، با دقت محافظت می‌شود" subtitle="تماس پی برای جابه‌جایی بین فروشگاه و سامانهٔ پرداخت، رمز یا اطلاعات ورود شما را جابه‌جا نمی‌کند." /></Reveal>
      <div className="grid gap-4 md:grid-cols-3">
        {SECURITY.map((item, index) => (
          <Reveal key={item.title} delay={index * 0.08} className="h-full">
            <GlowCard className="h-full rounded-2xl border border-base-100 bg-card-background-50 p-6">
              <item.icon className="size-8 text-primary-500" />
              <h3 className="mt-4 text-lg font-black text-title-50">{item.title}</h3>
              <p className="mt-2 text-sm leading-7 text-text-100">{item.text}</p>
            </GlowCard>
          </Reveal>
        ))}
      </div>
    </section>
  );
}

function FaqSection({ plan }: { plan: ChequePlanPublic }) {
  const items = [...FAQ.slice(0, 5), ...phonePlanFaq(plan), ...FAQ.slice(5)];
  return (
    <section id="faq" className="mx-auto max-w-4xl scroll-mt-24 px-4 py-14">
      <Reveal><SectionHeading title="سؤالات رایج" /></Reveal>
      <div className="grid gap-3">
        {items.map((item, index) => (
          <Reveal key={item.q} delay={index * 0.04}>
            <details className="group rounded-2xl border border-base-100 bg-card-background-50 transition open:border-primary-400">
              <summary className="flex cursor-pointer list-none items-center justify-between gap-3 p-5 font-black text-title-50 [&::-webkit-details-marker]:hidden">
                {item.q}
                <ChevronDown className="size-5 shrink-0 text-text-100 transition group-open:rotate-180" />
              </summary>
              <p className="px-5 pb-5 leading-8 text-text-100">{item.a}</p>
            </details>
          </Reveal>
        ))}
      </div>
    </section>
  );
}

function CtaSection({ shop }: { shop: string }) {
  return (
    <section className="px-4 py-14">
      <div data-theme="dark" className="tg-store relative mx-auto max-w-7xl overflow-hidden rounded-[2rem] bg-pay-ink px-6 py-20 text-center md:py-28">
        <div className="lp-lamp pointer-events-none absolute inset-x-0 top-0 h-72" />
        <div className="pointer-events-none absolute inset-x-[20%] top-0 h-px bg-gradient-to-l from-transparent via-pay-mint to-transparent" />
        <div className="pointer-events-none absolute inset-x-[30%] top-0 h-10 bg-pay-teal/30 blur-2xl" />
        <div className="lp-grid pointer-events-none absolute inset-0 opacity-50" />
        <Reveal className="relative">
          <img src="/brand/T-mark-white.svg" alt="" className="mx-auto h-14 w-auto" />
          <h2 className="mx-auto mt-6 max-w-3xl text-3xl font-black leading-tight text-white md:text-5xl">آمادهٔ خرید با اعتبار هستید؟</h2>
          <p className="mx-auto mt-5 max-w-2xl leading-8 text-slate-300 md:text-lg">با حساب تماس مارکت وارد شوید؛ کیف پول و پروندهٔ اعتباری‌تان منتظر شماست.</p>
          <div className="mt-9 flex flex-col items-stretch justify-center gap-3 sm:flex-row sm:items-center">
            <PrimaryButton to="/login" label="ورود به تماس پی" size="lg" />
            <a href={shopLink(shop, '/')} className="rounded-2xl border border-white/15 bg-white/5 px-7 py-5 text-base font-bold text-white transition hover:border-white/30 hover:bg-white/10">رفتن به فروشگاه</a>
          </div>
        </Reveal>
      </div>
    </section>
  );
}

function Footer({ shop }: { shop: string }) {
  return (
    <footer data-theme="dark" className="tg-store border-t border-white/10 bg-pay-ink">
      <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-6 px-4 py-10">
        <div className="flex items-center gap-4">
          <img src="/brand/logo-reversed-for-navy.svg" alt="تماس پی" className="h-20 w-auto" />
          <p className="max-w-xs text-sm leading-7 text-slate-400">تماس پی، سامانهٔ پرداخت و اعتبار مشتریان تماس مارکت.</p>
        </div>
        <nav className="flex flex-wrap gap-5 text-sm font-bold" aria-label="پیوندهای پایین صفحه">
          <a href={shopLink(shop, '/')} className="text-slate-200 transition hover:text-pay-mint">فروشگاه تماس مارکت</a>
          <Link to="/terms" className="text-slate-200 transition hover:text-pay-mint">قوانین و مقررات</Link>
          <Link to="/login" className="text-slate-200 transition hover:text-pay-mint">ورود به تماس پی</Link>
        </nav>
      </div>
      <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 border-t border-white/10 px-4 py-5 text-xs text-slate-500">
        <img src="/brand/wordmark-en-white.svg" alt="Tamas Pay" className="h-4 w-auto opacity-70" />
        <span>© {new Date().toLocaleDateString('fa-IR', { year: 'numeric' })} تماس مارکت. همهٔ حقوق محفوظ است.</span>
      </div>
    </footer>
  );
}

function Page({ children }: { children: ReactNode }) {
  return <div className="tg-root tg-store lp-page pay-lp min-h-screen">{children}</div>;
}

/** tamaspay.com for visitors: the shop home page's look and motion, Tamas Pay's content. */
export function LandingPage() {
  const ready = useInjectedStyles('pay-landing', landingCss);
  const { shop } = useSites();
  const plan = useChequePlan();
  if (!ready) return null;
  return (
    <Page>
      <Header shop={shop} />
      <main>
        <Hero plan={plan} />
        <ServicesSection plan={plan} />
        <PlansSection plan={plan} />
        <MethodsMarquee />
        <CheckoutSection />
        <CreditStepsSection />
        <SecuritySection />
        <FaqSection plan={plan} />
        <CtaSection shop={shop} />
      </main>
      <Footer shop={shop} />
    </Page>
  );
}
