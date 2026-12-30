import type { TrackingAiStateDTO, TrackingReviewDTO } from '@tamas/shared';
import { formatMoney, formatNumber } from '@tamas/shared';
import { AdminState } from '../AdminState';
import { phoneName } from './ComparisonTab';
import type { PickTarget } from './TrackingDialogs';

interface Props {
  reviews: TrackingReviewDTO[];
  ai: TrackingAiStateDTO;
  busy: boolean;
  onDecide: (productId: number, itemId: number, decision: 'confirmed' | 'rejected') => void;
  onPick: (target: PickTarget) => void;
  onAiEnabled: (enabled: boolean) => void;
}

export function ReviewTab({ reviews, ai, busy, onDecide, onPick, onAiEnabled }: Props) {
  return (
    <div className="space-y-4">
      <section className="a-card p-5">
        <label className="flex items-start gap-2">
          <input type="checkbox" className="mt-1" checked={ai.enabled} disabled={busy} onChange={(event) => onAiEnabled(event.target.checked)} />
          <span>
            <strong className="a-strong">کمک هوش مصنوعی برای رنگ‌های نامطمئن</strong>
            <span className="a-hint block">
              {ai.ready
                ? `مدل ${ai.model}؛ امروز ${formatNumber(ai.askedToday)} از ${formatNumber(ai.dailyLimit)} سؤال مجاز پرسیده شده است. فقط بین گزینه‌های همین صف انتخاب می‌کند و هیچ قیمتی را عوض نمی‌کند.`
                : 'هنوز سرویسی تنظیم نشده است؛ از تنظیمات، بخش هوش مصنوعی، سرویس و مدل را وارد کنید.'}
            </span>
            {ai.lastError && <span className="block a-error-text" role="note">آخرین تلاش ناموفق بود: {ai.lastError}</span>}
          </span>
        </label>
      </section>
      {reviews.length === 0 ? <section className="a-card"><AdminState kind="empty" title="موردی برای بازبینی نیست." text="هر تطبیقی که قطعی نباشد اینجا می‌آید." /></section> : reviews.map((review) => (
        <article key={`${review.id}-${review.siteId}`} className="a-card p-5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div><h2 className="a-card-title">{phoneName(review)}</h2><p className="a-card-desc">در {review.siteName}، قیمت ما {review.price > 0 ? formatMoney(review.price) : 'ثبت نشده'}</p></div>
            <button type="button" className="a-btn a-btn--ghost a-btn--sm" disabled={busy} onClick={() => onPick({ productId: review.id, title: phoneName(review), siteId: review.siteId, siteName: review.siteName, search: review.title.split(/\s\d/)[0] ?? review.title })}>گزینهٔ دیگری درست است</button>
          </div>
          <ul className="mt-4">
            {review.candidates.map((candidate) => (
              <li key={candidate.itemId} className="tracking-row">
                <div className="tracking-row-copy">
                  <a className="a-link" href={candidate.url} target="_blank" rel="noreferrer">{candidate.siteTitle} — {candidate.siteColor}</a>
                  <p className="a-hint mt-1">{candidate.price === null ? 'بدون قیمت' : formatMoney(candidate.price)}، {candidate.inStock ? 'موجود' : 'ناموجود'}، اطمینان {formatNumber(candidate.confidence)}٪</p>
                  <p className="a-hint mt-1">{candidate.reason}</p>
                  {candidate.aiReason && <p className="a-hint mt-1">نظر هوش مصنوعی{candidate.aiConfidence === null ? '' : ` (${formatNumber(candidate.aiConfidence)}٪)`}: {candidate.aiReason}</p>}
                </div>
                <div className="flex gap-2">
                  <button type="button" className="a-btn a-btn--primary a-btn--sm" disabled={busy} onClick={() => onDecide(review.id, candidate.itemId, 'confirmed')}>همین کالاست</button>
                  <button type="button" className="a-btn a-btn--secondary a-btn--sm" disabled={busy} onClick={() => onDecide(review.id, candidate.itemId, 'rejected')}>این نیست</button>
                </div>
              </li>
            ))}
          </ul>
        </article>
      ))}
    </div>
  );
}
