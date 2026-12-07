import { formatNumber } from '@tamas/shared';
import { memo } from 'react';

export const Price = memo(function Price({ amount, className = '' }: { amount: number | null | undefined; className?: string }) {
  if (amount == null) return null;
  return (
    <span className={`inline-flex items-center gap-1 ${className}`} style={{ display: 'inline-flex', alignItems: 'center', gap: "var(--ds-space-1)" }}>
      {formatNumber(amount)}
      <img src="/toman.svg" alt="تومان" style={{ width: '1em', height: '1em', verticalAlign: 'middle', opacity: 0.8 }} />
    </span>
  );
});

/**
 * A product's price as the viewer may see it: the amount, «قیمت‌گذاری نشده»
 * when the product has no price, or a placeholder when the API withheld it
 * (guests and accounts awaiting approval). The placeholder is meant to sit
 * under the `price-obscured` blur, next to the lock note.
 */
export const ProductPrice = memo(function ProductPrice({ product }: { product: { price: number; priced?: boolean } }) {
  if (product.price > 0) return <Price amount={product.price} />;
  if (!product.priced) return <>قیمت‌گذاری نشده</>;
  return <span aria-hidden="true">••••••• تومان</span>;
});
