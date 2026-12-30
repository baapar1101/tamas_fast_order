import assert from 'node:assert/strict';
import test from 'node:test';
import { matchRows, readRetryDue, supplierProblem, type MatchTarget } from '../src/services/suppliers.js';
import { alertDue, readFailureOf } from '../src/services/supplier-alerts.js';
import { supplierMatchKey } from '../src/services/supplier-matching.js';
import { phoneOfRow, rowContradictsPhone, rowPhoneKey, rowPricesPhone } from '../src/services/supplier-phone-match.js';
import { isOriginalFileFor, type ChannelPost } from '../src/services/supplier-telegram.js';
import { tehranSupply } from '../src/services/mobile-supplier-prices.js';

const phone = (id: number, title: string, color: string, over: Partial<MatchTarget> = {}): MatchTarget =>
  ({ id, title, color, colorEn: null, model: null, phone: true, active: true, ...over });
const row = (section: string, title: string, color: string) => ({ section, title, color });

/* ------------------------------ Matching ------------------------------ */

const shop = [
  phone(1, 'Galaxy A17 128/6 GB Vietnam', 'مشکی'), phone(2, 'Galaxy A17 128/6 GB Vietnam', 'خاکستری'),
  phone(3, 'Redmi Note 17 256/8 GB Global', 'مشکی'), phone(4, 'Galaxy A07 128/6 GB', 'سبز'),
  phone(5, 'Galaxy A07 128/4 GB - Big Box', 'بنفش'),
];

test('a list row reads like a site title: family from the heading, region out of the colour cell', () => {
  assert.deepEqual(phoneOfRow(row('GALAXY A', 'A17 6/128 4G', 'Black Vietnam')), { title: 'galaxy a17 6/128 4g vietnam', color: 'black' });
  assert.deepEqual(phoneOfRow(row('XIAOMI', 'Note 17 8/256 4G', 'Teal')), { title: 'redmi note 17 8/256 4g', color: 'teal' });
  assert.deepEqual(phoneOfRow(row('POCO', 'Poco C71 4/64 4G', 'Gold')), { title: 'poco c71 4/64 4g', color: 'gold' });
  assert.equal(phoneOfRow(row('GALAXY S', 'S26 Ultra 12/512 5G', 'Skyblue viet')).color, 'skyblue');
});

test('an exact row is matched at once; a differently worded one only becomes a suggestion', () => {
  const [exact, worded] = matchRows([row('GALAXY A', 'A07 6/128', 'Green'), row('GALAXY A', 'A17 6/128 4G', 'Black Vietnam')], [], shop);
  assert.deepEqual([exact!.productDbId, exact!.matchSource, exact!.suggestedProductDbId], [4, 'auto', null]);
  assert.deepEqual([worded!.productDbId, worded!.approved, worded!.suggestedProductDbId, worded!.suggestionCertain], [null, false, 1, true]);
});

test('doubts are named, and another storage, region or colour is never suggested', () => {
  const [bigBox, storage, region, colour] = matchRows([
    row('GALAXY A', 'A07 4/128 4G', 'violet'), row('GALAXY A', 'A17 8/256 4G', 'Black Vietnam'),
    row('GALAXY A', 'A17 6/128', 'Black India'), row('GALAXY A', 'A17 6/128', 'Pink Vietnam'),
  ], [], shop);
  assert.deepEqual([bigBox!.suggestedProductDbId, bigBox!.suggestionCertain], [5, false]);
  assert.match(bigBox!.suggestionReason, /اقلام همراه/);
  for (const none of [storage, region, colour]) assert.deepEqual([none!.productDbId, none!.suggestedProductDbId], [null, null]);
});

test('an approval holds for later lists that word the row differently, but not for another phone', () => {
  const approved = row('GALAXY A', 'A17 6/128 4G', 'Black Vietnam');
  const links = [{ matchKey: supplierMatchKey(approved), productDbId: 1, approved: true }];
  const [same, reworded, other] = matchRows([approved, row('SAMSUNG', 'A17 4G 128/6', 'black vietnam'), row('GALAXY A', 'A17 6/128 4G', 'Grey Vietnam')], links, shop);
  assert.deepEqual([same!.productDbId, same!.approved], [1, true]);
  assert.deepEqual([reworded!.productDbId, reworded!.approved], [1, true]);
  assert.deepEqual([other!.productDbId, other!.suggestedProductDbId], [null, 2]);
});

test('an old hand-made link that never priced anything still needs approval; an ignored row stays ignored', () => {
  const linked = row('GALAXY A', 'A17 6/128 4G', 'Black Vietnam');
  const ignored = row('GALAXY A', 'A17 6/128 4G', 'Grey Vietnam');
  const [old, skip] = matchRows([linked, ignored], [
    { matchKey: supplierMatchKey(linked), productDbId: 1, approved: false }, { matchKey: supplierMatchKey(ignored), productDbId: null, approved: false },
  ], shop);
  assert.deepEqual([old!.productDbId, old!.approved, old!.suggestedProductDbId], [1, false, 1]);
  assert.deepEqual([skip!.productDbId, skip!.matchSource, skip!.suggestedProductDbId], [null, 'manual', null]);
});

test('a phone that already has its row is not suggested for a second one', () => {
  const matches = matchRows([row('GALAXY A', 'A07 6/128', 'Green'), row('GALAXY A', 'A07 6/128 4G', 'Green')], [], shop);
  assert.equal(matches.filter((match) => match.suggestedProductDbId === 4).length, 0);
});

