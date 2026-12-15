import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_RANK_SMS, fillRankTemplate, inSendingHours, parseRankSmsConfig, planRankMessages, rankSmsConfigSchema, tehranHour } from '../src/services/campaign-rank-sms.js';

const row = (userId: number, points: number, name = `n${userId}`) => ({ userId, points, name, phone: `0912000000${userId}` });
const board = [row(1, 500, 'صدرا رضایی'), row(2, 456, 'امیر'), row(3, 340), row(4, 200), row(5, 100)];

test('templates fill name, gap and rank in Persian digits', () => {
  assert.equal(fillRankTemplate('{نام} {اختلاف_امتیاز} {رتبه_جدید}', { name: 'امیر', gap: 1250, rank: 4 }), 'امیر ۱٬۲۵۰ ۴');
});

test('first run: top three get their own texts, the rest a congratulation', () => {
  const plan = planRankMessages(board, new Map(), { ...DEFAULT_RANK_SMS, maxRank: 4 });
  assert.deepEqual(plan.messages.map(m => [m.userId, m.kind, m.rank]), [[1, 'first', 1], [2, 'second', 2], [3, 'third', 3], [4, 'promoted', 4]]);
  assert.match(plan.messages[0]!.body, /^🏆 صدرا عزیز، فعلاً صدرنشین/);
  assert.match(plan.messages[1]!.body, /فقط ۴۴ امتیاز تا صدرنشینی/);
  assert.match(plan.messages[2]!.body, /فقط ۱۶۰ امتیاز تا رتبه اول/);
  assert.match(plan.messages[3]!.body, /به رتبه ۴ جشنواره/);
  assert.deepEqual(plan.silent, []);
});

test('nobody hears twice about the same rank', () => {
  const notified = new Map([[1, 1], [2, 2], [3, 3], [4, 4], [5, 5]]);
  assert.deepEqual(planRankMessages(board, notified, DEFAULT_RANK_SMS), { messages: [], silent: [] });
});

test('a swap at the top re-sends both texts; a drop below third is only recorded', () => {
  const swapped = [row(2, 600), row(1, 500), row(4, 400), row(3, 340), row(5, 100)];
  const plan = planRankMessages(swapped, new Map([[1, 1], [2, 2], [3, 3], [4, 4], [5, 5]]), DEFAULT_RANK_SMS);
  assert.deepEqual(plan.messages.map(m => [m.userId, m.kind]), [[2, 'first'], [1, 'second'], [4, 'third']]);
  assert.match(plan.messages[1]!.body, /فقط ۱۰۰ امتیاز/);
  assert.deepEqual(plan.silent, [{ userId: 3, rank: 4 }]);
});

test('climbing inside the watched ranks is congratulated, beyond them nothing happens', () => {
  const climbed = [row(1, 500), row(2, 456), row(3, 340), row(5, 300), row(4, 200)];
  const plan = planRankMessages(climbed, new Map([[1, 1], [2, 2], [3, 3], [4, 4], [5, 5]]), DEFAULT_RANK_SMS);
  assert.deepEqual(plan.messages.map(m => [m.userId, m.kind, m.rank]), [[5, 'promoted', 4]]);
  assert.deepEqual(plan.silent, [{ userId: 4, rank: 5 }]);
  const narrow = planRankMessages(climbed, new Map(), { ...DEFAULT_RANK_SMS, maxRank: 3 });
  assert.equal(narrow.messages.length, 3);
});

test('sending hours follow Tehran time (UTC+3:30)', () => {
  assert.equal(tehranHour(new Date('2026-12-15T05:30:00Z')), 9);
  assert.equal(tehranHour(new Date('2026-12-15T20:29:00Z')), 23);
  assert.equal(inSendingHours(DEFAULT_RANK_SMS, new Date('2026-12-15T05:29:00Z')), false);
  assert.equal(inSendingHours(DEFAULT_RANK_SMS, new Date('2026-12-15T05:30:00Z')), true);
  assert.equal(inSendingHours(DEFAULT_RANK_SMS, new Date('2026-12-15T18:29:00Z')), true);
  assert.equal(inSendingHours(DEFAULT_RANK_SMS, new Date('2026-12-15T18:30:00Z')), false);
});

test('stored settings fall back to defaults and stay off unless switched on', () => {
  assert.equal(parseRankSmsConfig(null).enabled, false);
  assert.equal(parseRankSmsConfig('not json').enabled, false);
  assert.equal(parseRankSmsConfig(JSON.stringify({ enabled: true })).enabled, true);
  assert.equal(rankSmsConfigSchema.safeParse({ ...DEFAULT_RANK_SMS, startHour: 22, endHour: 9 }).success, false);
});
