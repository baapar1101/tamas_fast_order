import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Icon } from '../components/Icon';
import { StorefrontArtwork, type StorefrontArtworkName } from './StorefrontArtwork';
import { useBootstrap } from './hooks';
import { ANDROID_APP, isAppleDevice } from './androidApp';
import './store-footer.css';

const BENEFITS: Array<{ icon: StorefrontArtworkName; title: string; text: string }> = [
  { icon: '3d-money', title: 'قیمت‌های استثنایی', text: 'دسترسی مستقیم به قیمت‌های عمده و لحظه‌ای' },
  { icon: '3d-bolt', title: 'سرعت در سفارش', text: 'ثبت و تأیید سریع، بدون اتلاف وقت' },
  { icon: '3d-chart', title: 'پنل کاربری هوشمند', text: 'فاکتورها، موجودی و سفارش‌ها در یک‌جا' },
  { icon: '3d-support', title: 'پشتیبانی همیشگی', text: 'همراه شما در مسیر رشد کسب‌وکار' },
];

const QUICK_LINKS: Array<{ to: string; label: string }> = [
  { to: '/shop', label: 'فروشگاه' },
  { to: '/prices', label: 'لیست قیمت‌ها' },
  { to: '/credit', label: 'خرید اعتباری' },
  { to: '/account/orders', label: 'سفارش‌های من' },
];

const GUIDE_LINKS: Array<{ to: string; label: string }> = [
  { to: '/terms', label: 'شرایط و قوانین همکاری' },
  { to: '/terms#faq', label: 'سؤالات متداول' },
  { to: '/terms#sales-terms', label: 'روش‌های پرداخت و تسویه‌حساب' },
];

const WHATSAPP_URL = 'https://whatsapp.com/channel/0029Vb4s4DUJf05jmXNTbq1q';
const INSTAGRAM_URL = 'https://www.instagram.com/tamasmarket.ir?stkn=MXV3enBoZHhpcHRrdQ==';
const ENAMAD_URL = 'https://trustseal.enamad.ir/?id=553708&Code=Xw8AUVHGeMUsBwbqomP1VmI7XdD6Oruw';
const ENAMAD_IMAGE = 'https://trustseal.enamad.ir/logo.aspx?id=553708&Code=Xw8AUVHGeMUsBwbqomP1VmI7XdD6Oruw';

function WhatsAppGlyph() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" className="sfoot-glyph">
      <path d="M12 3.2a8.8 8.8 0 0 0-7.6 13.2L3.2 20.8l4.5-1.2A8.8 8.8 0 1 0 12 3.2Z" />
      <path d="M9 8.4c.3-.6.6-.6.9-.6h.5c.2 0 .4 0 .5.4l.7 1.7c.1.2 0 .4-.1.6l-.5.6c-.1.1-.2.3 0 .5.3.6.8 1.2 1.3 1.6.6.5 1.1.8 1.6 1 .2.1.4 0 .5-.1l.6-.7c.2-.2.4-.2.6-.1l1.6.8c.2.1.4.2.4.4 0 .5-.2 1.2-.7 1.5-.5.4-1.3.6-2.3.3a8.6 8.6 0 0 1-5.1-4.6c-.5-1.1-.4-2.4.4-3.3Z" />
    </svg>
  );
}

function InstagramGlyph() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" className="sfoot-glyph">
      <rect x="3.6" y="3.6" width="16.8" height="16.8" rx="5" />
      <circle cx="12" cy="12" r="3.9" />
      <circle cx="17.1" cy="6.9" r="0.6" />
    </svg>
  );
}

function persianYear(): string {
  try {
    return new Intl.DateTimeFormat('fa-IR-u-ca-persian', { year: 'numeric' }).format(new Date()).replace(/[^۰-۹0-9]/g, '');
  } catch {
    return '';
  }
}

