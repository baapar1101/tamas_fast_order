import { Suspense, lazy, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { motion, useTransform } from 'framer-motion';
import {
  ArrowLeft,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  LayoutGrid,
  Search,
  ShoppingCart,
  Store,
  User,
} from 'lucide-react';
import { formatNumber, type CategoryDTO, type LandingConfig, type LandingSection } from '@tamas/shared';
import { useAuth } from '../../store/auth';
import { cartCount, useCart } from '../../store/cart';
import { useToast } from '../../components/Toast';
import { ThemeToggle } from '../../components/ThemeToggle';
import { CrmChat } from '../../components/CrmChat';
import { cn } from '../../components/ui/cn';
import { useInjectedStyles } from '../../components/ui/useInjectedStyles';
import { AuthDialog } from '../AuthDialog';
import { StoreFooter } from '../StoreFooter';
import { IncompleteProfilePopup } from '../IncompleteProfilePopup';
import { MobileAppNavigation } from '../MobileAppNavigation';
import { useBootstrap, type StorefrontSlide } from '../hooks';
import { visibleCampaignSlides } from '../goldenCampaign';
import { CampaignTab } from '../pointsCampaign';
import { FlipWords, GlowCard, TiltFrame } from './effects';
import { CinematicProvider, ScrollProgressBar, useMotionMode, useSectionProgress } from './cinematic';
import { SlideLink, SlidePicture, WholesaleButton } from './parts';
import { SHOP_PATH, shopSearchHref } from './shopLinks';
import landingCss from './landing.css?inline';

const loadSections = () => import('./LandingSections');
const LandingSections = lazy(loadSections);
// Start fetching the sections below the hero as soon as the landing itself runs.
if (typeof window !== 'undefined' && window.location.pathname === '/') void loadSections();

const HEADER_SECTION_LABELS: Partial<Record<LandingSection['type'], string>> = {
  featured: 'محصولات',
  benefits: 'چرا تماس مارکت',
  steps: 'نحوهٔ سفارش',
};

// ---------------------------------------------------------------------------
// Header and hero

function LandingCategoryMenu({ categories }: { categories: CategoryDTO[] }) {
  const menu = useRef<HTMLDetailsElement>(null);
  const trigger = useRef<HTMLElement>(null);

  useEffect(() => {
    const closeOutside = (event: PointerEvent) => {
      if (menu.current?.open && event.target instanceof Node && !menu.current.contains(event.target)) {
        menu.current.open = false;
      }
    };
    document.addEventListener('pointerdown', closeOutside);
    return () => document.removeEventListener('pointerdown', closeOutside);
  }, []);

  if (categories.length === 0) return null;

  return (
    <details
      ref={menu}
      className="group shrink-0 md:relative"
      onBlur={(event) => {
        if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) event.currentTarget.open = false;
      }}
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || !event.currentTarget.open) return;
        event.preventDefault();
        event.stopPropagation();
        event.currentTarget.open = false;
        trigger.current?.focus();
      }}
    >
      <summary
        ref={trigger}
        className="flex min-h-11 cursor-pointer list-none items-center gap-1 whitespace-nowrap rounded-xl px-2 text-sm font-bold text-white outline-offset-2 transition hover:bg-white/10 focus-visible:outline-2 focus-visible:outline-cyan-300 max-[359px]:px-1 sm:gap-2 sm:px-3 [&::-webkit-details-marker]:hidden"
      >
        <LayoutGrid className="hidden size-4 sm:block" aria-hidden="true" />
        دسته‌بندی‌ها
        <ChevronDown className="size-4 shrink-0 transition-transform group-open:rotate-180" aria-hidden="true" />
      </summary>
      <nav
        aria-label="دسته‌بندی‌های فروشگاه"
        className="absolute inset-x-3 top-full mt-1 max-h-[min(28rem,calc(100dvh-8rem))] overflow-y-auto overscroll-contain rounded-2xl border border-base-100 bg-card-background-50 p-2 shadow-xl md:start-0 md:end-auto md:w-80"
        onClick={(event) => {
          if (event.target instanceof Element && event.target.closest('a') && menu.current) menu.current.open = false;
        }}
      >
        <Link to={SHOP_PATH} className="flex min-h-11 items-center justify-between gap-3 rounded-lg px-3 text-sm font-bold text-primary-500 hover:bg-primary-50 focus-visible:bg-primary-50">
          همهٔ کالاها <ArrowLeft className="size-4" aria-hidden="true" />
        </Link>
        <ul className="m-0 list-none border-t border-base-100 p-0">
          {categories.map((category) => (
            <li key={category.id}>
              <Link
                to={shopSearchHref({ cat: category.name })}
                className="flex min-h-11 items-center justify-between gap-3 rounded-lg px-3 py-2 text-sm text-text-50 transition hover:bg-primary-50 hover:text-primary-500 focus-visible:bg-primary-50"
              >
                <span className="font-medium">{category.faName || category.name}</span>
                {category.productCount != null && category.productCount > 0 && (
                  <span className="shrink-0 text-xs text-text-100">{formatNumber(category.productCount)}</span>
                )}
              </Link>
            </li>
          ))}
        </ul>
      </nav>
    </details>
  );
}

