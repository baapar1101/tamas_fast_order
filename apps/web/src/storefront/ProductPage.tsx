import { StorefrontArtwork, type StorefrontArtworkName } from './StorefrontArtwork';
import { hasMobileWarehouseStock, hasTehranPhoneStock, MobileWarehousePaymentBadge, SupplierDispatchBadge } from './SupplierDispatchBadge';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import type { BundleContentDTO, ProductDTO, ProductGroupDTO, Warehouse } from '@tamas/shared';
import { BLACK_FRIDAY_RIBBON, WAREHOUSE_LABELS, formatNumber, hasRealDiscount, hasWarehousePriceDifference, warehouseUnitPrice } from '@tamas/shared';
import { api, ApiRequestError } from '../lib/api';
import { useToast } from '../components/Toast';
import { useAuth } from '../store/auth';
import { trackFunnel } from '../lib/funnel';
import { cartCount, isProductUnavailable, stockFor, useCart } from '../store/cart';
import { AuthDialog } from './AuthDialog';
import { CrmChat } from '../components/CrmChat';
import { Price, ProductPrice } from '../components/Price';
import { ClubPriceNote } from './club/ClubPrice';
import { Icon } from '../components/Icon';
import { ThemeToggle } from '../components/ThemeToggle';
import { ProductCard } from './ProductCard';
import { ProductImagePreview } from './ProductImagePreview';
import { createColorMap, resolveProductSwatch, swatchStyle } from './productColor';
import { breadcrumbJsonLd, productBreadcrumbs, productDescription, productImage, productJsonLd, SHOP_NAME, useSeo } from '../lib/seo';
import { isPhoneMediaOnlyProduct, isPhoneProduct, phoneDefaultVariantIndex, phoneDisplayVariants, phoneVariantImages } from './productVariants';
import { StoreFooter } from './StoreFooter';
import { IncompleteProfilePopup } from './IncompleteProfilePopup';
import { useBootstrap } from './hooks';
import './storefront.css';
import './product-page.css';

interface ProductDetailResponse {
  product: ProductDTO;
  variants: ProductDTO[];
  bundleContents: BundleContentDTO[];
}

const WAREHOUSE_ORDER: Warehouse[] = ['kerman', 'tehran'];

function normalizeBundleSearch(value: string): string {
  return value.toLocaleLowerCase().replace(/[يى]/g, 'ی').replace(/ك/g, 'ک').replace(/\s+/g, ' ').trim();
}

function imageSrc(raw: string | null | undefined): string | null {
  if (!raw) return null;
  return raw.startsWith('http') || raw.startsWith('/') ? raw : `/uploads/${raw}`;
}

/** Imported attributes carry bookkeeping fields (source URLs, empty values) that mean nothing to buyers. */
const HIDDEN_ATTRIBUTE = /(^|[\s_-])(source|link|url)([\s_-]|$)/i;
const ATTRIBUTE_LABELS: Record<string, string> = { part_nu: 'پارت‌نامبر', part_number: 'پارت‌نامبر' };

function visibleAttributes(list: ProductDTO['attributes'] | undefined): Array<{ label: string; value: string }> {
  return (list ?? [])
    .filter((attr) => attr.value?.trim() && !HIDDEN_ATTRIBUTE.test(attr.key))
    .map((attr) => ({ label: ATTRIBUTE_LABELS[attr.key.trim().toLowerCase()] ?? attr.key.trim(), value: attr.value.trim() }));
}

function getWarehouseButtons(product: ProductDTO): Warehouse[] {
  const hasSplit = product.kermanStock + product.tehranStock > 0;
  if (hasSplit) return WAREHOUSE_ORDER.filter((w) => stockFor(product, w) > 0);
  return stockFor(product, 'site') > 0 ? ['site'] : [];
}

function ShareIcon() {
  return (
    <svg className="pp-share-svg" viewBox="0 0 24 24" aria-hidden="true">
      <circle cx="5.5" cy="12" r="2.2" />
      <circle cx="12" cy="5.5" r="2.2" />
      <circle cx="12" cy="18.5" r="2.2" />
      <path d="M7 10.6l3.6-3.5M7 13.4l3.6 3.5M14.4 6.8H17a2 2 0 0 1 2 2v6.4a2 2 0 0 1-2 2h-2.6" />
    </svg>
  );
}

