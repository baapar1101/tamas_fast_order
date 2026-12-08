import type { ProductDTO } from '@tamas/shared';
import { StorefrontArtwork } from './StorefrontArtwork';

export function SupplierDispatchBadge({ product }: { product: ProductDTO }) {
  if (!product.oneBusinessDayDispatch) return null;
  return (
    <span className="sell-badge">
      <StorefrontArtwork name="one-business-day" size={22} />
      <span>۱ روز کاری طبق جدول ارسال</span>
    </span>
  );
}
