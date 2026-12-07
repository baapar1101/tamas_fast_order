import assert from 'node:assert/strict';
import test from 'node:test';
import Fastify from 'fastify';
import type { FlashSaleShowcase, ProductDTO, ProductGroupDTO } from '@tamas/shared';
import { assertCanViewPrices, withoutPrices } from '../src/lib/price-visibility.js';
import { createCatalogRoutes, type CatalogRouteDeps } from '../src/routes/catalog.js';

const PRICE = 64_900;
const OLD_PRICE = 71_300;

function product(productId: string, overrides: Partial<ProductDTO> = {}): ProductDTO {
  return {
    id: 1, productId, sku: null, title: 'شارژر فست', model: null, parentProductId: null,
    categoryName: 'Charger', categoryFaName: 'شارژر', brandName: null, brandFaName: null,
    color: 'سفید', colorEn: 'White', colorCode: null, campaignPoints: 0,
    priced: true, price: PRICE, oldPrice: OLD_PRICE, discount: 9,
    stock: 0, kermanStock: 4, tehranStock: 0, otherStocks: {}, warranty: null, sellType: null, seller: null,
    promotion: false, status: 'active', subTitle: null, description: null, keywords: null, slug: null, ribbon: null,
    type: 'simple', weight: 0, dimensions: null, tracking: false, imageUrl: null, gallery: [], attributes: [],
    rating: null, ratingCount: 0, externalDataUpdatedAt: null, bundleItems: [], sortOrder: 0,
    createdAt: '2026-12-01T00:00:00.000Z', updatedAt: '2026-12-01T00:00:00.000Z',
    ...overrides,
  };
}

const unpriced = product('02010200999', { priced: false, price: 0, oldPrice: null, discount: 0 });
const priced = product('02010200753');
const group: ProductGroupDTO = { key: 'charger', title: 'شارژر فست', imageUrl: null, promotion: false, minPrice: PRICE, variants: [priced, unpriced] };
const sale: FlashSaleShowcase = {
  title: 'فروش ویژه', subtitle: '', startHour: 12, endHour: 14, active: true,
  startsAt: '2026-12-07T08:30:00.000Z', endsAt: '2026-12-07T10:30:00.000Z', serverTime: '2026-12-07T09:00:00.000Z',
  items: [{ product: { ...priced, flashSale: true }, regularPrice: OLD_PRICE, salePrice: PRICE, percent: 9 }],
};

type Viewer = { id: number; isActive: boolean } | null;

async function catalogApp(viewer: Viewer) {
  // What the services hand out is shared (catalogue cache): masking must copy it.
  const cachedList = { groups: [group], total: 1, page: 1, perPage: 24 };
  const deps: CatalogRouteDeps = {
    queryProducts: async () => cachedList,
    findProductByPublicId: async (id) => (id === priced.productId ? { product: priced, variants: [priced, unpriced], bundleContents: [] } : null),
    flashSaleShowcase: async () => sale,
  };
  const app = Fastify();
  app.decorateRequest('currentUser', null);
  app.addHook('onRequest', async (req) => { req.currentUser = viewer as typeof req.currentUser; });
  await app.register(createCatalogRoutes(deps), { prefix: '/api' });
  return app;
}

function assertNoPrice(body: string) {
  for (const amount of [PRICE, OLD_PRICE]) assert.ok(!body.includes(String(amount)), `response leaks ${amount}`);
}

