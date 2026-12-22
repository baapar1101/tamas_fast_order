import { test } from 'node:test';
import assert from 'node:assert/strict';
import { retryImport } from '../src/lib/retryImport.ts';

test('a chunk that fails to load is fetched again', async () => {
  let calls = 0;
  const value = await retryImport(async () => {
    calls += 1;
    if (calls < 3) throw new TypeError('Failed to fetch dynamically imported module');
    return 'ok';
  }, [0, 0, 0]);
  assert.equal(value, 'ok');
  assert.equal(calls, 3);
});

test('after the last try the error is passed on', async () => {
  let calls = 0;
  await assert.rejects(retryImport(async () => { calls += 1; throw new Error('down'); }, [0, 0]), /down/);
  assert.equal(calls, 3);
});
