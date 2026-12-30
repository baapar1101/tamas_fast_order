import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowLeft, ChevronDown, LayoutGrid, Search, ShoppingCart, Store, User } from 'lucide-react';
import { formatNumber, type CategoryDTO, type LandingConfig, type LandingSection } from '@tamas/shared';
import { useAuth } from '../../store/auth';
import { cartCount, useCart } from '../../store/cart';
import { ThemeToggle } from '../../components/ThemeToggle';
import { cn } from '../../components/ui/cn';
import { useBootstrap } from '../hooks';
import { CampaignTab } from '../pointsCampaign';
import { SHOP_PATH, shopSearchHref } from './shopLinks';

/*
 * The dark landing header, in its own module so the price-list, campaign and
 * sale pages can use it without loading the animated home page and its
 * motion library.
 */

const HEADER_SECTION_LABELS: Partial<Record<LandingSection['type'], string>> = {
  featured: 'محصولات',
  benefits: 'چرا تماس مارکت',
  steps: 'نحوهٔ سفارش',
};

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
      <div className="mx-auto flex max-w-7xl items-center gap-1.5 px-3 max-[359px]:gap-1 max-[359px]:px-2 sm:gap-4 sm:px-4 md:gap-2 lg:gap-4 2xl:max-w-[96rem]">
        <Link to="/" className="flex shrink-0 items-center gap-2" aria-label="تماس مارکت">
          <img src="/logo.png" alt="تماس مارکت" className="h-7 w-auto max-w-[28vw] object-contain brightness-0 invert max-[359px]:h-6 sm:h-9 md:h-10" />
        </Link>
        <LandingCategoryMenu categories={categories} />
        <nav className="hidden items-center gap-1 xl:flex" aria-label="بخش‌های صفحه">
          {anchors.map((anchor) => (
            <a key={anchor.id} href={`/#${anchor.id}`} className="whitespace-nowrap rounded-lg px-2.5 py-2 text-sm font-medium text-slate-300 transition hover:bg-white/5 hover:text-white">{anchor.label}</a>
          ))}
        </nav>
        <Link to="/prices" className="hidden whitespace-nowrap rounded-lg px-3 py-2 text-sm font-medium text-slate-300 transition hover:bg-white/5 hover:text-white lg:inline-block">لیست قیمت</Link>
        <CampaignTab className="landing-campaign-tab" />
        {/* Up to 75rem and with the section links shown (xl) the row has no room for a usable field, so search becomes a button. */}
        <Link to={shopSearchHref({})} className="ms-auto hidden size-10 shrink-0 items-center justify-center rounded-xl border border-white/10 bg-white/5 text-white transition hover:bg-white/10 md:flex min-[75rem]:hidden xl:flex 2xl:hidden" aria-label="جست‌وجوی کالا">
          <Search className="size-5" />
        </Link>
        <form onSubmit={submit} role="search" className="relative ms-auto hidden min-w-40 max-w-xs flex-1 min-[75rem]:block xl:hidden 2xl:block">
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
          <div className="hidden sm:block md:hidden lg:block"><ThemeToggle /></div>
          <Link to={`${SHOP_PATH}#cart`} className="relative hidden size-10 items-center justify-center rounded-xl border border-white/10 bg-white/5 text-white transition hover:bg-white/10 md:flex" aria-label="سبد خرید">
            <ShoppingCart className="size-5" />
            {items > 0 && <span className="absolute -top-1.5 -end-1.5 grid min-w-5 place-items-center rounded-full bg-cyan-400 px-1 text-[11px] font-bold text-slate-950">{formatNumber(items)}</span>}
          </Link>
          {user ? (
            <Link to="/account" aria-label="حساب کاربری" className="hidden items-center gap-2 rounded-xl border border-white/10 bg-white/5 px-3 py-2.5 text-sm font-medium text-white transition hover:bg-white/10 sm:flex">
              <User className="size-4 shrink-0" />
              <span className="max-w-16 truncate md:hidden min-[70rem]:inline min-[70rem]:max-w-36 xl:hidden 2xl:inline">{`${user.name || 'حساب'} ${user.lastName || ''}`.trim()}</span>
            </Link>
          ) : (
            <button type="button" onClick={onLogin} className="hidden items-center gap-2 rounded-xl border border-white/10 bg-white/5 px-3 py-2.5 text-sm font-medium text-white transition hover:bg-white/10 sm:flex">
              <User className="size-4 shrink-0" /> <span>ورود<span className="md:hidden lg:inline xl:hidden 2xl:inline"> همکار</span></span>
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
