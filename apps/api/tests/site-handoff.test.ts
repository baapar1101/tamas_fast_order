import assert from 'node:assert/strict';
import test from 'node:test';
import { sha256 } from '../src/lib/hash.js';
import { isTrustedBrowserOrigin, paymentReturnUrl, safeSitePath } from '../src/lib/sites.js';
import { handoffMarker, handoffVerifierMatches, isValidHandoffChallenge, siteHandoffHash } from '../src/services/site-handoff.js';

const prod = { publicSiteUrl: 'https://tamasmarket.com', paySiteUrl: 'https://pay.tamasmarket.com', corsOrigins: ['http://localhost:5173'], isProd: true };

test('cookie writes are trusted from the shop and Tamas Pay only', () => {
  assert.equal(isTrustedBrowserOrigin('https://tamasmarket.com', prod), true);
  assert.equal(isTrustedBrowserOrigin('https://pay.tamasmarket.com', prod), true);
  assert.equal(isTrustedBrowserOrigin('https://attacker.invalid', prod), false);
  assert.equal(isTrustedBrowserOrigin(undefined, prod), false);
  // Dev servers count only outside production.
  assert.equal(isTrustedBrowserOrigin('http://localhost:5173', prod), false);
  assert.equal(isTrustedBrowserOrigin('http://localhost:5173', { ...prod, isProd: false }), true);
  // Without a Tamas Pay domain nothing extra is trusted.
  assert.equal(isTrustedBrowserOrigin('https://pay.tamasmarket.com', { ...prod, paySiteUrl: null }), false);
});

test('gateway returns go to Tamas Pay when configured, else the shop paths as before', () => {
  assert.equal(
    paymentReturnUrl('order', { status: 'success', orderId: 12, trackingCode: 'T9' }, null),
    '/payment/result?status=success&orderId=12&trackingCode=T9',
  );
  assert.equal(paymentReturnUrl('wallet', { status: 'failed', orderId: null }, null), '/wallet?status=failed&orderId=');
  assert.equal(
    paymentReturnUrl('order', { status: 'failed', error: 'server_error' }, 'https://pay.tamasmarket.com'),
    'https://pay.tamasmarket.com/result?status=failed&error=server_error',
  );
  assert.equal(paymentReturnUrl('wallet', { status: 'success' }, 'https://pay.tamasmarket.com'), 'https://pay.tamasmarket.com/wallet?status=success');
});

test('handoff return paths stay on the site', () => {
  assert.equal(safeSitePath('/credit?tab=cheques'), '/credit?tab=cheques');
  assert.equal(safeSitePath('//attacker.invalid'), '/');
  assert.equal(safeSitePath('https://attacker.invalid'), '/');
  assert.equal(safeSitePath('/\\attacker.invalid'), '/');
  assert.equal(safeSitePath(undefined), '/');
});

test('a handoff code is bound to its verifier and never doubles as a session token', () => {
  const verifier = 'v'.repeat(43);
  const challenge = sha256(verifier);
  assert.equal(isValidHandoffChallenge(challenge), true);
  assert.equal(isValidHandoffChallenge('not-a-hash'), false);
  const marker = handoffMarker(challenge);
  assert.equal(handoffVerifierMatches(marker, verifier), true);
  assert.equal(handoffVerifierMatches(marker, 'w'.repeat(43)), false);
  assert.equal(handoffVerifierMatches('Mozilla/5.0', verifier), false);
  assert.equal(handoffVerifierMatches(marker, 'short'), false);
  // resolveSession looks tokens up by sha256(token); codes are stored under a prefixed hash.
  assert.notEqual(siteHandoffHash('some-code'), sha256('some-code'));
});
