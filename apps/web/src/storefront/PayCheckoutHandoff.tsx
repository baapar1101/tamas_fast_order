import { useState } from 'react';
import { formatNumber } from '@tamas/shared';
import { Icon } from '../components/Icon';
import { Price } from '../components/Price';
import { payCheckoutUrl } from '../lib/paySite';
import { cartCount, cartTotal, useCart } from '../store/cart';
import './pay-site.css';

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

  return (
    <section className="card pay-checkout-handoff" aria-labelledby="pay-handoff-title">
      <div className="pay-checkout-handoff__brand">
        <img src="/assets/tamas-pay/T-mark.svg" alt="" width={34} height={41} />
        <img src="/assets/tamas-pay/logotype-fa.svg" alt="تماس پی" height={30} />
      </div>
      <h2 id="pay-handoff-title">پرداخت این سفارش در تماس پی انجام می‌شود</h2>
      <p>
        روش پرداخت (کیف پول، درگاه بانکی، خرید چکی یا اعتباری)، آدرس تحویل و ثبت نهایی سفارش در تماس پی، سامانهٔ پرداخت تماس مارکت، انجام می‌شود و پس از آن به فروشگاه برمی‌گردید.
      </p>

      <ul className="pay-checkout-handoff__lines">
        {lines.slice(0, 6).map((line) => (
          <li key={line.key}>
            <span className="pay-checkout-handoff__title">{line.title}{line.color ? ` · ${line.color}` : ''}</span>
            <span className="muted">{formatNumber(line.qty)} عدد</span>
          </li>
        ))}
        {lines.length > 6 && <li className="muted">و {formatNumber(lines.length - 6)} قلم دیگر</li>}
      </ul>

      <div className="pay-checkout-handoff__total">
        <span>{formatNumber(cartCount(lines))} کالا · جمع سبد (پیش از تخفیف و شرایط پرداخت)</span>
        <b><Price amount={cartTotal(lines)} /></b>
      </div>

      <label className="field">
        <span>توضیحات سفارش (اختیاری)</span>
        <textarea className="input" rows={2} value={note} maxLength={1000} onChange={(event) => setNote(event.target.value)} />
      </label>

      <div className="pay-checkout-handoff__actions">
        <button type="button" className="btn primary pay-checkout-handoff__go" disabled={leaving || lines.length === 0} aria-busy={leaving || undefined} onClick={go}>
          <Icon name="shield" />
          {leaving ? 'در حال انتقال به تماس پی…' : 'ادامه و پرداخت در تماس پی'}
        </button>
        <button type="button" className="btn" disabled={leaving} onClick={onCancel}>بازگشت به سبد خرید</button>
      </div>
    </section>
  );
}
