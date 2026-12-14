import { and, asc, count, desc, eq, gt, inArray, isNull, not, or, sql, type SQL } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { BLACK_FRIDAY_RIBBON, MAX_DISCOUNT_RATIO, flashSaleWindow, type BrandDTO, type BundleContentDTO, type CatalogQuery, type CategoryDTO, type ColorDTO, type ProductDTO, type ProductGroupDTO } from '@tamas/shared';
import { db } from '../db/client.js';
import { brands, categories, categoryBrands, colors, orderItems, orders, products } from '../db/schema.js';
import { catalogCache } from '../lib/cache.js';
import { sanitizeExternalText } from '../lib/external-content.js';
import { resolveBundleContents } from './bundle-contents.js';
import { offsetOf } from '../lib/pagination.js';
import { jsonArray, productAttributes, productGallery } from '../lib/catalog-json.js';
import { getFestivalState } from './festival.js';
import { applyFlashSale, flashSaleCacheTag, getFlashSaleConfig } from './flash-sale.js';
import { getPointsCampaignConfig } from './points-campaign.js';
import { yaldaNonMobileCatalogProducts } from './yalda-reward.js';
import { campaignPaymentEligibleProducts, matchesFestivalSettlement } from './campaign-payment-terms.js';
import { getPaymentTermsConfig, productCreditTerms, productCreditWarehouses } from './payment-terms.js';
import { markSupplierDispatch } from './supplier-dispatch.js';

type ProductRow = typeof products.$inferSelect;