test('only an approval lets a differently worded row price a phone, and never against its memory or colour', () => {
  const worded = row('GALAXY A', 'A17 6/128 4G', 'Black Vietnam');
  assert.equal(rowPricesPhone({ ...worded, approved: false }, shop[0]!), false);
  assert.equal(rowPricesPhone({ ...worded, approved: true }, shop[0]!), true);
  assert.equal(rowPricesPhone({ ...worded, approved: true }, shop[1]!), false);
  assert.equal(rowPricesPhone({ ...worded, approved: true }, phone(9, 'Galaxy A17 256/8 GB Vietnam', 'مشکی')), false);
  assert.equal(rowContradictsPhone(row('POCO', 'Poco X7 512/12 5G', 'Black'), phone(9, 'Poco X7 4G 512/12 GB Global', 'مشکی')), true);
  assert.equal(rowPhoneKey(row('GALAXY A', 'A06', '')), null);
});

/* ------------------------------ Channel files ------------------------------ */

test('the «sales closed» sticker and small pictures are not the list\'s original file', () => {
  const list = { postedAt: new Date('2026-12-30T16:30:00Z'), telegramMessageId: 27620 };
  const file = (over: Partial<ChannelPost>): ChannelPost =>
    ({ id: 27628, date: new Date('2026-12-30T17:00:00Z'), caption: '', kind: 'document', mimeType: 'image/png', ...over });
  assert.equal(isOriginalFileFor(file({ mimeType: 'image/webp', sticker: true, longSide: 512 }), list), false);
  assert.equal(isOriginalFileFor(file({ mimeType: 'image/webp', longSide: 512 }), list), false);
  assert.equal(isOriginalFileFor(file({ longSide: 2560 }), list), true);
  assert.equal(isOriginalFileFor(file({}), list), true);
});

/* ------------------------------ Age, retries and alerts ------------------------------ */

const now = new Date('2026-12-30T20:00:00Z');
const hoursAgo = (hours: number) => new Date(now.getTime() - hours * 3_600_000);
const since = hoursAgo(48);

test('an expired list empties the stock it gave, unless a site that prices the phone could not be read', () => {
  assert.equal(tehranSupply(undefined, { listed: false, tracked: false, expired: true }, 5), 0);
  assert.equal(tehranSupply(undefined, { listed: false, tracked: false, expired: true, unread: true }, 5), null);
  assert.equal(tehranSupply({ quantity: 2 }, { listed: false, tracked: true, expired: true }, 5), 2);
});

test('an unread list is tried again while money is missing, but a few times only when the picture is the problem', () => {
  const list = { extractedAt: null, failure: 'credit', readAttempts: 40, lastAttemptAt: hoursAgo(1), postedAt: hoursAgo(5) };
  assert.equal(readRetryDue(list, now, since), true);
  assert.equal(readRetryDue({ ...list, lastAttemptAt: hoursAgo(0.2) }, now, since), false);
  assert.equal(readRetryDue({ ...list, failure: 'read' }, now, since), false);
  assert.equal(readRetryDue({ ...list, failure: 'read', readAttempts: 1 }, now, since), true);
  assert.equal(readRetryDue({ ...list, postedAt: hoursAgo(60) }, now, since), false);
  assert.equal(readRetryDue({ ...list, extractedAt: hoursAgo(4) }, now, since), false);
});

test('the reason of a failed reading decides what the team is told', () => {
  assert.equal(readFailureOf('سرویس هوش مصنوعی (مدل x) خطای 402 داد: wallet is negative'), 'credit');
  assert.equal(readFailureOf('سرویس هوش مصنوعی خطای 401 داد: invalid x-api-key'), 'config');
  assert.equal(readFailureOf('هوش مصنوعی هیچ ردیفی از لیست نخواند.'), 'read');

  const failed = { extractedAt: null, status: 'failed', failure: 'credit', readAttempts: 1 };
  assert.equal(supplierProblem(failed, hoursAgo(5), false, since), 'credit');
  assert.equal(supplierProblem({ ...failed, failure: 'read' }, hoursAgo(5), false, since), null);
  assert.equal(supplierProblem({ ...failed, failure: 'read', readAttempts: 2 }, hoursAgo(5), false, since), 'read');
  const good = { extractedAt: hoursAgo(5), status: 'ready', failure: null, readAttempts: 1 };
  assert.equal(supplierProblem(good, hoursAgo(5), false, since), null);
  assert.equal(supplierProblem(good, hoursAgo(60), false, since), 'stale');
  assert.equal(supplierProblem(good, hoursAgo(5), true, since), 'channel');
  assert.equal(supplierProblem(undefined, null, false, since), null);
});

test('a lasting problem is repeated twice a day, a new one is told at once', () => {
  assert.equal(alertDue({ alertKind: null, alertedAt: null }, 'credit', now), true);
  assert.equal(alertDue({ alertKind: 'credit', alertedAt: hoursAgo(2) }, 'credit', now), false);
  assert.equal(alertDue({ alertKind: 'credit', alertedAt: hoursAgo(13) }, 'credit', now), true);
  assert.equal(alertDue({ alertKind: 'credit', alertedAt: hoursAgo(2) }, 'stale', now), true);
});
