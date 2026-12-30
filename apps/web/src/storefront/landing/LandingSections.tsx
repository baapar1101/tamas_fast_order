/**
 * Everything below the hero, loaded as its own chunk so the first paint only
 * waits for the header and the hero.
 */
import { useRef, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { motion, useTransform, type MotionValue } from 'framer-motion';
import {
  ArrowLeft,
  Banknote,
  ChevronLeft,
  ChevronRight,
  CircleCheck,
  FileSignature,
  Headset,
  LayoutGrid,
  Lock,
  ShieldCheck,
  Sparkles,
  Store,
  WalletCards,
} from 'lucide-react';
import {
  formatMoney,
  formatNumber,
  hasRealDiscount,
  type BrandDTO,
  type CategoryDTO,
  type LandingBenefitIcon,
  type LandingConfig,
  type LandingSection,
  type ProductGroupDTO,
} from '@tamas/shared';
import { Price } from '../../components/Price';
import { StorefrontArtwork, type StorefrontArtworkName } from '../StorefrontArtwork';
import { api } from '../../lib/api';
import { resolveImageUrl, useImageFallback } from '../../lib/images';
import { useAuth } from '../../store/auth';
import { cn } from '../../components/ui/cn';
import type { StorefrontSlide } from '../hooks';
import { GlowCard, Reveal, SpotCard } from './effects';
import {
  CountUp,
  ParallaxMedia,
  ScrollWords,
  StackedCards,
  TiltIn,
  VelocityStrip,
  progressRange,
  useMotionMode,
  useSectionProgress,
} from './cinematic';
import { SectionHeading, SlideLink, SlidePicture, WholesaleButton, artSrc } from './parts';
import { SHOP_PATH, featuredQuery, featuredShopHref, shopSearchHref } from './shopLinks';
import { FlashSaleSection } from './FlashSaleSection';
import { YaldaScene } from './YaldaScene';

type Section<T extends LandingSection['type']> = Extract<LandingSection, { type: T }>;

const DARK_SCENE = 'tg-store relative overflow-hidden bg-[#070c14] text-white';

// ---------------------------------------------------------------------------
// Numbers: the catalogue's real size, then categories drifting with the scroll

function CategoryChip({ category }: { category: CategoryDTO }) {
  const icon = artSrc(category.iconUrl, 'category');
  return (
    <Link
      to={shopSearchHref({ cat: category.name })}
      className="flex h-16 shrink-0 items-center gap-3 rounded-2xl border border-white/10 bg-white/[0.04] px-4 text-white transition hover:border-cyan-300/50 hover:bg-white/[0.08]"
    >
      {icon ? <img src={icon} alt="" loading="lazy" className="size-9 rounded-lg bg-white object-contain p-1" /> : <LayoutGrid className="size-6 text-cyan-300" />}
      <span className="flex flex-col">
        <span className="whitespace-nowrap text-sm font-black">{category.faName || category.name}</span>
        {category.productCount != null && category.productCount > 0 && <span className="text-xs text-slate-400">{formatNumber(category.productCount)} کالا</span>}
      </span>
    </Link>
  );
}

function NumbersScene({ categories, brands }: { categories: CategoryDTO[]; brands: BrandDTO[] }) {
  const products = categories.reduce((sum, category) => sum + (category.productCount ?? 0), 0);
  const stats = [
    { value: products, label: 'کالا در فروشگاه' },
    { value: categories.length, label: 'دسته‌بندی' },
    { value: brands.length, label: 'برند' },
    { value: 2, label: 'انبار در کرمان و تهران' },
  ].filter((stat) => stat.value > 0);
  const listed = categories.filter((category) => (category.productCount ?? 0) > 0);
  const half = Math.ceil(listed.length / 2);

  return (
    <section data-theme="dark" aria-labelledby="lp-numbers-title" className={cn(DARK_SCENE, 'py-16 md:py-24')}>
      <div className="lp-grid pointer-events-none absolute inset-0 opacity-60" />
      <div className="relative mx-auto max-w-7xl px-4">
        <Reveal className="mx-auto max-w-3xl text-center">
          <span className="text-sm font-bold text-cyan-300">تماس مارکت به زبان عدد</span>
          <h2 id="lp-numbers-title" className="mt-3 text-3xl font-black leading-tight md:text-5xl">هرچه ویترین فروشگاهتان لازم دارد، از یک جا</h2>
        </Reveal>
        {stats.length > 0 && (
          <Reveal delay={0.1}>
            <dl className={cn('mt-12 grid grid-cols-2 gap-px overflow-hidden rounded-3xl border border-white/10 bg-white/10', stats.length >= 4 ? 'md:grid-cols-4' : 'md:grid-cols-3')}>
              {stats.map((stat) => (
                <div key={stat.label} className="flex flex-col-reverse items-center gap-2 bg-[#070c14] px-4 py-8 text-center md:py-10">
                  <dt className="text-sm text-slate-400">{stat.label}</dt>
                  <dd className="m-0"><CountUp value={stat.value} className="lp-gradient-text text-4xl font-black md:text-6xl" /></dd>
                </div>
              ))}
            </dl>
          </Reveal>
        )}
      </div>
      {listed.length > 3 && (
        <div className="relative mt-12 flex flex-col gap-3" aria-label="دسته‌بندی‌ها">
          <VelocityStrip direction={1}>{listed.slice(0, half).map((category) => <CategoryChip key={category.id} category={category} />)}</VelocityStrip>
          <VelocityStrip direction={-1}>{listed.slice(half).map((category) => <CategoryChip key={category.id} category={category} />)}</VelocityStrip>
        </div>
      )}
    </section>
  );
}

// ---------------------------------------------------------------------------
// Wholesale: the pitch lights up word by word while the section is pinned

function WholesalePoint({ text, progress, index }: { text: string; progress: MotionValue<number>; index: number }) {
  const range = progressRange(0.5 + index * 0.08, 0.6 + index * 0.08);
  const opacity = useTransform(progress, range, [0, 1]);
  const x = useTransform(progress, range, [-32, 0]);
  return (
    <motion.li className="flex items-center gap-3 rounded-2xl border border-base-100 bg-card-background-50 px-4 py-3 font-bold text-text-50 shadow-sm" style={{ opacity, x }}>
      <CircleCheck className="size-5 shrink-0 text-primary-500" /> {text}
    </motion.li>
  );
}

function LoginHint({ onLogin }: { onLogin: () => void }) {
  const { user } = useAuth();
  if (user) return null;
  return (
    <button type="button" onClick={onLogin} className="flex items-center justify-center gap-2 rounded-xl py-2 text-sm font-medium text-primary-500 transition hover:bg-primary-50">
      <Lock className="size-4" /> برای دیدن قیمت‌های همکاری وارد شوید
    </button>
  );
}

function PinnedWholesale({ section, onLogin }: { section: Section<'wholesale'>; onLogin: () => void }) {
  const ref = useRef<HTMLElement>(null);
  const progress = useSectionProgress(ref);
  const titleOpacity = useTransform(progress, [0, 0.12], [0.3, 1]);
  const actionOpacity = useTransform(progress, [0.75, 0.9], [0, 1]);
  const actionY = useTransform(progress, [0.75, 0.9], [24, 0]);
  const glowScale = useTransform(progress, [0, 1], [0.7, 1.3]);
  return (
    <section id={section.id} ref={ref} className="relative scroll-mt-24" style={{ height: '200vh' }}>
      <div className="sticky top-0 flex h-[100svh] items-center overflow-hidden pt-16">
        <motion.div aria-hidden="true" className="pointer-events-none absolute -end-32 top-1/4 size-[36rem] rounded-full bg-primary-500/15 blur-3xl" style={{ scale: glowScale }} />
        <div className="relative mx-auto grid w-full max-w-7xl items-center gap-12 px-4 md:grid-cols-[1.35fr_1fr]">
          <div>
            <motion.span className="inline-flex items-center gap-2 rounded-full bg-primary-50 px-3 py-1 text-sm font-bold text-primary-500" style={{ opacity: titleOpacity }}>
              <Store className="size-4" /> بخش خرید عمده
            </motion.span>
            <motion.h2 className="mt-4 text-3xl font-black leading-tight text-title-50 md:text-5xl" style={{ opacity: titleOpacity }}>{section.title}</motion.h2>
            {section.text && <ScrollWords text={section.text} progress={progress} from={0.06} to={0.5} className="mt-6 text-xl font-bold leading-[2.4rem] text-title-50 lg:text-3xl lg:leading-[3.2rem]" />}
          </div>
          <div className="flex flex-col gap-3">
            {section.points.length > 0 && (
              <ul className="m-0 grid list-none gap-3 p-0">
                {section.points.map((point, index) => <WholesalePoint key={point} text={point} index={index} progress={progress} />)}
              </ul>
            )}
            <motion.div className="mt-3 flex flex-col gap-3" style={{ opacity: actionOpacity, y: actionY }}>
              <WholesaleButton label={section.buttonLabel} size="lg" className="w-full" />
              <LoginHint onLogin={onLogin} />
            </motion.div>
          </div>
        </div>
      </div>
    </section>
  );
}

function WholesaleSectionView({ section, onLogin }: { section: Section<'wholesale'>; onLogin: () => void }) {
  const mode = useMotionMode();
  if (mode === 'full') return <PinnedWholesale section={section} onLogin={onLogin} />;
  return (
    <section id={section.id} className="mx-auto max-w-7xl scroll-mt-24 px-4 py-14">
      <Reveal>
        <GlowCard className="overflow-hidden rounded-[2rem] border border-base-100 bg-card-background-50 shadow-xl">
          <div className="pointer-events-none absolute -end-24 -top-24 size-80 rounded-full bg-primary-500/20 blur-3xl" />
          <div className="relative grid gap-8 p-7">
            <div>
              <span className="inline-flex items-center gap-2 rounded-full bg-primary-50 px-3 py-1 text-sm font-bold text-primary-500"><Store className="size-4" /> بخش خرید عمده</span>
              <h2 className="mt-4 text-3xl font-black leading-tight text-title-50">{section.title}</h2>
              {section.text && <p className="mt-4 text-base leading-8 text-text-100">{section.text}</p>}
              {section.points.length > 0 && (
                <ul className="mt-6 grid gap-3">
                  {section.points.map((point) => (
                    <li key={point} className="flex items-center gap-3 font-medium text-text-50"><CircleCheck className="size-5 shrink-0 text-primary-500" /> {point}</li>
                  ))}
                </ul>
              )}
            </div>
            <div className="flex flex-col gap-3">
              <WholesaleButton label={section.buttonLabel} size="lg" className="w-full" />
              <LoginHint onLogin={onLogin} />
            </div>
          </div>
        </GlowCard>
      </Reveal>
    </section>
  );
}

// ---------------------------------------------------------------------------
// Featured products: a pinned strip that slides sideways, or a grid

interface ProductsResponse { groups: ProductGroupDTO[] }

/** A small product card for the home page's product rows. */
function FeaturedCard({ group, canViewPrices }: { group: ProductGroupDTO; canViewPrices: boolean }) {
  const first = group.variants[0];
  if (!first) return null;
  const brand = first.brandFaName || first.brandName;
  const prices = group.variants.map((variant) => variant.price).filter((price) => price > 0);
  const varies = new Set(prices).size > 1;
  // The cheapest variant's price before its discount, when it has a real one.
  const cheapest = group.variants.filter((variant) => variant.price > 0).sort((a, b) => a.price - b.price)[0];
  const oldPrice = cheapest && hasRealDiscount(cheapest.price, cheapest.oldPrice) ? cheapest.oldPrice : null;
  return (
    <GlowCard className="h-full rounded-xl border border-base-100 bg-card-background-50 transition duration-200 hover:-translate-y-0.5 hover:shadow-lg">
      <Link to={`/p/${first.productId}`} className="flex h-full flex-col">
        <div className="relative m-1.5 overflow-hidden rounded-lg bg-white">
          {group.promotion && <span className="absolute start-1.5 top-1.5 z-[1] inline-flex items-center gap-1 rounded-full bg-gradient-to-l from-orange-500 to-rose-500 px-2 py-0.5 text-[10px] font-bold text-white"><Sparkles className="size-2.5" /> ویژه</span>}
          <img
            src={resolveImageUrl(group.imageUrl)}
            alt={group.title}
            loading="lazy"
            onError={useImageFallback}
            className="aspect-square w-full object-contain p-2.5 transition duration-300 hover:scale-105"
          />
        </div>
        <div className="flex flex-1 flex-col gap-1 px-2.5 pb-2.5">
          {brand && <span className="text-[11px] font-medium text-primary-500">{brand}</span>}
          <h3 className="text-xs font-normal leading-5 text-title-50">{group.title}</h3>
          {group.variants.length > 1 && <span className="text-[11px] text-text-200">{formatNumber(group.variants.length)} تنوع</span>}
          <div className="mt-auto flex items-center justify-between gap-1.5 pt-1.5">
            {canViewPrices && prices.length > 0 ? (
              <span className="flex min-w-0 flex-col">
                {oldPrice && <span className="text-[10px] font-medium text-text-200 line-through decoration-rose-600 decoration-[1.5px]">{formatMoney(oldPrice)}</span>}
                <span className="whitespace-nowrap text-[11px] font-black text-title-50">{varies && <small className="font-normal text-text-100">از </small>}<Price amount={Math.min(...prices)} /></span>
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 whitespace-nowrap rounded-md bg-background-soft-100 px-1.5 py-1 text-[10px] font-medium text-text-100"><Lock className="size-3" /> قیمت همکاری</span>
            )}
            <span className="grid size-7 shrink-0 place-items-center rounded-lg bg-primary-500 text-white"><ArrowLeft className="size-3.5" /></span>
          </div>
        </div>
      </Link>
    </GlowCard>
  );
}

function CardSkeleton() {
  return (
    <div className="h-full animate-pulse rounded-xl border border-base-100 bg-card-background-50 p-1.5">
      <div className="aspect-square rounded-lg bg-background-soft-100" />
      <div className="mt-2 h-3 w-4/5 rounded bg-background-soft-100" />
      <div className="mt-1.5 h-3 w-1/2 rounded bg-background-soft-100" />
    </div>
  );
}

function useFeatured(section: Section<'featured'>) {
  const params = featuredQuery(section);
  const query = useQuery({
    queryKey: ['landing-featured', params],
    queryFn: ({ signal }) => api.get<ProductsResponse>('/catalog/products', { ...params }, signal),
    staleTime: 60_000,
  });
  const groups = (query.data?.groups ?? []).filter((group) => group.variants.length > 0).slice(0, section.limit);
  const hidden = query.isError || (query.isSuccess && groups.length === 0 && section.source !== 'best_selling');
  return { query, groups, hidden };
}

/** A product section: one compact row of small cards you swipe or page with the arrows. */
function FeaturedSectionView({ section, canViewPrices }: { section: Section<'featured'>; canViewPrices: boolean }) {
  const { query, groups, hidden } = useFeatured(section);
  const trackRef = useRef<HTMLDivElement>(null);
  if (hidden) return null;
  // RTL: moving towards the next cards scrolls left (negative).
  const scroll = (direction: 1 | -1) => trackRef.current?.scrollBy({ left: -direction * trackRef.current.clientWidth * 0.8, behavior: 'smooth' });
  const cell = 'w-[38vw] max-w-40 shrink-0 snap-start sm:w-40 lg:w-44';
  const arrow = 'hidden size-8 place-items-center rounded-full border border-base-300 text-title-50 transition hover:border-primary-500 hover:text-primary-500 md:grid';

  return (
    <section id={section.id} className="scroll-mt-24 py-6 md:py-8">
      <div className="mx-auto max-w-7xl px-4">
        <Reveal className="mb-3 flex items-end justify-between gap-3">
          <div className="min-w-0">
            <h2 className="text-lg font-black text-title-50 md:text-2xl">{section.title}</h2>
            {section.subtitle && <p className="mt-0.5 text-xs text-text-100 md:text-sm">{section.subtitle}</p>}
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            <button type="button" aria-label="کالاهای قبلی" onClick={() => scroll(-1)} className={arrow}><ChevronRight className="size-4" /></button>
            <button type="button" aria-label="کالاهای بعدی" onClick={() => scroll(1)} className={arrow}><ChevronLeft className="size-4" /></button>
            <Link to={featuredShopHref(section)} className="inline-flex items-center gap-1 rounded-lg border border-base-300 px-2.5 py-1.5 text-xs font-bold text-title-50 transition hover:border-primary-500 hover:text-primary-500">
              مشاهدهٔ همه <ArrowLeft className="size-3.5" />
            </Link>
          </div>
        </Reveal>
        {query.isSuccess && groups.length === 0 && <p className="text-sm text-text-200">از فروش ۳۰ روز اخیر، کالای موجودی برای نمایش نیست.</p>}
      </div>
      <div ref={trackRef} className="lp-hide-scrollbar flex snap-x snap-mandatory gap-2.5 overflow-x-auto px-4 pb-2 [scroll-padding-inline:1rem] md:px-[max(1rem,calc((100vw-80rem)/2+1rem))] md:[scroll-padding-inline:max(1rem,calc((100vw-80rem)/2+1rem))]">
        {query.isLoading
          ? Array.from({ length: Math.min(section.limit, 8) }, (_, index) => <div key={index} className={cell}><CardSkeleton /></div>)
          : groups.map((group) => <div key={group.key} className={cell}><FeaturedCard group={group} canViewPrices={canViewPrices} /></div>)}
        {groups.length > 0 && (
          <Link to={featuredShopHref(section)} className={cn(cell, 'flex flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-primary-400/60 bg-primary-50/40 p-4 text-center text-xs font-black text-primary-500 transition hover:bg-primary-50')}>
            <span className="grid size-10 place-items-center rounded-full bg-primary-500 text-white"><ArrowLeft className="size-5" /></span>
            مشاهدهٔ همهٔ {section.title}
          </Link>
        )}
      </div>
    </section>
  );
}

// ---------------------------------------------------------------------------
// Categories

/**
 * Grid spans for the small category cards so rows have no holes: two per row
 * on phones, and beside the large card then four per row on wider screens.
 */
function categorySpan(index: number, total: number): string {
  const small = total - 1;
  const position = index - 1;
  const classes: string[] = [];
  if (small % 2 === 1 && position === small - 1) classes.push('col-span-2');
  if (small > 4) {
    const tail = small - 4;
    const remainder = tail % 4;
    const tailIndex = position - 4;
    const lastRowStart = tail - remainder;
    if (tailIndex >= lastRowStart && remainder > 0) {
      if (remainder === 1) classes.push('md:col-span-4');
      else if (remainder === 2) classes.push('md:col-span-2');
      else if (tailIndex === lastRowStart) classes.push('md:col-span-2');
      else classes.push('md:col-span-1');
    } else if (classes.length) classes.push('md:col-span-1');
  } else if (small < 4 && position === small - 1) {
    classes.push(small === 1 ? 'md:col-span-2 md:row-span-2' : small === 2 ? 'md:row-span-2' : 'md:col-span-2');
  } else if (classes.length) classes.push('md:col-span-1');
  return classes.join(' ');
}

function CategoriesSectionView({ section, categories }: { section: Section<'categories'>; categories: CategoryDTO[] }) {
  const list = categories.slice(0, section.limit);
  if (list.length === 0) return null;
  return (
    <section id={section.id} className="mx-auto max-w-7xl scroll-mt-24 px-4 py-14">
      <Reveal><SectionHeading title={section.title} subtitle={section.subtitle} action={<Link to={SHOP_PATH} className="inline-flex items-center gap-1.5 text-sm font-bold text-primary-500">همهٔ کالاها <ArrowLeft className="size-4" /></Link>} /></Reveal>
      <TiltIn>
        <div className="grid auto-rows-[150px] grid-cols-2 gap-3 md:auto-rows-[170px] md:grid-cols-4 md:gap-4">
          {list.map((category, index) => {
            const icon = artSrc(category.iconUrl, 'category');
            const big = index === 0;
            return (
              <Reveal key={category.id} delay={index * 0.04} className={cn(big ? 'col-span-2 row-span-2' : categorySpan(index, list.length))}>
                <Link to={shopSearchHref({ cat: category.name })} className="block h-full">
                  <SpotCard className={cn('group flex h-full flex-col justify-between overflow-hidden rounded-2xl border border-base-100 bg-card-background-50 p-5 transition hover:border-primary-400 hover:shadow-lg', big && 'p-7')}>
                    <div className={cn('grid place-items-center rounded-2xl bg-background-soft-50', big ? 'size-24' : 'size-14')}>
                      {icon ? <img src={icon} alt="" loading="lazy" className={cn('object-contain transition duration-300 group-hover:scale-110', big ? 'size-16' : 'size-9')} /> : <LayoutGrid className="size-7 text-primary-500" />}
                    </div>
                    <div className="flex items-end justify-between gap-2">
                      <div>
                        <h3 className={cn('font-black text-title-50', big ? 'text-2xl md:text-3xl' : 'text-base')}>{category.faName}</h3>
                        {category.productCount != null && category.productCount > 0 && <p className="text-xs text-text-100">{formatNumber(category.productCount)} کالا</p>}
                      </div>
                      <span className="grid size-9 shrink-0 place-items-center rounded-full bg-primary-50 text-primary-500 transition group-hover:bg-primary-500 group-hover:text-white"><ArrowLeft className="size-4" /></span>
                    </div>
                  </SpotCard>
                </Link>
              </Reveal>
            );
          })}
        </div>
      </TiltIn>
    </section>
  );
}

// ---------------------------------------------------------------------------
// Banners

function BannersSectionView({ section, slides }: { section: Section<'banners'>; slides: StorefrontSlide[] }) {
  const trackRef = useRef<HTMLDivElement>(null);
  if (slides.length === 0) return null;
  // RTL: moving towards the next card scrolls left (negative).
  const scroll = (direction: 1 | -1) => trackRef.current?.scrollBy({ left: -direction * trackRef.current.clientWidth * 0.8, behavior: 'smooth' });
  return (
    <section id={section.id} className="scroll-mt-24 py-14">
      <div className="mx-auto max-w-7xl px-4">
        <Reveal>
          <SectionHeading
            title={section.title}
            subtitle={section.subtitle}
            action={slides.length > 1 ? (
              <div className="flex gap-2">
                <button type="button" aria-label="قبلی" onClick={() => scroll(-1)} className="grid size-10 place-items-center rounded-full border border-base-300 text-title-50 transition hover:border-primary-500 hover:text-primary-500"><ChevronRight className="size-5" /></button>
                <button type="button" aria-label="بعدی" onClick={() => scroll(1)} className="grid size-10 place-items-center rounded-full border border-base-300 text-title-50 transition hover:border-primary-500 hover:text-primary-500"><ChevronLeft className="size-5" /></button>
              </div>
            ) : undefined}
          />
        </Reveal>
      </div>
      <div ref={trackRef} className="lp-hide-scrollbar flex snap-x snap-mandatory gap-4 overflow-x-auto px-4 pb-4 md:px-[max(1rem,calc((100vw-80rem)/2+1rem))]">
        {slides.map((slide) => (
          <div key={slide.id} className="w-[86%] shrink-0 snap-center md:w-[62%] lg:w-[48%]">
            <GlowCard className="overflow-hidden rounded-3xl border border-base-100 bg-card-background-50 p-1.5 shadow-lg transition hover:-translate-y-1 hover:shadow-2xl">
              <SlideLink slide={slide} className="block overflow-hidden rounded-[1.25rem]">
                <ParallaxMedia><SlidePicture slide={slide} eager={false} /></ParallaxMedia>
              </SlideLink>
            </GlowCard>
          </div>
        ))}
      </div>
    </section>
  );
}

// ---------------------------------------------------------------------------
// Benefits: cards that stack while pinned

const BENEFIT_ICONS: Record<LandingBenefitIcon, typeof Headset | StorefrontArtworkName> = {
  warehouse: 'benefit-warehouse',
  price: 'benefit-discount',
  credit: 'benefit-credit',
  speed: 'benefit-fast',
  support: Headset,
  shield: ShieldCheck,
  truck: 'express',
  'one-business-day': 'one-business-day',
  sparkles: Sparkles,
};

const STACK_TONES = [
  'bg-[radial-gradient(ellipse_at_top_left,#0e7490_0%,#06121c_62%)]',
  'bg-[radial-gradient(ellipse_at_top_left,#4338ca_0%,#0b1020_62%)]',
  'bg-[radial-gradient(ellipse_at_top_left,#9f1239_0%,#14060b_62%)]',
  'bg-[radial-gradient(ellipse_at_top_left,#047857_0%,#06130e_62%)]',
];

function BenefitIcon({ icon, size }: { icon: LandingBenefitIcon; size: number }) {
  const Icon = BENEFIT_ICONS[icon];
  if (typeof Icon === 'string') return <StorefrontArtwork name={Icon} size={size} />;
  return <span className="grid place-items-center rounded-2xl bg-gradient-to-br from-primary-500 to-cyan-400 text-white shadow-lg shadow-primary-500/25" style={{ width: size, height: size }}><Icon className="size-1/2" /></span>;
}

function BenefitsSectionView({ section }: { section: Section<'benefits'> }) {
  const mode = useMotionMode();
  if (section.items.length === 0) return null;

  if (mode === 'full' && section.items.length > 1) {
    return (
      <section id={section.id} className="mx-auto max-w-6xl scroll-mt-24 px-4 pt-14">
        <Reveal><SectionHeading title={section.title} subtitle={section.subtitle} /></Reveal>
        <StackedCards
          items={section.items.map((item, index) => ({
            key: `${item.title}-${index}`,
            className: cn('tg-store rounded-[2rem] border border-white/10 text-white shadow-[0_40px_120px_-40px_rgba(0,0,0,.7)]', STACK_TONES[index % STACK_TONES.length]),
            content: (
              <div data-theme="dark" className="grid h-full items-center gap-8 p-10 md:grid-cols-[1.4fr_1fr] lg:p-14">
                <div>
                  <span className="text-7xl font-black text-white/15 lg:text-8xl">{formatNumber(index + 1).padStart(2, '۰')}</span>
                  <h3 className="mt-2 text-3xl font-black leading-tight lg:text-5xl">{item.title}</h3>
                  {item.text && <p className="mt-5 max-w-xl text-lg leading-9 text-slate-200">{item.text}</p>}
                </div>
                <div className="grid place-items-center">
                  <div className="lp-float grid size-48 place-items-center rounded-[2.5rem] border border-white/15 bg-white/10 backdrop-blur lg:size-60">
                    <BenefitIcon icon={item.icon} size={112} />
                  </div>
                </div>
              </div>
            ),
          }))}
        />
      </section>
    );
  }

  return (
    <section id={section.id} className="mx-auto max-w-7xl scroll-mt-24 px-4 py-14">
      <Reveal><SectionHeading title={section.title} subtitle={section.subtitle} /></Reveal>
      <div className={cn('grid gap-4 md:grid-cols-2', section.items.length >= 4 ? 'lg:grid-cols-4' : 'lg:grid-cols-3')}>
        {section.items.map((item, index) => (
          <Reveal key={`${item.title}-${index}`} delay={index * 0.06} className="h-full">
            <SpotCard className="h-full overflow-hidden rounded-2xl border border-base-100 bg-card-background-50 p-6 transition hover:border-primary-400">
              <BenefitIcon icon={item.icon} size={48} />
              <h3 className="mt-5 text-lg font-black text-title-50">{item.title}</h3>
              {item.text && <p className="mt-2 text-sm leading-7 text-text-100">{item.text}</p>}
            </SpotCard>
          </Reveal>
        ))}
      </div>
    </section>
  );
}

// ---------------------------------------------------------------------------
// Payment terms: three cards that fan out of one deck

interface PaymentMethod { key: string; icon: typeof Banknote; title: string; text: string; link?: { to: string; label: string; external?: boolean } }

function paymentMethods(payUrl: string | null): PaymentMethod[] {
  return [
    { key: 'cash', icon: Banknote, title: 'نقدی', text: 'سفارش را با پرداخت آنلاین یا کارت‌به‌کارت تسویه کنید.' },
    { key: 'cheque', icon: FileSignature, title: 'چکی', text: 'همکاران تأییدشده پس از بررسی پرونده می‌توانند با چک خرید کنند.', link: { to: '/credit', label: 'شرایط خرید اعتباری' } },
    {
      key: 'pay',
      icon: WalletCards,
      title: 'اعتبار تماس پی',
      text: 'کیف پول و اعتبار خرید همکاران در تماس پی؛ خرید امروز و تسویه در موعد اعتبار.',
      link: payUrl ? { to: payUrl, label: 'ورود به تماس پی', external: true } : { to: '/credit', label: 'درخواست اعتبار' },
    },
  ];
}

function PaymentCardBody({ method }: { method: PaymentMethod }) {
  const Icon = method.icon;
  const linkClass = 'mt-auto inline-flex items-center gap-1.5 text-sm font-black text-cyan-300 hover:text-cyan-200';
  return (
    <div className="flex h-full flex-col gap-4 p-7">
      <span className="grid size-14 place-items-center rounded-2xl bg-gradient-to-br from-cyan-300 to-primary-500 text-[#06121c] shadow-lg shadow-cyan-500/20"><Icon className="size-7" /></span>
      <h3 className="text-2xl font-black">{method.title}</h3>
      <p className="leading-8 text-slate-300">{method.text}</p>
      {method.link && (method.link.external
        ? <a href={method.link.to} target="_blank" rel="noreferrer" className={linkClass}>{method.link.label} <ArrowLeft className="size-4" /></a>
        : <Link to={method.link.to} className={linkClass}>{method.link.label} <ArrowLeft className="size-4" /></Link>)}
    </div>
  );
}

const PAYMENT_CARD = 'rounded-[2rem] border border-white/10 bg-gradient-to-b from-[#142333] to-[#0a131d]';

function FanCard({ method, index, progress }: { method: PaymentMethod; index: number; progress: MotionValue<number> }) {
  const offset = index - 1;
  // RTL reading order: the first card ends up on the right.
  const x = useTransform(progress, [0.12, 0.55], ['0%', `${-offset * 106}%`]);
  const rotate = useTransform(progress, [0.12, 0.55], [offset * -7, 0]);
  const y = useTransform(progress, [0.12, 0.55], [Math.abs(offset) * 18, 0]);
  const scale = useTransform(progress, [0, 0.12, 0.55], [0.86, 0.92, 1]);
  return (
    <motion.div className={cn(PAYMENT_CARD, 'absolute inset-0 shadow-[0_40px_100px_-40px_rgba(0,0,0,.9)]')} style={{ x, rotate, y, scale, zIndex: offset === 0 ? 3 : 2 }}>
      <PaymentCardBody method={method} />
    </motion.div>
  );
}

const PAYMENT_HEADING = (
  <>
    <span className="text-sm font-bold text-cyan-300">شرایط پرداخت</span>
    <h2 className="mt-3 text-3xl font-black leading-tight md:text-5xl">نقد، چک یا اعتبار؛ هر طور که کسب‌وکارتان می‌چرخد</h2>
  </>
);

function PinnedPayment({ methods }: { methods: PaymentMethod[] }) {
  const ref = useRef<HTMLElement>(null);
  const progress = useSectionProgress(ref);
  const headOpacity = useTransform(progress, [0, 0.15], [0.2, 1]);
  const footOpacity = useTransform(progress, [0.6, 0.75], [0, 1]);
  return (
    <section id="payment" ref={ref} data-theme="dark" className={cn(DARK_SCENE, 'overflow-visible scroll-mt-24')} style={{ height: '230vh' }}>
      <div className="sticky top-0 flex h-[100svh] flex-col items-center justify-center gap-10 overflow-hidden px-4 pt-16">
        <div className="lp-grid pointer-events-none absolute inset-0 opacity-50" />
        <motion.div className="relative mx-auto max-w-3xl text-center" style={{ opacity: headOpacity }}>{PAYMENT_HEADING}</motion.div>
        <div className="relative h-[23rem] w-[min(20rem,28vw)]">
          {methods.map((method, index) => <FanCard key={method.key} method={method} index={index} progress={progress} />)}
        </div>
        <motion.p className="relative max-w-xl text-center text-sm leading-7 text-slate-400" style={{ opacity: footOpacity }}>
          روش‌های اعتباری پس از تأیید حساب همکاری و بررسی پرونده فعال می‌شوند.
        </motion.p>
      </div>
    </section>
  );
}

function PaymentScene({ payUrl }: { payUrl: string | null }) {
  const mode = useMotionMode();
  const methods = paymentMethods(payUrl);
  const heading = PAYMENT_HEADING;

  if (mode !== 'full') {
    return (
      <section id="payment" data-theme="dark" className={cn(DARK_SCENE, 'scroll-mt-24 px-4 py-16')}>
        <Reveal className="mx-auto max-w-2xl text-center">{heading}</Reveal>
        <div className="mx-auto mt-10 grid max-w-5xl gap-4 md:grid-cols-3">
          {methods.map((method, index) => <Reveal key={method.key} delay={index * 0.08} className={PAYMENT_CARD}><PaymentCardBody method={method} /></Reveal>)}
        </div>
      </section>
    );
  }

  return <PinnedPayment methods={methods} />;
}

// ---------------------------------------------------------------------------
// Steps: a rail that fills while the steps light up in turn

function StepRow({ item, index, total, progress }: { item: { title: string; text: string }; index: number; total: number; progress: MotionValue<number> }) {
  const start = index / total;
  const lit = progressRange(start - 0.08, start + 0.08);
  const opacity = useTransform(progress, lit, [0.22, 1]);
  const x = useTransform(progress, lit, [-28, 0]);
  const fill = useTransform(progress, progressRange(start - 0.04, start + 0.06), [0, 1]);
  return (
    <motion.li className="relative flex gap-6" style={{ opacity, x }}>
      <span className="relative z-[1] grid size-16 shrink-0 place-items-center overflow-hidden rounded-2xl border border-cyan-300/40 bg-[#0a1622] text-2xl font-black">
        <motion.span aria-hidden="true" className="absolute inset-0 bg-gradient-to-br from-cyan-300 to-primary-500" style={{ opacity: fill }} />
        <span className="relative">{formatNumber(index + 1)}</span>
      </span>
      <div className="pt-2">
        <h3 className="text-2xl font-black lg:text-3xl">{item.title}</h3>
        {item.text && <p className="mt-2 max-w-lg leading-8 text-slate-300">{item.text}</p>}
      </div>
    </motion.li>
  );
}

function PinnedSteps({ section }: { section: Section<'steps'> }) {
  const ref = useRef<HTMLElement>(null);
  const progress = useSectionProgress(ref);
  const rail = useTransform(progress, [0, 0.9], [0, 1]);
  return (
    <section id={section.id} ref={ref} data-theme="dark" className={cn(DARK_SCENE, 'overflow-visible scroll-mt-24')} style={{ height: `${110 + section.items.length * 45}vh` }}>
      <div className="sticky top-0 flex h-[100svh] items-center overflow-hidden pt-16">
        <div className="lp-beam animate-lp-drift -bottom-24 -start-40 bg-[radial-gradient(closest-side,#0b8ca2,transparent)] opacity-40" />
        <div className="relative mx-auto grid w-full max-w-6xl items-center gap-14 px-4 md:grid-cols-[1fr_1.3fr]">
          <h2 className="text-4xl font-black leading-tight lg:text-6xl">{section.title}</h2>
          <div className="relative">
            <div aria-hidden="true" className="absolute bottom-8 start-8 top-8 w-px bg-white/10">
              <motion.div className="h-full w-full origin-top bg-gradient-to-b from-cyan-300 to-primary-500" style={{ scaleY: rail }} />
            </div>
            <ol className="relative m-0 flex list-none flex-col gap-12 p-0">
              {section.items.map((item, index) => <StepRow key={`${item.title}-${index}`} item={item} index={index} total={section.items.length} progress={progress} />)}
            </ol>
          </div>
        </div>
      </div>
    </section>
  );
}

function StepsSectionView({ section }: { section: Section<'steps'> }) {
  const mode = useMotionMode();
  if (section.items.length === 0) return null;

  if (mode !== 'full') {
    return (
      <section id={section.id} className="mx-auto max-w-7xl scroll-mt-24 px-4 py-14">
        <Reveal><SectionHeading title={section.title} /></Reveal>
        <div className="relative grid gap-6 md:grid-cols-3">
          {section.items.map((item, index) => (
            <Reveal key={`${item.title}-${index}`} delay={index * 0.12} className="relative text-center">
              <div className="mx-auto grid size-16 place-items-center rounded-2xl border border-primary-400/40 bg-card-background-50 text-2xl font-black text-primary-500 shadow-lg shadow-primary-500/15">{formatNumber(index + 1)}</div>
              <h3 className="mt-5 text-lg font-black text-title-50">{item.title}</h3>
              {item.text && <p className="mx-auto mt-2 max-w-xs text-sm leading-7 text-text-100">{item.text}</p>}
            </Reveal>
          ))}
        </div>
      </section>
    );
  }

  return <PinnedSteps section={section} />;
}

// ---------------------------------------------------------------------------
// Brands and the closing call to action

function BrandsSectionView({ section, brands }: { section: Section<'brands'>; brands: BrandDTO[] }) {
  if (brands.length === 0) return null;
  const items = brands.slice(0, 40).map((brand) => {
    const icon = artSrc(brand.iconUrl, 'brand');
    return (
      <Link key={brand.id} to={shopSearchHref({ brand: brand.name })} className="flex h-20 min-w-44 shrink-0 items-center gap-3 rounded-2xl border border-base-100 bg-card-background-50 px-4 text-start transition hover:-translate-y-0.5 hover:border-primary-400 hover:shadow-lg">
        {icon && <img src={icon} alt="" loading="lazy" className="size-12 shrink-0 rounded-xl object-contain" />}
        <span className="flex flex-col">
          <span className="text-sm font-black text-title-50">{brand.faName || brand.name}</span>
          {brand.faName && brand.name && brand.faName !== brand.name && <span className="text-xs text-text-200" dir="ltr">{brand.name}</span>}
        </span>
      </Link>
    );
  });
  return (
    <section id={section.id} className="scroll-mt-24 py-14">
      <div className="mx-auto max-w-7xl px-4"><Reveal><SectionHeading title={section.title} /></Reveal></div>
      <VelocityStrip speed={1.5}>{items}</VelocityStrip>
    </section>
  );
}

function CtaSectionView({ section }: { section: Section<'cta'> }) {
  const mode = useMotionMode();
  const ref = useRef<HTMLDivElement>(null);
  const progress = useSectionProgress(ref, ['start end', 'center center']);
  const lamp = useTransform(progress, [0.2, 1], [0.25, 1]);
  const scale = useTransform(progress, [0.2, 1], [0.86, 1]);
  const opacity = useTransform(progress, [0.2, 0.8], [0.2, 1]);
  const moving = mode !== 'off';
  return (
    <section id={section.id} className="scroll-mt-24 px-4 py-14">
      <div ref={ref} data-theme="dark" className="tg-store relative mx-auto max-w-7xl overflow-hidden rounded-[2rem] bg-[#070c14] px-6 py-20 text-center md:py-28">
        <motion.div className="lp-lamp pointer-events-none absolute inset-x-0 top-0 h-72" style={moving ? { scaleX: lamp } : undefined} />
        <motion.div className="pointer-events-none absolute inset-x-[20%] top-0 h-px bg-gradient-to-l from-transparent via-cyan-300 to-transparent" style={moving ? { scaleX: lamp } : undefined} />
        <div className="pointer-events-none absolute inset-x-[30%] top-0 h-10 bg-cyan-400/30 blur-2xl" />
        <div className="lp-grid pointer-events-none absolute inset-0 opacity-50" />
        <motion.div className="relative" style={moving ? { scale, opacity } : undefined}>
          <h2 className="mx-auto max-w-3xl text-3xl font-black leading-tight text-white md:text-5xl">{section.title}</h2>
          {section.text && <p className="mx-auto mt-5 max-w-2xl leading-8 text-slate-300 md:text-lg">{section.text}</p>}
          <div className="mt-9 flex justify-center"><WholesaleButton label={section.buttonLabel} size="lg" /></div>
        </motion.div>
      </div>
    </section>
  );
}

// ---------------------------------------------------------------------------

export interface LandingSectionsProps {
  config: LandingConfig;
  slides: StorefrontSlide[];
  categories: CategoryDTO[];
  brands: BrandDTO[];
  canViewPrices: boolean;
  payUrl: string | null;
  onLogin: () => void;
}

/** The sections the admin turned on, in their order, around the numbers, sale, Yalda and payment scenes. */
export default function LandingSections({ config, slides, categories, brands, canViewPrices, payUrl, onLogin }: LandingSectionsProps) {
  const sections: ReactNode[] = [];
  let paymentShown = false;
  const payment = () => {
    paymentShown = true;
    return <PaymentScene key="payment" payUrl={payUrl} />;
  };

  for (const section of config.sections) {
    if (!section.enabled) continue;
    if (section.type === 'cta' && !paymentShown) sections.push(payment());
    switch (section.type) {
      case 'wholesale': sections.push(<WholesaleSectionView key={section.id} section={section} onLogin={onLogin} />); break;
      case 'featured': sections.push(<FeaturedSectionView key={section.id} section={section} canViewPrices={canViewPrices} />); break;
      case 'categories': sections.push(<CategoriesSectionView key={section.id} section={section} categories={categories} />); break;
      case 'banners': sections.push(<BannersSectionView key={section.id} section={section} slides={slides} />); break;
      case 'benefits': sections.push(<BenefitsSectionView key={section.id} section={section} />); break;
      case 'brands': sections.push(<BrandsSectionView key={section.id} section={section} brands={brands} />); break;
      case 'steps': sections.push(<StepsSectionView key={section.id} section={section} />); break;
      case 'cta': sections.push(<CtaSectionView key={section.id} section={section} />); break;
    }
    if (section.type === 'benefits' && !paymentShown) sections.push(payment());
  }
  if (!paymentShown) sections.push(payment());

  return (
    <>
      <NumbersScene categories={categories} brands={brands} />
      <FlashSaleSection canViewPrices={canViewPrices} />
      <YaldaScene />
      {sections}
    </>
  );
}