export function toProductDTO(
  row: ProductRow,
  category?: { name: string; faName: string } | null,
  brand?: { name: string; faName: string } | null,
  options: { includeAdminSource?: boolean } = {},
): ProductDTO {
  const dto: ProductDTO = {
    id: row.id,
    productId: row.productId,
    sku: row.sku,
    title: sanitizeExternalText(row.title),
    model: row.model ? sanitizeExternalText(row.model) : null,
    categoryName: category?.name ?? null,
    categoryFaName: category?.faName ?? null,
    brandName: brand?.name ?? null,
    brandFaName: brand?.faName ?? null,
    parentProductId: row.parentProductId ?? null,
    otherStocks: row.otherStocks && typeof row.otherStocks === 'object' && !Array.isArray(row.otherStocks) ? row.otherStocks : {},
    color: row.color ? sanitizeExternalText(row.color) : null,
    colorEn: row.colorEn ? sanitizeExternalText(row.colorEn) : null,
    colorCode: row.colorCode,
    priced: row.price > 0,
    price: row.price,
    oldPrice: row.oldPrice,
    discount: row.discount,
    stock: row.stock,
    kermanStock: row.kermanStock,
    tehranStock: row.tehranStock,
    warranty: row.warranty ? sanitizeExternalText(row.warranty) : null,
    sellType: row.sellType ? sanitizeExternalText(row.sellType) : null,
    seller: row.seller ? sanitizeExternalText(row.seller) : null,
    promotion: row.promotion,
    campaignPoints: row.campaignPoints ?? 0,
    status: row.status,
    subTitle: row.subTitle ? sanitizeExternalText(row.subTitle) : null,
    description: sanitizeExternalText(row.description) || null,
    keywords: row.keywords ? sanitizeExternalText(row.keywords) : null,
    slug: row.slug,
    ribbon: row.ribbon ? sanitizeExternalText(row.ribbon) : null,
    type: row.type,
    weight: row.weight,
    dimensions: row.dimensions ? sanitizeExternalText(row.dimensions) : null,
    tracking: row.tracking,
    imageUrl: row.imageUrl,
    gallery: productGallery(row.gallery),
    attributes: productAttributes(row.attributes).map((attribute) => ({
      key: sanitizeExternalText(attribute.key),
      value: sanitizeExternalText(attribute.value),
    })),
    rating: row.rating,
    ratingCount: row.ratingCount,
    externalDataUpdatedAt: row.externalDataUpdatedAt?.toISOString() ?? null,
    bundleItems: jsonArray(row.bundleItems) as ProductDTO['bundleItems'],
    sortOrder: row.sortOrder,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
  if (options.includeAdminSource) {
    const units = availableStock(row);
    dto.costPrice = row.costPrice;
    dto.inventoryValue = units * row.costPrice;
    dto.digikalaLink = row.digikalaLink ?? null;
    dto.targetSiteUrl = row.targetSiteUrl ?? null;
  }
  return dto;
}

/** Total sellable units — the two warehouses when set, otherwise the flat count. */
export function availableStock(p: Pick<ProductRow, 'kermanStock' | 'tehranStock' | 'stock'>): number {
  const split = p.kermanStock + p.tehranStock;
  return split > 0 ? split : p.stock;
}

/** Lowercase haystack kept on the row so search is one indexed ILIKE. */
export function buildSearchText(parts: Array<string | null | undefined>): string {
  return parts
    .map((p) => String(p ?? '').trim())
    .filter(Boolean)
    .join(' ')
    .toLowerCase()
    .slice(0, 2000);
}

const liveProduct = () => and(isNull(products.deletedAt), eq(products.status, 'active'));

const childVariant = alias(products, 'child_variant');

/** The root SKU and all of its children share one key. Legacy groups still use their title. */
const productGroupKey = sql<string>`coalesce(nullif(${products.parentProductId}, ''),
  case when exists (
    select 1 from ${products} as ${sql.identifier('child_variant')}
    where ${childVariant.parentProductId} = ${products.productId}
      and ${childVariant.deletedAt} is null
  ) then ${products.productId} else ${products.title} end)`;

/** Public storefront rows must have both a sellable price and available stock. */
const sellableProduct = () =>
  and(
    liveProduct(),
    gt(products.price, 0),
    or(gt(products.stock, 0), gt(products.kermanStock, 0), gt(products.tehranStock, 0)),
  );

/**
 * Products whose card tags a warehouse as credit («اعتباری …»), per warehouse,
 * from the same Tamas Pay table as the tags.
 */
async function creditProductIds(config: Awaited<ReturnType<typeof getPaymentTermsConfig>>) {
  const rows = await db.select({
    productId: products.productId, categoryId: products.categoryId, brandId: products.brandId,
    sellType: products.sellType, ribbon: products.ribbon,
  }).from(products).where(liveProduct());
  const kerman: string[] = [];
  const tehran: string[] = [];
  for (const row of rows) {
    const credit = productCreditWarehouses(row, config);
    if (credit.kerman) kerman.push(row.productId);
    if (credit.tehran) tehran.push(row.productId);
  }
  return { kerman, tehran };
}

/** Matches the warehouse rows a card shows: Kerman and Tehran stock, or the site stock tagged like Kerman. */
async function warehousePaymentFilter(warehouse: CatalogQuery['warehouse'], payment: CatalogQuery['payment']): Promise<SQL> {
  const atKerman = gt(products.kermanStock, 0);
  const atTehran = gt(products.tehranStock, 0);
  if (!payment) return warehouse === 'tehran' ? atTehran : atKerman;
  const config = await getPaymentTermsConfig();
  const ids = await catalogCache.wrap('credit-product-ids', () => creditProductIds(config)) as Awaited<ReturnType<typeof creditProductIds>>;
  const tagged = (list: string[]) => {
    const credit = list.length ? inArray(products.productId, list) : sql`false`;
    return payment === 'credit' ? credit : not(credit);
  };
  const kermanRow = and(atKerman, tagged(ids.kerman))!;
  const tehranRow = and(atTehran, tagged(ids.tehran))!;
  if (warehouse === 'kerman') return kermanRow;
  if (warehouse === 'tehran') return tehranRow;
  const siteRow = and(sql`${products.kermanStock} + ${products.tehranStock} = 0`, tagged(ids.kerman))!;
  return or(kermanRow, tehranRow, siteRow)!;
}

async function festivalProductIds(mode: NonNullable<CatalogQuery['festival']>, config: Awaited<ReturnType<typeof getPaymentTermsConfig>>) {
  if (!config.enabled || !config.accessory.enabled || config.activeAccessoryFestival !== 'not-16') return [];
  const columns = {
    productId: products.productId, categoryId: products.categoryId, brandId: products.brandId,
    type: products.type, deletedAt: products.deletedAt, bundleItems: products.bundleItems,
    sellType: products.sellType, ribbon: products.ribbon,
  };
  const candidates = await db.select(columns).from(products).where(liveProduct());
  const byId = new Map(candidates.map((product) => [product.productId, product]));
  const missingParts = [...new Set(candidates.flatMap((product) => product.type === 'bundle'
    ? (product.bundleItems ?? []).map((item) => item.productId) : []))].filter((id) => !byId.has(id));
  if (missingParts.length) {
    const parts = await db.select(columns).from(products).where(inArray(products.productId, missingParts));
    for (const product of parts) byId.set(product.productId, product);
  }
  const eligible = await campaignPaymentEligibleProducts(db, byId, config);
  return candidates.filter((product) => eligible.has(product.productId) && matchesFestivalSettlement(product, mode))
    .map((product) => product.productId);
}

/**
 * The default storefront order. Within each category, models are ranked:
 * with a photo first, real brands before generic «متفرقه», the admin's product
 * order, then the more valuable models. Pages then interleave the categories
 * (each category's best model in the admin's category order, then each one's
 * second best, …) so the catalog opens on a varied, premium mix instead of a
 * wall of cheap adapters or of one category.
 */
async function featuredTitles(where: SQL | undefined, groupKeyExpr: SQL<string>, limit: number, offset: number): Promise<Array<{ title: string }>> {
  const rows = await db.execute(sql`
    with g as (
      select ${groupKeyExpr} as title,
        max(case when coalesce(${products.imageUrl}, '') <> '' then 1 else 0 end) as has_image,
        min(coalesce(${categories.sortOrder}, 9999)) as category_order,
        min(coalesce(${products.categoryId}, 0)) as category_id,
        max(case when ${brands.name} = 'OTHER' or ${brands.faName} = 'متفرقه' then 1 else 0 end) as generic,
        min(${products.sortOrder}) as manual_order,
        coalesce(min(nullif(${products.price}, 0)), 0) as price
      from ${products}
      left join ${categories} on ${categories.id} = ${products.categoryId}
      left join ${brands} on ${brands.id} = ${products.brandId}
      where ${where ?? sql`true`}
      group by 1
    ), ranked as (
      select title, has_image, category_order,
        row_number() over (partition by category_id, has_image order by generic, manual_order, price desc, title) as rank_in_category
      from g
    )
    select title from ranked
    order by has_image desc, rank_in_category, category_order, title
    limit ${limit} offset ${offset}
  `);
  return rows as unknown as Array<{ title: string }>;
}

/** Rank available models by units sold across all their variants in the last 30 days. */
async function bestSellingPage(where: SQL | undefined, groupKeyExpr: SQL<string>, limit: number, offset: number) {
  const [page] = await db.execute<{ titles: string[]; total: number }>(sql`
    with sold as (
      select ${groupKeyExpr} as title, sum(${orderItems.qty}) as units
      from ${orderItems}
      inner join ${orders} on ${orders.id} = ${orderItems.orderId}
      inner join ${products} on ${products.productId} = ${orderItems.productId}
      where ${orders.deletedAt} is null
        and ${orders.status} <> 'cancelled'
        and (${orders.paymentStatus} = 'paid' or ${orders.status} = 'delivered')
        and ${orders.createdAt} >= now() - interval '30 days'
      group by 1
      having sum(${orderItems.qty}) > 0
    ), eligible as (
      select distinct ${groupKeyExpr} as title
      from ${products}
      left join ${categories} on ${categories.id} = ${products.categoryId}
      left join ${brands} on ${brands.id} = ${products.brandId}
      where ${where ?? sql`true`}
    ), ranked as (
      select sold.title, sold.units from sold inner join eligible using (title)
    )
    select array(select title from ranked order by units desc, title limit ${limit} offset ${offset}) as titles,
      (select count(*)::int from ranked) as total
  `);
  return page;
}

export async function queryProducts(q: CatalogQuery): Promise<{
  groups: ProductGroupDTO[];
  total: number;
  page: number;
  perPage: number;
}> {
  const [festival, flashSale, pointsCampaign] = await Promise.all([getFestivalState(), getFlashSaleConfig(), getPointsCampaignConfig()]);
  const campaignActive = festival.onlyFestivalProducts;
  const yalda = pointsCampaign.enabled && pointsCampaign.theme === 'yalda-1405';
  const saleNow = new Date();
  const cacheKey = `products:${campaignActive}:${yalda}:${festival.paymentProfile ?? ''}:${flashSaleCacheTag(flashSale, saleNow)}:${JSON.stringify(q)}`;
  const cached = catalogCache.get(cacheKey) as
    | { groups: ProductGroupDTO[]; total: number; page: number; perPage: number }
    | undefined;
  if (cached) return cached;

  const filters = [q.inStock ? sellableProduct() : liveProduct()];
  if (campaignActive && q.inStock) filters.push(eq(products.promotion, true));
  const festivalMode = q.festival;
  if (festivalMode) {
    if (festival.paymentProfile === 'not-16') {
      const config = await getPaymentTermsConfig();
      const idsKey = `festival-ids:${festivalMode}:${config.enabled}:${config.accessory.enabled}:${config.mobileCategoryIds.join(',')}`;
      const eligible = await catalogCache.wrap(idsKey, () => festivalProductIds(festivalMode, config)) as string[];
      filters.push(eligible.length ? inArray(products.productId, eligible) : sql`false`);
    } else {
      filters.push(sql`false`);
    }
  }
  const isBasket = or(eq(categories.name, 'Bondle'), eq(categories.faName, 'سبد ها'))!;
  if (q.promotion && !q.basketOnly) filters.push(and(eq(products.promotion, true), or(isNull(products.categoryId), not(isBasket)))!);
  if (q.blackFriday) filters.push(eq(products.ribbon, BLACK_FRIDAY_RIBBON));
  if (q.discounted) {
    const regularDiscount = and(
      gt(products.price, 0),
      gt(products.oldPrice, products.price),
      sql`${products.oldPrice} <= ${products.price} * ${MAX_DISCOUNT_RATIO}`,
    );
    const timedDiscounts = flashSale.enabled && flashSaleWindow(flashSale, saleNow).active
      ? flashSale.items.map((item) => and(
        eq(products.productId, item.productId),
        gt(products.price, item.salePrice),
      ))
      : [];
    filters.push(or(regularDiscount, ...timedDiscounts)!);
  }
  if (q.basketOnly) filters.push(and(isBasket, eq(products.promotion, true))!);
  if (q.campaignPoints) {
    filters.push(gt(products.campaignPoints, 0));
    if (yalda) {
      const candidates = await db.select({
        productId: products.productId, categoryId: products.categoryId, type: products.type,
        deletedAt: products.deletedAt, bundleItems: products.bundleItems,
      }).from(products).where(and(liveProduct(), gt(products.campaignPoints, 0)));
      const eligible = await yaldaNonMobileCatalogProducts(candidates);
      filters.push(eligible.size ? inArray(products.productId, [...eligible]) : sql`false`);
    }
  }
  if (q.creditOnly) {
    filters.push(
      or(
        sql`${products.sellType} ILIKE ${'%چک%'}`,
        sql`${products.sellType} ILIKE ${'%اعتبار%'}`,
      )!,
    );
  }
  if (q.warehouse || q.payment) filters.push(await warehousePaymentFilter(q.warehouse, q.payment));
  const searchMatch = q.q ? sql`${products.searchText} like ${'%' + q.q.toLowerCase() + '%'}` : undefined;
  if (q.category) {
    filters.push(or(eq(categories.name, q.category), eq(categories.faName, q.category))!);
  }
  if (q.brands.length > 0) {
    // Filters arrive as either the English key or the Persian label.
    filters.push(or(inArray(brands.name, q.brands), inArray(brands.faName, q.brands))!);
  }

  const where = and(...filters, searchMatch);

  /*
   * The storefront shows one card per model with a row per colour, so pagination
   * has to count models rather than rows: page the distinct titles first, then
   * fetch every variant belonging to that page.
   */
  const groupKeyExpr = productGroupKey;

  // Order the complete model set before slicing pages. Sorting only the rows
  // on the current alphabetical page makes price/newest filters misleading.
  const modelPrice = sql`coalesce(min(nullif(${products.price}, 0)), 0)`;
  const pointOrder = q.campaignPoints ? q.campaignPointOrder : undefined;
  const modelPoints = sql`max(${products.campaignPoints})`;
  const orderings = pointOrder === 'asc' ? [asc(modelPoints)]
    : pointOrder === 'desc' ? [desc(modelPoints)]
    : q.sort === 'price_asc' ? [asc(modelPrice)]
    : q.sort === 'price_desc' ? [desc(modelPrice)]
    : q.sort === 'newest' ? [desc(sql`max(${products.createdAt})`)]
    : [];
  const bestSelling = !pointOrder && q.sort === 'best_selling' ? await bestSellingPage(where, groupKeyExpr, q.perPage, offsetOf(q)) : undefined;
  const titleRows = bestSelling ? bestSelling.titles.map((title) => ({ title })) : !pointOrder && q.sort === 'featured'
    ? await featuredTitles(where, groupKeyExpr, q.perPage, offsetOf(q))
    : await db
      .select({ title: groupKeyExpr })
      .from(products)
      .leftJoin(categories, eq(categories.id, products.categoryId))
      .leftJoin(brands, eq(brands.id, products.brandId))
      .where(where)
      .groupBy(groupKeyExpr)
      .orderBy(...orderings, asc(groupKeyExpr))
      .limit(q.perPage)
      .offset(offsetOf(q));

  const total = bestSelling?.total ?? (await db
    .select({ n: sql<number>`count(distinct ${groupKeyExpr})::int` })
    .from(products)
    .leftJoin(categories, eq(categories.id, products.categoryId))
    .leftJoin(brands, eq(brands.id, products.brandId))
    .where(where))[0]?.n ?? 0;

  const titles = titleRows.map((r) => r.title);
  if (titles.length === 0) {
    const empty = { groups: [], total, page: q.page, perPage: q.perPage };
    catalogCache.set(cacheKey, empty);
    return empty;
  }

  const variantRows = await db
    .select({
      groupKey: groupKeyExpr,
      product: products,
      category: { name: categories.name, faName: categories.faName },
      brand: { name: brands.name, faName: brands.faName },
    })
    .from(products)
    .leftJoin(categories, eq(categories.id, products.categoryId))
    .leftJoin(brands, eq(brands.id, products.brandId))
    .where(and(
      ...filters,
      inArray(groupKeyExpr, titles),
      searchMatch ? or(searchMatch, eq(categories.name, 'Mobile phones'), eq(categories.faName, 'گوشی موبایل')) : undefined,
    ))
    .orderBy(...(pointOrder === 'desc' ? [desc(products.campaignPoints)] : []), asc(products.sortOrder), asc(products.price));

  const byTitle = new Map<string, ProductGroupDTO>();
  const paymentConfig = await getPaymentTermsConfig();
  const yaldaPoints = yalda && !q.campaignPoints
    ? await yaldaNonMobileCatalogProducts(variantRows.filter((row) => row.product.campaignPoints > 0).map((row) => row.product))
    : undefined;
  for (const row of variantRows) {
    const dto = applyFlashSale(toProductDTO(row.product, row.category, row.brand), flashSale, saleNow);
    if (yaldaPoints && !yaldaPoints.has(row.product.productId)) dto.campaignPoints = 0;
    withCreditTerms(dto, row.product, paymentConfig);
    if (campaignActive && !dto.promotion) {
      dto.stock = 0;
      dto.kermanStock = 0;
      dto.tehranStock = 0;
    }
    const groupKey = row.groupKey;
    let group = byTitle.get(groupKey);
    if (!group) {
      group = {
        key: groupKey,
        title: dto.title,
        imageUrl: dto.imageUrl,
        promotion: false,
        minPrice: Number.MAX_SAFE_INTEGER,
        variants: [],
      };
      byTitle.set(groupKey, group);
    }
    group.variants.push(dto);
    group.promotion ||= dto.promotion;
    if (dto.price > 0) group.minPrice = Math.min(group.minPrice, dto.price);
    group.imageUrl ||= dto.imageUrl;
  }

  const groups = titles.map((t) => byTitle.get(t)).filter((g): g is ProductGroupDTO => Boolean(g));
  for (const g of groups) if (g.minPrice === Number.MAX_SAFE_INTEGER) g.minPrice = 0;
  await markSupplierDispatch(groups.flatMap((group) => group.variants));

  const result = { groups, total, page: q.page, perPage: q.perPage };
  catalogCache.set(cacheKey, result);
  return result;
}

export async function listCategories(): Promise<CategoryDTO[]> {
  return catalogCache.wrap('categories', async () => {
    const rows = await db
      .select()
      .from(categories)
      .where(isNull(categories.deletedAt))
      .orderBy(asc(categories.sortOrder), asc(categories.faName));

    const links = await db
      .select({ categoryId: categoryBrands.categoryId, brandName: brands.name, brandFaName: brands.faName })
      .from(categoryBrands)
      .innerJoin(brands, eq(brands.id, categoryBrands.brandId));

    const counts = await db
      .select({ categoryId: products.categoryId, n: count() })
      .from(products)
      .where(sellableProduct())
      .groupBy(products.categoryId);

    const countMap = new Map(counts.map((c) => [c.categoryId, Number(c.n)]));
    const linkMap = new Map<number, string[]>();
    for (const l of links) {
      const list = linkMap.get(l.categoryId) ?? [];
      list.push(l.brandFaName || l.brandName);
      linkMap.set(l.categoryId, list);
    }

    return rows.map<CategoryDTO>((r) => ({
      id: r.id,
      name: r.name,
      faName: r.faName,
      iconUrl: r.iconUrl,
      sortOrder: r.sortOrder,
      brandNames: linkMap.get(r.id) ?? [],
      productCount: countMap.get(r.id) ?? 0,
    }));
  }) as Promise<CategoryDTO[]>;
}

export async function listBrands(): Promise<BrandDTO[]> {
  return catalogCache.wrap('brands', async () => {
    const rows = await db
      .select()
      .from(brands)
      .where(isNull(brands.deletedAt))
      .orderBy(asc(brands.sortOrder), asc(brands.faName));

    const counts = await db
      .select({ brandId: products.brandId, n: count() })
      .from(products)
      .where(sellableProduct())
      .groupBy(products.brandId);
    const countMap = new Map(counts.map((c) => [c.brandId, Number(c.n)]));

    return rows.map<BrandDTO>((r) => ({
      id: r.id,
      name: r.name,
      faName: r.faName,
      iconUrl: r.iconUrl,
      sortOrder: r.sortOrder,
      productCount: countMap.get(r.id) ?? 0,
    }));
  }) as Promise<BrandDTO[]>;
}

export async function listColors(): Promise<ColorDTO[]> {
  return catalogCache.wrap('colors', async () => {
    const rows = await db.select().from(colors).where(isNull(colors.deletedAt)).orderBy(asc(colors.code));
    return rows.map<ColorDTO>((r) => ({ id: r.id, code: r.code, name: r.name, faName: r.faName }));
  }) as Promise<ColorDTO[]>;
}

/** Payment tags from the Tamas Pay table, when it is on. */
function withCreditTerms(
  dto: ProductDTO,
  row: Parameters<typeof productCreditTerms>[0],
  config: Awaited<ReturnType<typeof getPaymentTermsConfig>>,
): ProductDTO {
  const creditTerms = productCreditTerms(row, config);
  if (creditTerms) dto.creditTerms = creditTerms;
  return dto;
}

export async function findProductByPublicId(
  productId: string,
  options: { adminPreview?: boolean } = {},
): Promise<{ product: ProductDTO; variants: ProductDTO[]; bundleContents: BundleContentDTO[] } | null> {
  // A direct product URL remains useful when stock runs out. Only the private
  // admin preview may include inactive products; deleted products stay hidden.
  const visibleProduct = options.adminPreview ? isNull(products.deletedAt) : liveProduct();
  const shortCode = /^~([0-9a-z]+)$/i.exec(productId);
  const shortId = shortCode ? Number.parseInt(shortCode[1]!, 36) : null;
  if (shortCode && (!Number.isSafeInteger(shortId) || shortId! <= 0)) return null;
  const [row] = await db
    .select({
      groupKey: productGroupKey,
      product: products,
      category: { name: categories.name, faName: categories.faName },
      brand: { name: brands.name, faName: brands.faName },
    })
    .from(products)
    .leftJoin(categories, eq(categories.id, products.categoryId))
    .leftJoin(brands, eq(brands.id, products.brandId))
    .where(and(shortId ? eq(products.id, shortId) : eq(products.productId, productId), visibleProduct))
    .limit(1);

  if (!row) return null;

  const [festival, flashSale, pointsCampaign, paymentConfig] = await Promise.all([
    options.adminPreview ? null : getFestivalState(), getFlashSaleConfig(), options.adminPreview ? null : getPointsCampaignConfig(),
    getPaymentTermsConfig(),
  ]);
  const campaignActive = festival?.onlyFestivalProducts;
  const saleNow = new Date();
  const maskUnavailable = (dto: ProductDTO): ProductDTO => {
    const product = applyFlashSale(dto, flashSale, saleNow);
    return campaignActive && !product.promotion ? { ...product, stock: 0, kermanStock: 0, tehranStock: 0 } : product;
  };
  const mainProduct = withCreditTerms(maskUnavailable(toProductDTO(row.product, row.category, row.brand)), row.product, paymentConfig);
  let bundleContents: BundleContentDTO[] = [];
  if (mainProduct.bundleItems.length > 0) {
    const productIds = [...new Set(mainProduct.bundleItems.map((item) => item.productId))];
    const componentRows = await db
      .select({ productId: products.productId, title: products.title, imageUrl: products.imageUrl })
      .from(products)
      .where(and(inArray(products.productId, productIds), isNull(products.deletedAt)));
    bundleContents = resolveBundleContents(
      mainProduct.bundleItems,
      componentRows.map((item) => ({
        productId: item.productId,
        title: sanitizeExternalText(item.title),
        imageUrl: item.imageUrl,
      })),
    );
  }
  
  // Return the same model regardless of which colour URL was opened.
  const variantRows = await db
    .select({
      product: products,
      category: { name: categories.name, faName: categories.faName },
      brand: { name: brands.name, faName: brands.faName },
    })
    .from(products)
    .leftJoin(categories, eq(categories.id, products.categoryId))
    .leftJoin(brands, eq(brands.id, products.brandId))
    .where(and(visibleProduct, eq(productGroupKey, row.groupKey)));

  const variants = variantRows.map((r) => withCreditTerms(maskUnavailable(toProductDTO(r.product, r.category, r.brand)), r.product, paymentConfig));
  await markSupplierDispatch([mainProduct, ...variants]);
  if (pointsCampaign?.enabled && pointsCampaign.theme === 'yalda-1405') {
    const eligible = await yaldaNonMobileCatalogProducts(variantRows.filter((variant) => variant.product.campaignPoints > 0).map((variant) => variant.product));
    for (const product of [mainProduct, ...variants]) {
      if (!eligible.has(product.productId)) product.campaignPoints = 0;
    }
  }

  return { product: mainProduct, variants, bundleContents };
}

/** Every write path calls this so the storefront never serves a stale page. */
export function invalidateCatalog(): void {
  catalogCache.clear();
}

export { desc };
