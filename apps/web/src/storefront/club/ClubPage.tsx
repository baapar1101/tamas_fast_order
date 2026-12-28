import { useEffect, useState, type ReactNode } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  DEFAULT_LOYALTY_CONFIG,
  LOYALTY_LEVEL_LABELS,
  LOYALTY_TIER_IDS,
  formatLoyaltyAmount,
  loyaltyBenefitLines,
  loyaltyConditionLines,
  loyaltyPeriodLabel,
  type LoyaltyPublicDTO,
  type LoyaltyTier,
  type LoyaltyTierId,
} from '@tamas/shared';
import { useAuth } from '../../store/auth';
import { cartCount, useCart } from '../../store/cart';
import { AuthDialog } from '../AuthDialog';
import { MobileAppNavigation, type MobileAppTab } from '../MobileAppNavigation';
import { SiteHeader } from '../SiteHeader';
import { StoreFooter } from '../StoreFooter';
import { CLUB_EMOJI, MY_CLUB_PATH, clubDate, levelClass, useClub, useMyClub } from './club';
import '../storefront.css';
import './club.css';

const APP_LINKS = {
  home: '/',
  categories: '/shop?tab=categories',
  search: '/shop?tab=search',
  cart: '/shop?tab=cart',
  profile: '/account',
} satisfies Record<MobileAppTab, string>;

const TIER_WORDS: Record<LoyaltyTierId, string> = {
  vip: 'بالاترین سطح مزایای تماس مارکت',
  gold: 'ویژه مشتریان فعال و وفادار',
  silver: 'یک قدم جلوتر در خرید عمده',
  bronze: 'اولین قدم برای دریافت مزایای ویژه',
};

const PANEL_POINTS = [
  'سطح فعلی عضویت', 'مجموع خرید موبایل', 'مجموع خرید کالاهای غیرموبایلی',
  'میزان پیشرفت در هر گروه', 'مبلغ باقی‌مانده تا سطح بعدی', 'مزایای اختصاصی سطح فعلی',
];

const fa = (value: number) => value.toLocaleString('fa-IR', { maximumFractionDigits: 2 });
const dash = '—';

/** The benefits side by side; the cards say the same in words. */
const TABLE_ROWS: { label: string; value: (tier: LoyaltyTier) => ReactNode }[] = [
  { label: 'مهلت بیشتر تسویه موبایل', value: (tier) => tier.mobileExtraDays ? `${fa(tier.mobileExtraDays)} روز` : dash },
  {
    label: 'تخفیف موبایل',
    value: (tier) => tier.mobileDiscountPercent
      ? `${fa(tier.mobileDiscountPercent)}٪${tier.mobileDiscountDays ? ` (${tier.mobileDiscountDays % 30 === 0 ? `${fa(tier.mobileDiscountDays / 30)} ماه` : `${fa(tier.mobileDiscountDays)} روز`})` : ''}`
      : dash,
  },
  { label: 'تخفیف غیرموبایلی', value: (tier) => tier.accessoryDiscountPercent ? `${fa(tier.accessoryDiscountPercent)}٪` : dash },
  { label: 'مهلت بیشتر چک غیرموبایلی', value: (tier) => tier.accessoryExtraMonths ? `${fa(tier.accessoryExtraMonths)} ماه` : dash },
  { label: 'مهلت بیشتر سررسید هفتگی غیرموبایلی', value: (tier) => tier.accessoryExtraWeeks ? `${fa(tier.accessoryExtraWeeks)} هفته` : dash },
  {
    label: 'ارسال رایگان ماهکس',
    value: (tier) => tier.freeShipping === 'all' ? 'همهٔ سفارش‌ها' : tier.freeShipping === 'over' ? `بالای ${formatLoyaltyAmount(tier.freeShippingMinimum)}` : dash,
  },
];

