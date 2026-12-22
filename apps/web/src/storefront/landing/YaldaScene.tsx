import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { motion, useTransform, type MotionValue } from 'framer-motion';
import { ArrowLeft, Gift, Plane, Users } from 'lucide-react';
import { formatNumber, type PointsCampaignShowcase } from '@tamas/shared';
import { cn } from '../../components/ui/cn';
import { YALDA_PATH, usePointsCampaign } from '../pointsCampaign';
import { pad } from '../flashSale';
import { CountUp, ScrollWords, useMotionMode, useSectionProgress } from './cinematic';
import { Reveal } from './effects';

/** Fixed star positions, so the sky looks the same on every render. */
const STARS = Array.from({ length: 34 }, (_, index) => ({
  top: `${(index * 37) % 62 + 2}%`,
  left: `${(index * 53 + 11) % 97}%`,
  size: index % 5 === 0 ? 3 : index % 3 === 0 ? 2 : 1.5,
  delay: `${(index % 7) * 0.6}s`,
}));

/** Days, hours, minutes and seconds to the target, on the campaign server's clock. */
function useCampaignClock(campaign: PointsCampaignShowcase, updatedAt: number) {
  const target = campaign.phase === 'running' ? campaign.endsAt : campaign.startsAt;
  const deadline = target ? updatedAt + (Date.parse(target) - Date.parse(campaign.serverTime)) : null;
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (deadline === null) return undefined;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [deadline]);
  if (deadline === null) return null;
  const left = Math.max(0, Math.floor((deadline - now) / 1000));
  return { days: Math.floor(left / 86400), hours: Math.floor(left / 3600) % 24, minutes: Math.floor(left / 60) % 60, seconds: left % 60 };
}

function Sky({ starsOpacity }: { starsOpacity?: MotionValue<number> }) {
  return (
    <motion.div aria-hidden="true" className="pointer-events-none absolute inset-0" style={starsOpacity ? { opacity: starsOpacity } : undefined}>
      {STARS.map((star, index) => (
        <span
          key={index}
          className="lp-star absolute rounded-full bg-[#fff3d6]"
          style={{ top: star.top, left: star.left, width: star.size, height: star.size, animationDelay: star.delay }}
        />
      ))}
    </motion.div>
  );
}