/** The home page's dark header; the sale page uses it too, without section anchors. */
export function LandingHeader({ config, onLogin }: { config?: LandingConfig; onLogin: () => void }) {
  const navigate = useNavigate();
  const { user } = useAuth();
  const items = useCart((state) => cartCount(state.lines));
  const categories = useBootstrap().data?.categories ?? [];
  const [scrolled, setScrolled] = useState(false);
  const [query, setQuery] = useState('');

  useEffect(() => {
    // On narrow screens <body> scrolls instead of the window.
    const onScroll = () => setScrolled(Math.max(window.scrollY, document.body.scrollTop) > 24);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true, capture: true });
    return () => window.removeEventListener('scroll', onScroll, { capture: true });
  }, []);

  const firstProductSection = config?.sections.find((section) => section.type === 'featured' && section.enabled);
  const anchors = (config?.sections ?? []).flatMap(({ id, type, enabled }) => {
    const label = HEADER_SECTION_LABELS[type];
    return enabled && label && (type !== 'featured' || id === firstProductSection?.id) ? [{ id, label }] : [];
  }).slice(0, 4);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    navigate(shopSearchHref({ q: query.trim() || undefined }));
  };

  return (
    <header
      data-theme="dark"
      className={cn(
        'tg-store fixed inset-x-0 top-0 z-[60] transition-all duration-300',
        scrolled ? 'border-b border-white/10 bg-[#070c14]/80 py-2 shadow-lg backdrop-blur-xl' : 'bg-transparent py-4',
      )}
    >
      <div className="mx-auto flex max-w-7xl items-center gap-1.5 px-3 max-[359px]:gap-1 max-[359px]:px-2 sm:gap-4 sm:px-4">
        <Link to="/" className="flex shrink-0 items-center gap-2" aria-label="تماس مارکت">
          <img src="/logo.png" alt="تماس مارکت" className="h-7 w-auto max-w-[28vw] object-contain brightness-0 invert max-[359px]:h-6 sm:h-9 md:h-10" />
        </Link>
        <LandingCategoryMenu categories={categories} />
        <nav className="hidden items-center gap-1 xl:flex" aria-label="بخش‌های صفحه">
          {anchors.map((anchor) => (
            <a key={anchor.id} href={`/#${anchor.id}`} className="whitespace-nowrap rounded-lg px-3 py-2 text-sm font-medium text-slate-300 transition hover:bg-white/5 hover:text-white">{anchor.label}</a>
          ))}
        </nav>
        <Link to="/prices" className="hidden whitespace-nowrap rounded-lg px-3 py-2 text-sm font-medium text-slate-300 transition hover:bg-white/5 hover:text-white lg:inline-block">لیست قیمت</Link>
        <CampaignTab className="landing-campaign-tab" />
        {/* With the section links shown (xl) the row has no room for a usable field, so search becomes a button until 2xl. */}
        <Link to={shopSearchHref({})} className="ms-auto hidden size-10 shrink-0 items-center justify-center rounded-xl border border-white/10 bg-white/5 text-white transition hover:bg-white/10 xl:flex 2xl:hidden" aria-label="جست‌وجوی کالا">
          <Search className="size-5" />
        </Link>
        <form onSubmit={submit} role="search" className="relative ms-auto hidden min-w-40 max-w-xs flex-1 md:block xl:hidden 2xl:block">
          <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-slate-400" />
          <input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="جست‌وجوی کالا، برند یا مدل…"
            aria-label="جست‌وجوی کالا"
            className="w-full rounded-xl border border-white/10 bg-white/5 py-2.5 ps-9 pe-3 text-sm text-white outline-none placeholder:text-slate-400 focus:border-cyan-400/60 focus:ring-4 focus:ring-cyan-400/15"
          />
        </form>
        <div className="ms-auto flex shrink-0 items-center gap-2 md:ms-0">
          <div className="hidden sm:block"><ThemeToggle /></div>
          <Link to={`${SHOP_PATH}#cart`} className="relative hidden size-10 items-center justify-center rounded-xl border border-white/10 bg-white/5 text-white transition hover:bg-white/10 md:flex" aria-label="سبد خرید">
            <ShoppingCart className="size-5" />
            {items > 0 && <span className="absolute -top-1.5 -end-1.5 grid min-w-5 place-items-center rounded-full bg-cyan-400 px-1 text-[11px] font-bold text-slate-950">{formatNumber(items)}</span>}
          </Link>
          {user ? (
            <Link to="/account" aria-label="حساب کاربری" className="hidden items-center gap-2 rounded-xl border border-white/10 bg-white/5 px-3 py-2.5 text-sm font-medium text-white transition hover:bg-white/10 sm:flex">
              <User className="size-4 shrink-0" />
              <span className="max-w-36 truncate xl:hidden 2xl:inline">{`${user.name || 'حساب'} ${user.lastName || ''}`.trim()}</span>
            </Link>
          ) : (
            <button type="button" onClick={onLogin} className="hidden items-center gap-2 rounded-xl border border-white/10 bg-white/5 px-3 py-2.5 text-sm font-medium text-white transition hover:bg-white/10 sm:flex">
              <User className="size-4" /> ورود همکار
            </button>
          )}
          <Link to={SHOP_PATH} className="lp-moving-border shrink-0">
            <span className="flex min-h-10 items-center gap-1.5 whitespace-nowrap bg-[#06121c] px-2.5 py-2.5 text-sm font-extrabold text-white sm:gap-2 sm:px-4"><Store className="size-4" /> خرید سریع‌تر</span>
          </Link>
        </div>
      </div>
      <CampaignTab className="landing-campaign-mobile" yaldaOnly />
    </header>
  );
}

