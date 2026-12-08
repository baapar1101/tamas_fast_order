import { useState } from 'react';
import { WAREHOUSE_LABELS, formatNumber } from '@tamas/shared';
import { Icon, type IconName } from '../components/Icon';
import { Price } from '../components/Price';
import { payCheckoutUrl } from '../lib/paySite';
import { faText } from '../lib/text';
import { cartCount, cartTotal, useCart } from '../store/cart';
import './checkout-page.css';
import './pay-site.css';

const PAY_METHODS: Array<{ icon: IconName; label: string }> = [
  { icon: 'wallet', label: 'کیف پول' },
  { icon: 'card', label: 'درگاه بانکی' },
  { icon: 'doc', label: 'خرید چکی' },
  { icon: 'calendar', label: 'خرید اعتباری' },
];

const STEPS = [
  { title: 'انتقال امن سبد', text: 'سبد خرید و توضیحات شما همراه منتقل می‌شود.' },
  { title: 'انتخاب روش پرداخت', text: 'آدرس تحویل و شرایط پرداخت را در تماس پی تعیین می‌کنید.' },
  { title: 'ثبت و بازگشت', text: 'پس از ثبت نهایی، به فروشگاه برمی‌گردید.' },
];

const PREVIEW_LINES = 6;

/**
 * Checkout step once Tamas Pay is live: the shopper reviews the cart here and
 * chooses how to pay (wallet, bank gateway, cheque or credit) on Tamas Pay,
 * the way Digikala hands its checkout to DigiPay.
 */
export function PayCheckoutHandoff({ pay, onCancel }: { pay: string; onCancel: () => void }) {
  const lines = useCart((state) => state.lines);
  const note = useCart((state) => state.note);
  const setNote = useCart((state) => state.setNote);
  const [leaving, setLeaving] = useState(false);

  const go = () => {
    setLeaving(true);
    window.location.assign(payCheckoutUrl(pay, lines, note.trim()));
  };

  const hidden = lines.length - PREVIEW_LINES;

  return (
    <div className="co pay-handoff">
      <div className="co-main">
        <section className="co-section pay-handoff__hero" aria-labelledby="pay-handoff-title">
          <div className="pay-handoff__banner">
            <div className="pay-handoff__brand">
              <img src="/assets/tamas-pay/T-mark.svg" alt="" width={30} height={36} />
              <img src="/assets/tamas-pay/logotype-fa.svg" alt="تماس پی" height={26} />
            </div>
            <h2 id="pay-handoff-title">پرداخت این سفارش در تماس پی انجام می‌شود</h2>
            <p>تماس پی، سامانهٔ پرداخت تماس مارکت است؛ روش پرداخت، آدرس تحویل و ثبت نهایی سفارش آن‌جا انجام می‌شود.</p>
            <ul className="pay-handoff__methods" aria-label="روش‌های پرداخت در تماس پی">
              {PAY_METHODS.map((method) => (
                <li key={method.label}><Icon name={method.icon} /> {method.label}</li>
              ))}
            </ul>
          </div>
          <ol className="pay-handoff__steps">
            {STEPS.map((step, index) => (
              <li key={step.title}>
                <span aria-hidden="true">{formatNumber(index + 1)}</span>
                <div>
                  <b>{step.title}</b>
                  <small>{step.text}</small>
                </div>
              </li>
            ))}
          </ol>
        </section>

        <section className="co-section" aria-labelledby="pay-handoff-items">
          <header className="co-section__head">
            <span className="co-section__num" aria-hidden="true"><Icon name="box" /></span>
            <div>
              <h2 id="pay-handoff-items">اقلام سفارش</h2>
              <p>{formatNumber(lines.length)} کالا · {formatNumber(cartCount(lines))} عدد</p>
            </div>
          </header>
          <div className="co-section__body">
            <ul className="co-lines">
              {lines.slice(0, PREVIEW_LINES).map((line) => (
                <li key={line.key} className="co-line">
                  <span className="co-line__thumb">
                    {line.imageUrl ? <img src={line.imageUrl} alt="" loading="lazy" decoding="async" /> : <Icon name="box" />}
                    <b aria-label={`${formatNumber(line.qty)} عدد`}>{formatNumber(line.qty)}</b>
                  </span>
                  <span className="co-line__body">
                    <span className="co-line__title">{faText(line.title)}</span>
                    <span className="co-line__meta">
                      {line.color && <>{line.color} · </>}{WAREHOUSE_LABELS[line.warehouse]}
                    </span>
                  </span>
                  <span className="co-line__price"><Price amount={line.price * line.qty} /></span>
                </li>
              ))}
            </ul>
            {hidden > 0 && <p className="co-hint">و {formatNumber(hidden)} قلم دیگر که همگی به تماس پی منتقل می‌شوند.</p>}

            <div className="co-field">
              <label htmlFor="pay-handoff-note"><Icon name="doc" /> توضیحات سفارش <small>(اختیاری)</small></label>
              <textarea
                id="pay-handoff-note"
                className="textarea"
                rows={2}
                maxLength={1000}
                placeholder="مثلاً زمان مناسب تحویل یا توضیح برای انبار"
                value={note}
                onChange={(event) => setNote(event.target.value)}
              />
            </div>
          </div>
        </section>
      </div>

      <aside className="co-side" aria-labelledby="pay-handoff-summary">
        <div className="co-summary">
          <header className="co-summary__head">
            <h2 id="pay-handoff-summary">خلاصهٔ سفارش</h2>
            <span>{formatNumber(lines.length)} کالا · {formatNumber(cartCount(lines))} عدد</span>
          </header>
          <dl className="co-totals">
            <div><dt>جمع سبد خرید</dt><dd><Price amount={cartTotal(lines)} /></dd></div>
          </dl>
          <p className="co-hint">
            <Icon name="help" />
            تخفیف‌ها و هزینهٔ هر روش پرداخت در تماس پی محاسبه و پیش از ثبت نمایش داده می‌شود.
          </p>
        </div>

        <div className="co-submit">
          <div className="co-submit__total">
            <span>جمع سبد</span>
            <b><Price amount={cartTotal(lines)} /></b>
          </div>
          <button type="button" className="co-cta" disabled={leaving || lines.length === 0} aria-busy={leaving || undefined} onClick={go}>
            <Icon name="shield" />
            {leaving ? 'در حال انتقال به تماس پی…' : 'ادامه و پرداخت در تماس پی'}
          </button>
          <button type="button" className="co-back" disabled={leaving} onClick={onCancel}>بازگشت به سبد خرید</button>
        </div>

        <ul className="co-trust" aria-label="تضمین‌های خرید">
          <li><Icon name="shield" /> پرداخت امن</li>
          <li><Icon name="check" /> ضمانت اصالت کالا</li>
          <li><Icon name="support" /> پشتیبانی فروش</li>
        </ul>
      </aside>
    </div>
  );
}
