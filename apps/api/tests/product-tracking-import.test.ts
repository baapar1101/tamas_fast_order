import assert from 'node:assert/strict';
import test from 'node:test';
import { resolveImportedTrackingLinks } from '../src/services/product-tracking-import.js';

const sites = [
  { id: 15, name: 'اکسون تل', baseUrl: 'https://exontel.com/', isActive: true },
  { id: 18, name: 'همراه‌تل', baseUrl: 'https://hamrahtel.com/', isActive: true },
  { id: 22, name: 'کسری پلاس', baseUrl: 'https://www.tchbusiness.ir/', isActive: true },
];

test('each populated tracking column resolves to the configured site', () => {
  assert.deepEqual(resolveImportedTrackingLinks({
    exonTrackingUrl: 'https://exontel.com/product/42',
    kasraTrackingUrl: 'https://tchbusiness.ir/products/73',
  }, sites), [
    { siteId: 15, url: 'https://exontel.com/product/42' },
    { siteId: 22, url: 'https://tchbusiness.ir/products/73' },
  ]);
  assert.deepEqual(resolveImportedTrackingLinks({}, sites), []);
});

test('reports the correct column for invalid links and inactive tracking sites', () => {
  assert.throws(() => resolveImportedTrackingLinks({ exonTrackingUrl: 'https://hamrahtel.com/product/42' }, sites), /اکسون‌تل.*همین سایت/);
  assert.throws(() => resolveImportedTrackingLinks({ exonTrackingUrl: 'https://exontel.com.example.org/product/42' }, sites), /همین سایت/);
  assert.throws(() => resolveImportedTrackingLinks({ hamrahTrackingUrl: 'javascript:42' }, sites), /همراه‌تل.*معتبر/);
  assert.throws(() => resolveImportedTrackingLinks({ kasraTrackingUrl: 'https://tchbusiness.ir/product/42' }, []), /کسری‌پلاس.*فعال نیست/);
});
