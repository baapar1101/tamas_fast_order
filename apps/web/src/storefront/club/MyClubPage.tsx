import { Link } from 'react-router-dom';
import {
  LOYALTY_CLUB_PATH,
  LOYALTY_GROUP_LABELS,
  LOYALTY_LEVEL_LABELS,
  formatNumber,
  loyaltyBenefitLines,
  loyaltyPeriodLabel,
  type LoyaltyGroup,
  type LoyaltyProgress,
  type LoyaltyStatusDTO,
} from '@tamas/shared';
import { Icon } from '../../components/Icon';
import { clubDate, levelClass, useMyClub } from './club';
import { LevelIcon } from './ClubIcon';
import './club.css';

const money = (value: number) => `${formatNumber(value)} تومان`;
const lastDay = (iso: string) => clubDate(new Date(Date.parse(iso) - 1).toISOString());

function GroupProgress({ group, spent, progress, nextLabel }: {
  group: LoyaltyGroup;
  spent: number;
  progress: LoyaltyProgress | null;
  nextLabel: string | null;
}) {
  const part = progress?.[group] ?? null;
  const label = LOYALTY_GROUP_LABELS[group];
  return (
    <section className={`club-card club-progress${part?.done ? ' is-done' : ''}`} aria-label={`خرید ${label}`}>
      <header>
        <h3><Icon name={group === 'mobile' ? 'mobile' : 'box'} /> خرید {label}</h3>
        {part?.done && <span className="club-done"><Icon name="check" /> تکمیل شد</span>}
      </header>
      <p className="club-progress-total">{money(spent)}</p>
      {part && nextLabel && (
        <>
          <div
            className="club-bar" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={part.percent}
            aria-valuetext={`${formatNumber(part.percent)} درصد`} aria-label={`پیشرفت خرید ${label} تا سطح ${nextLabel}`}
          ><span style={{ inlineSize: `${part.percent}%` }} /></div>
          <dl>
            <div><dt>هدف سطح {nextLabel}</dt><dd>{money(part.target)}</dd></div>
            <div><dt>پیشرفت</dt><dd>{formatNumber(part.percent)}٪</dd></div>
            <div><dt>باقی‌مانده</dt><dd>{part.done ? 'صفر' : money(part.remaining)}</dd></div>
          </dl>
        </>
      )}
    </section>
  );
}

function nextStep(progress: LoyaltyProgress): string {
  const next = LOYALTY_LEVEL_LABELS[progress.next];
  const left = (['mobile', 'accessory'] as const).filter((group) => !progress[group].done)
    .map((group) => `${money(progress[group].remaining)} خرید ${LOYALTY_GROUP_LABELS[group]}`);
  return `تا سطح ${next}: ${left.join(' و ')} مانده است.`;
}

