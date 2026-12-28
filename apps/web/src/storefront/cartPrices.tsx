import { useEffect } from 'react';
import { WAREHOUSES, warehouseUnitPrice, type ProductDTO } from '@tamas/shared';
import { api } from '../lib/api';
import { useAuth } from '../store/auth';
import { productIdsMissingPrice, useCart } from '../store/cart';
import { clubPriceKey, useMyClub } from './club/club';

/**
 * Mounted once in the app. Guests and accounts awaiting approval may fill a
 * cart, but the catalogue sends them no prices. Once approved, fetch prices
 * for those and for any cart lines saved before warehouse pricing. A change of
 * customer-club level (or of account) prices the whole cart again.
 */
export function CartPriceSync() {
  const canViewPrices = useAuth((state) => Boolean(state.user?.isActive));
  const userId = useAuth((state) => state.user?.id ?? null);
  const club = useMyClub().data;
  const priceKey = clubPriceKey(userId, club);
  const missing = useCart((state) => productIdsMissingPrice(state.lines).join(','));
  useEffect(() => {
    if (canViewPrices && club) useCart.getState().setPriceKey(priceKey);
  }, [canViewPrices, club, priceKey]);
  useEffect(() => {
    if (!canViewPrices || !missing) return;
    const controller = new AbortController();
    void Promise.all(missing.split(',').map(async (productId) => {
      try {
        const { product } = await api.get<{ product: ProductDTO }>(`/catalog/products/${encodeURIComponent(productId)}`, undefined, controller.signal);
        return WAREHOUSES.map((warehouse) => [
          `${productId}::${warehouse}`, warehouseUnitPrice(product.price, product, warehouse),
        ] as const);
      } catch {
        return []; // Removed or unavailable: checkout reports it with the server's own message.
      }
    })).then((entries) => {
      if (controller.signal.aborted) return;
      useCart.getState().fillPrices(Object.fromEntries(entries.flat()));
    });
    return () => controller.abort();
  }, [canViewPrices, missing]);
  return null;
}
