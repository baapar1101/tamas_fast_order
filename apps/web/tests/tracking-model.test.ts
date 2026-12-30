import assert from 'node:assert/strict';
import test from 'node:test';
import type { TrackingComparisonRowDTO, TrackingOfferDTO } from '@tamas/shared';
import { matchesFilter, matchesSearch, priceEffect, resultingPrice } from '../src/admin/components/tracking/trackingModel';

const offer = (over: Partial<TrackingOfferDTO>): TrackingOfferDTO => ({
  linkId: 1, siteId: 1, itemId: 10, url: 'https://example.com', siteTitle: 'Galaxy A17', siteColor: 'مشکی', price: 100, sellPrice: 110,
  inStock: true, quantity: 2, checkedAt: null, error: null, source: 'auto', confidence: 100, reason: null, drivesPrice: false, ...over,
});
const row = (over: Partial<TrackingComparisonRowDTO>): TrackingComparisonRowDTO => ({
  id: 1, productId: '01010113073', title: 'Galaxy A17 128/4 GB', color: 'مشکی', colorEn: 'Black', price: 120, tehranStock: 1, active: true, offers: [], gaps: [], ...over,
} as TrackingComparisonRowDTO);

test('our resulting price is the cheapest offer that is in stock, priced and free of errors', () => {
  assert.equal(resultingPrice([offer({ sellPrice: 130 }), offer({ sellPrice: 110 }), offer({ sellPrice: 90, inStock: false }), offer({ sellPrice: 80, error: 'خطا' }), offer({ sellPrice: 70, itemId: null })]), 110);
  assert.equal(resultingPrice([offer({ sellPrice: null })]), null);
});

test('the price warning counts only the links that already drive or are being switched on', () => {
  const rows = [
    row({ id: 1, offers: [offer({ linkId: 1, sellPrice: 110 }), offer({ linkId: 2, sellPrice: 50 })] }),
    row({ id: 2, offers: [offer({ linkId: 3, sellPrice: 200 })] }),
    row({ id: 3, offers: [offer({ linkId: 4, sellPrice: 90 }), offer({ linkId: 5, sellPrice: 120, drivesPrice: true })], price: 120 }),
    row({ id: 4, active: false, offers: [offer({ linkId: 6, sellPrice: 10 })] }),
  ];
  assert.deepEqual(priceEffect(rows, new Set([1, 3, 6])), { products: 3, changes: 2, up: 1, down: 1 });
  assert.deepEqual(priceEffect(rows, new Set([4])), { products: 1, changes: 1, up: 0, down: 1 });
});

test('filters separate matched, watch-only, failing and unmatched phones', () => {
  const watched = row({ offers: [offer({})] });
  const failing = row({ offers: [offer({ itemId: null, error: 'این مدل پیدا نشد' })] });
  assert.equal(matchesFilter(watched, 'watch_only'), true);
  assert.equal(matchesFilter(watched, 'unmatched'), false);
  assert.equal(matchesFilter(failing, 'errors'), true);
  assert.equal(matchesFilter(failing, 'unmatched'), true);
  assert.equal(matchesFilter(failing, 'watch_only'), false);
});

test('search reads Persian digits and Arabic letters', () => {
  assert.equal(matchesSearch(row({}), 'a۱۷ مشكي'), true);
  assert.equal(matchesSearch(row({}), 'a17 آبی'), false);
});
