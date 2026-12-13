import assert from 'node:assert/strict';
import test from 'node:test';
import { creditApprovalRequired, creditPart, creditRefusal, planAllowed, type CreditStanding } from '../src/services/credit-standing.js';

const approved: CreditStanding = { status: 'active', approved: true, limit: 100_000_000, used: 30_000_000, remaining: 70_000_000 };
const pending: CreditStanding = { status: 'pending', approved: false, limit: 0, used: 0, remaining: 0 };
const noFile: CreditStanding = { status: null, approved: false, limit: 0, used: 0, remaining: 0 };
const noLimit: CreditStanding = { status: 'active', approved: false, limit: 0, used: 0, remaining: 0 };

test('only the part paid later counts against credit', () => {
  assert.equal(creditPart(null), 0);
  assert.equal(creditPart({ kind: 'cash', finalAmount: 10_000_000, upfrontAmount: 10_000_000 }), 0);
  assert.equal(creditPart({ kind: 'cheque', finalAmount: 10_000_000, upfrontAmount: 3_000_000 }), 7_000_000);
  assert.equal(creditPart({ kind: 'daily', finalAmount: 10_000_000, upfrontAmount: null }), 10_000_000);
});

test('credit needs an approved file with a limit; cash never does', () => {
  assert.equal(creditRefusal(noFile, 0), null);
  assert.match(creditRefusal(noFile, 1_000_000)!, /پروندهٔ اعتباری/);
  assert.match(creditRefusal(pending, 1_000_000)!, /تأیید شده/);
  assert.match(creditRefusal(noLimit, 1_000_000)!, /سقف اعتباری/);
  assert.equal(creditRefusal(approved, 70_000_000), null);
});

test('what is owed plus the new order may not pass the limit', () => {
  assert.match(creditRefusal(approved, 70_000_001)!, /۷۰٬۰۰۰٬۰۰۰/);
  assert.equal(planAllowed(approved, { kind: 'cheque', finalAmount: 80_000_000, upfrontAmount: 20_000_000 }), true);
  assert.equal(planAllowed(approved, { kind: 'cheque', finalAmount: 80_000_000, upfrontAmount: 0 }), false);
  assert.equal(planAllowed(noFile, { kind: 'cash', finalAmount: 80_000_000, upfrontAmount: 80_000_000 }), true);
  assert.equal(planAllowed(null, { kind: 'daily', finalAmount: 80_000_000, upfrontAmount: null }), true);
});

test('the check is on unless an admin turns it off', () => {
  assert.equal(creditApprovalRequired({}), true);
  assert.equal(creditApprovalRequired({ creditApprovalRequired: true }), true);
  assert.equal(creditApprovalRequired({ creditApprovalRequired: false }), false);
});
