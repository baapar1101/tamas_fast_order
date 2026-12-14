import { memo, useState } from 'react';
import { Icon } from '../components/Icon';

interface Props {
  images: string[];
  title: string;
  mode: 'grid' | 'list';
  onPreview: (url: string) => void;
}

/** A product without a photo (or whose photos fail to load) shows an empty frame, not the shop logo. */
export const ProductImageGallery = memo(function ProductImageGallery({ images: allImages, title, mode, onPreview }: Props) {
  const [activeIndex, setActiveIndex] = useState(0);
  const [broken, setBroken] = useState<ReadonlySet<string>>(() => new Set());
  const images = allImages.filter((image) => !broken.has(image));
  const markBroken = (image: string) => setBroken((current) => new Set(current).add(image));
  const thumbClass = mode === 'grid' ? 'card-thumb' : 'product-thumb';
  const active = images[activeIndex] ?? images[0];
  return (
    <div className={`catalog-image-gallery catalog-image-gallery--${mode}`}>
      {active ? (
        <button type="button" className="catalog-image-gallery__hero" onClick={() => onPreview(active)} aria-label={`نمایش بزرگ تصویر ${title}`}>
          <img className={thumbClass} src={active} alt={title} loading="lazy" decoding="async" onError={() => markBroken(active)} />
        </button>
      ) : (
        <div className="catalog-image-gallery__hero">
          <div className={`${thumbClass} catalog-image-empty`} role="img" aria-label="بدون تصویر">
            <Icon name="box" />
            <span>بدون تصویر</span>
          </div>
        </div>
      )}
      {images.length > 1 ? (
        <div className="catalog-image-gallery__thumbs" aria-label={`تمام تصاویر ${title}`}>
          {images.map((image, index) => (
            <button key={image} type="button" className={`catalog-image-gallery__thumb${index === activeIndex ? ' is-active' : ''}`} onClick={() => setActiveIndex(index)} aria-label={`تصویر ${index + 1} از ${images.length}`}>
              <img src={image} alt="" loading="lazy" decoding="async" onError={() => markBroken(image)} />
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
});