function Countdown({ campaign, updatedAt }: { campaign: PointsCampaignShowcase; updatedAt: number }) {
  const clock = useCampaignClock(campaign, updatedAt);
  if (!clock) return null;
  const parts: Array<[number, string]> = [[clock.days, 'روز'], [clock.hours, 'ساعت'], [clock.minutes, 'دقیقه'], [clock.seconds, 'ثانیه']];
  return (
    <div className="flex flex-col items-center gap-2">
      <span className="text-sm font-medium text-[#f6d9a8]">{campaign.phase === 'running' ? 'تا پایان جشنواره' : 'تا شروع جشنواره'}</span>
      <div className="flex gap-2" dir="ltr" role="timer" aria-live="off">
        {parts.map(([value, label]) => (
          <div key={label} className="grid min-w-16 place-items-center rounded-2xl border border-[#f1cb89]/30 bg-[#23080f]/70 px-3 py-2 backdrop-blur md:min-w-20">
            <span className="text-2xl font-black tabular-nums text-[#fff0d4] md:text-4xl">{pad(value)}</span>
            <span className="text-[11px] text-[#f6d9a8]/80">{label}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

function PrizeCards({ campaign }: { campaign: PointsCampaignShowcase }) {
  const cards = [
    campaign.firstPrize && { icon: Plane, title: 'جایزهٔ نفر اول', text: campaign.firstPrize },
    campaign.lotteryPrize && { icon: Gift, title: `قرعه‌کشی${campaign.lotteryWinners > 0 ? ` ${formatNumber(campaign.lotteryWinners)} نفر` : ''}`, text: campaign.lotteryPrize },
  ].filter(Boolean) as Array<{ icon: typeof Gift; title: string; text: string }>;
  return (
    <div className="grid gap-3 md:grid-cols-[1fr_1fr_auto]">
      {cards.map(({ icon: Icon, title, text }) => (
        <div key={title} className="rounded-3xl border border-[#f1cb89]/20 bg-[#2b0b14]/70 p-5 text-start backdrop-blur">
          <span className="flex items-center gap-2 text-sm font-black text-[#f1cb89]"><Icon className="size-5" /> {title}</span>
          <p className="mt-2 text-sm leading-7 text-[#fbe9cf]/85">{text}</p>
        </div>
      ))}
      <div className="flex min-w-40 flex-col items-center justify-center rounded-3xl border border-[#f1cb89]/20 bg-[#2b0b14]/70 p-5 text-center backdrop-blur">
        <Users className="size-6 text-[#f1cb89]" />
        <CountUp value={campaign.participants} className="mt-2 text-4xl font-black text-[#fff0d4]" />
        <span className="text-xs text-[#f6d9a8]/80">همکار در جدول امتیاز</span>
      </div>
    </div>
  );
}

function YaldaLink({ campaign }: { campaign: PointsCampaignShowcase }) {
  return (
    <Link to={YALDA_PATH} className="inline-flex min-h-12 items-center gap-2 rounded-2xl bg-[#f1cb89] px-6 font-black text-[#39151a] shadow-[0_20px_60px_-20px_rgba(241,203,137,.8)] transition hover:brightness-110">
      {campaign.phase === 'running' ? 'جدول زندهٔ یلدا' : 'جزئیات جشنواره یلدا'}
      <ArrowLeft className="size-5" />
    </Link>
  );
}

const SCENE_CLASS = 'lp-yalda tg-store relative overflow-hidden text-[#fff0d4]';

function PinnedYalda({ campaign, updatedAt }: { campaign: PointsCampaignShowcase; updatedAt: number }) {
  const ref = useRef<HTMLElement>(null);
  const progress = useSectionProgress(ref);
  const moonY = useTransform(progress, [0, 0.5], ['70vh', '0vh']);
  const moonX = useTransform(progress, [0, 0.5], ['-6vw', '0vw']);
  const moonScale = useTransform(progress, [0, 0.5], [0.6, 1]);
  const glow = useTransform(progress, [0, 0.5], [0.2, 0.75]);
  const stars = useTransform(progress, [0, 0.3], [0, 1]);
  const titleOpacity = useTransform(progress, [0.04, 0.2], [0, 1]);
  const titleY = useTransform(progress, [0.04, 0.2], [40, 0]);
  const cardsOpacity = useTransform(progress, [0.42, 0.6], [0, 1]);
  const cardsY = useTransform(progress, [0.42, 0.6], [60, 0]);
  const endOpacity = useTransform(progress, [0.62, 0.78], [0, 1]);
  const endScale = useTransform(progress, [0.62, 0.78], [0.92, 1]);

  return (
    <section ref={ref} id="yalda" aria-labelledby="yalda-title" data-theme="dark" className={cn(SCENE_CLASS, 'overflow-visible')} style={{ height: '250vh' }}>
      <div className="sticky top-0 flex h-[100svh] flex-col items-center justify-center overflow-hidden px-4 pt-16">
        <Sky starsOpacity={stars} />
        <motion.div aria-hidden="true" className="lp-moon pointer-events-none absolute end-[6vw] top-[12vh] size-[min(13rem,18vw)]" style={{ x: moonX, y: moonY, scale: moonScale }}>
          <motion.span className="lp-moon-glow absolute -inset-1/2 rounded-full" style={{ opacity: glow }} />
        </motion.div>
        <div className="relative z-[1] mx-auto flex w-full max-w-5xl flex-col items-center gap-6 text-center">
          <motion.div style={{ opacity: titleOpacity, y: titleY }}>
            <span className="text-sm font-bold text-[#f1cb89]">{campaign.phase === 'running' ? 'جشنوارهٔ در حال برگزاری' : 'به‌زودی'}</span>
            <h2 id="yalda-title" className="mt-2 text-4xl font-black md:text-6xl">{campaign.title}</h2>
          </motion.div>
          {campaign.subtitle && <ScrollWords text={campaign.subtitle} progress={progress} from={0.14} to={0.4} className="max-w-3xl text-xl font-bold leading-9 text-[#fbe9cf] md:text-2xl md:leading-[2.6rem]" />}
          <motion.div className="w-full" style={{ opacity: cardsOpacity, y: cardsY }}><PrizeCards campaign={campaign} /></motion.div>
          <motion.div className="flex flex-col items-center gap-5 md:flex-row md:gap-8" style={{ opacity: endOpacity, scale: endScale }}>
            <Countdown campaign={campaign} updatedAt={updatedAt} />
            <YaldaLink campaign={campaign} />
          </motion.div>
        </div>
      </div>
    </section>
  );
}

function StaticYalda({ campaign, updatedAt }: { campaign: PointsCampaignShowcase; updatedAt: number }) {
  return (
    <section id="yalda" aria-labelledby="yalda-title" data-theme="dark" className={cn(SCENE_CLASS, 'px-4 pb-14 pt-24')}>
      <Sky />
      <div aria-hidden="true" className="lp-moon pointer-events-none absolute -top-10 left-1/2 size-48 -translate-x-1/2">
        <span className="lp-moon-glow absolute -inset-1/2 rounded-full opacity-60" />
      </div>
      <Reveal className="relative mx-auto flex max-w-xl flex-col items-center gap-5 pt-16 text-center">
        <span className="text-sm font-bold text-[#f1cb89]">{campaign.phase === 'running' ? 'جشنوارهٔ در حال برگزاری' : 'به‌زودی'}</span>
        <h2 id="yalda-title" className="text-3xl font-black">{campaign.title}</h2>
        {campaign.subtitle && <p className="leading-8 text-[#fbe9cf]">{campaign.subtitle}</p>}
        <div className="w-full"><PrizeCards campaign={campaign} /></div>
        <Countdown campaign={campaign} updatedAt={updatedAt} />
        <YaldaLink campaign={campaign} />
      </Reveal>
    </section>
  );
}

/** The Yalda campaign, while it is announced or running: a night sky whose moon rises with the scroll. */
export function YaldaScene() {
  const mode = useMotionMode();
  const { data: campaign, dataUpdatedAt } = usePointsCampaign();
  if (!campaign || campaign.theme !== 'yalda-1405' || (campaign.phase !== 'running' && campaign.phase !== 'upcoming')) return null;
  return mode === 'full'
    ? <PinnedYalda campaign={campaign} updatedAt={dataUpdatedAt} />
    : <StaticYalda campaign={campaign} updatedAt={dataUpdatedAt} />;
}
