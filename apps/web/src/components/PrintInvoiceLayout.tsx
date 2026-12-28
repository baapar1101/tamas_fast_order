import { createPortal } from 'react-dom';
import { WAREHOUSE_LABELS, formatNumber, type LoyaltyOrderDTO } from '@tamas/shared';
import { Price } from './Price';

export interface PrintInvoiceItem {
  key: string;
  title: string;
  color?: string | null;
  warehouse: string;
  qty: number;
  price: number;
}

interface Props {
  title: string;
  items: PrintInvoiceItem[];
  total: number;
  /** Customer-club benefits the invoice was issued with. */
  club?: LoyaltyOrderDTO | null;
  subtotal?: number;
  paymentLabel?: string;
  paymentSavings?: number;
  paymentSavingsLabel?: string;
  customerName?: string;
  customerPhone?: string;
  orderId?: string;
  date?: string;
  active?: boolean;
  showStamp?: boolean;
  /** The settlement the customer chose: upfront payment and each due amount (null = optional). */
  paymentUpfront?: number;
  paymentSchedule?: Array<{ label: string; amount: number | null }>;
}

export function PrintInvoiceLayout({ title, items, total, subtotal, club, paymentLabel, paymentSavings = 0, paymentSavingsLabel, customerName, customerPhone, orderId, date, active = true, showStamp = true, paymentUpfront, paymentSchedule }: Props) {
  return createPortal(
    <div className={`print-invoice-layout${active ? ' is-print-target' : ''}`}>
      <div className="invoice-header">
        <div className="invoice-header-right">
          <h2>{title}</h2>
          <div className="invoice-meta">
            {orderId && <div>شماره سفارش: {orderId}</div>}
            <div>تاریخ: {date || new Date().toLocaleDateString('fa-IR')}</div>
          </div>
        </div>
        <div className="invoice-header-center">
          <img src="/logo.png" alt="Logo" className="invoice-logo" onError={(e) => e.currentTarget.style.display = 'none'} />
        </div>
        <div className="invoice-header-left">
          {customerName && <div>خریدار: {customerName}</div>}
          {customerPhone && <div>تلفن: {customerPhone}</div>}
        </div>
      </div>

      <table className="invoice-table">
        <thead>
          <tr>
            <th>ردیف</th>
            <th>شرح کالا</th>
            <th>رنگ</th>
            <th>انبار</th>
            <th>تعداد</th>
            <th>قیمت واحد</th>
            <th>قیمت کل</th>
          </tr>
        </thead>
        <tbody>
          {items.map((item, index) => (
            <tr key={item.key}>
              <td>{index + 1}</td>
              <td>{item.title}</td>
              <td>{item.color || '—'}</td>
              <td>{WAREHOUSE_LABELS[item.warehouse as keyof typeof WAREHOUSE_LABELS] || item.warehouse}</td>
              <td>{formatNumber(item.qty)}</td>
              <td><Price amount={item.price} /></td>
              <td><Price amount={item.price * item.qty} /></td>
            </tr>
          ))}
        </tbody>
      </table>

      <div className="invoice-footer-calc">
        <div className="invoice-total">
          {subtotal != null && subtotal !== total && <><span>جمع کالاها:</span><strong><Price amount={subtotal} /></strong></>}
          {paymentLabel && <><span>شرایط پرداخت:</span><strong>{paymentLabel}</strong></>}
          {paymentSavings > 0 && <><span>{paymentSavingsLabel || 'سود شما از شرایط پرداخت'}:</span><strong><Price amount={paymentSavings} /></strong></>}
          {club && club.discountAmount > 0 && <><span>تخفیف باشگاه (سطح {club.label})، در قیمت‌ها:</span><strong><Price amount={club.discountAmount} /></strong></>}
          {club?.freeShipping && <><span>ارسال:</span><strong>رایگان با ماهکس</strong></>}
          <span>مبلغ کل فاکتور:</span>
          <strong><Price amount={total} /></strong>
        </div>
      </div>

      {(paymentUpfront != null || (paymentSchedule?.length ?? 0) > 0) && (
        <table className="invoice-table invoice-schedule">
          <thead>
            <tr><th colSpan={2}>برنامهٔ تسویه{paymentLabel ? ` — ${paymentLabel}` : ''}</th></tr>
          </thead>
          <tbody>
            {paymentUpfront != null && paymentUpfront > 0 && (
              <tr><td>پیش‌پرداخت</td><td><Price amount={paymentUpfront} /></td></tr>
            )}
            {paymentSchedule?.map((item, index) => (
              <tr key={`${item.label}-${index}`}>
                <td>{item.label}</td>
                <td>{item.amount == null ? 'اختیاری' : <Price amount={item.amount} />}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      <div className="invoice-footer">
        <div className="invoice-terms">
          <p>کالاهای موضوع این فاکتور تا زمان تسویه کامل وجه و پاس شدن چک‌ها/اسناد پرداخت، نزد خریدار به صورت «امانت» محسوب می‌گردد و مالکیت قانونی آن‌ها کماکان متعلق به «تماس مارکت» است.</p>
        </div>
        <div className="invoice-signature">
          <p>مهر و امضای فروشنده</p>
          {showStamp && <img src="/sign.png" alt="امضا" className="sign-img" />}
        </div>
      </div>
    </div>,
    document.body,
  );
}
