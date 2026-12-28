import {
  loyaltyPricing, withLoyaltyPrice,
  type FlashSaleShowcase, type LoyaltyBenefits, type LoyaltyPricing, type ProductDTO, type ProductGroupDTO,
} from '@tamas/shared';
import { badRequest } from '../../lib/errors.js';
import { loyaltyGroupOf, loyaltyGroupOfItem, loyaltyGroups, type LoyaltyGroupMap } from './groups.js';
import { loyaltyBenefitsFor } from './members.js';

export interface LoyaltyPricer {
  benefits: LoyaltyBenefits;
  product: (product: ProductDTO) => ProductDTO;
  group: (group: ProductGroupDTO) => ProductGroupDTO;
  flashSale: (sale: FlashSaleShowcase) => FlashSaleShowcase;
}

const hasDiscount = (benefits: LoyaltyBenefits) => benefits.mobileDiscountPercent > 0 || benefits.accessoryDiscountPercent > 0;

/** Copies of catalogue answers at the member's prices. The shared cache keeps the regular ones. */
export function createLoyaltyPricer(benefits: LoyaltyBenefits, groups: LoyaltyGroupMap): LoyaltyPricer {
  const product = (item: ProductDTO) => withLoyaltyPrice(item, benefits, loyaltyGroupOfItem(item, groups));
  return {
    benefits,
    product,
    group: (group) => {
      const variants = group.variants.map(product);
      if (variants.every((variant, index) => variant === group.variants[index])) return group;
      const prices = variants.map((variant) => variant.price).filter((price) => price > 0);
      return { ...group, variants, minPrice: prices.length ? Math.min(...prices) : group.minPrice };
    },
    flashSale: (sale) => ({
      ...sale,
      // Outside the sale's hours the card announces a price that is not the member's yet; leave it alone.
      items: sale.active ? sale.items.map((item) => {
        const priced = product(item.product);
        return priced === item.product ? item : { ...item, product: priced, salePrice: priced.price };
      }) : sale.items,
    }),
  };
}

/** Null when the viewer sees regular prices. A club failure never takes the shop's pages down. */
export async function loyaltyPricerFor(userId: number | null | undefined): Promise<LoyaltyPricer | null> {
  try {
    const benefits = await loyaltyBenefitsFor(userId, { cached: true });
    return benefits && hasDiscount(benefits) ? createLoyaltyPricer(benefits, await loyaltyGroups()) : null;
  } catch (err) {
    console.error('[loyalty] catalogue prices failed:', err);
    return null;
  }
}

/** Under «the larger one alone», an order at a club price takes no discount code (free-shipping codes are fine). */
export function assertCodeWithClubPrice(benefits: LoyaltyBenefits | null, clubSaving: number, codeAmount: number): void {
  if (benefits?.stacking === 'best' && clubSaving > 0 && codeAmount > 0) {
    throw badRequest(`قیمت این سفارش با تخفیف سطح ${benefits.label} باشگاه مشتریان حساب شده است و کد تخفیف با آن جمع نمی‌شود. کد را پاک کنید.`);
  }
}

/** Per-product club discount for a cart or an order, from already loaded benefits and groups. */
export function loyaltyLinePricing(benefits: LoyaltyBenefits | null, groups: LoyaltyGroupMap): (product: { productId: string; categoryId: number | null }) => LoyaltyPricing | null {
  if (!benefits || !hasDiscount(benefits)) return () => null;
  return (product) => loyaltyPricing(benefits, loyaltyGroupOf(product, groups));
}
