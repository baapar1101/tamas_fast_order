import { useEffect, useState } from 'react';
import { WAREHOUSE_LABELS, formatMoney, formatNumber } from '@tamas/shared';
import { Price } from '../components/Price';
import { PrintInvoiceLayout, type PrintInvoiceItem } from '../components/PrintInvoiceLayout';
import { cartCount, cartTotal, useCart } from '../store/cart';
import { CartHoldNote, CartHoldTimer } from './cartHold';
import { Icon } from '../components/Icon';
import { faText } from '../lib/text';
import { resolveImageUrl } from '../lib/images';
import './shopping-flow.css';
import './cart-panel.css';

interface Props {
  onCheckout: () => void;
  canViewPrices: boolean;
  hidePrintLayout?: boolean;
  /** Shown on the empty cart so the shopper has a way back to the catalog. */
  onBrowse?: () => void;
}

const WHOLESALE_THRESHOLD = 5_000_000;

function TrashIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" className="cp-svg">
      <path d="M4.5 7h15M9.5 7V5.2c0-.7.5-1.2 1.2-1.2h2.6c.7 0 1.2.5 1.2 1.2V7M6.6 7l.8 11.6c.1 1 .9 1.8 1.9 1.8h5.4c1 0 1.8-.8 1.9-1.8L17.4 7M10.2 11v5.5M13.8 11v5.5" />
    </svg>
  );
}

function WhatsAppIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" className="cp-svg">
      <path d="M12 3.2a8.8 8.8 0 0 0-7.6 13.2L3.2 20.8l4.5-1.2A8.8 8.8 0 1 0 12 3.2Z" />
      <path className="cp-svg-fill" d="M9 8.4c.3-.6.6-.6.9-.6h.5c.2 0 .4 0 .5.4l.7 1.7c.1.2 0 .4-.1.6l-.5.6c-.1.1-.2.3 0 .5.3.6.8 1.2 1.3 1.6.6.5 1.1.8 1.6 1 .2.1.4 0 .5-.1l.6-.7c.2-.2.4-.2.6-.1l1.6.8c.2.1.4.2.4.4 0 .5-.2 1.2-.7 1.5-.5.4-1.3.6-2.3.3a8.6 8.6 0 0 1-5.1-4.6c-.5-1.1-.4-2.4.4-3.3Z" />
    </svg>
  );
}

