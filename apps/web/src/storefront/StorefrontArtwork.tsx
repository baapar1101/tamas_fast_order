export type StorefrontArtworkName = 'cash' | 'credit' | 'cheque' | 'express' | 'one-business-day' | 'special-sale';

export function StorefrontArtwork({ name, size }: { name: StorefrontArtworkName; size: number }) {
  return (
    <img
      className="block shrink-0 object-contain"
      src={`/assets/storefront-icons/${name}.webp`}
      alt=""
      width={size}
      height={size}
      decoding="async"
    />
  );
}
