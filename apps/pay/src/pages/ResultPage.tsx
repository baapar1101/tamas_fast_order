import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Icon } from '@web/components/Icon';
import { api } from '@web/lib/api';
import { useAuth } from '@web/store/auth';
import { shopLink, useSites } from '../lib/sites';

/** Where the bank returns the shopper (via the API callback) after an order payment. */
export function ResultPage() {
  const [params] = useSearchParams();
  const user = useAuth((state) => state.user);
  const { shop } = useSites();
  const [retrying, setRetrying] = useState(false);
  const [retryError, setRetryError] = useState('');
  const isSuccess = params.get('status') === 'success';
  // The cash part and fee of a phone cheque order: its cheque and contract are still to come.
  const chequeNext = isSuccess && params.get('next') === 'cheque';
  const orderId = Number(params.get('orderId'));
  const hasOrder = Number.isInteger(orderId) && orderId > 0;
  const trackingCode = params.get('trackingCode');
  const error = params.get('error');
  const canRetry = !isSuccess && Boolean(user) && hasOrder;
  // An order exists once the bank was reached, so the shop's cart is done with.
  const backToShop = shopLink(shop, hasOrder ? '/pay-return?done=1&next=%2Faccount' : '/');

  const retry = async () => {
    setRetrying(true);
    setRetryError('');
    try {
      const res = await api.post<{ url: string }>('/payment/create', { orderId });
      if (res.url) {
        window.location.href = res.url;
        return;
      }
      setRetryError('آدرس درگاه پرداخت دریافت نشد.');
    } catch (err) {
      setRetryError(err instanceof Error ? err.message : 'اتصال به درگاه پرداخت ناموفق بود.');
    }
    setRetrying(false);
  };

  return (
    <div className="pay-page pay-page--narrow">
      <section className={`pay-result pay-result--${isSuccess ? 'success' : 'failed'}`} aria-labelledby="result-title">
        <span className="pay-result__icon" aria-hidden="true"><Icon name={isSuccess ? 'check' : 'warn'} /></span>
        <h1 id="result-title">{isSuccess ? 'پرداخت با موفقیت انجام شد' : 'پرداخت انجام نشد'}</h1>
        <p>
          {chequeNext
            ? 'هزینهٔ خدمات و مبلغ نقدی سفارش پرداخت شد. سفارش هنوز نهایی نیست: چک دیجیتال را در پیشخوان ثبت کنید تا پس از تأیید چک و امضای قرارداد نهایی شود.'
            : isSuccess
            ? 'سفارش شما پرداخت و تأیید شد و برای ارسال آماده می‌شود.'
            : 'پرداخت لغو شد یا با خطا روبه‌رو شد. اگر مبلغی از حساب شما کم شده باشد، بانک حداکثر تا ۷۲ ساعت آن را برمی‌گرداند.'}
        </p>
        <dl className="pay-facts">
          {hasOrder && <><dt>شناسهٔ سفارش</dt><dd className="pay-ltr">{orderId}</dd></>}
          {trackingCode && <><dt>کد پیگیری بانک</dt><dd className="pay-ltr">{trackingCode}</dd></>}
          {error && !isSuccess && <><dt>کد خطا</dt><dd className="pay-ltr">{error}</dd></>}
        </dl>
        {retryError && <div className="pay-alert pay-alert--danger" role="alert">{retryError}</div>}
        <div className="pay-result__actions">
          {canRetry && (
            <button type="button" className="pay-btn pay-btn--primary" disabled={retrying} aria-busy={retrying || undefined} onClick={() => void retry()}>
              {retrying ? 'در حال اتصال به درگاه…' : 'تلاش دوباره برای پرداخت'}
            </button>
          )}
          <a href={backToShop} className={canRetry || chequeNext ? 'pay-btn pay-btn--outline' : 'pay-btn pay-btn--primary'}>سفارش‌های من در فروشگاه</a>
          {user && <Link to="/dashboard" className={chequeNext ? 'pay-btn pay-btn--primary' : 'pay-btn pay-btn--ghost'}>{chequeNext ? 'ثبت چک دیجیتال' : 'پیشخوان تماس پی'}</Link>}
        </div>
      </section>
    </div>
  );
}