function questions(club: LoyaltyPublicDTO): { q: string; a: string }[] {
  const counted = {
    confirmed: 'از وقتی سفارش شما تأیید شود، مبلغ آن حساب می‌شود.',
    paid: 'از وقتی سفارش شما پرداخت شود، مبلغ آن حساب می‌شود.',
    paid_or_delivered: 'از وقتی سفارش شما پرداخت یا تحویل شود، مبلغ آن حساب می‌شود.',
  }[club.orderBasis];
  return [
    {
      q: 'کدام خریدها حساب می‌شوند؟',
      a: `${counted} مبلغ کالاها پس از تخفیف ملاک است. سفارش لغوشده حساب نمی‌شود و با تغییر سفارش، مجموع خرید هم تغییر می‌کند.${club.includesInStore ? ' خریدهای حضوری ثبت‌شده در حساب شما هم حساب می‌شوند.' : ''}`,
    },
    { q: 'اگر فقط در یک گروه به حد نصاب برسم چه می‌شود؟', a: 'خرید هر گروه به‌تنهایی برای دریافت سطح کافی نیست؛ باید حد نصاب خرید موبایل و کالاهای غیرموبایلی را هم‌زمان تکمیل کنید.' },
    {
      q: 'مزایا از کی فعال می‌شوند و تا کی می‌مانند؟',
      a: `سطح شما با تکمیل هر دو حد نصاب به‌صورت خودکار به‌روزرسانی می‌شود${club.benefitsEndAt ? ` و مزایا تا پایان ${clubDate(new Date(Date.parse(club.benefitsEndAt) - 1).toISOString())} برقرار است` : ''}.`,
    },
    {
      q: 'می‌توانم روی قیمت باشگاه کد تخفیف هم بزنم؟',
      a: club.stacking === 'best'
        ? 'تخفیف‌ها با هم جمع نمی‌شوند و همیشه بیشترین تخفیف کالا برای شما حساب می‌شود. روی سفارشی که تخفیف باشگاه گرفته، کد تخفیف اعمال نمی‌شود.'
        : 'بله، کد تخفیف روی قیمت اختصاصی شما هم اعمال می‌شود.',
    },
    { q: 'مهلت بیشتر، کارمزد اضافه دارد؟', a: 'خیر. مبلغ و کارمزد طرح پرداخت شما همان می‌ماند و فقط سررسیدها دیرتر می‌شوند. شرایط تأیید پروندهٔ اعتباری مثل قبل است.' },
  ];
}

function TierCard({ id, tier, inclusive, mine }: { id: LoyaltyTierId; tier: LoyaltyTier; inclusive: boolean; mine: boolean }) {
  return (
    <article className={`club-tier ${levelClass(id)}`} aria-label={`سطح ${LOYALTY_LEVEL_LABELS[id]}`}>
      <header>
        <span className="club-tier-mark" aria-hidden="true">{CLUB_EMOJI[id]}</span>
        <div>
          <h3>سطح {LOYALTY_LEVEL_LABELS[id]}</h3>
          <p>{TIER_WORDS[id]}</p>
        </div>
        {mine && <span className="club-tier-mine">سطح فعلی شما</span>}
      </header>
      <h4>شرایط عضویت:</h4>
      <ul className="club-tier-terms">{loyaltyConditionLines(tier, inclusive).map((line) => <li key={line}>{line}</li>)}</ul>
      <h4>مزایای اختصاصی:</h4>
      <ul>{loyaltyBenefitLines(tier).map((line) => <li key={line}>{line}</li>)}</ul>
    </article>
  );
}

