import { Link } from 'react-router-dom';
import { Icon, type IconName } from '@web/components/Icon';
import { shopLink, useSites } from '../lib/sites';
import '../landing.css';

interface Service {
  icon: IconName;
  title: string;
  text: string;
}

// Every claim below matches how the system works today (see apps/api/src/services).
const SERVICES: Service[] = [
  { icon: 'wallet', title: 'کیف پول', text: 'موجودی را از درگاه بانکی شارژ کنید و سفارش‌ها را در یک لحظه بپردازید. اگر سفارشی لغو شود، مبلغش خودکار به کیف پول برمی‌گردد.' },
  { icon: 'doc', title: 'خرید چکی', text: 'سفارش‌های عمده را با چک صیادی دو یا چهار ماهه بخرید. تاریخ و مبلغ هر چک پیش از ثبت سفارش مشخص است.' },
  { icon: 'calendar', title: 'اعتبار هفتگی', text: 'با تأیید واحد مالی، خرید کنید و هر پنجشنبه تسویه کنید. سقف و باقی‌ماندهٔ اعتبار همیشه جلوی چشمتان است.' },
  { icon: 'receipt', title: 'اقساط و رسیدها', text: 'سررسید اقساط را ببینید، رسید پرداخت را بارگذاری کنید و وضعیت بررسی هر قسط را دنبال کنید.' },
  { icon: 'card', title: 'پرداخت سفارش‌ها', text: 'روش پرداخت سفارش‌های تماس مارکت را این‌جا انتخاب کنید: کیف پول، درگاه بانکی، چکی یا اعتباری.' },
  { icon: 'chart', title: 'گزارش اعتبارسنجی', text: 'گزارش رسمی ICS24 را بارگذاری کنید. اطلاعاتش خودکار خوانده می‌شود و تا دو ماه برای پرونده‌تان معتبر است.' },
];

const CREDIT_STEPS = [
  { title: 'ورود با حساب تماس مارکت', text: 'حساب جدا لازم نیست؛ با همان شمارهٔ موبایل و حساب فروشگاه وارد می‌شوید.' },
  { title: 'تشکیل پروندهٔ اعتباری', text: 'اطلاعات کسب‌وکار، مدارک و گزارش اعتبارسنجی ICS24 را بارگذاری کنید.' },
  { title: 'بررسی واحد مالی', text: 'کارشناسان تماس مارکت پرونده را بررسی می‌کنند و وضعیت آن را همین‌جا می‌بینید.' },
  { title: 'خرید با اعتبار', text: 'پس از تأیید، هنگام خرید روش چکی یا اعتباری برایتان فعال می‌شود.' },
];

const FAQ = [
  { q: 'تماس پی چیست؟', a: 'سامانهٔ پرداخت و اعتبار مشتریان تماس مارکت است: کیف پول، پروندهٔ اعتباری، چک‌ها، اقساط و پرداخت سفارش‌های فروشگاه در یک‌جا.' },
  { q: 'برای استفاده باید حساب جدیدی بسازم؟', a: 'خیر. حساب شما همان حساب تماس مارکت است. از فروشگاه با یک کلیک وارد تماس پی می‌شوید، یا مستقیم با شمارهٔ موبایل و کد پیامکی وارد شوید.' },
  { q: 'برای خرید چکی یا اعتباری چه مدارکی لازم است؟', a: 'اطلاعات هویتی و کسب‌وکار، تصویر کارت ملی و جواز کسب یا اجاره‌نامه، و گزارش اعتبارسنجی ICS24 به‌صورت فایل PDF. واحد مالی ممکن است مدارک تکمیلی هم بخواهد.' },
  { q: 'گزارش اعتبارسنجی تا کی معتبر است؟', a: 'هر گزارش ICS24 تا دو ماه پس از بارگذاری معتبر است. پس از آن برای درخواست یا تمدید اعتبار باید گزارش تازه بارگذاری کنید.' },
  { q: 'اعتبار هفتگی چطور تسویه می‌شود؟', a: 'خریدهای اعتباری هفتگی، پس از تأیید واحد مالی، هر پنجشنبه تسویه می‌شوند.' },
  { q: 'اگر سفارشی که با کیف پول پرداخت کرده‌ام لغو شود چه می‌شود؟', a: 'مبلغ سفارش لغوشده خودکار به موجودی کیف پول شما برمی‌گردد.' },
  { q: 'اطلاعات و مدارک من کجا نگهداری می‌شود؟', a: 'مدارک و گزارش‌های اعتباری به‌صورت محرمانه ذخیره می‌شوند و فقط خود شما و کارشناسان مجاز تماس مارکت به آن‌ها دسترسی دارند.' },
];

