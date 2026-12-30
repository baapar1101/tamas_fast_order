import { memo, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import type { ProductDTO, ProductGroupDTO, Warehouse } from '@tamas/shared';
import { WAREHOUSE_LABELS, formatMoney, formatNumber, hasRealDiscount, hasWarehousePriceDifference, warehouseUnitPrice } from '@tamas/shared';
import { Price, ProductPrice } from '../components/Price';
import { Icon } from '../components/Icon';
import { isProductUnavailable, stockFor } from '../store/cart';
import { resolveProductSwatch, swatchStyle } from './productColor';
import { isPhoneProduct, phoneDefaultVariantIndex, phoneDisplayVariants, phoneVariantImages } from './productVariants';
import { AnimatedDropdown } from '../admin/components/AnimatedDropdown';
import { resolveImageUrl } from '../lib/images';
import { ProductImageGallery } from './ProductImageGallery';
import { faText } from '../lib/text';
import { useFavorites } from '../store/favorites';
import { StorefrontArtwork } from './StorefrontArtwork';
import { hasMobileWarehouseStock, MobileWarehousePaymentBadge, SupplierDispatchBadge } from './SupplierDispatchBadge';

import type { CartLine } from '../store/cart';
import { PointsBadge } from './pointsCampaign';
import { ClubBadge } from './club/ClubPrice';

interface Props {
  group: ProductGroupDTO;
  colorMap: Map<string, string>;
  canViewPrices: boolean;
  viewMode?: 'grid' | 'list';
  cartLines: CartLine[];
  onAdd: (product: ProductDTO, warehouse: Warehouse) => void;
  onUpdateQty: (key: string, qty: number) => void;
  onPreview: (url: string) => void;
}

/** The sheet keeps sell types as a free-text list: "نقدی, اعتباری". */
function sellTypes(raw: string | null): Array<{ label: string; icon: 'cash' | 'credit' | 'cheque' | 'tag' }> {
  if (!raw) return [];
  return raw
    .split(/[,،;|]+/)
    .map((s) => s.trim())
    .filter(Boolean)
    .slice(0, 4)
    .map((label) => {
      if (label.includes('نقد')) return { label, icon: 'cash' as const };
      if (label.includes('اعتبار')) return { label, icon: 'credit' as const };
      if (label.includes('چک')) return { label, icon: 'cheque' as const };
      return { label, icon: 'tag' as const };
    });
}

const WAREHOUSE_ORDER: Warehouse[] = ['kerman', 'tehran'];

function getWarehouseButtons(product: ProductDTO): Warehouse[] {
  if (!product.priced || product.status !== 'active') return [];
  const hasSplit = product.kermanStock + product.tehranStock > 0;
  if (hasSplit) {
    return WAREHOUSE_ORDER.filter((warehouse) => stockFor(product, warehouse) > 0);
  }

  return stockFor(product, 'site') > 0 ? ['site'] : [];
}

function productTitleClass(title: string): string {
  const len = Array.from(String(title || '').trim()).length;
  if (len > 105) return 'title-very-long';
  if (len > 65) return 'title-long';
  return '';
}

/** «فروش ویژه · ۳۰٪ تخفیف» for the timed-sale badge; the percentage only when the viewer may see prices. */
function flashSaleLabel(percent: number): string {
  return percent > 0 ? `فروش ویژه · ${percent.toLocaleString('fa-IR')}٪ تخفیف` : 'فروش ویژه';
}

export const ProductCard = memo(function ProductCard({ group, colorMap, canViewPrices, viewMode = 'grid', cartLines, onAdd, onUpdateQty, onPreview }: Props) {
  const [selectedIndex, setSelectedIndex] = useState<number | null>(null);
  const isFav = useFavorites((state) => state.items.some((item) => group.variants.some((variant) => variant.productId === item.productId)));
  const toggleFavorite = useFavorites((state) => state.toggle);
  const removeFavorite = useFavorites((state) => state.remove);

  const isPhone = Boolean(group.variants[0] && isPhoneProduct(group.variants[0]));
  const displayVariants = useMemo(() => isPhone ? phoneDisplayVariants(group.variants) : group.variants, [group.variants, isPhone]);
  const defaultIndex = isPhone ? phoneDefaultVariantIndex(displayVariants) : 0;
  const activeIndex = selectedIndex !== null && selectedIndex < displayVariants.length ? selectedIndex : defaultIndex;
  const selectedVariant = displayVariants[activeIndex] || group.variants[0];
  const allImages = useMemo(() => {
    const raw = isPhone
      ? selectedVariant ? phoneVariantImages(selectedVariant) : []
      : group.variants.flatMap((variant) => [variant.imageUrl, ...variant.gallery]);
    if (!isPhone && group.imageUrl) raw.unshift(group.imageUrl);
    return [...new Set(raw.filter((item): item is string => Boolean(item?.trim())).map((item) => resolveImageUrl(item)))];
  }, [group.imageUrl, group.variants, isPhone, selectedVariant]);
  if (!selectedVariant) return null;

  const brand = selectedVariant.brandFaName || selectedVariant.brandName || 'متفرقه';
  const title = faText(group.title);
  const onToggleFavorite = () => {
    if (isFav) {
      group.variants.forEach((variant) => removeFavorite(variant.productId));
      return;
    }
    toggleFavorite({ productId: selectedVariant.productId, title, imageUrl: allImages[0] ?? null });
  };
  const titleClass = productTitleClass(group.title);
  const whButtons = getWarehouseButtons(selectedVariant);
  const selectedUnavailable = isProductUnavailable(selectedVariant);

  if (viewMode === 'list') {
    return (
      <article className="product-accordion">
        <div className="list-product-content">
          <div className="product-head">
            <div className={`product-title ${titleClass}`}>
              <Link className="product-title-link" to={`/p/${selectedVariant.productId}`}>{title}</Link>
            </div>
            {selectedVariant.rating != null && (
              <span className="card-rating"><span aria-hidden="true">★</span> {(selectedVariant.rating / 100).toLocaleString('fa-IR', { maximumFractionDigits: 2 })}</span>
            )}
            <Link to={`/p/${selectedVariant.productId}`} className="btn product-list-detail"><Icon name="eye" /> مشاهده جزئیات</Link>
          </div>

          <div className="list-variants">
            {displayVariants.map((v) => {
              const whButtonsV = getWarehouseButtons(v);
              const unavailable = isProductUnavailable(v);
              const types = hasMobileWarehouseStock(v) || v.creditTerms ? [] : sellTypes(v.sellType);
              return (
                <div key={v.productId} className="variant">
                  <div className="variant-info">
                    <div className="color-title">
                      <span className="color-dot" style={swatchStyle(resolveProductSwatch(v, colorMap))} aria-hidden />
                      <span>{v.color || v.colorEn || 'تک‌رنگ'}</span>
                    </div>
                    <div className="sell-types">
                      {v.flashSale && <span className="sell-badge flash-sale-badge">{flashSaleLabel(v.discount)}</span>}
                      <ClubBadge club={v.club} />
                      <PointsBadge points={v.campaignPoints} />
                      <SupplierDispatchBadge product={v} />
                      {types.map((t) => (
                        <span key={t.label} className="sell-badge">
                          {t.icon === 'tag' ? <Icon name="tag" /> : <StorefrontArtwork name={t.icon} size={22} />} {t.label}
                        </span>
                      ))}
                    </div>
                    {v.warranty && <div className="warranty-text"><Icon name="shield" /> {v.warranty}</div>}
                  </div>

                  {!unavailable && <div className={`variant-price${canViewPrices ? '' : ' price-obscured'}`} aria-label={canViewPrices ? undefined : 'قیمت پس از تأیید حساب نمایش داده می‌شود'}>
                    {hasRealDiscount(v.price, v.oldPrice) && (
                      <span className="card-old-price"><Price amount={v.oldPrice!} /></span>
                    )}
                    <div className="card-price">{canViewPrices && v.priced && hasWarehousePriceDifference(v) && 'از '}<ProductPrice product={v} /></div>
                  </div>}

                  {whButtonsV.length > 0 && (
                    <div className="warehouse-section">
                      {whButtonsV.map((wh) => {
                        const n = stockFor(v, wh);
                        const cartKey = `${v.productId}::${wh}`;
                        const cartLine = cartLines.find((l) => l.key === cartKey);
                        const qty = cartLine ? cartLine.qty : 0;
                        return (
                          <div key={wh} className={`warehouse-row${n === 1 ? ' urgent-stock' : ''}`}>
                            <div className="wh-details">
                              <span className={`wh-badge ${wh}`}>{WAREHOUSE_LABELS[wh]}</span>
                              {canViewPrices && hasWarehousePriceDifference(v) && <Price amount={warehouseUnitPrice(v.price, v, wh)} />}
                              <MobileWarehousePaymentBadge product={v} warehouse={wh} />
                            </div>
                            {qty > 0 ? (
                              <div style={{ display: 'flex', alignItems: 'center', flexShrink: 0, gap: 2, background: 'var(--tamas-surface)', border: 'var(--tamas-border-w, 1px) solid var(--tamas-border)', borderRadius: 'var(--tamas-radius-pill, 980px)', padding: "2px var(--ds-space-1)" }}>
                                <button type="button" className="add-wh-btn" style={{ background: 'transparent', border: 'none', color: 'var(--tamas-fg)', width: 24, height: 24, fontSize: "var(--ds-text-lg)" }} onClick={() => onUpdateQty(cartKey, qty - 1)} aria-label="کاهش تعداد">−</button>
                                <span style={{ fontSize: "var(--ds-text-caption)", fontWeight: 700, minWidth: 16, textAlign: 'center', color: 'var(--tamas-fg)' }}>{formatNumber(qty)}</span>
                                <button type="button" className="add-wh-btn" style={{ width: 24, height: 24, fontSize: "var(--ds-text-lg)" }} onClick={() => onAdd(v, wh)} aria-label="افزایش تعداد">+</button>
                              </div>
                            ) : (
                              <button
                                type="button"
                                className="add-wh-btn"
                                onClick={() => onAdd(v, wh)}
                                title={`افزودن از ${WAREHOUSE_LABELS[wh]}`}
                              >
                                +
                              </button>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                  {whButtonsV.length === 0 && <span className="catalog-unavailable">{unavailable ? 'ناموجود' : 'قیمت‌گذاری نشده'}</span>}
                </div>
              );
            })}
          </div>
        </div>

        <ProductImageGallery key={`${group.key}:${selectedVariant.productId}:list`} images={allImages} title={group.title} mode="list" onPreview={onPreview} />
      </article>
    );
  }

  return (
    <article className="product-card">
      <button
        type="button"
        className={`card-fav-btn${isFav ? ' active' : ''}`}
        onClick={onToggleFavorite}
        aria-label={isFav ? 'حذف از علاقه‌مندی‌ها' : 'افزودن به علاقه‌مندی‌ها'}
        aria-pressed={isFav}
      >
        <Icon name={isFav ? 'heart-fill' : 'heart'} />
      </button>

      <ProductImageGallery key={`${group.key}:${selectedVariant.productId}:grid`} images={allImages} title={group.title} mode="grid" onPreview={onPreview} />

      <div className="product-card-content">
        <div className={`card-title ${titleClass}`}>
          <Link className="card-title-link" to={`/p/${selectedVariant.productId}`}>{title}</Link>
        </div>

        <div className="card-meta-row">
          <div className="card-meta">
            {selectedVariant.rating != null && (
              <span className="card-rating"><span aria-hidden="true">★</span> {(selectedVariant.rating / 100).toLocaleString('fa-IR', { maximumFractionDigits: 2 })}</span>
            )}
            <span>
              برند: <span className="ltr-inline">{brand}</span>
            </span>

            {displayVariants.length > 1 ? (
              <>
                <div className="color-swatches" aria-label="رنگ‌های موجود">
                  {displayVariants.map((v, i) => (
                    <button
                      key={v.productId}
                      type="button"
                      className={`color-swatch-dot${i === activeIndex ? ' active' : ''}`}
                      style={swatchStyle(resolveProductSwatch(v, colorMap))}
                      onClick={() => setSelectedIndex(i)}
                      title={`${v.color || v.colorEn || 'رنگ'}${canViewPrices && !isProductUnavailable(v) && v.price ? ` — ${formatMoney(v.price)}` : ''}`}
                      aria-label={`انتخاب رنگ ${v.color || v.colorEn}`}
                    />
                  ))}
                </div>
                <span className="color-picker">
                  <span className="color-dot" style={swatchStyle(resolveProductSwatch(selectedVariant, colorMap))} aria-hidden />
                  {displayVariants.length > 5 ? <AnimatedDropdown
                    variant="storefront"
                    className="color-select-searchable"
                    buttonClassName="color-select-searchable__button"
                    value={String(activeIndex)}
                    onChange={(next) => setSelectedIndex(Number(next))}
                    ariaLabel="انتخاب رنگ"
                    options={displayVariants.map((v, i) => ({
                      value: String(i),
                      label: `${v.color || 'اصلی'}${canViewPrices && !isProductUnavailable(v) && v.price ? ` — ${formatMoney(v.price)}` : ''}`,
                    }))}
                  /> : <select
                    className="color-select"
                    value={activeIndex}
                    onChange={(e) => setSelectedIndex(Number(e.target.value))}
                    aria-label="انتخاب رنگ"
                  >
                    {displayVariants.map((v, i) => (
                      <option key={v.productId} value={i}>
                        {v.color || 'اصلی'}{canViewPrices && !isProductUnavailable(v) && v.price ? ` — ${formatMoney(v.price)}` : ''}
                      </option>
                    ))}
                  </select>}
                  <span className="color-count">{formatNumber(displayVariants.length)} رنگ</span>
                </span>
              </>
            ) : selectedVariant.color ? (
              <span>
                رنگ: {selectedVariant.color}
              </span>
            ) : null}

            </div>

          <div className="sell-types">
            {selectedVariant.flashSale && <span className="sell-badge flash-sale-badge">{flashSaleLabel(selectedVariant.discount)}</span>}
            <ClubBadge club={selectedVariant.club} />
            <PointsBadge points={selectedVariant.campaignPoints} />
            <SupplierDispatchBadge product={selectedVariant} />
            {!hasMobileWarehouseStock(selectedVariant) && !selectedVariant.creditTerms && sellTypes(selectedVariant.sellType).map((t) => (
              <span key={t.label} className="sell-badge">
                {t.icon === 'tag' ? <Icon name="tag" /> : <StorefrontArtwork name={t.icon} size={22} />} {t.label}
              </span>
            ))}
          </div>
        </div>
      </div>

      <div className="card-price-box">
        {!selectedUnavailable && <div className={canViewPrices ? undefined : 'price-obscured'} style={{ marginBottom: "var(--ds-space-2)" }} aria-label={canViewPrices ? undefined : 'قیمت پس از تأیید حساب نمایش داده می‌شود'}>
          {hasRealDiscount(selectedVariant.price, selectedVariant.oldPrice) && (
            <span className="card-old-price"><Price amount={selectedVariant.oldPrice!} /></span>
          )}
          <div className="card-price">{canViewPrices && selectedVariant.priced && hasWarehousePriceDifference(selectedVariant) && 'از '}<ProductPrice product={selectedVariant} /></div>
        </div>}

        {whButtons.length > 0 && (
          <div className="warehouse-section" style={{ marginBottom: "var(--ds-space-2)" }}>
            {whButtons.map((wh) => {
              const n = stockFor(selectedVariant, wh);
              const cartKey = `${selectedVariant.productId}::${wh}`;
              const cartLine = cartLines.find((l) => l.key === cartKey);
              const qty = cartLine ? cartLine.qty : 0;
              return (
                <div key={wh} className={`warehouse-row${n === 1 ? ' urgent-stock' : ''}`}>
                  <div className="wh-details">
                    <span className={`wh-badge ${wh}`}>{WAREHOUSE_LABELS[wh]}</span>
                    {canViewPrices && hasWarehousePriceDifference(selectedVariant) && <Price amount={warehouseUnitPrice(selectedVariant.price, selectedVariant, wh)} />}
                    <MobileWarehousePaymentBadge product={selectedVariant} warehouse={wh} />
                    {n === 1 && (
                      <span className="wh-count">
                        <b className="stock-warn">تنها ۱ عدد باقیست!</b>
                      </span>
                    )}
                  </div>
                  {qty > 0 ? (
                    <div style={{ display: 'flex', alignItems: 'center', flexShrink: 0, gap: 2, background: 'var(--tamas-surface)', border: 'var(--tamas-border-w, 1px) solid var(--tamas-border)', borderRadius: 'var(--tamas-radius-pill, 980px)', padding: "2px var(--ds-space-1)" }}>
                      <button type="button" className="add-wh-btn" style={{ background: 'transparent', border: 'none', color: 'var(--tamas-fg)', width: 26, height: 26, fontSize: "var(--ds-text-lead)" }} onClick={() => onUpdateQty(cartKey, qty - 1)} title="کاهش" aria-label="کاهش تعداد">−</button>
                      <span style={{ fontSize: "var(--ds-text-sm)", fontWeight: 700, minWidth: 20, textAlign: 'center', color: 'var(--tamas-fg)' }}>{formatNumber(qty)}</span>
                      <button type="button" className="add-wh-btn" style={{ width: 26, height: 26, fontSize: "var(--ds-text-lg)" }} onClick={() => onAdd(selectedVariant, wh)} title="افزایش" aria-label="افزایش تعداد">+</button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      className="add-wh-btn"
                      onClick={() => onAdd(selectedVariant, wh)}
                      title={`افزودن از ${WAREHOUSE_LABELS[wh]}`}
                    >
                      +
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        )}
        {whButtons.length === 0 && <div className="catalog-unavailable">{selectedUnavailable ? 'ناموجود' : 'قیمت‌گذاری نشده'}</div>}

        <Link
          to={`/p/${selectedVariant.productId}`}
          className="btn"
          style={{ width: '100%', fontSize: '11.5px', padding: '5px', textDecoration: 'none', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 6 }}
        >
          <Icon name="eye" /> مشاهده جزئیات
        </Link>
      </div>
    </article>
  );
});

