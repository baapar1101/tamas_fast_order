import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useInfiniteQuery } from '@tanstack/react-query';
import { Gift, ScrollText, Star, Trophy } from 'lucide-react';
import { formatNumber, POINTS_LOTTERY_RULE, YALDA_DRAW_RULE, YALDA_LOTTERY_RULE, type PointsCampaignShowcase, type ProductGroupDTO } from '@tamas/shared';
import { api } from '../../lib/api';
import { resolveImageUrl, useImageFallback } from '../../lib/images';
import { useAuth } from '../../store/auth';
import { cartCount, useCart } from '../../store/cart';
import { cn } from '../../components/ui/cn';
import { useInjectedStyles } from '../../components/ui/useInjectedStyles';
import { AuthDialog } from '../AuthDialog';
import { StoreFooter } from '../StoreFooter';
import { MobileAppNavigation } from '../MobileAppNavigation';
import { POINTS_CAMPAIGN_PATH, useLivePointsCampaign, usePointsCampaign, YALDA_PATH } from '../pointsCampaign';
import { pad } from '../flashSale';
import { LandingHeader } from './LandingHeader';
import { SHOP_PATH } from './shopLinks';
import landingCss from './landing.css?inline';
import './yalda.css';

const MEDALS = ['🥇', '🥈', '🥉'];

function YaldaHeroVideo() {
  const videoRef = useRef<HTMLVideoElement>(null);

  useEffect(() => {
    const video = videoRef.current;
    if (!video || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;

    const visibleFraction = 0.5;
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry || entry.intersectionRatio < visibleFraction) return;
      observer.disconnect();
      // Browsers that block inline playback can still show the final frame as a poster.
      void video.play().catch(() => {});
    }, { threshold: visibleFraction });
    observer.observe(video);
    return () => observer.disconnect();
  }, []);

  return (
    <video
      ref={videoRef}
      className="yalda-hero-video"
      src="/assets/slides/yalda-1405-motion.mp4?v=1405"
      poster="/assets/slides/yalda-1405-motion-poster.webp"
      width={768}
      height={768}
      muted
      playsInline
      preload="none"
      aria-hidden="true"
    />
  );
}

/** Yalda opens to customers at 20:00 Tehran time on 21 Azar; until then its page reads as not started. */
const YALDA_OPENS_AT = '2026-12-12T16:30:00.000Z';

function useYaldaOpening(data: PointsCampaignShowcase | null | undefined, dataUpdatedAt: number) {
  const applies = data?.theme === 'yalda-1405' && data.phase === 'running';
  // The opening moment on this device's clock, from the server time in the response.
  const opensAtLocal = applies ? dataUpdatedAt + (Date.parse(YALDA_OPENS_AT) - Date.parse(data.serverTime)) : 0;
  const [, setTick] = useState(0);
  useEffect(() => {
    const remaining = opensAtLocal - Date.now();
    if (!applies || remaining <= 0) return;
    const timer = window.setTimeout(() => setTick((tick) => tick + 1), remaining + 250);
    return () => window.clearTimeout(timer);
  }, [applies, opensAtLocal]);
  if (!applies || Date.now() >= opensAtLocal) return data;
  return { ...data, phase: 'upcoming' as const, startsAt: YALDA_OPENS_AT };
}

function useClock(campaign: PointsCampaignShowcase) {
  const [skew] = useState(() => Date.parse(campaign.serverTime) - Date.now());
  const [now, setNow] = useState(() => Date.now() + skew);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now() + skew), 1000);
    return () => window.clearInterval(timer);
  }, [skew]);
  const target = campaign.phase === 'upcoming' ? campaign.startsAt : campaign.phase === 'running' ? campaign.endsAt : null;
  const left = target ? Math.max(0, Date.parse(target) - now) : 0;
  const total = Math.floor(left / 1000);
  return {
    target,
    days: Math.floor(total / 86400),
    hours: Math.floor((total % 86400) / 3600),
    minutes: Math.floor((total % 3600) / 60),
    seconds: total % 60,
  };
}

