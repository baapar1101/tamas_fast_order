import assert from 'node:assert/strict';
import test from 'node:test';
import sharp from 'sharp';
import {
  PRICE_LIST_ROWS_PER_CARD,
  brandBand,
  formatImageDate,
  formatImagePrice,
  pairPriceListCards,
  priceListImageCards,
  priceListThemeAt,
  renderPriceListImages,
  swatchColor,
} from '../src/services/price-list-image.js';
import { SAMPLE_DAY_TIME, SAMPLE_NIGHT_TIME, SAMPLE_PRICE_LIST } from './fixtures/price-list-sample.js';

test('day template until 16:00 Tehran time, night template from 16:00', () => {
  // Tehran is UTC+3:30.
  assert.equal(priceListThemeAt(new Date('2026-12-05T00:00:00Z')), 'day'); // 03:30
  assert.equal(priceListThemeAt(new Date('2026-12-05T12:29:00Z')), 'day'); // 15:59
  assert.equal(priceListThemeAt(new Date('2026-12-05T12:30:00Z')), 'night'); // 16:00
  assert.equal(priceListThemeAt(new Date('2026-12-05T20:29:00Z')), 'night'); // 23:59
  assert.equal(priceListThemeAt(new Date('2026-12-05T20:30:00Z')), 'day'); // 00:00
});

test('prices and the date read like the template', () => {
  assert.equal(formatImagePrice(49_999_000), '۴۹‚۹۹۹‚۰۰۰');
  assert.equal(formatImagePrice(182_999_000), '۱۸۲‚۹۹۹‚۰۰۰');
  assert.equal(formatImageDate(SAMPLE_NIGHT_TIME).replace(/\s+/g, ' '), '۱۴ آذر · ساعت ۱۸:۵۹');
});

test('colour dots use the panel colour code, else a guess from the colour name', () => {
  assert.equal(swatchColor('مشکی', '#1A1A1A'), '#1a1a1a');
  assert.equal(swatchColor('هر رنگی', 'abc'), '#aabbcc');
  assert.equal(swatchColor('آبی تیره', null), '#3b82f6');
  assert.equal(swatchColor('ناشناخته', ''), '#8a9099');
});

test('rows: only in-stock prices, one row per model and price with a dot per colour, long brands split', () => {
  const list = {
    ...SAMPLE_PRICE_LIST,
    groups: [{
      brand: 'Apple',
      rows: [
        { productId: '1', title: 'iPhone 16 128 GB', color: 'مشکی', colorCode: null, price: 100, inStock: true },
        { productId: '2', title: 'iPhone 16 128 GB', color: 'سفید', colorCode: null, price: 100, inStock: true },
        { productId: '3', title: 'iPhone 16 128 GB', color: 'آبی', colorCode: null, price: 120, inStock: true },
        { productId: '4', title: 'iPhone 16 256 GB', color: 'مشکی', colorCode: null, price: 200, inStock: false },
        { productId: '5', title: 'iPhone 15', color: 'مشکی', colorCode: null, price: null, inStock: true },
      ],
    }],
  };
  const [card] = priceListImageCards(list);
  assert.deepEqual(card!.rows.map((row) => [row.title, row.price, row.colors.length]), [
    ['iPhone 16 128 GB', 100, 2],
    ['iPhone 16 128 GB', 120, 1],
  ]);

  const many = { ...SAMPLE_PRICE_LIST, groups: [{ brand: 'Samsung', rows: Array.from({ length: 40 }, (_, index) => ({ productId: String(index), title: `Model ${index}`, color: null, colorCode: null, price: 1000 + index, inStock: true })) }] };
  const cards = priceListImageCards(many);
  assert.deepEqual(cards.map((item) => item.rows.length), [PRICE_LIST_ROWS_PER_CARD, PRICE_LIST_ROWS_PER_CARD, 40 - 2 * PRICE_LIST_ROWS_PER_CARD]);
  assert.deepEqual(pairPriceListCards(cards).map((page) => page.length), [2, 1]);
});