test('guests get the catalogue without prices, but can tell priced from unpriced', async () => {
  const app = await catalogApp(null);
  try {
    const list = await app.inject('/api/catalog/products');
    assert.equal(list.statusCode, 200);
    assertNoPrice(list.body);
    const [g] = list.json().groups as ProductGroupDTO[];
    assert.equal(g!.minPrice, 0);
    assert.deepEqual(g!.variants.map((v) => [v.priced, v.price, v.oldPrice, v.discount]), [[true, 0, null, 0], [false, 0, null, 0]]);
    // One answer for every guest, so the CDN may keep it; never for a signed-in viewer.
    assert.match(list.headers['cache-control']!, /^public, .*s-maxage=60/);
    assert.match(String(list.headers.vary), /Cookie, Authorization/);

    const detail = await app.inject(`/api/catalog/products/${priced.productId}`);
    assert.equal(detail.statusCode, 200);
    assertNoPrice(detail.body);
    const body = detail.json() as { product: ProductDTO; variants: ProductDTO[] };
    assert.equal(body.product.priced, true);
    assert.equal(body.product.price, 0);
    assert.ok(body.variants.every((v) => v.price === 0 && v.oldPrice === null));
    assert.match(detail.headers['cache-control']!, /^public, /);

    const flash = await app.inject('/api/catalog/flash-sale');
    assertNoPrice(flash.body);
    const item = flash.json().sale.items[0];
    assert.equal(item.regularPrice, 0);
    assert.equal(item.salePrice, 0);
    assert.equal(item.percent, 9, 'the sale headline gives away no amount');

    // Sorting by price still answers (order only, no amounts).
    const sorted = await app.inject('/api/catalog/products?sort=price_asc');
    assert.equal(sorted.statusCode, 200);
    assertNoPrice(sorted.body);
  } finally {
    await app.close();
  }
  // The shared service result was copied, not changed.
  assert.equal(group.minPrice, PRICE);
  assert.equal(priced.price, PRICE);
  assert.equal(sale.items[0]!.salePrice, PRICE);
});

test('an account awaiting approval gets no prices and nothing a shared cache may keep', async () => {
  const app = await catalogApp({ id: 5, isActive: false });
  try {
    for (const url of ['/api/catalog/products', `/api/catalog/products/${priced.productId}`]) {
      const res = await app.inject({ url, headers: { cookie: 'tamas_session=abc' } });
      assertNoPrice(res.body);
      assert.equal(res.headers['cache-control'], 'private, no-store');
    }
  } finally {
    await app.close();
  }
});

test('an approved partner sees prices, privately', async () => {
  const app = await catalogApp({ id: 7, isActive: true });
  try {
    const list = await app.inject({ url: '/api/catalog/products?viewer=member', headers: { authorization: 'Bearer t' } });
    const [g] = list.json().groups as ProductGroupDTO[];
    assert.equal(g!.minPrice, PRICE);
    assert.equal(g!.variants[0]!.price, PRICE);
    assert.equal(g!.variants[0]!.oldPrice, OLD_PRICE);
    assert.equal(list.headers['cache-control'], 'private, no-store');

    const detail = await app.inject(`/api/catalog/products/${priced.productId}`);
    assert.equal(detail.json().product.price, PRICE);
    assert.equal(detail.headers['cache-control'], 'private, no-store');

    const flash = await app.inject('/api/catalog/flash-sale');
    assert.equal(flash.json().sale.items[0].salePrice, PRICE);
  } finally {
    await app.close();
  }
});

test('requests that may belong to someone are never cached publicly, even before the session resolves', async () => {
  const app = await catalogApp(null);
  try {
    for (const request of [
      { url: '/api/catalog/products?viewer=member' },
      { url: '/api/catalog/products', headers: { cookie: 'theme=dark; tamas_session=expired' } },
      { url: '/api/catalog/products', headers: { authorization: 'Bearer expired' } },
    ]) {
      const res = await app.inject(request);
      assert.equal(res.headers['cache-control'], 'private, no-store', JSON.stringify(request));
      assertNoPrice(res.body);
    }
    // Other cookies (theme, analytics) leave a guest a guest.
    const guest = await app.inject({ url: '/api/catalog/products', headers: { cookie: 'theme=dark' } });
    assert.match(guest.headers['cache-control']!, /^public, /);
  } finally {
    await app.close();
  }
});

test('masking drops admin-only cost fields and keeps the priced flag', () => {
  const masked = withoutPrices({ ...priced, costPrice: 50_000, inventoryValue: 200_000 });
  assert.equal(masked.priced, true);
  assert.equal('costPrice' in masked, false);
  assert.equal('inventoryValue' in masked, false);
});

test('cart quotes, whose totals reveal prices, are for approved partners only', () => {
  assert.throws(() => assertCanViewPrices({ currentUser: null }), { statusCode: 401 });
  assert.throws(() => assertCanViewPrices({ currentUser: { isActive: false } as never }), { statusCode: 403 });
  assert.doesNotThrow(() => assertCanViewPrices({ currentUser: { isActive: true } as never }));
});
