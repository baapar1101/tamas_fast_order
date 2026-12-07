import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  DEFAULT_POINTS_CAMPAIGN_CONFIG,
  drawUniform,
  maskPhone,
  parsePointsCampaignConfig,
  pointsCampaignConfigSchema,
  pointsCampaignPhase,
  publicFirstName,
  yaldaLotteryCredit,
  yaldaQualifyingSpend,
} from '../src/points-campaign.js';

describe('points campaign', () => {
  const config = { ...DEFAULT_POINTS_CAMPAIGN_CONFIG, enabled: true, startsAt: '2026-12-10T20:30:00.000Z', endsAt: '2026-12-20T20:30:00.000Z' };

  it('moves through its phases', () => {
    assert.equal(pointsCampaignPhase({ ...config, enabled: false }), 'off');
    assert.equal(pointsCampaignPhase({ ...config, startsAt: null }), 'unscheduled');
    assert.equal(pointsCampaignPhase(config, new Date('2026-12-01T00:00:00Z')), 'upcoming');
    assert.equal(pointsCampaignPhase(config, new Date('2026-12-15T00:00:00Z')), 'running');
    assert.equal(pointsCampaignPhase(config, new Date('2026-12-20T20:30:00Z')), 'ended');
  });

  it('falls back to the default on broken settings', () => {
    assert.deepEqual(parsePointsCampaignConfig('{'), DEFAULT_POINTS_CAMPAIGN_CONFIG);
    assert.equal(parsePointsCampaignConfig(JSON.stringify(config)).enabled, true);
  });

  it('requires exactly one lottery winner for Yalda', () => {
    const yalda = { ...config, theme: 'yalda-1405' };
    assert.equal(pointsCampaignConfigSchema.safeParse({ ...yalda, lotteryWinners: 1 }).success, true);
    assert.equal(pointsCampaignConfigSchema.safeParse({ ...yalda, lotteryWinners: 0 }).success, false);
    assert.equal(pointsCampaignConfigSchema.safeParse({ ...yalda, lotteryWinners: 11 }).success, false);
    assert.equal(pointsCampaignConfigSchema.safeParse({ ...config, lotteryWinners: 11 }).success, true);
  });

  it('shows only a first name and a masked phone', () => {
    assert.equal(maskPhone('09121234567'), '0912***4567');
    assert.equal(publicFirstName('  علی رضایی '), 'علی');
    assert.equal(publicFirstName(''), 'همکار');
  });

  it('gives zero-point customers and the leader the same chance in the separate draw', () => {
    const people = [{ id: 1, points: 98 }, { id: 2, points: 1 }, { id: 3, points: 0 }];
    assert.deepEqual(people.map((_, index) => drawUniform(people, 1, () => index)[0]!.id), [1, 2, 3]);
    const all = drawUniform(people, 5, (size) => size - 1);
    assert.equal(all.length, 3);
    assert.equal(new Set(all.map((p) => p.id)).size, 3);
    assert.deepEqual(people.map((p) => p.id), [1, 2, 3], 'the original standings retain their order');
    assert.deepEqual(drawUniform([], 3, () => { throw new Error('no tickets'); }), []);
  });

  it('calculates the Yalda wallet prize on net non-mobile purchases', () => {
    const netNonMobile = yaldaQualifyingSpend(3_000_000, 4_000_000, 200_000);
    assert.equal(netNonMobile, 2_850_000);
    assert.equal(yaldaLotteryCredit(netNonMobile), 712_500);
    assert.equal(yaldaLotteryCredit(yaldaQualifyingSpend(0, 4_000_000, 200_000)), 0);
    assert.equal(yaldaQualifyingSpend(100, 100, 120), 0);
    assert.equal(yaldaLotteryCredit(11), 2);
  });
});