test('Samsung and Xiaomi (with Redmi and Poco) get the designed bands; other brands a plain one', () => {
  assert.equal(brandBand('سامسونگ'), 'samsung');
  assert.equal(brandBand('Xiaomi'), 'xiaomi');
  assert.equal(brandBand('شیائومی'), 'xiaomi');
  assert.equal(brandBand('Poco'), 'xiaomi');
  assert.equal(brandBand('Apple'), 'generic');
});

test('the designer\'s sample renders at template size in both themes', async () => {
  const [day] = await renderPriceListImages(SAMPLE_PRICE_LIST, { now: SAMPLE_DAY_TIME });
  const [night] = await renderPriceListImages(SAMPLE_PRICE_LIST, { now: SAMPLE_NIGHT_TIME });
  assert.equal(day!.theme, 'day');
  assert.equal(night!.theme, 'night');
  for (const image of [day!, night!]) {
    const meta = await sharp(image.buffer).metadata();
    assert.equal(meta.format, 'jpeg');
    assert.equal(meta.width, 1600);
    assert.equal(meta.height, 1476, '16 rows is exactly the template height');
  }
  const [dayPixel, nightPixel] = await Promise.all([day!, night!].map(async (image) => {
    const { data } = await sharp(image.buffer).extract({ left: 400, top: 1000, width: 1, height: 1 }).raw().toBuffer({ resolveWithObject: true });
    return data[0]! + data[1]! + data[2]!;
  }));
  assert.ok(dayPixel > nightPixel + 200, 'the day card is light, the night card dark');
});

test('the image grows with the longest card and never shows a guest list', async () => {
  const longer = { ...SAMPLE_PRICE_LIST, groups: [{ ...SAMPLE_PRICE_LIST.groups[0]!, rows: [...SAMPLE_PRICE_LIST.groups[0]!.rows, ...SAMPLE_PRICE_LIST.groups[1]!.rows.slice(0, 2)] }] };
  const [image] = await renderPriceListImages(longer, { theme: 'day' });
  assert.equal((await sharp(image!.buffer).metadata()).height, 1476 + 2 * 54);
  await assert.rejects(renderPriceListImages({ ...SAMPLE_PRICE_LIST, pricesHidden: true }), /قیمت/);
});

test('the site serves price-list images to approved partners only', async () => {
  const [{ default: Fastify }, { default: cookie }, { createAuthPlugin }, { default: catalogRoutes }] = await Promise.all([
    import('fastify'), import('@fastify/cookie'), import('../src/plugins/auth.js'), import('../src/routes/catalog.js'),
  ]);
  const app = Fastify();
  await app.register(cookie);
  await app.register(async (scope) => {
    await createAuthPlugin(async (token) => (token === 'pending'
      ? { id: 2, role: 'customer', isActive: false } as never
      : null))(scope, {});
    await scope.register(catalogRoutes, { prefix: '/api' });
  });
  try {
    for (const url of ['/api/catalog/price-lists/mobile/images', '/api/catalog/price-lists/mobile/image']) {
      assert.equal((await app.inject({ url })).statusCode, 403, `${url} for a guest`);
      assert.equal((await app.inject({ url, headers: { authorization: 'Bearer pending' } })).statusCode, 403, `${url} for a partner awaiting approval`);
    }
  } finally {
    await app.close();
  }
});

test('page count matches the images without drawing them', async () => {
  const { priceListImagePageCount } = await import('../src/services/price-list-image.js');
  assert.equal(priceListImagePageCount(SAMPLE_PRICE_LIST), (await renderPriceListImages(SAMPLE_PRICE_LIST, { theme: 'day' })).length);
  assert.equal(priceListImagePageCount({ ...SAMPLE_PRICE_LIST, groups: [] }), 0);
});
