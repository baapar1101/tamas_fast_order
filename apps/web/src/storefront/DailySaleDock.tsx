import { useEffect, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import type { FlashSaleShowcase } from '@tamas/shared';
import { Hourglass, FLASH_SALE_PATH, SALE_PRODUCTS_ID, pad, useFlashSale, useSaleClock } from './flashSale';
import { StorefrontArtwork } from './StorefrontArtwork';

function documentScrollTop() {
  return Math.max(window.scrollY, document.body.scrollTop, document.documentElement.scrollTop, 0);
}

function useCompactSaleDock(pathname: string) {
  const [compact, setCompact] = useState(false);
  useEffect(() => {
    let lastPosition = documentScrollTop();
    setCompact(false);
    const onScroll = (event: Event) => {
      if (event.target !== document && event.target !== window && event.target !== document.body && event.target !== document.documentElement) return;
      const position = documentScrollTop();
      const delta = position - lastPosition;
      if (position > 24 && Math.abs(delta) < 12) return;
      lastPosition = position;
      setCompact(position > 24 && delta > 0);
    };
    window.addEventListener('scroll', onScroll, { passive: true, capture: true });
    return () => window.removeEventListener('scroll', onScroll, true);
  }, [pathname]);
  return compact;
}

function ActiveSaleDock({ sale, pathname }: { sale: FlashSaleShowcase; pathname: string }) {
  const clock = useSaleClock(sale);
  const compact = useCompactSaleDock(pathname);
  if (!sale.active || clock.remaining <= 0) return null;

  return (
    <Link
      to={`${FLASH_SALE_PATH}#${SALE_PRODUCTS_ID}`}
      className={`daily-sale-dock${compact ? ' daily-sale-dock--compact' : ''}`}
      aria-label="مشاهدهٔ کالاهای فروش ویژهٔ روزانه"
    >
      <span className="daily-sale-dock__countdown" role="timer" aria-live="off">
        <Hourglass remaining={clock.remaining} running className="daily-sale-dock__hourglass" />
        <span dir="ltr">{pad(clock.hours)}:{pad(clock.minutes)}:{pad(clock.seconds)}</span>
      </span>
      <span className="daily-sale-dock__details">
        <StorefrontArtwork name="special-sale" size={34} />
        <span><strong>فروش ویژهٔ روزانه</strong><small>مشاهدهٔ کالاها</small></span>
        <span aria-hidden="true">‹</span>
      </span>
    </Link>
  );
}

function CustomerSaleDock({ pathname }: { pathname: string }) {
  const { data: sale } = useFlashSale();
  if (!sale) return null;
  return <ActiveSaleDock key={`${sale.active}:${sale.startsAt}:${sale.endsAt}`} sale={sale} pathname={pathname} />;
}

/** One dock for the customer routes, including the wholesale catalog. */
export function DailySaleDock() {
  const { pathname } = useLocation();
  if (pathname === '/admin' || pathname.startsWith('/admin/')) return null;
  return <CustomerSaleDock pathname={pathname} />;
}
