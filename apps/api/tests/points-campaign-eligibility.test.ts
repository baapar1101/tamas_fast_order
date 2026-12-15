import assert from 'node:assert/strict';
import test from 'node:test';
import { DEFAULT_POINTS_CAMPAIGN_CONFIG } from '@tamas/shared';
import { checkoutCampaignAt } from '../src/services/points-campaign.js';

test('Yalda points apply to every line, phones included, only inside the scheduled window', () => {
  const config = {
    ...DEFAULT_POINTS_CAMPAIGN_CONFIG,
    enabled: true,
    theme: 'yalda-1405' as const,
    startsAt: '2026-12-11T21:30:00.000Z',
    endsAt: '2026-12-26T20:29:00.000Z',
  };
  const running = checkoutCampaignAt(config, new Date('2026-12-12T09:00:00Z'));
  assert.equal(running.pointsFor(50), 50);
  assert.equal(running.pointsFor(12.7), 12);
  assert.equal(checkoutCampaignAt(config, new Date('2026-12-11T21:00:00Z')).pointsFor(50), 0, 'before the start');
  assert.equal(checkoutCampaignAt(config, new Date(config.endsAt)).pointsFor(50), 0, 'after the end');
  assert.equal(checkoutCampaignAt({ ...config, theme: undefined }, new Date('2026-12-12T09:00:00Z')).pointsFor(50), 50);
});
