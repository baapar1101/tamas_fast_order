import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { parseHandoffFragment, sha256Hex } from '../src/lib/handoff';

test('the challenge is the hex SHA-256 the API checks the verifier against', async () => {
  const verifier = 'tamas-pay-verifier-0123456789-abcdefghijk';
  assert.equal(await sha256Hex(verifier), createHash('sha256').update(verifier, 'utf8').digest('hex'));
});

test('the shop fragment yields the code and a same-site return path only', () => {
  assert.deepEqual(parseHandoffFragment('#code=abc123&next=%2Fcredit'), { code: 'abc123', next: '/credit' });
  assert.deepEqual(parseHandoffFragment('#code=abc123&next=https%3A%2F%2Fevil.example'), { code: 'abc123', next: '/' });
  assert.equal(parseHandoffFragment('#next=%2Fcredit'), null);
  assert.equal(parseHandoffFragment(''), null);
});
