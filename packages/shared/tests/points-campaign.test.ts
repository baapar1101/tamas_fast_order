import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  DEFAULT_POINTS_CAMPAIGN_CONFIG,
  POINTS_LOTTERY_RULE,
  YALDA_CREDIT_RULE,
  YALDA_LOTTERY_PRIZE,
  YALDA_LOTTERY_RULE,
  drawUniform,
  maskPhone,
  parsePointsCampaignConfig,
  pointsCampaignConfigSchema,
  pointsCampaignPhase,
  ticketOwner,
  publicFirstName,
  yaldaLotteryCredit,
  yaldaQualifyingSpend,
  yaldaTicketRanges,
  YALDA_MAXIMUM_CREDIT,
  YALDA_MINIMUM_CREDIT,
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

  it('keeps the generic uniform draw without replacement', () => {
    const people = [{ id: 1, points: 98 }, { id: 2, points: 1 }, { id: 3, points: 0 }];
    assert.deepEqual(people.map((_, index) => drawUniform(people, 1, () => index)[0]!.id), [1, 2, 3]);
    const all = drawUniform(people, 5, (size) => size - 1);
    assert.equal(all.length, 3);
    assert.equal(new Set(all.map((p) => p.id)).size, 3);
    assert.deepEqual(people.map((p) => p.id), [1, 2, 3], 'the original standings retain their order');
    assert.deepEqual(drawUniform([], 3, () => { throw new Error('no tickets'); }), []);
  });

  it('gives one chance per point, and one to an entrant without points', () => {
    const ranges = yaldaTicketRanges([{ id: 1, points: 5 }, { id: 2, points: 2 }, { id: 3, points: 0 }]);
    assert.deepEqual(ranges.map((r) => [r.from, r.to]), [[1, 5], [6, 7], [8, 8]]);
    assert.deepEqual(Array.from({ length: 8 }, (_, i) => ticketOwner(ranges, i + 1)!.id), [1, 1, 1, 1, 1, 2, 2, 3]);
    assert.equal(ticketOwner(ranges, 0), undefined);
    assert.equal(ticketOwner(ranges, 9), undefined);
    assert.deepEqual(yaldaTicketRanges([]), []);
  });

  it('upgrades the upcoming Yalda rules while retaining a historical draw', () => {
    const old = { ...config, theme: 'yalda-1405', lotteryWinners: 1, lotteryPrize: 'جایزه قبلی', rules: `قانون دیگر\n${POINTS_LOTTERY_RULE}` };
    const updated = parsePointsCampaignConfig(JSON.stringify(old));
    assert.equal(updated.lotteryPrize, YALDA_LOTTERY_PRIZE);
    assert.equal(updated.rules, `قانون دیگر\n${YALDA_LOTTERY_RULE}`);
    const live = parsePointsCampaignConfig(JSON.stringify({ ...old, rules: [
      'هر امتیاز یک شانس در قرعه‌کشی است. مشتریانی که تا پایان کمپین حساب فعال داشته باشند، حتی بدون امتیاز، یک شانس دارند.',
      'اعتبار قرعه‌کشی فقط برای سبدهای غیرموبایلی و تا پایان ۳۰ دی قابل استفاده است.',
    ].join('\n') }));
    assert.equal(live.rules, `${YALDA_LOTTERY_RULE}\n${YALDA_CREDIT_RULE}`);
    const incorrect = parsePointsCampaignConfig(JSON.stringify({ ...old,
      lotteryPrize: 'یک برنده ۵ میلیون تومان اعتبار هدیه در کیف پول تماس پی می‌گیرد.',
      rules: 'شارژ ۲۵٪ و جایزهٔ قرعه‌کشی بعد از پایان جشنواره به کیف پول تماس پی اضافه می‌شود و تا پایان ۳۰ دی برای خرید کالای غیرموبایلی از تماس مارکت قابل استفاده است.',
    }));
    assert.equal(incorrect.lotteryPrize, YALDA_LOTTERY_PRIZE);
    assert.equal(incorrect.rules, YALDA_CREDIT_RULE);
    const drawn = { ...old, draw: { drawnAt: config.endsAt, entrants: 1, totalPoints: 10, lotteryMode: 'all-customers', winners: [] } };
    assert.deepEqual(parsePointsCampaignConfig(JSON.stringify(drawn)), drawn);
  });

  it('awards 25% of the draw winner’s net non-mobile purchases', () => {
    const netNonMobile = yaldaQualifyingSpend(3_000_000, 4_000_000, 200_000);
    assert.equal(netNonMobile, 2_850_000);
    assert.equal(yaldaLotteryCredit(netNonMobile), 712_500);
    assert.equal(yaldaLotteryCredit(yaldaQualifyingSpend(0, 4_000_000, 200_000)), YALDA_MINIMUM_CREDIT, 'phones only');
    assert.equal(yaldaQualifyingSpend(100, 100, 120), 0);
    assert.equal(yaldaLotteryCredit(11), 2);
    assert.equal(yaldaLotteryCredit(99_999_996), 24_999_999, 'just under the ceiling');
    assert.equal(yaldaLotteryCredit(100_000_000), YALDA_MAXIMUM_CREDIT);
    assert.equal(yaldaLotteryCredit(276_705_000), YALDA_MAXIMUM_CREDIT, 'never above the ceiling');
  });
});
