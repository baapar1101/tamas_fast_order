import { useEffect } from 'react';
import type { ProductDTO } from '@tamas/shared';
import { api } from '../lib/api';
import { useAuth } from '../store/auth';
import { productIdsMissingPrice, useCart } from '../store/cart';

/**
 * Mounted once in the app. Guests and accounts awaiting approval may fill a
 * cart, but the catalogue sends them no prices, so those lines hold 0. Once the
 * viewer may see prices, fetch them for just those lines.
 */
export function CartPriceSync() {
  const canViewPrices = useAuth((state) => Boolean(state.user?.isActive));
  const missing = useCart((state) => productIdsMissingPrice(state.lines).join(','));
  useEffect(() => {
    if (!canViewPrices || !missing) return;
    const controller = new AbortController();
    void Promise.all(missing.split(',').map(async (productId) => {
      try {
        const { product } = await api.get<{ product: ProductDTO }>(`/catalog/products/${encodeURIComponent(productId)}`, undefined, controller.signal);
        return [productId, product.price] as const;
      } catch {
        return null; // Removed or unavailable: checkout reports it with the server's own message.
      }
    })).then((entries) => {
      if (controller.signal.aborted) return;
      useCart.getState().fillPrices(Object.fromEntries(entries.filter((entry) => entry !== null)));
    });
    return () => controller.abort();
  }, [canViewPrices, missing]);
  return null;
}