function Countdown({ campaign }: { campaign: PointsCampaignShowcase }) {
  const clock = useClock(campaign);
  if (!clock.target) return null;
  const parts: Array<[number, string]> = [[clock.days, 'روز'], [clock.hours, 'ساعت'], [clock.minutes, 'دقیقه'], [clock.seconds, 'ثانیه']];
  return (
    <div className={cn('flex flex-col gap-2', campaign.theme === 'yalda-1405' ? 'items-start' : 'items-center md:items-end')}>
      <span className="text-sm font-medium text-violet-100/90">{campaign.phase === 'upcoming' ? 'تا شروع کمپین' : 'تا پایان کمپین'}</span>
      <div className="flex gap-2" dir="ltr" role="timer" aria-live="off">
        {parts.map(([value, label]) => (
          <div key={label} className="grid min-w-16 place-items-center rounded-2xl border border-white/15 bg-black/25 px-3 py-2 backdrop-blur">
            <span className="text-2xl font-black tabular-nums text-white md:text-4xl">{pad(value)}</span>
            <span className="text-[11px] text-violet-100/80">{label}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

function formatMoment(iso: string | null): string {
  if (!iso) return '';
  return new Intl.DateTimeFormat('fa-IR-u-ca-persian', { timeZone: 'Asia/Tehran', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(iso));
}

/** Rows whose points changed since the last update flash briefly. */
function useChangedRows(campaign: PointsCampaignShowcase | null | undefined): Set<string> {
  const previous = useRef(new Map<string, number>());
  const [changed, setChanged] = useState<Set<string>>(new Set());
  useEffect(() => {
    if (!campaign) return;
    const next = new Map(campaign.leaderboard.map((row) => [`${row.name}|${row.phone}`, row.points]));
    const moved = new Set([...next].filter(([key, points]) => previous.current.has(key) && previous.current.get(key) !== points).map(([key]) => key));
    previous.current = next;
    setChanged(moved);
  }, [campaign]);
  return changed;
}

function Leaderboard({ campaign }: { campaign: PointsCampaignShowcase }) {
  const changed = useChangedRows(campaign);
  const yalda = campaign.theme === 'yalda-1405';
  const leader = campaign.winners ? campaign.winners.find((winner) => winner.kind === 'first') : campaign.leaderboard[0];
  return (
    <div className={cn('campaign-panel rounded-3xl border p-4 shadow-sm md:p-6', !yalda && 'border-base-100 bg-card-background-50')}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 text-lg font-black text-title-50 md:text-xl"><Trophy className="size-5 text-amber-500" /> جدول امتیازها</h2>
        {campaign.phase === 'running' && (
          <span className="inline-flex items-center gap-1.5 rounded-full bg-rose-500/10 px-3 py-1 text-xs font-bold text-rose-600 dark:text-rose-300">
            <span className="campaign-live-dot size-2 rounded-full bg-rose-500" /> زنده · {formatNumber(campaign.participants)} شرکت‌کننده
          </span>
        )}
      </div>
      <div aria-live="polite" aria-atomic="true">
        {leader && (
          <div className="mt-4 flex items-center gap-3 rounded-2xl border border-amber-400/60 bg-amber-400/10 px-4 py-3">
            <Trophy aria-hidden="true" className="size-6 shrink-0 text-amber-600" />
            <span className="min-w-0 flex-1 text-title-50">
              <span className="block text-xs text-text-100">{campaign.winners ? 'برندهٔ جایزهٔ رتبهٔ اول' : campaign.phase === 'ended' ? 'نفر اول کمپین' : 'صدرنشین جدول'}</span>
              <strong className="block truncate">{leader.name}</strong>
            </span>
            <span className="shrink-0 font-black tabular-nums text-title-50">{formatNumber(leader.points)} امتیاز</span>
          </div>
        )}
      </div>
      {campaign.leaderboard.length === 0 ? (
        <p className="py-10 text-center text-sm text-text-200">
          {campaign.phase === 'ended' ? 'امتیازی در این کمپین ثبت نشد.' : campaign.phase === 'upcoming' ? 'جدول با شروع کمپین و اولین سفارش‌ها پر می‌شود.' : 'هنوز کسی امتیاز نگرفته است؛ اولین نفر باشید!'}
        </p>
      ) : (
        <ol className="mt-4 flex flex-col gap-2">
          {campaign.leaderboard.map((row) => (
            <li
              key={`${row.rank}-${row.phone}`}
              className={cn(
                'flex items-center gap-3 rounded-2xl border px-3 py-2.5',
                row.rank === 1 ? 'border-amber-400/60 bg-amber-400/10' : 'border-base-100 bg-background-soft-100/40',
                changed.has(`${row.name}|${row.phone}`) && 'campaign-row-changed',
              )}
            >
              <span className="grid w-9 shrink-0 place-items-center text-lg font-black text-title-50">{MEDALS[row.rank - 1] ?? formatNumber(row.rank)}</span>
              <span className="min-w-0 flex-1">
                <span className="block truncate font-bold text-title-50">{row.name}</span>
                <span className="block text-xs text-text-200" dir="ltr">{row.phone}</span>
              </span>
              <span className="shrink-0 rounded-xl bg-violet-600/10 px-3 py-1 text-sm font-black tabular-nums text-violet-700 dark:text-violet-300">{formatNumber(row.points)}</span>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

function MyStanding({ campaign, onLogin }: { campaign: PointsCampaignShowcase; onLogin: () => void }) {
  const yalda = campaign.theme === 'yalda-1405';
  if (!campaign.me) {
    return (
      <div className={cn('campaign-panel rounded-3xl border p-5 text-center', !yalda && 'border-violet-400/30 bg-violet-600/5')}>
        <p className="font-bold text-title-50">برای دیدن امتیاز خودتان وارد شوید.</p>
        <button type="button" onClick={onLogin} className="campaign-action mt-3 rounded-xl px-5 py-2.5 text-sm font-bold">ورود / ثبت‌نام همکار</button>
      </div>
    );
  }
  const leader = campaign.leaderboard[0]?.points ?? 0;
  return (
    <div className={cn('campaign-panel rounded-3xl border p-5', !yalda && 'border-violet-400/30 bg-gradient-to-l from-violet-600/10 to-fuchsia-600/10')}>
      <p className="text-sm text-text-200">امتیاز شما</p>
      <p className="mt-1 text-4xl font-black tabular-nums text-violet-700 dark:text-violet-300">{formatNumber(campaign.me.points)}</p>
      <p className="mt-2 text-sm text-title-50">
        {campaign.me.rank
          ? campaign.me.rank === 1 ? 'شما الان نفر اول هستید! 🎉' : `رتبهٔ شما: ${formatNumber(campaign.me.rank)} از ${formatNumber(campaign.participants)} · ${formatNumber(Math.max(0, leader - campaign.me.points))} امتیاز تا نفر اول`
          : 'با اولین سفارش پرداخت‌شده یا تحویل‌شده وارد جدول می‌شوید.'}
      </p>
    </div>
  );
}

function CampaignProducts({ yalda }: { yalda: boolean }) {
  const [pointOrder, setPointOrder] = useState<'asc' | 'desc'>();
  const query = useInfiniteQuery({
    queryKey: ['catalog', 'campaign-products', pointOrder],
    initialPageParam: 1,
    queryFn: ({ signal, pageParam }) => api.get<{ groups: ProductGroupDTO[]; total: number; page: number; perPage: number }>(
      '/catalog/products', { campaignPoints: true, inStock: true, perPage: 24, page: pageParam, campaignPointOrder: pointOrder }, signal,
    ),
    getNextPageParam: (last) => last.page * last.perPage < last.total ? last.page + 1 : undefined,
    staleTime: 60_000,
  });
  const groups = query.data?.pages.flatMap((page) => page.groups) ?? [];
  return (
    <section id="campaign-products" className="mx-auto max-w-7xl scroll-mt-24 px-4 pb-12" aria-labelledby="campaign-products-title">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <h2 id="campaign-products-title" className="flex items-center gap-2 text-xl font-black text-title-50"><Star className="size-5 text-violet-500" /> کالاهای امتیازدار</h2>
        {yalda && (
          <label className="flex flex-wrap items-center gap-2 text-sm text-text-100">
            ترتیب امتیازها
            <select
              className="campaign-panel min-h-11 rounded-xl border px-3 text-sm font-medium text-title-50"
              value={pointOrder ?? ''}
              onChange={(event) => {
                const order = event.target.value;
                setPointOrder(order === 'asc' || order === 'desc' ? order : undefined);
              }}
            >
              <option value="">پیشنهادی</option>
              <option value="desc">بیشترین امتیاز</option>
              <option value="asc">کمترین امتیاز</option>
            </select>
          </label>
        )}
      </div>
      {!groups.length && <p role="status" className="text-text-100">
        {query.isLoading ? 'در حال دریافت کالاها…' : query.isError ? 'دریافت فهرست کالاها انجام نشد.' : 'در حال حاضر کالای امتیازدار موجود نیست.'}
      </p>}
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4 md:gap-4 xl:grid-cols-6">
        {groups.map((group) => {
          const product = yalda ? group.variants.reduce((best, variant) =>
            (variant.campaignPoints ?? 0) > (best.campaignPoints ?? 0) ? variant : best
          ) : group.variants[0]!;
          const points = product.campaignPoints ?? 0;
          return (
            <Link key={group.key} to={`/p/${product.productId}`} className={cn('campaign-product group flex flex-col overflow-hidden rounded-2xl border transition hover:-translate-y-1 hover:shadow-xl', !yalda && 'border-base-100 bg-card-background-50 hover:border-violet-400')}>
              <div className="relative m-2 overflow-hidden rounded-xl bg-white">
                <span className={cn('campaign-product-score absolute start-2 top-2 z-[1] rounded-full px-2.5 py-1 text-xs font-black', !yalda && 'bg-gradient-to-l from-violet-700 to-fuchsia-600 text-amber-100')}>★ {formatNumber(points)} امتیاز</span>
                <img src={resolveImageUrl(product.imageUrl ?? group.imageUrl)} alt={group.title} loading="lazy" onError={useImageFallback} className="aspect-square w-full object-contain p-4 transition duration-300 group-hover:scale-105" />
              </div>
              <h3 className="line-clamp-2 px-4 pb-4 text-sm font-normal leading-6 text-title-50">{group.title}</h3>
            </Link>
          );
        })}
      </div>
      {(query.hasNextPage || query.isFetchNextPageError) && (
        <button type="button" className="campaign-action mx-auto mt-5 block rounded-xl px-5 py-3 text-sm font-bold" disabled={query.isFetchingNextPage} onClick={() => void query.fetchNextPage()}>
          {query.isFetchingNextPage ? 'در حال دریافت…' : query.isFetchNextPageError ? 'تلاش دوباره' : 'کالاهای بیشتر'}
        </button>
      )}
    </section>
  );
}

/**
 * The points campaign page (for example «یلدای تماس مارکت»): prizes, a live
 * leaderboard, the customer's own standing, the rules and the products that
 * earn points; after the draw, the winners.
 */
export function PointsCampaignPage({ yaldaOnly = false }: { yaldaOnly?: boolean }) {
  const ready = useInjectedStyles('landing', landingCss);
  const navigate = useNavigate();
  const { user } = useAuth();
  const lines = useCart((state) => state.lines);
  const { data: loaded, dataUpdatedAt, isLoading } = usePointsCampaign();
  const data = useYaldaOpening(loaded, dataUpdatedAt);
  const campaign = yaldaOnly && data?.theme !== 'yalda-1405' ? null : data;
  const yalda = yaldaOnly || campaign?.theme === 'yalda-1405';
  const campaignPath = yalda ? YALDA_PATH : POINTS_CAMPAIGN_PATH;
  const running = campaign?.phase === 'running';
  const showYaldaVideo = yalda && running;
  const lotteryRule = campaign?.lotteryMode === 'weighted-active-customers' ? YALDA_LOTTERY_RULE
    : campaign?.lotteryMode === 'weighted-campaign-entrants' ? YALDA_DRAW_RULE
    : campaign?.lotteryMode === 'weighted' ? 'شانس شرکت‌کنندگان متناسب با امتیازشان بود.' : POINTS_LOTTERY_RULE;
  useLivePointsCampaign(campaign?.phase === 'running');
  const [authOpen, setAuthOpen] = useState(false);

  useEffect(() => {
    const previous = document.title;
    document.title = `${campaign?.title ?? (yalda ? 'یلدا' : 'کمپین امتیاز')} | تماس مارکت`;
    return () => { document.title = previous; };
  }, [campaign?.title, yalda]);

  if (!ready) return null;

  return (
    <>
      <div className={cn('tg-root tg-store lp-page min-h-screen', yalda && 'yalda-page')}>
        <LandingHeader onLogin={() => setAuthOpen(true)} />
        <main>
          <section className={cn('campaign-hero relative overflow-hidden pb-10 text-white md:pb-14 md:pt-32',
            yalda ? 'pt-36' : 'bg-gradient-to-l from-[#3b0764] via-[#581c87] to-[#7f1d1d] pt-28',
            showYaldaVideo && 'yalda-hero--motion')}>
            {!yalda && <div className="pointer-events-none absolute -end-24 -top-24 size-96 rounded-full bg-fuchsia-400/20 blur-3xl" />}
            {!yalda && <div className="pointer-events-none absolute -bottom-32 -start-20 size-80 rounded-full bg-rose-500/20 blur-3xl" />}
            <div className={cn('campaign-hero-inner relative mx-auto max-w-7xl px-4', !showYaldaVideo && 'flex flex-col',
              !yalda && 'items-center gap-8 text-center md:flex-row md:justify-between md:text-start')}>
              <div className={showYaldaVideo ? 'yalda-hero-copy' : 'contents'}>
                <div className={cn('flex flex-col', yalda ? 'items-start' : 'items-center md:items-start')}>
                  {campaign && (
                    <span className="inline-flex items-center gap-1.5 rounded-full bg-white/15 px-3 py-1 text-xs font-bold">
                      {campaign.phase === 'running' ? <><span className="campaign-live-dot size-2 rounded-full bg-amber-300" /> در حال برگزاری</>
                        : campaign.phase === 'upcoming' ? yalda ? 'شروع نشده' : `شروع: ${formatMoment(campaign.startsAt)}`
                          : campaign.phase === 'ended' ? 'کمپین به پایان رسید' : 'به‌زودی'}
                    </span>
                  )}
                  <h1 className={cn('mt-4 font-black', !yalda && 'text-3xl leading-tight md:text-5xl')}>{campaign?.title ?? (yalda ? 'یلدای تماس مارکت' : 'کمپین امتیاز')}</h1>
                  {campaign?.subtitle && <p className="mt-3 max-w-xl text-sm leading-7 text-violet-50/90 md:text-base">{campaign.subtitle}</p>}
                  {campaign?.endsAt && campaign.phase !== 'ended' && (
                    <p className="mt-2 text-sm text-violet-100/80">پایان: {formatMoment(campaign.endsAt)}</p>
                  )}
                  {showYaldaVideo && <a className="yalda-shop-link" href="#campaign-products">مشاهدهٔ کالاهای یلدا</a>}
                </div>
                {campaign && <Countdown campaign={campaign} />}
              </div>
              {showYaldaVideo && <YaldaHeroVideo />}
            </div>
          </section>

          {isLoading && <p className="py-16 text-center text-text-200">در حال بارگذاری…</p>}
          {!isLoading && !campaign && (
            <div className="mx-auto max-w-md py-16 text-center">
              <p className="text-lg font-bold text-title-50">کمپینی در حال برگزاری نیست.</p>
              <Link to={SHOP_PATH} className="mt-4 inline-block rounded-xl bg-primary-500 px-5 py-2.5 text-sm font-bold text-white">رفتن به فروشگاه</Link>
            </div>
          )}

          {campaign && (
            <>
              <section className={cn('mx-auto grid max-w-7xl gap-4 px-4 py-8 md:py-10', yalda && !running ? 'md:grid-cols-2' : 'md:grid-cols-3')}>
                <div className={cn('campaign-panel rounded-3xl border p-5', !yalda && 'border-amber-400/40 bg-amber-400/10')}>
                  <Trophy className="size-8 text-amber-500" />
                  <h2 className="mt-2 font-black text-title-50">{yalda ? 'سفر کیش بدون قرعه‌کشی' : 'جایزهٔ نفر اول، بدون قرعه‌کشی'}</h2>
                  <p className="mt-1 text-sm leading-7 text-text-100">{campaign.firstPrize || 'به‌زودی اعلام می‌شود'}</p>
                </div>
                <div className={cn('campaign-panel rounded-3xl border p-5', !yalda && 'border-fuchsia-400/40 bg-fuchsia-500/10')}>
                  <Gift className="size-8 text-fuchsia-500" />
                  <h2 className="mt-2 font-black text-title-50">
                    {yalda ? 'اعتبار ۲۵٪ خرید با قرعه‌کشی' : <>قرعه‌کشی مشتریان{campaign.lotteryWinners > 0 ? ` (${formatNumber(campaign.lotteryWinners)} برنده)` : ''}</>}
                  </h2>
                  <p className="mt-1 text-sm leading-7 text-text-100">{campaign.lotteryPrize || 'به‌زودی اعلام می‌شود'}</p>
                  {campaign.lotteryWinners > 0 && <p className="mt-1 text-xs leading-6 text-text-100">{lotteryRule}</p>}
                </div>
                {(!yalda || running) && <MyStanding campaign={campaign} onLogin={() => setAuthOpen(true)} />}
              </section>

              {campaign.winners && (
                <section className="mx-auto max-w-7xl px-4 pb-8" aria-labelledby="winners-title">
                  <div className="rounded-3xl border border-amber-400/50 bg-gradient-to-l from-amber-400/15 to-fuchsia-500/10 p-5 md:p-6">
                    <h2 id="winners-title" className="text-xl font-black text-title-50">🎉 برندگان</h2>
                    <ul className="mt-3 grid gap-2 md:grid-cols-2">
                      {campaign.winners.map((winner) => (
                        <li key={`${winner.kind}-${winner.phone}`} className="flex items-center justify-between gap-3 rounded-2xl bg-card-background-50 px-4 py-3">
                          <span>
                            <strong className="text-title-50">{winner.name}</strong>
                            <span className="ms-2 text-xs text-text-200" dir="ltr">{winner.phone}</span>
                          </span>
                          <span className="text-xs font-bold text-violet-700 dark:text-violet-300">
                            {winner.kind === 'first' ? 'نفر اول' : 'برندهٔ قرعه‌کشی'} · {formatNumber(winner.points)} امتیاز
                          </span>
                        </li>
                      ))}
                    </ul>
                  </div>
                </section>
              )}

              <section className="mx-auto grid max-w-7xl gap-4 px-4 pb-10 lg:grid-cols-[2fr_1fr]">
                <Leaderboard campaign={campaign} />
                <div className={cn('campaign-panel rounded-3xl border p-4 md:p-6', !yalda && 'border-base-100 bg-card-background-50')}>
                  <h2 className="flex items-center gap-2 text-lg font-black text-title-50"><ScrollText className="size-5 text-violet-500" /> قوانین</h2>
                  <ol className="mt-3 list-decimal space-y-2 ps-5 text-sm leading-7 text-text-100">
                    {campaign.rules.map((rule) => <li key={rule}>{rule}</li>)}
                  </ol>
                  {running && <Link to={SHOP_PATH} className="campaign-action mt-5 block rounded-xl px-5 py-3 text-center text-sm font-black transition">خرید و جمع کردن امتیاز</Link>}
                </div>
              </section>

              {running && <CampaignProducts yalda={yalda} />}
            </>
          )}
        </main>
      </div>

      <StoreFooter />
      <div className="landing-tabbar-spacer" aria-hidden="true" />

      <MobileAppNavigation
        activeTab="home"
        cartItemCount={cartCount(lines)}
        links={{
          home: '/',
          categories: `${SHOP_PATH}?tab=categories`,
          search: `${SHOP_PATH}?tab=search`,
          cart: `${SHOP_PATH}?tab=cart`,
          ...(user ? { profile: '/account' } : {}),
        }}
        accountReturnTo={campaignPath}
        profileLabel={user ? undefined : 'ورود / عضویت'}
        onSelect={(tab) => { if (tab === 'profile' && !user) setAuthOpen(true); }}
      />

      <AuthDialog
        open={authOpen}
        initialStep="phone"
        onClose={() => setAuthOpen(false)}
        onOpenCredit={() => navigate('/account/credit', { state: { returnTo: campaignPath } })}
        onReady={() => setAuthOpen(false)}
      />
    </>
  );
}
