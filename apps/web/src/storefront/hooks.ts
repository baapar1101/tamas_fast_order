import { useEffect, useState } from 'react';
import { useQuery, useInfiniteQuery } from '@tanstack/react-query';
import type { BrandDTO, CatalogQuery, CategoryDTO, ColorDTO, ProductGroupDTO } from '@tamas/shared';
import { KERMAN_PRICE_RULE_SETTING_KEY, setKermanPriceRule } from '@tamas/shared';
import { api } from '../lib/api';

export interface BootstrapData {
  categories: CategoryDTO[];
  brands: BrandDTO[];
  colors: ColorDTO[];
  settings: Record<string, string>;
  slides?: StorefrontSlide[];
  festivalOffer?: { slideIds: number[] } | null;
  /** Customer sites; `pay` stays null until Tamas Pay has a domain (PAY_SITE_URL). */
  sites?: { shop: string; pay: string | null };
}

export interface StorefrontSlide {
  id: number;
  title: string | null;
  imageUrl: string;
  mobileImageUrl: string | null;
  linkUrl: string | null;
}

declare global {
  interface Window {
    /** The bootstrap request index.html starts before the app loads; used once. */
    __tamasBootstrap?: Promise<(BootstrapData & { ok?: boolean }) | null>;
  }
}

/** Kerman prices follow the admin's rule; apply it before anything prices a product. */
function withKermanRule(data: BootstrapData): BootstrapData {
  setKermanPriceRule(data.settings?.[KERMAN_PRICE_RULE_SETTING_KEY]);
  return data;
}

async function fetchBootstrap(): Promise<BootstrapData> {
  const early = window.__tamasBootstrap;
  if (early) {
    window.__tamasBootstrap = undefined;
    const data = await early;
    if (data?.ok && Array.isArray(data.categories)) return withKermanRule(data);
  }
  return withKermanRule(await api.get<BootstrapData>('/catalog/bootstrap'));
}

export function useBootstrap() {
  return useQuery({
    queryKey: ['bootstrap'],
    queryFn: fetchBootstrap,
    staleTime: 5 * 60_000,
  });
}

export interface CatalogFilters {
  q: string;
  category: string | null;
  brands: string[];
  promotion: boolean;
  basketOnly: boolean;
  discounted: boolean;
  yaldaPoints: boolean;
  warehouse?: CatalogQuery['warehouse'];
  payment?: CatalogQuery['payment'];
  festival?: CatalogQuery['festival'];
  sort: CatalogQuery['sort'];
}

interface ProductsResponse {
  groups: ProductGroupDTO[];
  total: number;
  page: number;
  perPage: number;
}

/**
 * Drops any variant without a price or stock that slipped through (e.g. cached
 * rows). `priced`, not `price`: guests get the catalogue with prices withheld.
 */
function sanitizeProducts(response: ProductsResponse): ProductsResponse {
  const groups = response.groups
    .map((group) => {
      const variants = group.variants.filter(
        (variant) =>
          variant.priced &&
          (variant.stock > 0 || variant.kermanStock > 0 || variant.tehranStock > 0),
      );
      if (variants.length === 0) return null;

      const prices = variants.map((variant) => variant.price).filter((price) => price > 0);
      return {
        ...group,
        variants,
        minPrice: prices.length > 0 ? Math.min(...prices) : 0,
        promotion: variants.some((variant) => variant.promotion),
      };
    })
    .filter((group): group is ProductGroupDTO => group !== null);

  return { ...response, groups };
}

export const PRODUCTS_PER_PAGE = 24;

/** Storefront catalog as an endless list: each page is fetched when the shopper nears the end. */
export function useProducts(filters: CatalogFilters) {
  return useInfiniteQuery({
    queryKey: ['products', filters],
    initialPageParam: 1,
    getNextPageParam: (last: ProductsResponse) =>
      last.page * last.perPage < last.total ? last.page + 1 : undefined,
    queryFn: async ({ signal, pageParam }) => {
      try {
        const response = await api.get<ProductsResponse>(
          '/catalog/products',
          {
            q: filters.q || undefined,
            category: filters.category ?? undefined,
            brands: filters.brands,
            promotion: filters.promotion || undefined,
            basketOnly: filters.basketOnly || undefined,
            discounted: filters.discounted || undefined,
            campaignPoints: filters.yaldaPoints || undefined,
            campaignPointOrder: filters.yaldaPoints ? 'desc' : undefined,
            warehouse: filters.warehouse,
            payment: filters.payment,
            festival: filters.festival,
            inStock: true,
            sort: filters.sort,
            page: pageParam,
            perPage: PRODUCTS_PER_PAGE,
          },
          signal,
        );
        return sanitizeProducts(response);
      } catch (err) {
        // Inventory must always come from the same API/database used by the
        // admin panel. The legacy snapshot is intentionally not used here:
        // silently serving it after an API failure shows stale warehouse
        // counts and makes the storefront disagree with admin.
        if ((err as Error).name !== 'AbortError') {
          console.error('API products failed; refusing to display stale inventory:', err);
        }
        throw err;
      }
    },
    placeholderData: (previous) => previous,
  });
}

/** Keeps the search box responsive while the query only fires once typing stops. */
export function useDebounced<T>(value: T, delay = 320): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), delay);
    return () => clearTimeout(timer);
  }, [value, delay]);
  return debounced;
}