export function CartPanel({ onCheckout, canViewPrices, hidePrintLayout, onBrowse }: Props) {
  const lines = useCart((s) => s.lines);
  const setQty = useCart((s) => s.setQty);
  const remove = useCart((s) => s.remove);
  const clear = useCart((s) => s.clear);
  const notes = useCart((s) => s.note);
  const setNotes = useCart((s) => s.setNote);

  const [confirmClear, setConfirmClear] = useState(false);
  const [noteOpen, setNoteOpen] = useState(Boolean(notes));

  const total = cartTotal(lines);
  const count = cartCount(lines);
  const progressPercent = Math.min(100, Math.floor((total / WHOLESALE_THRESHOLD) * 100));
  const remainingToThreshold = Math.max(0, WHOLESALE_THRESHOLD - total);
  const reachedThreshold = remainingToThreshold === 0;

  // A pending «empty the cart?» question expires on its own.
  useEffect(() => {
    if (!confirmClear) return;
    const timer = window.setTimeout(() => setConfirmClear(false), 5000);
    return () => window.clearTimeout(timer);
  }, [confirmClear]);

  useEffect(() => {
    if (notes) setNoteOpen(true);
  }, [notes]);

  const printItems: PrintInvoiceItem[] = lines.map((l) => ({
    key: l.key,
    title: l.title,
    color: l.color,
    warehouse: l.warehouse,
    qty: l.qty,
    price: l.price,
  }));

  const handleWhatsApp = () => {
    let text = `سلام، درخواست ثبت سفارش دارم:\n\n`;
    lines.forEach((l) => {
      text += `- ${l.title} (${l.color || 'بدون رنگ'} - ${WAREHOUSE_LABELS[l.warehouse]}): ${l.qty} عدد\n`;
    });
    if (canViewPrices) text += `\nجمع کل: ${formatMoney(total)}\n`;
    else text += `\nقیمت پس از تأیید حساب همکاری اعلام می‌شود.\n`;
    if (notes) text += `\nتوضیحات: ${notes}\n`;
    window.open(`https://wa.me/989135006644?text=${encodeURIComponent(text)}`, '_blank');
  };

  const priceClass = (base: string) => (canViewPrices ? base : `${base} price-obscured`);

  return (
    <aside className="cart cp" id="cart" aria-label="سبد خرید">
      <header className="cp-head">
        <span className="cp-head-icon"><Icon name="bag" /></span>
        <div className="cp-head-text">
          <h2>سبد خرید</h2>
          <p>{lines.length > 0 ? `${formatNumber(lines.length)} کالا · ${formatNumber(count)} عدد` : 'هنوز کالایی اضافه نشده'}</p>
        </div>
        {lines.length > 0 && (
          confirmClear ? (
            <div className="cp-clear-confirm" role="group" aria-label="تأیید خالی کردن سبد">
              <span>خالی شود؟</span>
              <button type="button" className="cp-clear-yes" onClick={() => { clear(); setConfirmClear(false); }}>بله</button>
              <button type="button" className="cp-clear-no" onClick={() => setConfirmClear(false)}>خیر</button>
            </div>
          ) : (
            <button type="button" className="cp-clear" onClick={() => setConfirmClear(true)}>
              <TrashIcon /> خالی کردن
            </button>
          )
        )}
      </header>

      {lines.length === 0 ? (
        <div className="cp-empty">
          <span className="cp-empty-art" aria-hidden="true"><Icon name="bag" /></span>
          <p className="cp-empty-title">سبد خرید شما خالی است</p>
          <p className="cp-empty-text">کالاهای موردنظر را با دکمهٔ «+» روی هر کالا به سبد اضافه کنید.</p>
          {onBrowse && (
            <button type="button" className="cp-btn cp-btn--primary cp-btn--sm" onClick={onBrowse}>
              مشاهده کالاها
            </button>
          )}
        </div>
      ) : (
        <>
          <div className={`cp-goal${reachedThreshold ? ' is-done' : ''}`}>
            <div className="cp-goal-row">
              <span className="cp-goal-label">
                {reachedThreshold && <Icon name="check" />}
                {reachedThreshold ? 'به حد نصاب خرید عمده رسیدید' : 'حد نصاب سفارش عمده'}
              </span>
              <span className="cp-goal-pct">{formatNumber(progressPercent)}٪</span>
            </div>
            <div
              className="cp-goal-bar"
              role="progressbar"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={progressPercent}
              aria-label="پیشرفت تا حد نصاب سفارش عمده"
            >
              <span style={{ width: `${progressPercent}%` }} />
            </div>
            {!reachedThreshold && (
              <p className="cp-goal-hint">
                {canViewPrices
                  ? <>فقط <Price amount={remainingToThreshold} /> تا حد نصاب عمده</>
                  : <>حد نصاب خرید عمده: <Price amount={WHOLESALE_THRESHOLD} /></>}
              </p>
            )}
          </div>

          <ul className="cp-items">
            {lines.map((line) => {
              const atMax = line.qty >= line.maxStock;
              return (
                <li className="cp-item" key={line.key}>
                  <div className="cp-thumb">
                    {line.imageUrl
                      ? <img src={resolveImageUrl(line.imageUrl)} alt="" loading="lazy" />
                      : <Icon name="box" />}
                  </div>
                  <div className="cp-item-body">
                    <div className="cp-item-top">
                      <p className="cp-item-title">{faText(line.title)}</p>
                      <button type="button" className="cp-remove" onClick={() => remove(line.key)} aria-label={`حذف ${faText(line.title)} از سبد`} title="حذف از سبد">
                        <TrashIcon />
                      </button>
                    </div>
                    <div className="cp-item-meta">
                      <span className="cp-tag">{line.color || 'بدون رنگ'}</span>
                      <span className="cp-tag">{WAREHOUSE_LABELS[line.warehouse]}</span>
                      <CartHoldTimer line={line} />
                    </div>
                    <div className="cp-item-foot">
                      <div className="cp-stepper">
                        <button type="button" onClick={() => setQty(line.key, line.qty + 1)} disabled={atMax} aria-label="افزایش تعداد" title={atMax ? 'بیشتر از این موجود نیست' : undefined}>+</button>
                        <span aria-live="polite">{formatNumber(line.qty)}</span>
                        <button type="button" onClick={() => setQty(line.key, line.qty - 1)} aria-label={line.qty <= 1 ? 'حذف از سبد' : 'کاهش تعداد'}>
                          {line.qty <= 1 ? <TrashIcon /> : '−'}
                        </button>
                      </div>
                      <div className="cp-item-price">
                        <span className={priceClass('cp-line-total')}><Price amount={line.price * line.qty} /></span>
                        {line.qty > 1 && canViewPrices && (
                          <span className="cp-unit">هر عدد <Price amount={line.price} /></span>
                        )}
                      </div>
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>

          <CartHoldNote className="cp-hold-note" />

          <div className="cp-summary">
            <dl className="cp-totals">
              <div>
                <dt>تعداد اقلام</dt>
                <dd>{formatNumber(lines.length)} کالا · {formatNumber(count)} عدد</dd>
              </div>
            </dl>

            {noteOpen ? (
              <label className="cp-note">
                <span>توضیحات سفارش</span>
                <textarea
                  maxLength={1000}
                  placeholder="اختیاری — همراه سفارش ثبت می‌شود"
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  rows={2}
                />
              </label>
            ) : (
              <button type="button" className="cp-note-toggle" onClick={() => setNoteOpen(true)}>
                + افزودن توضیحات سفارش
              </button>
            )}

            <div className="cp-secondary">
              <button type="button" className="cp-btn cp-btn--wa" onClick={handleWhatsApp} aria-label="ارسال سفارش در واتس‌اپ" title="ارسال سفارش در واتس‌اپ">
                <WhatsAppIcon /> واتس‌اپ
              </button>
              <button type="button" className="cp-btn cp-btn--ghost" onClick={() => window.print()} aria-label="چاپ پیش‌فاکتور" title="چاپ پیش‌فاکتور">
                <Icon name="printer" /> پیش‌فاکتور
              </button>
            </div>

            {/* Desktop: the last block of the column. Mobile: a bar pinned above the tab bar. */}
            <div className="cp-checkout-bar">
              <div className="cp-grand">
                <span>مجموع فاکتور</span>
                <b className={priceClass('cp-grand-value')}><Price amount={total} /></b>
              </div>
              <button type="button" className="cp-btn cp-btn--primary cp-checkout" onClick={onCheckout}>
                ادامه و تکمیل خرید
                <Icon name="chevron" />
              </button>
            </div>
          </div>
        </>
      )}

      {/* Hidden print layout, revealed only during window.print() via global CSS */}
      {!hidePrintLayout && (
        <PrintInvoiceLayout
          title="پیش‌فاکتور فروش"
          items={printItems}
          total={total}
          showStamp={false}
        />
      )}
    </aside>
  );
}
