import { isPhoneProduct, type ProductDTO } from '@tamas/shared';
import { StorefrontArtwork } from './StorefrontArtwork';

export function SupplierDispatchBadge({ product }: { product: ProductDTO }) {
  if (!product.oneBusinessDayDispatch && !hasTehranPhoneStock(product)) return null;
  return (
    <span className="sell-badge">
      <StorefrontArtwork name="one-business-day" size={22} />
      <span>۱ روز کاری طبق جدول ارسال</span>
    </span>
  );
}

export function hasTehranPhoneStock(product: ProductDTO): boolean {
  return product.status === 'active' && product.priced && product.tehranStock > 0 && isPhoneProduct(product);
}

export function TehranCashBadge() {
  return <span className="sell-badge"><StorefrontArtwork name="cash" size={22} /> فقط نقدی</span>;
}
