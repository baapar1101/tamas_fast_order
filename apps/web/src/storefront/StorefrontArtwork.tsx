/** Illustrated storefront icons, served from /assets/storefront-icons. */
const RASTER = ['cash', 'credit', 'cheque', 'express', 'one-business-day', 'special-sale'] as const;
/** The Tamas Market UI set: glossy vector icons (navigation, view modes, trust badges). */
const VECTOR = [
  'home', 'categories', 'grid', 'search', 'cart', 'person', 'quick', 'shield', 'support',
  'benefit-warehouse', 'benefit-discount', 'benefit-credit', 'benefit-fast',
  'raised-heart', 'raised-moon', 'raised-eye', 'raised-sort', 'raised-person',
] as const;

export type StorefrontArtworkName = (typeof RASTER)[number] | (typeof VECTOR)[number];

const vector = new Set<string>(VECTOR);

export function StorefrontArtwork({ name, size, className = '' }: { name: StorefrontArtworkName; size: number; className?: string }) {
  return (
    <img
      className={`block shrink-0 object-contain ${className}`.trim()}
      src={`/assets/storefront-icons/${name}.${vector.has(name) ? 'svg' : 'webp'}`}
      alt=""
      width={size}
      height={size}
      decoding="async"
      draggable={false}
    />
  );
}
