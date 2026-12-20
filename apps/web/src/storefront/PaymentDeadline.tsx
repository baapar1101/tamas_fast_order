import { useEffect, useState } from 'react';
import { ORDER_PAYMENT_MINUTES, formatNumber, orderPaymentMinutesLeft, type OrderDTO } from '@tamas/shared';
import { cn } from '../components/ui/cn';
import './payment-deadline.css';

const TICK_MS = 15_000;

/** A clock that ticks every 15 s and again when the tab comes back into view. */
function useNow(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const tick = () => setNow(Date.now());
    const timer = window.setInterval(tick, TICK_MS);
    const onVisible = () => { if (document.visibilityState === 'visible') tick(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, []);
  return now;
}

/** Whether the invoice is still inside its payment window. */
export function paymentWindowOpen(order: Pick<OrderDTO, 'paymentDueAt'>, now = Date.now()): boolean {
  return Boolean(order.paymentDueAt) && new Date(order.paymentDueAt!).getTime() > now;
}

/** «⏳ ۷ دقیقه تا لغو»: whole minutes left to pay this invoice. */
export function PaymentDeadline({ order, className }: { order: Pick<OrderDTO, 'paymentDueAt'>; className?: string }) {
  const now = useNow();
  if (!order.paymentDueAt) return null;
  const minutes = orderPaymentMinutesLeft(order.paymentDueAt, now);
  if (minutes <= 0) {
    return <span className={cn('pay-deadline pay-deadline--over', className)}>مهلت پرداخت تمام شد</span>;
  }
  return (
    <span
      className={cn('pay-deadline', minutes <= 3 && 'pay-deadline--urgent', className)}
      title="اگر تا این زمان پرداخت نکنید یا رسید یا چک ثبت نکنید، فاکتور خودکار لغو می‌شود و کالا به موجودی برمی‌گردد."
    >
      <span aria-hidden="true">⏳</span> {formatNumber(minutes)} دقیقه تا لغو فاکتور
    </span>
  );
}

/** One line explaining the payment window. */
export function PaymentDeadlineNote({ className }: { className?: string }) {
  return (
    <p className={cn('pay-deadline-note', className)}>
      کالاهای این فاکتور {formatNumber(ORDER_PAYMENT_MINUTES)} دقیقه برای شما رزرو است. اگر در این مدت پرداخت نکنید یا رسید واریز یا چک را ثبت نکنید، فاکتور خودکار لغو می‌شود.
    </p>
  );
}