export function LandingPage() {
  const { shop } = useSites();

  return (
    <div className="lp">
      <a className="lp-skip" href="#lp-main">رفتن به محتوای اصلی</a>
      <header className="lp-header">
        <div className="lp-container lp-header__inner">
          <Link to="/" className="lp-brand" aria-label="تماس پی">
            <img src="/brand/T-mark-white.svg" alt="" width={30} height={36} />
            <img src="/brand/logotype-fa-white.svg" alt="تماس پی" height={30} />
          </Link>
          <nav className="lp-nav" aria-label="بخش‌های صفحه">
            <a href="#services">خدمات</a>
            <a href="#how">خرید اعتباری</a>
            <a href="#security">امنیت</a>
            <a href="#faq">سؤالات رایج</a>
          </nav>
          <span className="lp-header__spacer" />
          <a className="lp-header__link" href={shopLink(shop, '/')}>فروشگاه تماس مارکت</a>
          <Link to="/login" className="lp-btn lp-btn--light lp-btn--sm">ورود به تماس پی</Link>
        </div>
      </header>

      <main id="lp-main">
        <section className="lp-hero" aria-labelledby="lp-hero-title">
          <div className="lp-container lp-hero__inner">
            <div className="lp-hero__copy">
              <span className="lp-kicker">سامانهٔ پرداخت و اعتبار تماس مارکت</span>
              <h1 id="lp-hero-title">
                خرید عمده،{' '}
                <br />
                <span>با اعتبار و آرامش.</span>
              </h1>
              <p>
                کیف پول، خرید چکی، اعتبار هفتگی و اقساط همکاران تماس مارکت، در یک سامانه. با همان حساب فروشگاه وارد شوید و همهٔ پرداخت‌ها و تعهدات مالی‌تان را یک‌جا مدیریت کنید.
              </p>
              <div className="lp-hero__actions">
                <Link to="/login?next=%2Fcredit" className="lp-btn lp-btn--accent">درخواست اعتبار خرید</Link>
                <Link to="/login" className="lp-btn lp-btn--ghost">ورود با حساب تماس مارکت</Link>
              </div>
              <ul className="lp-hero__points">
                <li><Icon name="check" /> بدون ساخت حساب جدید</li>
                <li><Icon name="check" /> پرداخت از درگاه بانکی</li>
                <li><Icon name="check" /> مدارک محرمانه</li>
              </ul>
            </div>

            <div className="lp-hero__visual" aria-hidden="true">
              <div className="lp-mock lp-mock--card">
                <div className="lp-mock__row">
                  <span>موجودی کیف پول</span>
                  <img src="/brand/T-mark-white.svg" alt="" width={22} height={26} />
                </div>
                <strong>۲۴٬۵۰۰٬۰۰۰ <small>تومان</small></strong>
                <div className="lp-mock__row lp-mock__row--foot">
                  <span>تماس پی</span>
                  <span className="lp-mock__chip">آماده پرداخت</span>
                </div>
              </div>
              <div className="lp-mock lp-mock--credit">
                <span className="lp-mock__label"><Icon name="card" /> اعتبار خرید</span>
                <b>۱۸۰٬۰۰۰٬۰۰۰ تومان باقی‌مانده</b>
                <span className="lp-mock__meter"><span /></span>
              </div>
              <div className="lp-mock lp-mock--cheque">
                <span className="lp-mock__dot" />
                <div>
                  <b>چک دوم · ثبت شد</b>
                  <span>طرح چکی دو ماهه</span>
                </div>
              </div>
              <span className="lp-hero__caption">نمای نمونه</span>
            </div>
          </div>
        </section>

        <section className="lp-strip" aria-label="ویژگی‌های کلیدی">
          <div className="lp-container lp-strip__inner">
            <div><Icon name="user" /><span>یک حساب برای فروشگاه و تماس پی</span></div>
            <div><Icon name="shield" /><span>ورود یکپارچه، بی‌نیاز از رمز جدید</span></div>
            <div><Icon name="bank" /><span>پرداخت آنلاین از درگاه بانکی</span></div>
            <div><Icon name="doc" /><span>نگهداری محرمانهٔ مدارک</span></div>
          </div>
        </section>

        <section id="services" className="lp-section" aria-labelledby="lp-services-title">
          <div className="lp-container">
            <div className="lp-section__head">
              <span className="lp-kicker lp-kicker--teal">خدمات تماس پی</span>
              <h2 id="lp-services-title">هر آن‌چه برای پرداخت و اعتبار خرید لازم دارید</h2>
              <p>از شارژ کیف پول تا مدیریت چک‌ها و اقساط، بدون رفت‌وآمد و تماس تلفنی.</p>
            </div>
            <div className="lp-services">
              {SERVICES.map((service) => (
                <article key={service.title} className="lp-service">
                  <span className="lp-service__icon" aria-hidden="true"><Icon name={service.icon} /></span>
                  <h3>{service.title}</h3>
                  <p>{service.text}</p>
                </article>
              ))}
            </div>
          </div>
        </section>

        <section className="lp-checkout" aria-labelledby="lp-checkout-title">
          <div className="lp-container lp-checkout__inner">
            <div className="lp-checkout__copy">
              <span className="lp-kicker">پرداخت سفارش‌های تماس مارکت</span>
              <h2 id="lp-checkout-title">سبد را در فروشگاه بچینید، پرداخت را به تماس پی بسپارید.</h2>
              <p>هنگام خرید در تماس مارکت، برای انتخاب روش پرداخت به تماس پی می‌آیید و پس از ثبت سفارش، به فروشگاه برمی‌گردید. مبلغ نهایی هر روش، پیش از ثبت سفارش نمایش داده می‌شود.</p>
            </div>
            <ol className="lp-flow">
              <li><span>۱</span><div><b>سبد خرید در فروشگاه</b><small>کالاها را در تماس مارکت انتخاب کنید.</small></div></li>
              <li><span>۲</span><div><b>انتخاب روش پرداخت در تماس پی</b><small>کیف پول، درگاه بانکی، چکی یا اعتباری.</small></div></li>
              <li><span>۳</span><div><b>ثبت سفارش و بازگشت</b><small>پیگیری سفارش در حساب تماس مارکت.</small></div></li>
            </ol>
          </div>
        </section>

        <section id="how" className="lp-section" aria-labelledby="lp-how-title">
          <div className="lp-container">
            <div className="lp-section__head">
              <span className="lp-kicker lp-kicker--teal">خرید اعتباری</span>
              <h2 id="lp-how-title">در چهار قدم به اعتبار خرید برسید</h2>
            </div>
            <ol className="lp-steps">
              {CREDIT_STEPS.map((step, index) => (
                <li key={step.title}>
                  <span className="lp-steps__n">{(index + 1).toLocaleString('fa-IR')}</span>
                  <h3>{step.title}</h3>
                  <p>{step.text}</p>
                </li>
              ))}
            </ol>
            <div className="lp-center">
              <Link to="/login?next=%2Fcredit" className="lp-btn lp-btn--primary">شروع تشکیل پرونده</Link>
            </div>
          </div>
        </section>

        <section id="security" className="lp-section lp-section--tint" aria-labelledby="lp-security-title">
          <div className="lp-container lp-security">
            <div>
              <span className="lp-kicker lp-kicker--teal">امنیت</span>
              <h2 id="lp-security-title">اطلاعات مالی شما، با دقت محافظت می‌شود</h2>
              <p>تماس پی برای جابه‌جایی بین فروشگاه و سامانهٔ پرداخت، رمز یا اطلاعات ورود شما را جابه‌جا نمی‌کند.</p>
            </div>
            <ul className="lp-security__list">
              <li><Icon name="shield" /><div><b>ورود یکپارچه و یک‌بارمصرف</b><span>ورود از فروشگاه با یک کد کوتاه‌مدت انجام می‌شود که فقط در همان مرورگر و فقط یک بار قابل استفاده است.</span></div></li>
              <li><Icon name="doc" /><div><b>مدارک محرمانه</b><span>مدارک و گزارش‌های اعتباری خصوصی ذخیره می‌شوند و فقط شما و کارشناسان مجاز به آن‌ها دسترسی دارید.</span></div></li>
              <li><Icon name="bank" /><div><b>پرداخت از درگاه بانکی</b><span>شارژ کیف پول و پرداخت آنلاین سفارش‌ها از درگاه پرداخت بانکی انجام می‌شود.</span></div></li>
            </ul>
          </div>
        </section>

        <section id="faq" className="lp-section" aria-labelledby="lp-faq-title">
          <div className="lp-container lp-faq">
            <div className="lp-section__head">
              <span className="lp-kicker lp-kicker--teal">سؤالات رایج</span>
              <h2 id="lp-faq-title">پاسخ پرسش‌های پرتکرار</h2>
            </div>
            <div className="lp-faq__list">
              {FAQ.map((item) => (
                <details key={item.q} className="lp-faq__item">
                  <summary>{item.q}<Icon name="chevron" /></summary>
                  <p>{item.a}</p>
                </details>
              ))}
            </div>
          </div>
        </section>

        <section className="lp-cta" aria-labelledby="lp-cta-title">
          <div className="lp-container lp-cta__inner">
            <img src="/brand/T-mark-white.svg" alt="" width={44} height={54} />
            <h2 id="lp-cta-title">آمادهٔ خرید با اعتبار هستید؟</h2>
            <p>با حساب تماس مارکت وارد شوید؛ کیف پول و پروندهٔ اعتباری‌تان منتظر شماست.</p>
            <div className="lp-hero__actions lp-hero__actions--center">
              <Link to="/login" className="lp-btn lp-btn--accent">ورود به تماس پی</Link>
              <a href={shopLink(shop, '/')} className="lp-btn lp-btn--ghost">رفتن به فروشگاه</a>
            </div>
          </div>
        </section>
      </main>

      <footer className="lp-footer">
        <div className="lp-container lp-footer__inner">
          <div className="lp-footer__brand">
            <img src="/brand/logo-primary-stacked.svg" alt="تماس پی" width={96} />
            <p>تماس پی، سامانهٔ پرداخت و اعتبار مشتریان تماس مارکت.</p>
          </div>
          <nav className="lp-footer__links" aria-label="پیوندهای پایین صفحه">
            <a href={shopLink(shop, '/')}>فروشگاه تماس مارکت</a>
            <a href={shopLink(shop, '/terms')}>قوانین و مقررات</a>
            <Link to="/login">ورود به تماس پی</Link>
          </nav>
        </div>
        <div className="lp-container lp-footer__legal">
          <img src="/brand/wordmark-en.svg" alt="Tamas Pay" height={16} />
          <span>© {new Date().toLocaleDateString('fa-IR', { year: 'numeric' })} تماس مارکت. همهٔ حقوق محفوظ است.</span>
        </div>
      </footer>
    </div>
  );
}
