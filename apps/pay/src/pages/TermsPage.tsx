import { useEffect } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { chequePlanFee, formatMoney, formatNumber, type ChequePlanPublic } from '@tamas/shared';
import { millionFa, percentFa, useChequePlan } from '../lib/chequePlan';
import { shopLink, useSites } from '../lib/sites';

interface Section { id: string; title: string; intro?: string; items: string[] }

/** Only settled rules are stated as rules; what is still undecided is listed as undecided. */
function sections(plan: ChequePlanPublic): Section[] {
  const example = 300_000_000;
  const days = plan.defaultDays;
  return [
    {
      id: 'account',
      title: 'حساب و پروندهٔ اعتباری',
      items: [
        'تماس پی سامانهٔ پرداخت و اعتبار مجموعهٔ تماس مارکت است. حساب آن همان حساب تماس مارکت است و حساب جدا لازم ندارد.',
        'خرید نقدی برای همهٔ مشتریان فعال باز است. خرید چکی، سررسید هفتگی و چک دیجیتال فقط برای مشتریانی است که پروندهٔ اعتباری‌شان تأیید شده باشد.',
        'واحد مالی سقف اعتبار و نوع خرید مجاز هر مشتری (چکی، هفتگی یا هر دو) را تعیین می‌کند. خرید هفتگی ممکن است به چک ضمانت نیاز داشته باشد.',
        'گزارش اعتبارسنجی ICS24 تا دو ماه پس از بارگذاری معتبر است.',
        'مسئولیت درستی اطلاعات و مدارک با مشتری است. مدارک محرمانه نگهداری می‌شود و فقط مشتری و کارشناسان مجاز به آن دسترسی دارند.',
      ],
    },
    {
      id: 'accessories',
      title: 'طرح لوازم جانبی: چک تا ۶ ماه و سررسید هفتگی تا ۱۶ هفته',
      intro: 'این طرح برای لوازم جانبی است و از اعتبار عمومی تماس پی استفاده می‌کند.',
      items: [
        'خرید چکی با چک صیادی و سررسید تا ۶ ماه انجام می‌شود. تعداد، مبلغ و تاریخ هر چک پیش از ثبت سفارش نمایش داده می‌شود.',
        'سررسید هفتگی تا ۱۶ هفته است و مبلغ هر هفته پیش از ثبت سفارش مشخص است.',
        'مبلغ هر روش جدا حساب می‌شود. اگر روشی هزینهٔ خدمات داشته باشد، پیش از ثبت سفارش در خلاصهٔ آن می‌آید.',
        'تخفیف‌های ویژهٔ پرداخت نقدی در خرید چکی و هفتگی حساب نمی‌شود. بعضی کالاها فقط نقدی فروخته می‌شوند و در فاکتور جدا ثبت می‌شوند.',
      ],
    },
    {
      id: 'phone-cheque',
      title: 'طرح گوشی: چک دیجیتال کوتاه‌مدت',
      intro: plan.enabled
        ? 'این طرح فعال است و از طرح لوازم جانبی جداست.'
        : 'این طرح هنوز فعال نشده است. شرایط زیر برای آشنایی شماست و متن قطعی پیش از شروع طرح در همین صفحه اعلام می‌شود.',
      items: [
        'فقط گوشی موبایل سامسونگ و شیائومیِ مشمول طرح را می‌توان با چک دیجیتال خرید. وقتی طرح فعال باشد، گوشی برندهای دیگر فقط نقدی است.',
        `مهلت چک برای شروع ${formatNumber(days)} روز است و برای مشتریان خوش‌حساب می‌تواند تا ${formatNumber(plan.maxDays)} روز افزایش یابد.`,
        `سقف چک هر مشتری را تماس پی تعیین می‌کند و حداکثر ${millionFa(plan.maxLimit)} است. این سقف از اعتبار عمومی تماس پی جداست.`,
        'اگر مبلغ فاکتور از سقف چک بیشتر باشد، مازاد آن هم‌زمان با سفارش نقدی پرداخت می‌شود. مثال: با سقف ۲۰۰ میلیون تومان، فاکتور ۲۵۰ میلیونی یعنی ۲۰۰ میلیون چک و ۵۰ میلیون نقدی.',
        `«هزینهٔ خدمات تماس پی» ${plan.enabled ? '' : 'در برنامهٔ فعلی '}${percentFa(plan.dailyFeePercent)} مبلغ چک برای هر روز و برای کل مهلت چک است. مثال: چک ${millionFa(example)} با مهلت ${formatNumber(days)} روز، ${formatMoney(chequePlanFee(example, plan.dailyFeePercent, days))} هزینهٔ خدمات دارد.${plan.enabled ? '' : ' نرخ قطعی پیش از شروع طرح اعلام می‌شود.'}`,
        'این هزینه فقط روی مبلغ چک حساب می‌شود، نه بخش نقدی. جدا از چک و هنگام سفارش پرداخت می‌شود و در مبلغ چک نمی‌آید. اگر تماس پی چک را زودتر از سررسید به بانک واگذار کند، هزینه تغییر نمی‌کند.',
        'سفارش وقتی نهایی می‌شود که هزینهٔ خدمات و بخش نقدی پرداخت، چک دیجیتال ثبت و تأیید و قرارداد همان فاکتور امضا شده باشد.',
        'هر فاکتور قرارداد خودش را دارد که شمارهٔ سفارش، مبلغ چک، سررسید و هزینهٔ خدمات در آن نوشته شده است. نرخ و مهلت هر سفارش پس از ثبت تغییر نمی‌کند.',
        'تا وصول قطعی چک قبلی، خرید تازه با چک دیجیتال ممکن نیست و سقف مصرف‌شده آزاد نمی‌شود.',
      ],
    },
    {
      id: 'undecided',
      title: 'مواردی که هنوز نهایی نشده است',
      intro: 'این موارد در طرح چک دیجیتال گوشی هنوز تعیین نشده است و پس از نهایی شدن، در همین صفحه و متن قرارداد اعلام می‌شود:',
      items: [
        'نرخ و تاریخ شروع محاسبهٔ دیرکرد',
        'شیوهٔ محاسبه و دریافت جریمهٔ بانک و هزینه‌های پیگیری چک برگشتی',
        'محدودیت‌های حساب پس از برگشت چک',
        'شرایط لغو و مرجوعی سفارشی که هزینهٔ خدمات یا چک آن ثبت شده است',
        'شرط افزایش مهلت چک',
        'سامانهٔ امضای الکترونیکی قرارداد',
      ],
    },
    {
      id: 'payment',
      title: 'پرداخت، کیف پول و لغو سفارش',
      items: [
        'ثبت سفارش کالا را رزرو نمی‌کند. موجودی هنگام تأیید سفارش کم می‌شود؛ سفارش پرداخت‌شده با کیف پول یا درگاه همان لحظه تأیید می‌شود.',
        'در طرح چک دیجیتال گوشی، کالا پس از پرداخت هزینهٔ خدمات و مبلغ نقدی برای سفارش نگه داشته می‌شود.',
        'پرداخت آنلاین و شارژ کیف پول از درگاه بانکی انجام می‌شود. مبلغ نهایی همیشه پیش از ثبت سفارش نمایش داده می‌شود.',
        'اگر سفارشی که با کیف پول پرداخت شده لغو شود، مبلغ آن به کیف پول برمی‌گردد.',
        'شرایط ارسال، گارانتی و مرجوعی کالا همان قوانین فروشگاه تماس مارکت است.',
      ],
    },
  ];
}

