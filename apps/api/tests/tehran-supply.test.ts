import assert from 'node:assert/strict';
import test from 'node:test';
import { tehranSupply } from '../src/services/mobile-supplier-prices.js';

const none = { listed: false, tracked: false };

test('a tracking site offer sells that site\'s units in Tehran', () => {
  assert.equal(tehranSupply({ quantity: 3 }, { listed: true, tracked: true }, 5), 3);
});

test('a Telegram list offer has no quantity, so it sells the configured units', () => {
  assert.equal(tehranSupply({ quantity: null }, { listed: true, tracked: false }, 5), 5);
  assert.equal(tehranSupply({ quantity: null }, { listed: true, tracked: true }, 2), 2);
});

test('no offer: a list or a site that read the variant as out of stock empties Tehran', () => {
  assert.equal(tehranSupply(undefined, { listed: true, tracked: false }, 5), 0);
  assert.equal(tehranSupply(undefined, { listed: false, tracked: true }, 5), 0);
});

test('no offer and no answer from any source leaves Tehran stock as it is', () => {
  assert.equal(tehranSupply(undefined, none, 5), null);
});
