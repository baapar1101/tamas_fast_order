import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  buildStatement,
  chequeKey,
  currentFiscalYear,
  partyMobiles,
  persianText,
  rialToToman,
  sepidarMobile,
  uniqueMatchMobiles,
} from '../src/services/sepidar/model.js';

test('Sepidar phones fold to 09… mobiles; landlines are dropped', () => {
  assert.equal(sepidarMobile('09121234567'), '09121234567');
  assert.equal(sepidarMobile('۰۹۱۲۱۲۳۴۵۶۷'), '09121234567');
  assert.equal(sepidarMobile('+98 912 123 4567'), '09121234567');
  assert.equal(sepidarMobile('9121234567'), '09121234567');
  assert.equal(sepidarMobile('03432123456'), '');
  assert.equal(sepidarMobile('32123456'), '');
  assert.deepEqual(
    partyMobiles([
      { phone: '09350000000', isMain: false },
      { phone: '09121234567', isMain: true },
      { phone: '0912 123 4567', isMain: false },
      { phone: '03432123456', isMain: false },
    ]),
    ['09121234567', '09350000000'],
  );
});

test('a mobile on two Sepidar parties never matches automatically', () => {
  const result = uniqueMatchMobiles([
    { partyId: 1, mobiles: ['09120000001', '09120000009'] },
    { partyId: 2, mobiles: ['09120000002', '09120000009'] },
    { partyId: 3, mobiles: [] },
  ]);
  assert.deepEqual(result.get(1), ['09120000001']);
  assert.deepEqual(result.get(2), ['09120000002']);
  assert.deepEqual(result.get(3), []);
});

test('statement: opening first, running balance in toman, debit and credit split', () => {
  const view = buildStatement([
    { date: '2026-04-01T00:00:00.000Z', recordType: 3, number: 7, amountRial: -30_000_000, entityId: 70 },
    { date: '2026-03-21T00:00:00.000Z', recordType: 29, number: null, amountRial: 10_000_000, entityId: null },
    { date: '2026-03-25T00:00:00.000Z', recordType: 1, number: 5, amountRial: 50_000_000, entityId: 50 },
  ]);
  assert.equal(view.opening, 1_000_000);
  assert.deepEqual(view.lines.map((l) => [l.kind, l.debit, l.credit, l.balance]), [
    ['فاکتور فروش', 5_000_000, 0, 6_000_000],
    ['دریافت', 0, 3_000_000, 3_000_000],
  ]);
  assert.equal(view.debit, 5_000_000);
  assert.equal(view.credit, 3_000_000);
  assert.equal(view.closing, 3_000_000);
});

test('rials to toman, fiscal year and cheque identity', () => {
  assert.equal(rialToToman(1_259_300_000), 125_930_000);
  assert.equal(rialToToman(null), 0);
  const years = [
    { id: 1, title: '1404', start: '2025-03-21T00:00:00.000Z', end: '2026-03-20T00:00:00.000Z' },
    { id: 4, title: '1405', start: '2026-03-21T00:00:00.000Z', end: '2027-03-20T00:00:00.000Z' },
  ];
  assert.equal(currentFiscalYear(years, new Date('2026-12-25T10:00:00Z'))?.title, '1405');
  assert.equal(currentFiscalYear(years, new Date('2026-03-20T20:00:00Z'))?.title, '1404');
  assert.equal(currentFiscalYear(years, new Date('2028-01-01T00:00:00Z'))?.title, '1405');
  assert.equal(chequeKey(' 123/456 ', 1_000_000.4), chequeKey('123456', 1_000_000));
  assert.equal(persianText('علي  كاظمي'), 'علی کاظمی');
});
