import assert from 'node:assert/strict';
import test from 'node:test';
import { parsePayCheckoutDraft, safeSitePath, serializePayCheckoutDraft } from '../src/pay-site.js';

const line = {
  key: 'P1::kerman', productId: 'P1', title: 'کابل شارژ', color: null, colorCode: null,
  imageUrl: '/uploads/p1.webp', price: 120_000, qty: 3, warehouse: 'kerman' as const, maxStock: 40,
};

test('a checkout draft survives the trip from the shop to Tamas Pay', () => {
  const now = Date.now();
  const raw = serializePayCheckoutDraft({ lines: [line], note: 'ارسال فوری', createdAt: now, attribution: { source: 'instagram', capturedAt: now } });
  const draft = parsePayCheckoutDraft(new URLSearchParams(new URLSearchParams({ cart: raw }).toString()).get('cart'), now);
  assert.ok(draft);
  assert.equal(draft.lines[0]?.title, 'کابل شارژ');
  assert.equal(draft.note, 'ارسال فوری');
  assert.equal(draft.attribution?.source, 'instagram');
});

test('broken, empty or stale drafts are refused', () => {
  const now = Date.now();
  assert.equal(parsePayCheckoutDraft(null), null);
  assert.equal(parsePayCheckoutDraft('{not json'), null);
  assert.equal(parsePayCheckoutDraft(serializePayCheckoutDraft({ lines: [], note: '', createdAt: now }), now), null);
  assert.equal(parsePayCheckoutDraft(serializePayCheckoutDraft({ lines: [{ ...line, qty: 0 }], note: '', createdAt: now }), now), null);
  assert.equal(parsePayCheckoutDraft(serializePayCheckoutDraft({ lines: [line], note: '', createdAt: now - 2 * 86_400_000 }), now), null);
});

test('return paths never leave the site', () => {
  assert.equal(safeSitePath('/checkout'), '/checkout');
  assert.equal(safeSitePath('//evil.example/x'), '/');
  assert.equal(safeSitePath('javascript:alert(1)'), '/');
  assert.equal(safeSitePath(42), '/');
});