function Status({ status }: { status: LoyaltyStatusDTO }) {
  const { level, phase, progress, benefits } = status;
  const nextLabel = progress ? LOYALTY_LEVEL_LABELS[progress.next] : null;
  const open = phase === 'running';
  return (
    <>
      <section className={`club-level ${levelClass(level)}`} aria-label="سطح فعلی عضویت">
        <span className="club-level-mark" aria-hidden="true">{level === 'regular' ? <Icon name="user" /> : <LevelIcon level={level} />}</span>
        <div>
          <p>سطح فعلی عضویت</p>
          <h3>{level === 'regular' ? 'کاربر عادی' : `سطح ${status.levelLabel}`}</h3>
          {phase === 'ended'
            ? <p>این دورهٔ باشگاه به پایان رسیده است.</p>
            : <p>{progress ? (open ? nextStep(progress) : `بازهٔ خرید این دوره تمام شده است${status.benefitsEndAt ? ` و مزایای سطح شما تا ${lastDay(status.benefitsEndAt)} برقرار است` : ''}.`) : 'شما در بالاترین سطح باشگاه هستید.'}</p>}
        </div>
        <dl>
          <div><dt>بازه محاسبه خرید</dt><dd>{loyaltyPeriodLabel(status)}</dd></div>
          {status.benefitsEndAt && <div><dt>اعتبار مزایا</dt><dd>تا {lastDay(status.benefitsEndAt)}</dd></div>}
        </dl>
      </section>

      <div className="club-pair">
        <GroupProgress group="mobile" spent={status.spend.mobile} progress={progress} nextLabel={nextLabel} />
        <GroupProgress group="accessory" spent={status.spend.accessory} progress={progress} nextLabel={nextLabel} />
      </div>
      {progress && progress.mobile.done !== progress.accessory.done && open && (
        <p className="club-notice">
          گروه {LOYALTY_GROUP_LABELS[progress.mobile.done ? 'mobile' : 'accessory']} کامل شده است؛ برای رسیدن به سطح {nextLabel} باید گروه {LOYALTY_GROUP_LABELS[progress.mobile.done ? 'accessory' : 'mobile']} هم کامل شود.
        </p>
      )}

      <section className="club-card" aria-labelledby="my-club-benefits">
        <h3 id="my-club-benefits">مزایای اختصاصی سطح فعلی</h3>
        {level !== 'regular' && benefits ? (
          <>
            <ul className="club-checks">{loyaltyBenefitLines(status.tiers[level]).map((line) => <li key={line}><Icon name="check" /> {line}</li>)}</ul>
            {status.tiers[level].mobileDiscountPercent > 0 && status.tiers[level].mobileDiscountDays > 0 && (
              <p className="club-hint">
                {status.mobileDiscountEndsAt ? `تخفیف گروه موبایل شما تا ${clubDate(status.mobileDiscountEndsAt)} فعال است.` : 'مهلت یک‌بارهٔ تخفیف گروه موبایل شما تمام شده است.'}
              </p>
            )}
            <p className="club-hint">قیمت‌های سایت برای شما با همین تخفیف نمایش داده می‌شود و نیازی به کد تخفیف نیست.</p>
          </>
        ) : (
          <p className="club-hint">{phase === 'ended' ? 'مزایای این دوره دیگر فعال نیست.' : 'هنوز مزیتی برای شما فعال نشده است. با رسیدن به سطح برنزی، مزایای آن خودکار فعال می‌شود.'}</p>
        )}
        <Link to={LOYALTY_CLUB_PATH} className="club-link">همهٔ سطح‌ها و مزایا</Link>
      </section>

      <p className="club-updated">
        خرید سفارش‌های {status.orderBasis === 'paid' ? 'پرداخت‌شده' : status.orderBasis === 'paid_or_delivered' ? 'پرداخت یا تحویل‌شده' : 'تأییدشده'} حساب شده است{status.includesInStore ? '؛ خریدهای حضوری هم در آن هست' : ''}.
        {' '}به‌روزرسانی: ساعت {new Date(status.updatedAt).toLocaleTimeString('fa-IR', { timeZone: 'Asia/Tehran', hour: '2-digit', minute: '2-digit' })}
      </p>
    </>
  );
}

export function MyClubPage() {
  const query = useMyClub({ live: true });
  const status = query.data;
  return (
    <div className="club-mine">
      <header className="club-mine-head">
        <h2>باشگاه مشتریان من</h2>
        <p>سطح عضویت، پیشرفت خرید و مزایای شما</p>
      </header>
      {query.isPending ? (
        <div className="club-loading" aria-busy="true" aria-label="در حال دریافت وضعیت باشگاه">
          <div className="skeleton" /><div className="skeleton" /><div className="skeleton" />
        </div>
      ) : !status ? (
        <section className="club-card club-empty" role="alert">
          <h3>وضعیت باشگاه دریافت نشد</h3>
          <p>اتصال اینترنت را بررسی کنید و دوباره تلاش کنید.</p>
          <button type="button" className="btn primary" disabled={query.isFetching} onClick={() => void query.refetch()}>{query.isFetching ? 'در حال دریافت…' : 'تلاش دوباره'}</button>
        </section>
      ) : status.phase === 'off' || status.phase === 'upcoming' ? (
        <section className="club-card club-empty">
          <h3>{status.phase === 'upcoming' ? `باشگاه از ${clubDate(status.startsAt)} شروع می‌شود` : 'باشگاه مشتریان هنوز شروع نشده است'}</h3>
          <p>بعد از شروع، سطح و پیشرفت خرید خود را همین‌جا می‌بینید.</p>
          <Link to={LOYALTY_CLUB_PATH} className="club-link">آشنایی با باشگاه مشتریان</Link>
        </section>
      ) : <Status status={status} />}
    </div>
  );
}