export function TermsPage() {
  const plan = useChequePlan();
  const { shop } = useSites();
  useEffect(() => {
    const previous = document.title;
    document.title = 'قوانین و مقررات | تماس پی';
    return () => { document.title = previous; };
  }, []);
  const { hash } = useLocation();
  useEffect(() => {
    if (hash) document.getElementById(hash.slice(1))?.scrollIntoView();
  }, [hash]);
  const list = sections(plan);
  return (
    <div className="pay-page pay-terms">
      <div className="pay-page__head">
        <div>
          <span className="pay-eyebrow">تماس پی</span>
          <h1>قوانین و مقررات تماس پی</h1>
          <p>شرایط استفاده از حساب، پروندهٔ اعتباری و دو طرح خرید اعتباری: لوازم جانبی و گوشی موبایل.</p>
        </div>
      </div>
      <nav className="pay-terms__nav" aria-label="فهرست قوانین">
        {list.map((section) => <a key={section.id} href={`#${section.id}`}>{section.title}</a>)}
      </nav>
      {list.map((section) => (
        <section key={section.id} id={section.id} className="pay-card pay-terms__section" aria-labelledby={`${section.id}-title`}>
          <h2 id={`${section.id}-title`}>
            {section.title}
            {section.id === 'phone-cheque' && <span className={`pay-badge pay-badge--${plan.enabled ? 'success' : 'warning'}`}>{plan.enabled ? 'فعال' : 'به‌زودی'}</span>}
          </h2>
          {section.intro && <p className="pay-muted">{section.intro}</p>}
          <ul>{section.items.map((item) => <li key={item}>{item}</li>)}</ul>
          {section.id === 'phone-cheque' && <Link className="pay-link" to="/phone-cheque">محاسبهٔ کارمزد چک گوشی</Link>}
        </section>
      ))}
      <div className="pay-card__actions">
        <a className="pay-btn pay-btn--outline" href={shopLink(shop, '/terms')}>قوانین فروشگاه تماس مارکت</a>
        <Link className="pay-btn pay-btn--ghost" to="/">بازگشت به تماس پی</Link>
      </div>
    </div>
  );
}