function BannerShowcase({ slides, className }: { slides: StorefrontSlide[]; className?: string }) {
  const [active, setActive] = useState(0);
  const [paused, setPaused] = useState(false);
  useEffect(() => {
    setActive((current) => Math.min(current, Math.max(0, slides.length - 1)));
    if (slides.length < 2 || paused) return undefined;
    const timer = window.setInterval(() => setActive((current) => (current + 1) % slides.length), 5500);
    return () => window.clearInterval(timer);
  }, [slides.length, paused]);
  if (slides.length === 0) return null;

  return (
    <div className={cn('relative mx-auto max-w-6xl', className)} onMouseEnter={() => setPaused(true)} onMouseLeave={() => setPaused(false)} onFocusCapture={() => setPaused(true)} onBlurCapture={() => setPaused(false)}>
      <div className="pointer-events-none absolute -inset-x-10 -top-10 bottom-0 rounded-full bg-cyan-500/20 blur-3xl" />
      <TiltFrame>
        <GlowCard className="rounded-[1.75rem] border border-white/10 bg-white/[0.04] p-2 shadow-[0_30px_80px_-20px_rgba(0,0,0,.8)] backdrop-blur md:p-3">
          <section className="relative grid overflow-hidden rounded-[1.25rem]" aria-roledescription="carousel" aria-label="بنرهای فروشگاه">
            {slides.map((slide, index) => (
              <div
                key={slide.id}
                className={cn('col-start-1 row-start-1 transition-opacity duration-700', index === active ? 'opacity-100' : 'pointer-events-none opacity-0')}
                aria-hidden={index !== active}
              >
                <SlideLink slide={slide} className="block" tabIndex={index === active ? 0 : -1}>
                  <SlidePicture slide={slide} eager={index === 0} />
                </SlideLink>
              </div>
            ))}
          </section>
        </GlowCard>
      </TiltFrame>
      {slides.length > 1 && (
        <div className="mt-5 flex items-center justify-center gap-3">
          <button type="button" aria-label="بنر قبلی" onClick={() => setActive((active - 1 + slides.length) % slides.length)} className="grid size-9 place-items-center rounded-full border border-white/10 bg-white/5 text-white transition hover:bg-white/10"><ChevronRight className="size-5" /></button>
          {slides.map((slide, index) => (
            <button
              key={slide.id}
              type="button"
              aria-label={`نمایش بنر ${formatNumber(index + 1)}`}
              aria-current={index === active ? 'true' : undefined}
              onClick={() => setActive(index)}
              className={cn('h-2 rounded-full transition-all', index === active ? 'w-8 bg-cyan-400' : 'w-2 bg-white/30 hover:bg-white/50')}
            />
          ))}
          <button type="button" aria-label="بنر بعدی" onClick={() => setActive((active + 1) % slides.length)} className="grid size-9 place-items-center rounded-full border border-white/10 bg-white/5 text-white transition hover:bg-white/10"><ChevronLeft className="size-5" /></button>
        </div>
      )}
    </div>
  );
}

