import assert from 'node:assert/strict';
import test from 'node:test';
import { verifiedPhoneSnapshot } from '../src/services/target-tracking.js';
import { sameSupplierPhone } from '../src/services/supplier-matching.js';
import { hamrahProductSlug, verifiedHamrahSnapshot } from '../src/services/hamrah-tracking.js';

const slug = 'galaxy-a07-64gb-ram-4gb';
const phone = { title: 'Galaxy A07 64/4 GB', color: 'مشکی', colorEn: 'Black' };

function offer(name: string, quantityAvailable: number, amount: number, currency = 'IRT', actualColor = name) {
  return {
    name, quantityAvailable, pricing: { price: { gross: { amount, currency } } },
    attributes: [{ attribute: { slug: 'color' }, values: [{ name: actualColor }] }],
  };
}

function response(variants: ReturnType<typeof offer>[], isAvailableForPurchase = true) {
  return { data: { product: { name: 'Galaxy A07 64GB RAM 4GB', slug, isAvailable: true, isAvailableForPurchase, variants } } };
}

test('selects the lowest stocked offer for the exact color and its own quantity', () => {
  const source = response([
    offer('مشکی', 50, 42_010_000),
    offer('مشکی', 42, 407_990_000, 'IRR'),
    offer('مشکی', 0, 34_700_000),
    offer('سبز', 25, 29_000_000),
  ]);
  assert.deepEqual(verifiedHamrahSnapshot(source, slug, phone), {
    price: 40_799_000, quantity: 42, inStock: true, statusText: 'موجود', priceUnit: 'toman', error: null,
  });
});

test('requires an exact model, memory and color even when a product URL exists', () => {
  const source = response([offer('مشکی', 2, 41_000_000, 'IRT', 'سبز')]);
  assert.equal(verifiedHamrahSnapshot(source, slug, phone), null);
  assert.equal(verifiedHamrahSnapshot(source, slug, { ...phone, title: 'Galaxy A07 128/4 GB', color: 'سبز', colorEn: null }), null);
  assert.equal(verifiedHamrahSnapshot(source, slug, { ...phone, title: 'Galaxy A07s 64/4 GB', color: 'سبز', colorEn: null }), null);
  assert.equal(verifiedHamrahSnapshot(source, 'other-product', phone), null);
});

test('independently handles confirmed zero stock and unavailable price data', () => {
  assert.equal(verifiedHamrahSnapshot(response([offer('مشکی', 0, 41_000_000)]), slug, phone)?.inStock, false);
  assert.equal(verifiedHamrahSnapshot(response([offer('مشکی', 5, 41_000_000)], false), slug, phone)?.quantity, 0);
  assert.equal(verifiedHamrahSnapshot(response([offer('مشکی', 5, 0)]), slug, phone), null);
  assert.equal(verifiedHamrahSnapshot(response([offer('مشکی', 5, 41_000_000, 'USD')]), slug, phone), null);
  assert.equal(verifiedHamrahSnapshot({ ...response([offer('مشکی', 5, 41_000_000)]), errors: [{}] }, slug, phone), null);
});

test('accepts only genuine HamrahTel product URLs', () => {
  assert.equal(hamrahProductSlug(new URL('https://hamrahtel.com/products/' + slug + '?source=shop')), slug);
  assert.equal(hamrahProductSlug(new URL('https://hamrahtel.com/products/')), null);
  assert.equal(hamrahProductSlug(new URL('https://hamrahtel.com.example/products/' + slug)), null);
});


test('Exon accepts its explicit color label for a generic local color only', () => {
  const product = {
    name: 'Samsung Galaxy A07 64GB RAM 4',
    attributes: [{
      name: 'سبز تیره (Dark Green)', price: 42_000_000, purchasableQuantity: 2, isPurchasable: true,
      options: [{ groupName: 'رنگ', label: 'سبز' }],
    }],
  };
  const frame = JSON.stringify('1:' + JSON.stringify([null, null, null, { product }]));
  const html = `self.__next_f.push([1,${frame}])`;
  const green = { ...phone, color: 'سبز', colorEn: null };
  assert.equal(verifiedPhoneSnapshot(html, 'exontel.com', green)?.quantity, 2);
  assert.equal(verifiedPhoneSnapshot(html, 'exontel.com', { ...green, colorEn: 'Light Green' }), null);
  assert.equal(verifiedPhoneSnapshot(html, 'exontel.com', { ...green, color: 'سبز روشن' }), null);
});

test('Exon S25 FE Vietnam matches the same capacity when the shop title omits 5G', () => {
  const title = 'Galaxy S25 FE 256/8 GB Vietnam';
  const product = {
    name: 'Samsung Galaxy S25 FE 256GB RAM 8 5G Vietnam',
    attributes: [{ name: 'مشکی (Jetblack)', price: 205_490_000, purchasableQuantity: 3, isPurchasable: true }],
  };
  const frame = JSON.stringify('1:' + JSON.stringify([null, null, null, { product }]));
  assert.equal(verifiedPhoneSnapshot(`self.__next_f.push([1,${frame}])`, 'exontel.com', { ...phone, title })?.price, 205_490_000);
  assert.equal(sameSupplierPhone(product.name, 'Galaxy S25 FE 128/8 GB Vietnam'), false);
  assert.equal(sameSupplierPhone(product.name, 'Galaxy S25 FE 256/8 GB India'), false);
  assert.equal(sameSupplierPhone(product.name, 'Galaxy S25 FE 4G 256/8 GB Vietnam'), false);
});
