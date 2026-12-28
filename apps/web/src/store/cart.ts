import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { warehouseUnitPrice, type ProductDTO, type Warehouse } from '@tamas/shared';
import { trackFunnel } from '../lib/funnel';

const CART_PRICE_VERSION = 2;

export interface CartLine {
  /** productId + warehouse: the same item from two warehouses is two lines. */
  key: string;
  productId: string;
  title: string;
  color: string | null;
  colorCode: string | null;
  imageUrl: string | null;
  price: number;
  priceVersion?: number;
  qty: number;
  warehouse: Warehouse;
  maxStock: number;
  /** When the item was first added (ms); kept for the sales funnel. */
  addedAt?: number;
  categoryName?: string | null;
}

interface CartState {
  lines: CartLine[];
  /** Whose prices the lines carry: see `clubPriceKey`. */
  priceKey?: string;
  /** Order note typed in the cart; carried into checkout and sent with the order. */
  note: string;
  setNote: (note: string) => void;
  add: (product: ProductDTO, warehouse: Warehouse, qty?: number) => { ok: boolean; message?: string };
  setQty: (key: string, qty: number) => void;
  remove: (key: string) => void;
  /** Refreshes legacy and hidden prices by cart line (product and warehouse). */
  fillPrices: (prices: Record<string, number>) => void;
  /** Another account or club level is shopping now: price every line again. */
  setPriceKey: (key: string) => void;
  clear: () => void;
}

export function stockFor(product: ProductDTO, warehouse: Warehouse): number {
  const split = product.kermanStock + product.tehranStock;
  if (split > 0) {
    if (warehouse === 'kerman') return product.kermanStock;
    if (warehouse === 'tehran') return product.tehranStock;
    return split;
  }
  return product.stock;
}

export function totalStock(product: Pick<ProductDTO, 'stock' | 'kermanStock' | 'tehranStock'>): number {
  const split = product.kermanStock + product.tehranStock;
  return split > 0 ? split : product.stock;
}

/** Match the storefront's purchase availability before exposing a product price. */
export function isProductUnavailable(product: Pick<ProductDTO, 'status' | 'stock' | 'kermanStock' | 'tehranStock'>): boolean {
  return product.status !== 'active' || totalStock(product) <= 0;
}

export const useCart = create<CartState>()(
  persist(
    (set, get) => ({
      lines: [],
      note: '',

      setNote(note) {
        set({ note: note.slice(0, 1000) });
      },

      add(product, warehouse, qty = 1) {
        const max = stockFor(product, warehouse);
        if (max < 1) return { ok: false, message: 'موجودی این انبار به اتمام رسیده است.' };

        const key = `${product.productId}::${warehouse}`;
        const price = warehouseUnitPrice(product.price, product, warehouse);
        const lines = [...get().lines];
        const index = lines.findIndex((l) => l.key === key);

        if (index >= 0) {
          const line = lines[index]!;
          if (line.qty + qty > max) {
            return { ok: false, message: `حداکثر موجودی این انبار ${max} عدد است.` };
          }
          lines[index] = { ...line, qty: line.qty + qty, price, priceVersion: price > 0 ? CART_PRICE_VERSION : undefined, maxStock: max };
        } else {
          lines.push({
            key,
            productId: product.productId,
            title: product.title,
            color: product.color,
            colorCode: product.colorCode,
            imageUrl: product.imageUrl,
            // Price is snapshotted for display only; the server re-reads it at
            // checkout, so a stale cart can never set the price.
            price,
            priceVersion: price > 0 ? CART_PRICE_VERSION : undefined,
            qty: Math.min(qty, max),
            warehouse,
            maxStock: max,
            addedAt: Date.now(),
            categoryName: product.categoryName ?? null,
          });
        }
        set({ lines });
        trackFunnel('add_to_cart', { productId: product.productId });
        return { ok: true };
      },

      setQty(key, qty) {
        set({
          lines: get()
            .lines.map((l) => (l.key === key ? { ...l, qty: Math.max(0, Math.min(qty, l.maxStock)) } : l))
            .filter((l) => l.qty > 0),
        });
      },

      remove(key) {
        set({ lines: get().lines.filter((l) => l.key !== key) });
      },

      fillPrices(prices) {
        const { lines, changed } = fillMissingPrices(get().lines, prices);
        if (changed) set({ lines });
      },

      setPriceKey(key) {
        const { priceKey = 'regular', lines } = get();
        if (priceKey === key) return;
        // The old price stays on screen until the new one arrives.
        set({ priceKey: key, lines: lines.map((line) => ({ ...line, priceVersion: undefined })) });
      },

      clear() {
        set({ lines: [], note: '' });
      },
    }),
    { name: 'tamas_cart_v2' },
  ),
);

/**
 * Older carts and carts added before approval need a warehouse price. These
 * prices are display-only, since checkout re-reads them on the server.
 */
export function fillMissingPrices(lines: CartLine[], prices: Record<string, number>): { lines: CartLine[]; changed: boolean } {
  let changed = false;
  const next = lines.map((line) => {
    const price = prices[line.key];
    if (line.priceVersion === CART_PRICE_VERSION || !price || price <= 0) return line;
    changed = true;
    return { ...line, price, priceVersion: CART_PRICE_VERSION };
  });
  return { lines: changed ? next : lines, changed };
}

/** Distinct product ids of lines still waiting for a price. */
export function productIdsMissingPrice(lines: CartLine[]): string[] {
  return [...new Set(lines.filter((line) => line.priceVersion !== CART_PRICE_VERSION).map((line) => line.productId))].sort();
}

export const cartTotal = (lines: CartLine[]): number => lines.reduce((sum, l) => sum + l.price * l.qty, 0);
export const cartCount = (lines: CartLine[]): number => lines.reduce((sum, l) => sum + l.qty, 0);
