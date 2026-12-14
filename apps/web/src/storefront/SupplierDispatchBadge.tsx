import { BLACK_FRIDAY_RIBBON, isPhoneProduct, settlementPolicyFromSellType, type ProductDTO, type Warehouse } from '@tamas/shared';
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
  return product.tehranStock > 0 && hasMobileWarehouseStock(product);
}

export function hasMobileWarehouseStock(product: ProductDTO): boolean {
  return product.status === 'active' && product.priced && (product.kermanStock > 0 || product.tehranStock > 0) && isPhoneProduct(product);
}

/** Payment tag beside a warehouse: from the Tamas Pay table when it is on, else the phone rule. */
export function MobileWarehousePaymentBadge({ product, warehouse }: { product: ProductDTO; warehouse: Warehouse }) {
  if (product.creditTerms) {
    const label = product.creditTerms[warehouse === 'tehran' ? 'tehran' : 'kerman'];
    return (
      <span className={`sell-badge sell-badge--${label ? 'credit' : 'cash'}`}>
        <StorefrontArtwork name={label ? 'credit' : 'cash'} size={22} />
        {label ?? 'فقط نقدی'}
      </span>
    );
  }
  if (warehouse === 'site' || !hasMobileWarehouseStock(product)) return null;
  const cashOnly = warehouse === 'tehran' || product.ribbon === BLACK_FRIDAY_RIBBON
    || settlementPolicyFromSellType(product.sellType) === 'cash_only';
  return (
    <span className={`sell-badge sell-badge--${cashOnly ? 'cash' : 'credit'}`}>
      <StorefrontArtwork name={cashOnly ? 'cash' : 'credit'} size={22} />
      {cashOnly ? 'فقط نقدی' : 'نقدی و اعتباری'}
    </span>
  );
}
