import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft, ShoppingBag } from 'lucide-react';
import { cn } from '../../components/ui/cn';
import type { StorefrontSlide } from '../hooks';
import { SHOP_PATH, shopHref } from './shopLinks';

/** Same rules the catalog uses for category and brand artwork. */
export function artSrc(value: string | null, folder: 'category' | 'brand'): string | null {
  if (!value) return null;
  if (value.startsWith('http') || value.startsWith('/')) return value;
  if (value.startsWith('img_')) return `/uploads/${value}`;
  return `/assets/${folder}/${value}`;
}

export function SlideLink({ slide, className, children, tabIndex }: { slide: StorefrontSlide; className?: string; children: ReactNode; tabIndex?: number }) {
  const label = slide.title || 'مشاهدهٔ بنر';
  if (!slide.linkUrl) return <div className={className}>{children}</div>;
  if (/^https?:\/\//i.test(slide.linkUrl)) {
    return <a href={slide.linkUrl} target="_blank" rel="noreferrer" className={className} aria-label={label} tabIndex={tabIndex}>{children}</a>;
  }
  return <Link to={shopHref(slide.linkUrl)} className={className} aria-label={label} tabIndex={tabIndex}>{children}</Link>;
}

export function SlidePicture({ slide, eager }: { slide: StorefrontSlide; eager: boolean }) {
  return (
    <picture>
      {slide.mobileImageUrl && <source media="(max-width: 768px)" srcSet={slide.mobileImageUrl} />}
      <img
        src={slide.imageUrl}
        alt={slide.title || 'بنر فروشگاه'}
        className="block h-auto w-full"
        loading={eager ? 'eager' : 'lazy'}
        fetchPriority={eager ? 'high' : 'auto'}
        decoding={eager ? 'sync' : 'async'}
      />
    </picture>
  );
}

/** The wholesale button: a light runs around its border. */
export function WholesaleButton({ label, size = 'md', className }: { label: string; size?: 'md' | 'lg'; className?: string }) {
  return (
    <Link to={SHOP_PATH} className={cn('lp-moving-border group shadow-[0_0_40px_-8px_rgba(34,211,238,.55)]', className)}>
      <span
        className={cn(
          'flex w-full items-center justify-center gap-3 bg-[#06121c] font-extrabold text-white transition group-hover:bg-[#0a1c2a]',
          size === 'lg' ? 'whitespace-nowrap px-5 py-4 text-base sm:px-8 sm:py-5 sm:text-lg md:text-xl' : 'whitespace-nowrap px-6 py-3.5 text-base',
        )}
      >
        <ShoppingBag className={size === 'lg' ? 'size-6' : 'size-5'} />
        {label}
        <ArrowLeft className="size-5 transition group-hover:-translate-x-1" />
      </span>
    </Link>
  );
}

export function SectionHeading({ title, subtitle, action, eyebrow }: { title: string; subtitle?: string; action?: ReactNode; eyebrow?: string }) {
  if (!title && !subtitle) return null;
  return (
    <div className="mb-8 flex flex-wrap items-end justify-between gap-4">
      <div>
        {eyebrow && <span className="mb-2 block text-sm font-bold text-primary-500">{eyebrow}</span>}
        {title && <h2 className="text-2xl font-black text-title-50 md:text-4xl">{title}</h2>}
        {subtitle && <p className="mt-2 text-text-100 md:text-lg">{subtitle}</p>}
      </div>
      {action}
    </div>
  );
}