export function ClubPage() {
  const navigate = useNavigate();
  const user = useAuth((state) => state.user);
  const lines = useCart((state) => state.lines);
  const [authOpen, setAuthOpen] = useState(false);
  const club = useClub();
  const mine = useMyClub();
  // The page's words never wait for the request; only changed thresholds or dates would differ.
  const rules: LoyaltyPublicDTO = club.data ?? {
    ...DEFAULT_LOYALTY_CONFIG, phase: 'running', includesInStore: DEFAULT_LOYALTY_CONFIG.includeSepidar,
  };
  const phase = club.data?.phase;
  const level = mine.data?.level;

  useEffect(() => {
    const previous = document.title;
    document.title = 'باشگاه مشتریان | تماس مارکت';
    return () => { document.title = previous; };
  }, []);

  const enter = (label: string, className: string) => user
    ? <Link to={MY_CLUB_PATH} className={className}>{label}</Link>
    : <button type="button" className={className} onClick={() => setAuthOpen(true)}>{label}</button>;

  return (
    <div className="shell club-shell" dir="rtl">
      <SiteHeader onRequestLogin={() => setAuthOpen(true)} />

      <main className="club-page">
        <section className="club-hero">
          <div className="club-hero-text">
            <h1><span aria-hidden="true">💎</span> باشگاه مشتریان تماس مارکت</h1>
            <p className="club-hero-lead">بیشتر خرید کن، بیشتر سود کن!</p>
            <p>خرید بیشتر از تماس مارکت، یعنی دسترسی به مزایای بیشتر!</p>
            <div className="club-hero-actions">
              {enter(user ? 'مشاهدهٔ وضعیت من' : 'ورود به حساب کاربری', 'club-cta')}
              <a href="#club-tiers" className="club-cta is-quiet">سطح‌ها و مزایا</a>
            </div>
          </div>
          <ol className="club-ladder" aria-label="سطح‌های باشگاه">
            {LOYALTY_TIER_IDS.map((id) => (
              <li key={id} className={levelClass(id)}><span aria-hidden="true">{CLUB_EMOJI[id]}</span> {LOYALTY_LEVEL_LABELS[id]}</li>
            ))}
          </ol>
        </section>

        {(phase === 'off' || phase === 'upcoming') && (
          <p className="club-notice" role="status">
            {phase === 'upcoming' ? `باشگاه مشتریان از ${clubDate(rules.startsAt)} شروع می‌شود.` : 'باشگاه مشتریان به‌زودی فعال می‌شود.'}
          </p>
        )}
        {phase === 'ended' && <p className="club-notice" role="status">این دورهٔ باشگاه مشتریان به پایان رسیده است.</p>}

        <section className="club-intro">
          <p>ما در تماس مارکت برای قدردانی از مشتریان وفادارمون، باشگاه مشتریان رو راه‌اندازی کردیم.</p>
          <p>از این پس، میزان خرید شما از دو گروه موبایل و کالاهای غیرموبایلی، سطح عضویت شما رو مشخص می‌کنه و با ارتقای سطح، از مزایای اختصاصی بیشتری بهره‌مند می‌شید.</p>
          <p><b><span aria-hidden="true">🎁</span> عضویت در باشگاه مشتریان کاملاً رایگانه!</b></p>
        </section>

        <section id="club-tiers" className="club-section" aria-labelledby="club-tiers-title">
          <header>
            <h2 id="club-tiers-title"><span aria-hidden="true">🏆</span> چهار سطح عضویت، چهار تجربه متفاوت</h2>
            <p>برای دریافت هر سطح، باید حد نصاب خرید هر دو گروه کالایی رو به‌صورت هم‌زمان تکمیل کنید.</p>
          </header>
          <div className="club-tiers">
            {LOYALTY_TIER_IDS.map((id) => <TierCard key={id} id={id} tier={rules.tiers[id]} inclusive={rules.thresholdInclusive} mine={level === id} />)}
          </div>
        </section>

        <section className="club-section" aria-labelledby="club-table-title">
          <h2 id="club-table-title">مقایسهٔ مزایا</h2>
          <div className="club-table-wrap" tabIndex={0} role="region" aria-labelledby="club-table-title">
            <table className="club-table" data-excel-export="off">
              <thead>
                <tr><th scope="col">مزیت</th>{LOYALTY_TIER_IDS.map((id) => <th key={id} scope="col">{CLUB_EMOJI[id]} {LOYALTY_LEVEL_LABELS[id]}</th>)}</tr>
              </thead>
              <tbody>
                {TABLE_ROWS.map((row) => (
                  <tr key={row.label}><th scope="row">{row.label}</th>{LOYALTY_TIER_IDS.map((id) => <td key={id}>{row.value(rules.tiers[id])}</td>)}</tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        <div className="club-pair">
          <section className="club-card" aria-labelledby="club-period-title">
            <h2 id="club-period-title"><span aria-hidden="true">📅</span> بازه محاسبه خرید</h2>
            <p>میزان خرید شما در بازه زمانی:</p>
            <p className="club-period">{loyaltyPeriodLabel(rules)}</p>
            <p>محاسبه می‌شود.</p>
            <p>برای ورود به هر سطح، باید حد نصاب خرید موبایل و کالاهای غیرموبایلی را هم‌زمان تکمیل کنید.</p>
            <p><b>خرید هر گروه به‌تنهایی برای دریافت سطح کافی نیست.</b></p>
          </section>
          <section className="club-card" aria-labelledby="club-price-title">
            <h2 id="club-price-title"><span aria-hidden="true">💰</span> قیمت اختصاصی خودت رو ببین!</h2>
            <p>یکی از جذاب‌ترین مزایای باشگاه مشتریان، دسترسی به قیمت‌های اختصاصی بر اساس سطح عضویت شماست.</p>
            <p>با ورود به حساب کاربری، قیمت محصولات متناسب با سطح شما نمایش داده می‌شود.</p>
            <p><b>دیگه نیازی به وارد کردن کد تخفیف نیست!</b></p>
            <p>تخفیف‌های فعال به‌صورت خودکار روی قیمت محصولات اعمال می‌شوند و می‌تونید قیمت اختصاصی خودتون رو در سایت مشاهده کنید.</p>
          </section>
        </div>

        <section className="club-card" aria-labelledby="club-panel-title">
          <h2 id="club-panel-title"><span aria-hidden="true">📊</span> پیشرفت خودت رو لحظه‌ای دنبال کن!</h2>
          <p>در پنل کاربری و بخش «باشگاه مشتریان من» می‌تونی همیشه وضعیت خودت رو مشاهده کنی:</p>
          <ul className="club-points">{PANEL_POINTS.map((point) => <li key={point}>{point}</li>)}</ul>
          <p>با هر خرید جدید، وضعیت شما به‌صورت خودکار به‌روزرسانی می‌شه.</p>
          <p>مثلاً اگر برای رسیدن به سطح طلایی، ۵۰۰ میلیون تومان خرید موبایل و ۱۵۰ میلیون تومان خرید غیرموبایلی نیاز داشته باشی، این ارقام رو در پنل خودت مشاهده می‌کنی.</p>
        </section>

        <section className="club-section" aria-labelledby="club-faq-title">
          <h2 id="club-faq-title">سوال‌های پرتکرار</h2>
          <div className="club-faq">
            {questions(rules).map((item) => (
              <details key={item.q}><summary>{item.q}</summary><p>{item.a}</p></details>
            ))}
          </div>
        </section>

        <section className="club-final" aria-labelledby="club-final-title">
          <h2 id="club-final-title"><span aria-hidden="true">❤️</span> عضویت رایگان، مزایای واقعی!</h2>
          <p>برای عضویت در باشگاه مشتریان تماس مارکت نیازی به پرداخت حق اشتراک نداری.</p>
          <p>فقط کافیه در بازه تعیین‌شده خرید کنی و با تکمیل شرایط هر سطح، از مزایای اختصاصی اون بهره‌مند بشی.</p>
          <p><b>تماس مارکت؛ بیشتر از یک تأمین‌کننده، همراه رشد کسب‌وکار شما.</b></p>
          {enter('🟠 همین حالا وارد حساب کاربری خودت شو و وضعیتت رو در باشگاه مشتریان ببین!', 'club-cta is-wide')}
        </section>
      </main>

      <StoreFooter />
      <MobileAppNavigation activeTab="home" cartItemCount={cartCount(lines)} links={APP_LINKS} />
      <AuthDialog
        open={authOpen}
        onClose={() => setAuthOpen(false)}
        onOpenCredit={() => navigate('/account/credit')}
        onReady={() => { setAuthOpen(false); navigate(MY_CLUB_PATH); }}
      />
    </div>
  );
}