interface HeroProps { config: LandingConfig; slides: StorefrontSlide[]; categories: CategoryDTO[]; onLogin: () => void }

/** Badge, headline, the two calls to action, phone search and category chips. */
function HeroCopy({ config, categories, onLogin }: Omit<HeroProps, 'slides'>) {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [query, setQuery] = useState('');
  const { hero } = config;
  return (
    <div className="lp-rise">
      {hero.badge && (
        <span className="inline-flex items-center gap-2 rounded-full border border-cyan-400/25 bg-cyan-400/10 px-4 py-1.5 text-sm font-medium text-cyan-200">
          <span className="lp-pulse size-2 rounded-full bg-cyan-400" />
          {hero.badge}
        </span>
      )}
      <h1 className="mt-6 text-4xl font-black leading-[1.35] text-white md:text-6xl md:leading-[1.3]">
        {hero.titleBefore}{' '}
        <span className="block md:inline"><FlipWords words={hero.rotatingWords} className="lp-gradient-text" /></span>
        {hero.titleAfter && <><br className="hidden md:block" /> {hero.titleAfter}</>}
      </h1>
      {hero.subtitle && <p className="mx-auto mt-6 max-w-2xl text-base leading-8 text-slate-300 md:text-lg">{hero.subtitle}</p>}

      <div className="mt-9 flex flex-col items-stretch justify-center gap-3 sm:flex-row sm:items-center">
        <WholesaleButton label={hero.primaryLabel} size="lg" />
        {!user ? (
          <button type="button" onClick={onLogin} className="rounded-2xl border border-white/15 bg-white/5 px-7 py-5 text-base font-bold text-white transition hover:border-white/30 hover:bg-white/10">
            {hero.secondaryLabel}
          </button>
        ) : user.isActive ? (
          <Link to="/account" className="rounded-2xl border border-white/15 bg-white/5 px-7 py-5 text-base font-bold text-white transition hover:bg-white/10">حساب کاربری من</Link>
        ) : (
          <span className="rounded-2xl border border-amber-300/25 bg-amber-300/10 px-5 py-4 text-sm font-medium text-amber-200">حساب همکاری شما در انتظار تأیید است</span>
        )}
      </div>

      <form
        role="search"
        className="relative mx-auto mt-8 max-w-xl md:hidden"
        onSubmit={(event) => { event.preventDefault(); navigate(shopSearchHref({ q: query.trim() || undefined })); }}
      >
        <Search className="pointer-events-none absolute start-4 top-1/2 size-5 -translate-y-1/2 text-slate-400" />
        <input
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="جست‌وجوی کالا، برند یا مدل…"
          aria-label="جست‌وجوی کالا"
          enterKeyHint="search"
          className="w-full rounded-2xl border border-white/10 bg-white/5 py-4 ps-12 pe-4 text-white outline-none placeholder:text-slate-400 focus:border-cyan-400/60"
        />
      </form>

      {categories.length > 0 && (
        <div className="lp-hide-scrollbar mt-7 flex gap-2 overflow-x-auto pb-1 md:flex-wrap md:justify-center">
          {categories.slice(0, 7).map((category) => (
            <Link key={category.id} to={shopSearchHref({ cat: category.name })} className="shrink-0 rounded-full border border-white/10 bg-white/5 px-4 py-2 text-sm text-slate-200 transition hover:border-cyan-400/40 hover:text-white">
              {category.faName}
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}

function HeroBackdrop() {
  return (
    <>
      <div className="lp-beam animate-lp-drift -top-24 -start-40 bg-[radial-gradient(closest-side,#0b8ca2,transparent)]" />
      <div className="lp-beam animate-lp-drift-rev -top-10 -end-48 bg-[radial-gradient(closest-side,#22d3ee,transparent)] opacity-35" />
    </>
  );
}

/**
 * Wide screens: the hero pins; the copy recedes while the campaign banners
 * rise out of the floor, lie flat and fill the stage.
 */
function PinnedHero({ config, slides, categories, onLogin }: HeroProps) {
  const ref = useRef<HTMLElement>(null);
  const progress = useSectionProgress(ref);
  const copyOpacity = useTransform(progress, [0, 0.3], [1, 0]);
  const copyScale = useTransform(progress, [0, 0.3], [1, 0.9]);
  const copyY = useTransform(progress, [0, 0.3], ['0vh', '-10vh']);
  const copyBlur = useTransform(progress, [0.06, 0.3], ['blur(0px)', 'blur(10px)']);
  const copyEvents = useTransform(progress, (value) => (value > 0.22 ? 'none' : 'auto'));
  const bannerY = useTransform(progress, [0, 0.5], ['50vh', '0vh']);
  const bannerTilt = useTransform(progress, [0, 0.5], [34, 0]);
  const bannerScale = useTransform(progress, [0, 0.5, 1], [0.82, 1, 1.12]);
  const glow = useTransform(progress, [0, 0.5], [0.1, 0.7]);
  const gridY = useTransform(progress, [0, 1], ['0%', '-16%']);
  const hint = useTransform(progress, [0, 0.06], [1, 0]);

  return (
    <section ref={ref} data-theme="dark" className="tg-store relative bg-[#070c14]" style={{ height: '230vh' }}>
      <div className="sticky top-0 h-[100svh] overflow-hidden">
        <motion.div className="lp-grid pointer-events-none absolute inset-x-0 top-0 h-[130%]" style={{ y: gridY }} />
        <HeroBackdrop />
        <motion.div className="relative z-[1] mx-auto max-w-4xl px-4 pt-28 text-center md:pt-32" style={{ opacity: copyOpacity, scale: copyScale, y: copyY, filter: copyBlur, pointerEvents: copyEvents }}>
          <HeroCopy config={config} categories={categories} onLogin={onLogin} />
        </motion.div>
        <div className="pointer-events-none absolute inset-0 z-[2] flex items-center justify-center px-4 pt-16 [perspective:1600px]">
          <motion.div className="pointer-events-auto relative w-full max-w-6xl origin-bottom" style={{ y: bannerY, rotateX: bannerTilt, scale: bannerScale }}>
            <motion.div aria-hidden="true" className="pointer-events-none absolute -inset-x-16 -inset-y-10 rounded-full bg-cyan-500/30 blur-3xl" style={{ opacity: glow }} />
            <BannerShowcase slides={slides} />
          </motion.div>
        </div>
        <motion.div aria-hidden="true" className="pointer-events-none absolute bottom-8 end-8 z-[3] flex flex-col items-center gap-1 text-xs text-slate-400" style={{ opacity: hint }}>
          اسکرول کنید
          <ChevronDown className="lp-bob size-5" />
        </motion.div>
      </div>
    </section>
  );
}

/** Phones and reduced motion: the banner grows into place as it scrolls up. */
function RisingBanner({ slides }: { slides: StorefrontSlide[] }) {
  const mode = useMotionMode();
  const ref = useRef<HTMLDivElement>(null);
  const progress = useSectionProgress(ref, ['start end', 'center center']);
  const scale = useTransform(progress, [0, 1], [0.86, 1]);
  const opacity = useTransform(progress, [0, 1], [0.55, 1]);
  return (
    <motion.div ref={ref} className="mt-12" style={mode === 'off' ? undefined : { scale, opacity }}>
      <BannerShowcase slides={slides} />
    </motion.div>
  );
}

function FlowHero({ config, slides, categories, onLogin }: HeroProps) {
  return (
    <section data-theme="dark" className="tg-store relative overflow-hidden bg-[#070c14] pb-16 pt-28 md:pb-24 md:pt-36">
      <div className="lp-grid pointer-events-none absolute inset-0" />
      <HeroBackdrop />
      <div className="pointer-events-none absolute inset-x-0 bottom-0 h-40 bg-gradient-to-t from-[#070c14] to-transparent" />
      <div className="relative mx-auto max-w-7xl px-4">
        <div className="mx-auto max-w-4xl text-center"><HeroCopy config={config} categories={categories} onLogin={onLogin} /></div>
        {config.hero.showSlides && slides.length > 0 && <RisingBanner slides={slides} />}
      </div>
    </section>
  );
}

function Hero(props: HeroProps) {
  const mode = useMotionMode();
  return mode === 'full' && props.config.hero.showSlides && props.slides.length > 0 ? <PinnedHero {...props} /> : <FlowHero {...props} />;
}

// ---------------------------------------------------------------------------

/** The home page: a pinned hero, then the sections the admin turned on, in their order. */
export function LandingPage({ config }: { config: LandingConfig }) {
  const ready = useInjectedStyles('landing', landingCss);
  const navigate = useNavigate();
  const toast = useToast();
  const { user, complete, logout } = useAuth();
  const lines = useCart((state) => state.lines);
  const bootstrap = useBootstrap();
  const [authOpen, setAuthOpen] = useState(false);
  const [authStep, setAuthStep] = useState<'phone' | 'profile'>('phone');

  const slides = useMemo(() => visibleCampaignSlides(bootstrap.data?.slides ?? [], Date.now()), [bootstrap.data?.slides]);
  const categories = bootstrap.data?.categories ?? [];
  const brands = bootstrap.data?.brands ?? [];
  const canViewPrices = Boolean(user?.isActive);
  const openLogin = () => { setAuthStep('phone'); setAuthOpen(true); };

  useEffect(() => {
    const previous = document.title;
    document.title = `${bootstrap.data?.settings.store_name || 'تماس مارکت'} | خرید عمدهٔ کالای دیجیتال`;
    return () => { document.title = previous; };
  }, [bootstrap.data?.settings.store_name]);

  if (!ready) return null;

  return (
    <>
      <CinematicProvider>
        <div className="tg-root tg-store lp-page min-h-screen">
          <LandingHeader config={config} onLogin={openLogin} />
          <ScrollProgressBar />
          <main>
            <Hero config={config} slides={slides} categories={categories} onLogin={openLogin} />
            <Suspense fallback={<div className="min-h-[100svh] bg-[#070c14]" aria-busy="true" />}>
              <LandingSections
                config={config}
                slides={slides}
                categories={categories}
                brands={brands}
                canViewPrices={canViewPrices}
                payUrl={bootstrap.data?.sites?.pay ?? null}
                onLogin={openLogin}
              />
            </Suspense>
          </main>
        </div>
      </CinematicProvider>

      <StoreFooter />
      <div className="landing-tabbar-spacer" aria-hidden="true" />

      <MobileAppNavigation
        activeTab="home"
        cartItemCount={cartCount(lines)}
        links={{
          categories: `${SHOP_PATH}?tab=categories`,
          search: `${SHOP_PATH}?tab=search`,
          cart: `${SHOP_PATH}?tab=cart`,
          ...(user ? { profile: '/account' } : {}),
        }}
        accountReturnTo="/"
        profileLabel={user ? undefined : 'ورود / عضویت'}
        onSelect={(tab) => {
          if (tab === 'profile' && !user) openLogin();
          if (tab === 'home') {
            window.scrollTo({ top: 0, behavior: 'smooth' });
            document.body.scrollTo({ top: 0, behavior: 'smooth' });
          }
        }}
      />

      <AuthDialog
        open={authOpen}
        initialStep={authStep}
        onClose={() => setAuthOpen(false)}
        onOpenCredit={() => navigate('/account/credit', { state: { returnTo: '/' } })}
        onReady={() => navigate(lines.length > 0 ? `${SHOP_PATH}#cart` : SHOP_PATH)}
      />
      <IncompleteProfilePopup
        show={!!user && !complete}
        onComplete={() => { setAuthStep('profile'); setAuthOpen(true); }}
        onLogout={async () => { await logout(); toast.ok('از حساب خارج شدید.'); }}
      />
      <CrmChat user={user || undefined} />
    </>
  );
}