export function StoreFooter() {
  const [aboutOpen, setAboutOpen] = useState(false);
  const bootstrap = useBootstrap();
  const settings = bootstrap.data?.settings ?? {};
  const showAndroidDownload = typeof navigator !== 'undefined' && !isAppleDevice(navigator.userAgent, navigator.platform);
  const phone = settings.support_phone || '09135006644';
  const phoneLabel = settings.support_phone || '۰۹۱۳۵۰۰۶۶۴۴';
  const address = settings.store_address || 'کرمان، خیابان شهید نامجو، بعد از کوچه ۹، پلاک ۱۰۹';
  const year = persianYear();

  return (
    <footer className="site-footer sfoot">
      <div className="sfoot-inner">
        <ul className="sfoot-benefits" aria-label="چرا همکاری با تماس مارکت">
          {BENEFITS.map((benefit) => (
            <li key={benefit.title} className="sfoot-benefit">
              <span className="sfoot-benefit-icon"><StorefrontArtwork name={benefit.icon} size={32} /></span>
              <span>
                <b>{benefit.title}</b>
                <small>{benefit.text}</small>
              </span>
            </li>
          ))}
        </ul>

        <div className="sfoot-main">
          <section className="sfoot-brand" aria-labelledby="sfoot-about-title">
            <Link to="/" className="sfoot-logo" aria-label="صفحهٔ اصلی تماس مارکت">
              <img src="/logo.png" alt="تماس مارکت" />
            </Link>
            <p className="sfoot-tagline">{settings.store_tagline || 'مرجع تخصصی فروش عمده کالای دیجیتال'}</p>
            <h3 id="sfoot-about-title" className="sfoot-eyebrow">درباره تماس مارکت · از سال ۱۳۹۰</h3>
            <div className={`sfoot-about${aboutOpen ? ' open' : ''}`} id="sfoot-about">
              <p>
                داستان ما در تماس مارکت از سال ۱۳۹۰ با نام تجاری «موبایل تماس» آغاز شد. در ابتدا، تمرکز ما بر ارائه خدمات در حوزه موبایل بود، اما با شناخت عمیق‌تر نیازهای بازار و رشد چشمگیر صنعت، از سال ۱۳۹۴ مسیر فعالیتمان را به سمت فروش عمده لوازم جانبی موبایل سوق دادیم.
              </p>
              <p>
                در سال ۱۳۹۸، با هدف گسترش دامنه خدمات، بازار و ایجاد یک هویت تجاری مدرن‌تر، نام تجاری خود را به «تماس مارکت» تغییر دادیم. از سال ۱۳۹۹، با افتخار و تمرکز بر ارتقاء تجربه مشتریان، بستری جامع برای فروش آنلاین فراهم آورده‌ایم تا بتوانیم به صورت گسترده‌تر و کارآمدتر در خدمت شما عزیزان باشیم.
              </p>
              <p>
                امروز، تماس مارکت با پشتوانه سال‌ها تجربه و دانش تخصصی در حوزه فروش عمده کالای دیجیتال، به عنوان یکی از نام‌های شناخته شده در این صنعت، آماده ارائه بهترین خدمات و محصولات به شما همکاران گرامی است.
              </p>
            </div>
            <button
              type="button"
              className="sfoot-more"
              aria-expanded={aboutOpen}
              aria-controls="sfoot-about"
              onClick={() => setAboutOpen((open) => !open)}
            >
              {aboutOpen ? 'بستن' : 'ادامهٔ مطلب'}
              <Icon name="chevron" className={aboutOpen ? 'is-open' : undefined} />
            </button>

            <div className="sfoot-socials" aria-label="شبکه‌های اجتماعی">
              <a className="sfoot-social sfoot-social--wa" href={WHATSAPP_URL} target="_blank" rel="noopener noreferrer">
                <WhatsAppGlyph /> کانال واتس‌اپ
              </a>
              <a className="sfoot-social sfoot-social--ig" href={INSTAGRAM_URL} target="_blank" rel="noopener noreferrer">
                <InstagramGlyph /> اینستاگرام
              </a>
            </div>
          </section>

          <nav className="sfoot-col" aria-labelledby="sfoot-quick-title">
            <h3 id="sfoot-quick-title" className="sfoot-title">دسترسی سریع</h3>
            <ul className="sfoot-links">
              {QUICK_LINKS.map((link) => (
                <li key={link.to}><Link to={link.to}>{link.label}</Link></li>
              ))}
            </ul>
          </nav>

          <nav className="sfoot-col" aria-labelledby="sfoot-guide-title">
            <h3 id="sfoot-guide-title" className="sfoot-title">راهنمای همکاری</h3>
            <ul className="sfoot-links">
              {GUIDE_LINKS.map((link) => (
                <li key={link.to}><Link to={link.to}>{link.label}</Link></li>
              ))}
              {showAndroidDownload && (
                <li><a href={ANDROID_APP.url} download={ANDROID_APP.filename}>دانلود اپلیکیشن اندروید</a></li>
              )}
            </ul>
          </nav>

          <section className="sfoot-col sfoot-contact" aria-labelledby="sfoot-contact-title">
            <h3 id="sfoot-contact-title" className="sfoot-title">ارتباط با ما</h3>
            <a className="sfoot-phone" href={`tel:${phone}`}>
              <span className="sfoot-phone-icon"><StorefrontArtwork name="3d-phone" size={28} /></span>
              <span>
                <small>تماس با پشتیبانی فروش</small>
                <b dir="ltr">{phoneLabel}</b>
              </span>
            </a>
            <ul className="sfoot-facts">
              <li><StorefrontArtwork name="3d-pin" size={22} className="sfoot-fact-icon" /><span>{address}</span></li>
              <li><StorefrontArtwork name="3d-mail" size={22} className="sfoot-fact-icon" /><span>کد پستی: ۷۶۱۹۷۴۴۵۶۸</span></li>
              <li><StorefrontArtwork name="3d-clock" size={22} className="sfoot-fact-icon" /><span>شنبه تا پنجشنبه، ۹:۰۰ تا ۲۱:۰۰</span></li>
            </ul>
          </section>
        </div>

        <div className="sfoot-location">
          <section className="sfoot-map" aria-labelledby="sfoot-map-title">
            <h3 id="sfoot-map-title" className="sfoot-title">موقعیت فروشگاه</h3>
            <div className="sfoot-map-frame">
              <iframe
                title="موقعیت تماس مارکت روی نقشه نشان"
                src="https://neshan.org/maps/iframe/places/vbPokRNdYB50/30.2918334/57.0545972"
                allowFullScreen
                loading="lazy"
              />
            </div>
          </section>
          <section className="sfoot-trust" aria-labelledby="sfoot-trust-title">
            <h3 id="sfoot-trust-title" className="sfoot-title">نماد اعتماد</h3>
            <a className="sfoot-enamad" referrerPolicy="origin" target="_blank" rel="noopener" href={ENAMAD_URL}>
              <img
                referrerPolicy="origin"
                src={ENAMAD_IMAGE}
                alt="نماد اعتماد الکترونیکی"
                {...{ code: 'Xw8AUVHGeMUsBwbqomP1VmI7XdD6Oruw' }}
              />
            </a>
            <p className="sfoot-trust-note">خرید با اطمینان از فروشگاه دارای نماد اعتماد الکترونیکی</p>
          </section>
        </div>
      </div>

      <div className="sfoot-bottom">
        <div className="sfoot-bottom-inner">
          <p className="sfoot-copy">
            © تمامی حقوق برای تماس مارکت محفوظ است{year ? ` · ۱۳۹۰ تا ${year}` : ''}
          </p>
          <button
            type="button"
            className="sfoot-top"
            onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })}
          >
            بازگشت به بالا
            <StorefrontArtwork name="3d-up" size={20} />
          </button>
        </div>
      </div>
    </footer>
  );
}
