/** Illustrated storefront icons, served from /assets/storefront-icons. */
const RASTER = [
  'cash', 'credit', 'cheque', 'express', 'one-business-day', 'special-sale',
  // 3D set: footer benefits and contact, product page sections.
  '3d-bolt', '3d-chart', '3d-clock', '3d-grid', '3d-mail', '3d-money', '3d-phone', '3d-pin', '3d-specs', '3d-support', '3d-up',
] as const;
/** The Tamas Market UI set: glossy vector icons (navigation, view modes, trust badges). */
const VECTOR = [
  'home', 'categories', 'grid', 'search', 'cart', 'person', 'quick', 'shield', 'support',
  'benefit-warehouse', 'benefit-discount', 'benefit-credit', 'benefit-fast',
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
