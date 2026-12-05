import assert from 'node:assert/strict';
import { test } from 'node:test';
import { releasePointsCampaignWaiters, waitForPointsCampaignChange } from '../src/services/points-campaign.js';

// The unit-test database is unreachable, so no revision is ever computed:
// these cover how a waiting live request ends without a change.

test('a live request answers with the known revision at its deadline', async () => {
  const started = Date.now();
  const rev = await waitForPointsCampaignChange('abc', new AbortController().signal, 60);
  assert.equal(rev, 'abc');
  assert.ok(Date.now() - started >= 50);
});

test('a live request ends as soon as the customer leaves the page', async () => {
  const controller = new AbortController();
  const pending = waitForPointsCampaignChange('abc', controller.signal, 10_000);
  controller.abort();
  assert.equal(await pending, 'abc');
});

test('shutting down answers every waiting request at once', async () => {
  const signal = new AbortController().signal;
  const pending = Promise.all([
    waitForPointsCampaignChange('a', signal, 10_000),
    waitForPointsCampaignChange('b', signal, 10_000),
  ]);
  releasePointsCampaignWaiters();
  assert.deepEqual(await pending, ['a', 'b']);
});