export function ProductPage({ adminPreview = false }: { adminPreview?: boolean }) {
  const { productId } = useParams<{ productId: string }>();
  const toast = useToast();
  const { user, complete } = useAuth();
  const addToCart = useCart((s) => s.add);
  const lines = useCart((s) => s.lines);
  const setQty = useCart((s) => s.setQty);

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [previewIndex, setPreviewIndex] = useState<number | null>(null);
  const [relatedPreview, setRelatedPreview] = useState<string | null>(null);
  const [authOpen, setAuthOpen] = useState(false);
  const [activeImage, setActiveImage] = useState(0);
  const [activeSection, setActiveSection] = useState<string | null>(null);
  const [bundleSearch, setBundleSearch] = useState('');
  const [authStep, setAuthStep] = useState<'phone' | 'profile'>('phone');
  const [shareOpen, setShareOpen] = useState(false);
  const shareRef = useRef<HTMLDivElement>(null);
  const previewDialogRef = useRef<HTMLDivElement>(null);
  const previewCloseRef = useRef<HTMLButtonElement>(null);
  const touchStartRef = useRef<{ x: number; y: number } | null>(null);

  const query = useQuery({
    queryKey: ['product', productId, adminPreview],
    queryFn: async ({ signal }) =>
      api.get<ProductDetailResponse>(
        adminPreview
          ? `/admin/products/preview/${encodeURIComponent(productId ?? '')}`
          : `/catalog/products/${encodeURIComponent(productId ?? '')}`,
        undefined,
        signal,
      ),
    enabled: Boolean(productId),
    retry: false,
  });

  const variants = query.data?.variants ?? [];
  const main = query.data?.product ?? null;
  const isPhone = Boolean(main && isPhoneProduct(main));
  const displayVariants = useMemo(() => isPhone ? phoneDisplayVariants(variants) : variants, [isPhone, variants]);
  const requested = variants.find((v) => v.productId === (selectedId ?? main?.productId)) ?? main;
  const selected = isPhone && requested && isPhoneMediaOnlyProduct(requested)
    ? displayVariants[phoneDefaultVariantIndex(displayVariants)] ?? requested
    : requested ?? displayVariants[0] ?? null;
  const hasBasketContents = Boolean(selected?.bundleItems.length);
  const contentsLabel = selected?.type === 'bundle' ? 'باندل' : 'سبد';
  const bundleContents = hasBasketContents
    ? (query.data?.bundleContents?.length
      ? query.data.bundleContents
    : (selected?.bundleItems ?? []).map((item) => ({ ...item, title: `کالا با کد ${item.productId}`, imageUrl: null })))
    : [];
  const bundleQuantity = bundleContents.reduce((total, item) => total + item.qty, 0);
  const bundleSearchTerm = normalizeBundleSearch(bundleSearch);
  const filteredBundleContents = bundleContents
    .map((item, index) => ({ ...item, position: index + 1 }))
    .filter((item) => !bundleSearchTerm || normalizeBundleSearch(`${item.title} ${item.productId}`).includes(bundleSearchTerm));

  // Variants share their group's page: the group's root is the indexed URL.
  const seoRoot = main ? ([main, ...variants].find((v) => !v.parentProductId) ?? main) : null;
  const seoPath = seoRoot ? `/p/${encodeURIComponent(seoRoot.productId)}` : '';
  useSeo({
    enabled: !adminPreview && Boolean(seoRoot),
    title: seoRoot ? `${seoRoot.title} | خرید عمده از ${SHOP_NAME}` : undefined,
    description: seoRoot ? productDescription(seoRoot) : undefined,
    canonicalPath: seoPath,
    image: seoRoot ? productImage(seoRoot) : null,
    type: 'product',
    jsonLd: seoRoot ? [productJsonLd(seoRoot, seoPath), breadcrumbJsonLd(productBreadcrumbs(seoRoot, seoPath))] : undefined,
  });

  useEffect(() => {
    if (!adminPreview && selected?.productId) trackFunnel('product_view', { productId: selected.productId });
  }, [adminPreview, selected?.productId]);

  useEffect(() => {
    setBundleSearch('');
  }, [main?.productId]);

  useEffect(() => {
    setActiveImage(0);
  }, [selected?.productId]);

  const colorGroups = useMemo(() => {
    if (isPhone) return displayVariants;
    const seen = new Map<string, ProductDTO>();
    for (const v of variants) {
      const key = (v.color || v.colorEn || 'default').trim().toLowerCase();
      if (!seen.has(key)) seen.set(key, v);
    }
    return [...seen.values()];
  }, [displayVariants, isPhone, variants]);

  const images = useMemo(() => {
    if (!selected) return [];
    const sources = isPhone ? phoneVariantImages(selected) : [selected.imageUrl, ...selected.gallery];
    const list = sources
      .map((src) => imageSrc(src))
      .filter((s): s is string => Boolean(s));
    if (list.length === 0) list.push('/logo.png');
    return [...new Set(list)];
  }, [isPhone, selected]);

  const previewOpen = previewIndex !== null;
  const showPreviewImage = (direction: -1 | 1) => {
    if (images.length < 2) return;
    setPreviewIndex((current) => current === null ? null : (current + direction + images.length) % images.length);
  };

  useEffect(() => {
    if (!previewOpen) return;
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    previewCloseRef.current?.focus();

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setPreviewIndex(null);
        return;
      }
      if (event.key === 'Tab') {
        const controls = previewDialogRef.current?.querySelectorAll<HTMLButtonElement>('button');
        if (controls?.length) {
          const first = controls[0];
          const last = controls[controls.length - 1];
          if (first && last && event.shiftKey && document.activeElement === first) {
            event.preventDefault();
            last.focus();
          } else if (first && last && !event.shiftKey && document.activeElement === last) {
            event.preventDefault();
            first.focus();
          }
        }
      }
      if (images.length < 2) return;
      if (event.key === 'ArrowLeft') {
        event.preventDefault();
        setPreviewIndex((current) => current === null ? null : (current + 1) % images.length);
      } else if (event.key === 'ArrowRight') {
        event.preventDefault();
        setPreviewIndex((current) => current === null ? null : (current - 1 + images.length) % images.length);
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      document.body.style.overflow = previousOverflow;
      previousFocus?.focus();
    };
  }, [previewOpen, images.length]);

  const bootstrap = useBootstrap();

  const colorMap = useMemo(() => createColorMap(bootstrap.data?.colors), [bootstrap.data?.colors]);

  const relatedQuery = useQuery({
    queryKey: ['related', selected?.productId],
    queryFn: async ({ signal }) => {
      const response = await api.get<{ groups: ProductGroupDTO[]; total: number }>(
        '/catalog/products',
        {
          category: selected?.categoryName ?? selected?.categoryFaName ?? undefined,
          page: 1,
          perPage: 10,
        },
        signal,
      );
      return (response.groups ?? [])
        .filter((g) => !g.variants.some((v) => v.productId === selected?.productId))
        .slice(0, 6);
    },
    enabled: !adminPreview && Boolean(selected?.productId) && Boolean(selected?.categoryName || selected?.categoryFaName),
    staleTime: 60_000,
    retry: false,
  });

  const relatedGroups = relatedQuery.data ?? [];

  const canViewPrices = adminPreview || Boolean(user?.isActive);
  const cartTotalQty = cartCount(lines);
  const shareUrl = typeof window !== 'undefined' ? window.location.origin + window.location.pathname : '';
  const trackedShareUrl = (source: string) => `${shareUrl}?utm_source=${encodeURIComponent(source)}&utm_medium=share&utm_campaign=product-share`;

  function handleAdd(product: ProductDTO, warehouse: Warehouse) {
    if (adminPreview || !product.priced || product.status !== 'active') return;
    if (!user) {
      setAuthStep('phone');
      setAuthOpen(true);
      return;
    }
    const result = addToCart(product, warehouse);
    if (!result.ok) toast.error(result.message ?? 'افزودن به سبد ممکن نشد.');
    else toast.ok('به سبد خرید اضافه شد.');
  }

  function handleUpdateQty(key: string, qty: number) {
    if (adminPreview) return;
    if (!user) {
      setAuthStep('phone');
      setAuthOpen(true);
      return;
    }
    setQty(key, qty);
  }

  async function copyLink() {
    try {
      await navigator.clipboard.writeText(trackedShareUrl('copy-link'));
      toast.ok('لینک محصول کپی شد.');
    } catch {
      toast.error('کپی لینک ممکن نشد.');
    }
    setShareOpen(false);
  }

  async function nativeShare() {
    const title = selected?.title ?? 'تماس مارکت';
    try {
      if (navigator.share) {
        await navigator.share({ title, url: trackedShareUrl('native-share') });
      } else {
        await copyLink();
      }
    } catch {
      /* user cancelled the native sheet */
    }
    setShareOpen(false);
  }

  const shareText = `${selected?.title ?? 'محصول'} — ${trackedShareUrl('whatsapp')}`;
  const waLink = `https://wa.me/?text=${encodeURIComponent(shareText)}`;
  const tgLink = `https://t.me/share/url?url=${encodeURIComponent(trackedShareUrl('telegram'))}&text=${encodeURIComponent(selected?.title ?? '')}`;
  const eitaaLink = `https://eitaa.com/share/url?url=${encodeURIComponent(trackedShareUrl('eitaa'))}&text=${encodeURIComponent(selected?.title ?? '')}`;

  // Highlight the section-nav item of the section nearest the top of the viewport.
  useEffect(() => {
    const sections = Array.from(document.querySelectorAll<HTMLElement>('.pp-section[id]'));
    if (sections.length === 0 || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver((entries) => {
      const visible = entries.filter((entry) => entry.isIntersecting).sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top);
      if (visible[0]) setActiveSection(visible[0].target.id);
    }, { rootMargin: '-200px 0px -55% 0px' });
    sections.forEach((section) => observer.observe(section));
    return () => observer.disconnect();
  }, [selected?.productId, selected?.description, relatedGroups.length, query.isLoading]);

  if (query.isLoading) {
    return (
      <div className="shell">
        <header className="topbar">
          <div className="pp-header">
            <Link to="/" className="logo">
              <img src="/logo.png" alt="تماس مارکت" />
              <span className="logo-tagline">مرجع تخصصی فروش عمده کالای دیجیتال</span>
            </Link>
            <div className="pp-header-actions">
              <Link to="/shop" className="btn">بازگشت به فروشگاه</Link>
              <ThemeToggle />
            </div>
          </div>
        </header>
        <main className="pp-wrap">
          <div className="pp-skeleton-grid">
            <div className="skeleton pp-skel-big" />
            <div>
              <div className="skeleton" style={{ height: 26, width: '70%', marginBottom: 14 }} />
              <div className="skeleton" style={{ height: 16, width: '45%', marginBottom: 22 }} />
              <div className="skeleton" style={{ height: 120, width: '100%', marginBottom: "var(--ds-space-4)" }} />
              <div className="skeleton" style={{ height: 44, width: '100%' }} />
            </div>
          </div>
        </main>
      </div>
    );
  }

  if (query.isError || !selected || !main) {
    return (
      <div className="shell">
        <header className="topbar">
          <div className="pp-header">
            <Link to="/" className="logo">
              <img src="/logo.png" alt="تماس مارکت" />
              <span className="logo-tagline">مرجع تخصصی فروش عمده کالای دیجیتال</span>
            </Link>
            <div className="pp-header-actions">
              <Link to="/shop" className="btn">بازگشت به فروشگاه</Link>
              <ThemeToggle />
            </div>
          </div>
        </header>
        <main className="pp-wrap">
          <div className="pp-not-found">
            <div className="pp-not-found-icon"><Icon name="box" /></div>
            <h1>{adminPreview && query.error instanceof ApiRequestError && [401, 403].includes(query.error.status) ? 'دسترسی به پیش‌نمایش مجاز نیست' : 'محصول مورد نظر پیدا نشد'}</h1>
            <p>{adminPreview
              ? 'برای دیدن پیش‌نمایش باید با حسابی دارای دسترسی مدیریت محصولات وارد شوید.'
              : 'این کالا غیرفعال شده یا آدرس آن اشتباه است.'}</p>
            <Link to={adminPreview ? '/admin/products' : '/'} className="btn primary">{adminPreview ? 'بازگشت به مدیریت محصولات' : 'مشاهده همه کالاها'}</Link>
          </div>
        </main>
      </div>
    );
  }

  const brand = selected.brandFaName || selected.brandName || 'متفرقه';
  const category = selected.categoryFaName || selected.categoryName || '';
  const selectedUnavailable = isProductUnavailable(selected);
  const whButtons = !adminPreview && selected.status === 'active' && selected.priced
    ? getWarehouseButtons(selected)
    : [];
  const hasDiscount = hasRealDiscount(selected.price, selected.oldPrice);
  const showWarehousePrices = canViewPrices && selected.priced && hasWarehousePriceDifference(selected);
  const saving = hasDiscount ? selected.oldPrice! - selected.price : 0;
  const shownImage = images[Math.min(activeImage, images.length - 1)] ?? images[0] ?? '/logo.png';
  const colorName = selected.color || selected.colorEn || '';
  const sameText = (a: string | null | undefined, b: string | null | undefined) => (a ?? '').trim().toLowerCase() === (b ?? '').trim().toLowerCase();
  const distinctModel = selected.model && !sameText(selected.model, selected.title) ? selected.model : '';
  const attributes = visibleAttributes(selected.attributes);
  const facts = [
    { label: 'برند', value: brand },
    { label: 'مدل', value: distinctModel },
    { label: 'دسته‌بندی', value: category },
    { label: 'گارانتی', value: selected.warranty ?? '' },
    { label: 'رنگ', value: colorGroups.length > 1 ? `${formatNumber(colorGroups.length)} رنگ` : colorName },
    { label: 'کد کالا', value: selected.sku ?? '' },
  ].filter((fact) => fact.value.trim());
  const attributeLabels = new Set(attributes.map((attr) => attr.label));
  const specRows = [...facts.filter((fact) => !attributeLabels.has(fact.label)), ...attributes];
  // Real specs lead the highlights; catalogue facts fill the remaining tiles.
  const keyFeatures = [...attributes, ...facts.filter((fact) => !attributeLabels.has(fact.label) && !['کد کالا', 'رنگ'].includes(fact.label))].slice(0, 6);
  const specsTitle = hasBasketContents ? `اقلام داخل ${contentsLabel}` : 'مشخصات فنی';
  const navSections: Array<{ id: string; label: string; icon?: StorefrontArtworkName }> = [
    ...(hasBasketContents ? [{ id: 'pp-specs', label: specsTitle, icon: '3d-specs' as const }] : []),
    ...(selected.description ? [{ id: 'pp-intro', label: 'معرفی کالا' }] : []),
    ...(!hasBasketContents ? [{ id: 'pp-specs', label: specsTitle, icon: '3d-specs' as const }] : []),
    ...(relatedGroups.length > 0 ? [{ id: 'pp-related', label: 'کالاهای مرتبط', icon: '3d-grid' as const }] : []),
  ];
  const goToSection = (id: string) => {
    document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };
  const openAuth = (step: 'phone' | 'profile') => {
    setAuthStep(step);
    setAuthOpen(true);
  };

  return (
    <div className="shell">
      <header className="topbar">
        <div className="pp-header">
          <Link to="/" className="logo">
            <img src="/logo.png" alt="تماس مارکت" />
            <span className="logo-tagline">مرجع تخصصی فروش عمده کالای دیجیتال</span>
          </Link>
          <div className="pp-header-actions">
            <Link to="/shop" className="btn pp-back-btn"><Icon name="home" /> <span className="pp-back-text">بازگشت به فروشگاه</span></Link>
            <Link to="/shop#cart" className="btn btn-icon-only pp-cart-btn" title="سبد خرید">
              <Icon name="bag" />
              {cartTotalQty > 0 && <span className="badge-count">{formatNumber(cartTotalQty)}</span>}
            </Link>
            <ThemeToggle />
          </div>
        </div>
      </header>

      <main className="pp-wrap">
        {adminPreview && (
          <div className="pp-admin-preview-notice" role="status">
            پیش‌نمایش مدیریت — این حالت فقط برای مدیران است و امکان خرید در آن غیرفعال است.
            <Link to="/admin/products">بازگشت به محصولات</Link>
          </div>
        )}
        <nav className="pp-crumbs" aria-label="مسیر">
          <Link to="/">خانه</Link>
          {category && <><span className="pp-crumb-sep" aria-hidden="true">/</span><Link to={`/shop?cat=${encodeURIComponent(category)}`}>{category}</Link></>}
          <span className="pp-crumb-sep" aria-hidden="true">/</span>
          <span className="pp-crumb-current">{selected.title}</span>
        </nav>

        <div className="pp-grid">
          {/* ---------- Gallery ---------- */}
          <section className="pp-gallery" aria-label="تصاویر محصول">
            <div className="pp-stage">
              <button
                type="button"
                className={isPhone ? 'pp-main-img pp-photo-branded' : 'pp-main-img'}
                onClick={() => setPreviewIndex(Math.min(activeImage, images.length - 1))}
                aria-label="بزرگ‌نمایی تصویر"
              >
                <img
                  key={shownImage}
                  src={shownImage}
                  alt={selected.title}
                  onError={(e) => {
                    (e.currentTarget as HTMLImageElement).src = '/logo.png';
                  }}
                />
              </button>
              {canViewPrices && selected.discount > 0 && (
                <span className="pp-stage-badge">٪{formatNumber(selected.discount)} تخفیف</span>
              )}
              {selected.ribbon && selected.ribbon !== BLACK_FRIDAY_RIBBON && <span className="pp-ribbon">{selected.ribbon}</span>}

              {!adminPreview && (
                <div className="pp-stage-tools" ref={shareRef}>
                  <button
                    type="button"
                    className="pp-tool-btn"
                    onClick={() => setShareOpen((o) => !o)}
                    aria-expanded={shareOpen}
                    aria-label="اشتراک‌گذاری"
                    title="اشتراک‌گذاری"
                  >
                    <ShareIcon />
                  </button>
                  {shareOpen && (
                    <div className="pp-share-menu">
                      {typeof navigator !== 'undefined' && typeof navigator.share === 'function' && (
                        <button type="button" className="pp-share-item" onClick={() => void nativeShare()}>
                          <span className="pp-share-chip pp-share-native"><ShareIcon /></span>
                          اشتراک‌گذاری سریع
                        </button>
                      )}
                      <a className="pp-share-item" href={waLink} target="_blank" rel="noopener noreferrer" onClick={() => setShareOpen(false)}>
                        <span className="pp-share-chip pp-share-wa">و</span>
                        واتس‌اپ
                      </a>
                      <a className="pp-share-item" href={tgLink} target="_blank" rel="noopener noreferrer" onClick={() => setShareOpen(false)}>
                        <span className="pp-share-chip pp-share-tg">✈</span>
                        تلگرام
                      </a>
                      <a className="pp-share-item" href={eitaaLink} target="_blank" rel="noopener noreferrer" onClick={() => setShareOpen(false)}>
                        <span className="pp-share-chip pp-share-eitaa">ای</span>
                        ایتا
                      </a>
                      <button type="button" className="pp-share-item" onClick={() => void copyLink()}>
                        <span className="pp-share-chip pp-share-copy"><Icon name="check" /></span>
                        کپی لینک
                      </button>
                    </div>
                  )}
                </div>
              )}

              {images.length > 1 && (
                <>
                  <button
                    type="button"
                    className="pp-stage-nav pp-stage-nav--prev"
                    aria-label="تصویر قبلی"
                    onClick={() => setActiveImage((i) => (i - 1 + images.length) % images.length)}
                  >
                    <Icon name="chevron" />
                  </button>
                  <button
                    type="button"
                    className="pp-stage-nav pp-stage-nav--next"
                    aria-label="تصویر بعدی"
                    onClick={() => setActiveImage((i) => (i + 1) % images.length)}
                  >
                    <Icon name="chevron" />
                  </button>
                  <span className="pp-stage-count" aria-hidden="true">
                    {formatNumber(Math.min(activeImage, images.length - 1) + 1)} / {formatNumber(images.length)}
                  </span>
                </>
              )}
            </div>
            {images.length > 1 && (
              <div className="pp-thumbs">
                {images.map((src, index) => (
                  <button
                    key={src}
                    type="button"
                    className={`pp-thumb${src === shownImage ? ' active' : ''}`}
                    onClick={() => setActiveImage(index)}
                    aria-label={`نمایش تصویر ${formatNumber(index + 1)} از ${formatNumber(images.length)}`}
                    aria-pressed={src === shownImage}
                  >
                    <img src={src} alt="" loading="lazy" onError={(e) => { (e.currentTarget as HTMLImageElement).src = '/logo.png'; }} />
                  </button>
                ))}
              </div>
            )}
          </section>

          {/* ---------- Info ---------- */}
          <section className="pp-info" aria-label="مشخصات کالا">
            <div className="pp-eyebrow">
              {category ? <Link to={`/shop?cat=${encodeURIComponent(category)}`}>{category}</Link> : <span />}
              {selected.sku && <span className="pp-sku">کد کالا: <bdi dir="ltr">{selected.sku}</bdi></span>}
            </div>
            <h1 className="pp-title">{selected.title}</h1>
            {distinctModel && <p className="pp-model" dir="ltr">{distinctModel}</p>}
            {selected.subTitle && <p className="pp-subtitle">{selected.subTitle}</p>}

            <div className="pp-meta">
              <span className="pp-meta-item">برند: <b>{brand}</b></span>
              {selected.rating != null && (
                <span className="pp-chip pp-rating" aria-label={`امتیاز ${(selected.rating / 100).toFixed(2)} از ۵`}>
                  <span aria-hidden="true">★</span>
                  <b>{(selected.rating / 100).toLocaleString('fa-IR', { maximumFractionDigits: 2 })}</b>
                  {selected.ratingCount > 0 && <small>({formatNumber(selected.ratingCount)} رأی)</small>}
                </span>
              )}
              {colorGroups.length > 1 && <span className="pp-chip">{formatNumber(colorGroups.length)} رنگ</span>}
            </div>

            {colorGroups.length > 1 && (
              <div className="pp-block">
                <h2 className="pp-block-title">رنگ: <b>{colorName}</b></h2>
                <div className="pp-swatches" role="radiogroup" aria-label="انتخاب رنگ">
                  {colorGroups.map((v) => {
                    const active = v.productId === selected.productId;
                    return (
                      <button
                        key={v.productId}
                        type="button"
                        role="radio"
                        aria-checked={active}
                        className={`pp-swatch${active ? ' active' : ''}`}
                        onClick={() => setSelectedId(v.productId)}
                        title={v.color || v.colorEn || 'رنگ'}
                        aria-label={`رنگ ${v.color || v.colorEn}`}
                      >
                        <span className="pp-swatch-dot" style={swatchStyle(resolveProductSwatch(v, colorMap))} />
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {keyFeatures.length > 0 && (
              <div className="pp-block">
                <div className="pp-block-head">
                  <h2 className="pp-block-title">ویژگی‌های اصلی</h2>
                  {specRows.length > keyFeatures.length && (
                    <button type="button" className="pp-link-btn" onClick={() => goToSection('pp-specs')}>
                      همهٔ مشخصات <Icon name="chevron" />
                    </button>
                  )}
                </div>
                <dl className="pp-features">
                  {keyFeatures.map((feature) => (
                    <div className="pp-feature" key={feature.label}>
                      <dt>{feature.label}</dt>
                      <dd>{feature.value}</dd>
                    </div>
                  ))}
                </dl>
              </div>
            )}
          </section>

          {/* ---------- Buy box ---------- */}
          <aside className="pp-buybox" aria-label="خرید">
            <ul className="pp-buy-facts">
              <li><Icon name="bag" /><span>فروشنده: <b>تماس مارکت</b></span></li>
              {selected.warranty && <li><Icon name="shield" /><span>{selected.warranty}</span></li>}
              {(selected.oneBusinessDayDispatch || hasTehranPhoneStock(selected)) && <li><SupplierDispatchBadge product={selected} /></li>}
              {whButtons.length > 0 ? (
                <li className="is-ok">
                  <Icon name="check" />
                  <span>
                    موجود در {whButtons.map((wh) => WAREHOUSE_LABELS[wh]).join(' و ')}
                  </span>
                </li>
              ) : !adminPreview && (
                <li className="is-off"><Icon name="warn" /><span>{selectedUnavailable ? 'ناموجود' : 'قیمت‌گذاری نشده'}</span></li>
              )}
            </ul>

            {!selectedUnavailable && (
              <div className={`pp-pricebox${canViewPrices ? '' : ' price-obscured'}`} aria-label={canViewPrices ? undefined : 'قیمت پس از تأیید حساب نمایش داده می‌شود'}>
                {hasDiscount && (
                  <div className="pp-price-old-row">
                    {selected.discount > 0 && <span className="pp-discount-badge">٪{formatNumber(selected.discount)}</span>}
                    <span className="card-old-price"><Price amount={selected.oldPrice!} /></span>
                  </div>
                )}
                <div className="pp-price">{showWarehousePrices && 'از '}<ProductPrice product={selected} /></div>
                {canViewPrices && saving > 0 && (
                  <p className="pp-saving">سود شما از این خرید: <Price amount={saving} /></p>
                )}
                <ClubPriceNote club={selected.club} />
              </div>
            )}

            {!selectedUnavailable && !canViewPrices && (
              <div className="price-lock-note pp-lock-note">
                <span>{user ? 'قیمت‌ها پس از تأیید حساب همکاری نمایش داده می‌شوند.' : 'برای مشاهده قیمت‌های عمده وارد حساب همکار شوید.'}</span>
                {!user && (
                  <button type="button" className="btn-lock-auth" onClick={() => openAuth('phone')}>
                    ورود / ثبت‌نام
                  </button>
                )}
              </div>
            )}

            {whButtons.length > 0 && (
              <div className="pp-buy" id="pp-warehouse-options">
                {whButtons.map((wh) => {
                  const n = stockFor(selected, wh);
                  const cartKey = `${selected.productId}::${wh}`;
                  const qty = lines.find((l) => l.key === cartKey)?.qty ?? 0;
                  return (
                    <div key={wh} className="pp-wh">
                      {whButtons.length > 1 || n === 1 || hasMobileWarehouseStock(selected) || selected.creditTerms ? (
                        <div className="pp-wh-head">
                          <span className={`wh-badge ${wh}`}>{WAREHOUSE_LABELS[wh]}</span>
                          {showWarehousePrices && <Price amount={warehouseUnitPrice(selected.price, selected, wh)} />}
                          <MobileWarehousePaymentBadge product={selected} warehouse={wh} />
                          {n === 1 && <b className="stock-warn">تنها ۱ عدد باقیست!</b>}
                        </div>
                      ) : null}
                      {qty > 0 ? (
                        <div className="pp-qty">
                          <button type="button" onClick={() => handleAdd(selected, wh)} aria-label="افزودن یک عدد">+</button>
                          <span aria-live="polite">{formatNumber(qty)} <small>در سبد</small></span>
                          <button type="button" onClick={() => handleUpdateQty(cartKey, qty - 1)} aria-label="کم کردن یک عدد">−</button>
                        </div>
                      ) : (
                        <button type="button" className="pp-cta" onClick={() => handleAdd(selected, wh)}>
                          <Icon name="bag" />
                          {whButtons.length > 1 ? `افزودن از ${WAREHOUSE_LABELS[wh]}` : 'افزودن به سبد خرید'}
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
            {whButtons.length === 0 && !adminPreview && (
              <div className="pp-out-of-stock">
                <Icon name="warn" /> {selectedUnavailable ? 'این کالا فعلاً موجود نیست.' : 'قیمت این کالا هنوز تعیین نشده است.'}
              </div>
            )}
            {adminPreview && <div className="pp-out-of-stock">خرید در پیش‌نمایش مدیریت غیرفعال است.</div>}
          </aside>
        </div>

        <ul className="pp-trust-features">
          <li className="pp-trust-item">
            <span className="pp-trust-art"><StorefrontArtwork name="express" size={30} /></span>
            <span><b>ارسال سریع و مطمئن</b><small>بسته‌بندی ایمن و ارسال از انبار</small></span>
          </li>
          <li className="pp-trust-item">
            <span className="pp-trust-art"><StorefrontArtwork name="shield" size={30} /></span>
            <span><b>ضمانت اصالت کالا</b><small>تضمین اصالت و سلامت فیزیکی</small></span>
          </li>
          <li className="pp-trust-item">
            <span className="pp-trust-art"><StorefrontArtwork name="support" size={30} /></span>
            <span><b>پشتیبانی و مشاوره</b><small>همراه شما پیش و پس از خرید</small></span>
          </li>
        </ul>

        {navSections.length > 1 && (
          <nav className="pp-section-nav" aria-label="بخش‌های صفحه">
            {navSections.map((section) => (
              <button
                key={section.id}
                type="button"
                className={activeSection === section.id ? 'active' : undefined}
                aria-current={activeSection === section.id ? 'true' : undefined}
                onClick={() => goToSection(section.id)}
              >
                {section.icon && <StorefrontArtwork name={section.icon} size={22} />}
                {section.label}
              </button>
            ))}
          </nav>
        )}

        <div className="pp-sections">
          {selected.description && (
            <section className="pp-section" id="pp-intro" style={{ order: hasBasketContents ? 2 : 1 }}>
              <h2 className="pp-section-title">معرفی کالا</h2>
              <div className="pp-desc">{selected.description}</div>
            </section>
          )}

          <section className="pp-section" id="pp-specs" style={{ order: hasBasketContents ? 1 : 2 }}>
            {hasBasketContents ? (
              bundleContents.length > 0 ? (
                <div className="pp-bundle-contents">
                  <div className="pp-bundle-heading">
                    <div>
                      <h2 className="pp-section-title has-icon"><StorefrontArtwork name="3d-specs" size={32} />{specsTitle}</h2>
                      <p>{formatNumber(bundleContents.length)} قلم کالا · مجموع {formatNumber(bundleQuantity)} عدد</p>
                    </div>
                    {bundleContents.length > 5 && (
                      <input
                        className="pp-bundle-search"
                        type="search"
                        value={bundleSearch}
                        onChange={(event) => setBundleSearch(event.target.value)}
                        placeholder="جستجوی نام یا کد کالا"
                        aria-label={`جستجو در اقلام ${contentsLabel}`}
                      />
                    )}
                  </div>
                  <div className="pp-bundle-list" role="list">
                    {filteredBundleContents.map((item) => (
                      <div className="pp-bundle-item" role="listitem" key={`${item.productId}-${item.position}`}>
                        <span className="pp-bundle-item-index" aria-hidden="true">{formatNumber(item.position)}</span>
                        <div className="pp-bundle-item-media">
                          <img
                            src={imageSrc(item.imageUrl) ?? '/logo.png'}
                            alt={item.title}
                            loading="lazy"
                            decoding="async"
                            onError={(event) => { event.currentTarget.src = '/logo.png'; }}
                          />
                        </div>
                        <div className="pp-bundle-item-details">
                          <strong>{item.title}</strong>
                          <span dir="ltr">{item.productId}</span>
                        </div>
                        <span className="pp-bundle-item-qty">تعداد: {formatNumber(item.qty)}</span>
                      </div>
                    ))}
                  </div>
                  {filteredBundleContents.length === 0 && <p className="pp-bundle-no-results">کالایی با این نام یا کد پیدا نشد.</p>}
                </div>
              ) : (
                <>
                  <h2 className="pp-section-title has-icon"><StorefrontArtwork name="3d-specs" size={32} />{specsTitle}</h2>
                  <p className="pp-section-empty">هنوز کالایی برای این {contentsLabel} ثبت نشده است.</p>
                </>
              )
            ) : (
              <>
                <h2 className="pp-section-title has-icon"><StorefrontArtwork name="3d-specs" size={32} />{specsTitle}</h2>
                {specRows.length > 0 ? (
                  <dl className="pp-specs">
                    {specRows.map((row) => (
                      <div className="pp-spec-row" key={row.label}>
                        <dt>{row.label}</dt>
                        <dd>{row.value}</dd>
                      </div>
                    ))}
                  </dl>
                ) : (
                  <p className="pp-section-empty">مشخصات فنی برای این محصول ثبت نشده است.</p>
                )}
              </>
            )}
          </section>

          {relatedGroups.length > 0 && (
            <section className="pp-section pp-related" id="pp-related" style={{ order: 3 }}>
              <h2 className="pp-section-title has-icon"><StorefrontArtwork name="3d-grid" size={32} />کالاهای مرتبط</h2>
              <div className="products-grid">
                {relatedGroups.map((g) => (
                  <ProductCard
                    key={g.key}
                    group={g}
                    colorMap={colorMap}
                    canViewPrices={canViewPrices}
                    viewMode="grid"
                    cartLines={lines}
                    onAdd={handleAdd}
                    onUpdateQty={handleUpdateQty}
                    onPreview={setRelatedPreview}
                  />
                ))}
              </div>
            </section>
          )}
        </div>

      </main>
      <StoreFooter />

      {whButtons.length > 0 && canViewPrices && (
        <div className="pp-mobile-bar">
          <div className="pp-mobile-price">
            {hasRealDiscount(selected.price, selected.oldPrice) && (
              <span className="card-old-price"><Price amount={selected.oldPrice!} /></span>
            )}
            <div className="pp-price">{showWarehousePrices && 'از '}<Price amount={selected.price} /></div>
          </div>
          <button type="button" className="pp-mobile-add" onClick={() => {
            if (showWarehousePrices) document.getElementById('pp-warehouse-options')?.scrollIntoView({ block: 'center' });
            else handleAdd(selected, whButtons[0]!);
          }}>
            {showWarehousePrices ? 'انتخاب انبار' : 'افزودن به سبد'}
          </button>
        </div>
      )}
      {whButtons.length > 0 && !canViewPrices && (
        <div className="pp-mobile-bar">
          <div className="pp-mobile-price">
            <span className="pp-mobile-price-note">{user ? 'پس از تأیید حساب' : 'قیمت عمده پس از ورود'}</span>
          </div>
          <button
            type="button"
            className="pp-mobile-add"
            onClick={() => {
              if (!user) {
                setAuthStep('phone');
                setAuthOpen(true);
              } else {
                setAuthStep('profile');
                setAuthOpen(true);
              }
            }}
          >
            {user ? 'تکمیل حساب' : 'ورود / ثبت‌نام'}
          </button>
        </div>
      )}
      {whButtons.length === 0 && !adminPreview && (
        <div className="pp-mobile-bar">
          <span className="pp-mobile-price-note">{selectedUnavailable ? 'این کالا فعلاً موجود نیست.' : 'قیمت این کالا هنوز تعیین نشده است.'}</span>
          <button type="button" className="pp-mobile-add pp-mobile-add--muted" disabled>
            ناموجود
          </button>
        </div>
      )}

      {previewIndex !== null && images.length > 0 && (
        <div className="lightbox pp-lightbox" onClick={(event) => { if (event.target === event.currentTarget) setPreviewIndex(null); }} role="presentation">
          <div
            ref={previewDialogRef}
            className="pp-lightbox-dialog"
            role="dialog"
            aria-modal="true"
            aria-label={`تصاویر محصول ${selected.title}`}
            onTouchStart={(event) => {
              const touch = event.touches.item(0);
              if (touch) touchStartRef.current = { x: touch.clientX, y: touch.clientY };
            }}
            onTouchEnd={(event) => {
              const start = touchStartRef.current;
              touchStartRef.current = null;
              if (!start || images.length < 2) return;
              const touch = event.changedTouches.item(0);
              if (!touch) return;
              const dx = touch.clientX - start.x;
              const dy = touch.clientY - start.y;
              if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy)) showPreviewImage(dx < 0 ? 1 : -1);
            }}
          >
            <button ref={previewCloseRef} type="button" className="pp-lightbox-close" aria-label="بستن تصویر" onClick={() => setPreviewIndex(null)}>×</button>
            <div className={`pp-lightbox-stage${images.length > 1 ? ' has-navigation' : ''}`}>
              {images.length > 1 && (
                <button type="button" className="pp-lightbox-nav" aria-label="عکس قبلی" onClick={() => showPreviewImage(-1)}>›</button>
              )}
              <div className={isPhone ? 'pp-lightbox-photo pp-photo-branded' : 'pp-lightbox-photo'}>
                <img src={images[previewIndex] ?? images[0] ?? '/logo.png'} alt={`تصویر ${formatNumber(previewIndex + 1)} از ${formatNumber(images.length)} محصول ${selected.title}`} onError={(event) => { event.currentTarget.src = '/logo.png'; }} />
              </div>
              {images.length > 1 && (
                <button type="button" className="pp-lightbox-nav" aria-label="عکس بعدی" onClick={() => showPreviewImage(1)}>‹</button>
              )}
            </div>
            {images.length > 1 && <span className="pp-lightbox-counter" aria-live="polite">{formatNumber(previewIndex + 1)} از {formatNumber(images.length)}</span>}
          </div>
        </div>
      )}
      <ProductImagePreview src={relatedPreview} onClose={() => setRelatedPreview(null)} />

      <AuthDialog
        open={authOpen}
        initialStep={authStep}
        onClose={() => setAuthOpen(false)}
        onReady={() => undefined}
      />

      <IncompleteProfilePopup
        show={!!user && !complete}
        onComplete={() => { setAuthStep('profile'); setAuthOpen(true); }}
      />

      <CrmChat user={user || undefined} />
    </div>
  );
}
