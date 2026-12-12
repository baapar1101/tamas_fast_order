import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { PaymentPlanQuote } from '@tamas/shared';
import { planFee, summarizeProfit, type ProfitOrder } from '../src/services/profit-report.js';

function plan(overrides: Partial<PaymentPlanQuote>): PaymentPlanQuote {
  return {
    id: 'plan', label: 'طرح', description: '', audience: 'accessory', kind: 'cheque',
    baseAmount: 10_000_000, finalAmount: 10_000_000, adjustmentAmount: 0, discountPercent: 0, serviceFeePercent: 0,
    upfrontPercent: null, upfrontAmount: null, schedule: [], instructions: '', requiresPaymentInfo: true,
    termMonths: null, installmentIntervalMonths: null, settlementDays: null, termWeeks: null,
    ...overrides,
  };
}

function order(overrides: Partial<ProfitOrder>): ProfitOrder {
  return {
    id: 1, orderCode: 'T-1', createdAt: new Date('2026-12-01T10:00:00Z'), status: 'new', paymentStatus: 'unpaid',
    subtotal: 10_000_000, total: 10_000_000, plan: null, items: [{ qty: 1, price: 10_000_000, costPrice: 8_000_000 }],
    ...overrides,
  };
}

describe('profit report', () => {
  it('counts only the non-cash fee as Tamas Pay profit, not a restored product discount', () => {
    assert.deepEqual(planFee(plan({ finalAmount: 10_500_000, adjustmentAmount: 500_000 })), { fee: 500_000, termDiscount: 0, restoredDiscount: 0 });
    assert.deepEqual(
      planFee(plan({ id: 'credit_weekly', finalAmount: 11_000_000, adjustmentAmount: 1_000_000, restoredDiscountAmount: 1_000_000 })),
      { fee: 0, termDiscount: 0, restoredDiscount: 1_000_000 },
    );
    assert.deepEqual(planFee(plan({ finalAmount: 9_500_000, adjustmentAmount: -500_000 })), { fee: 0, termDiscount: 500_000, restoredDiscount: 0 });
    assert.deepEqual(planFee(plan({ kind: 'cash', finalAmount: 9_000_000, adjustmentAmount: -1_000_000 })), { fee: 0, termDiscount: 0, restoredDiscount: 0 });
    assert.deepEqual(planFee(null), { fee: 0, termDiscount: 0, restoredDiscount: 0 });
  });

  it('splits an order between the Tamas Pay fee and the Tamas Market margin', () => {
    const report = summarizeProfit([
      order({ id: 1, total: 10_600_000, paymentStatus: 'paid', plan: plan({ termWeeks: 8, finalAmount: 10_600_000, adjustmentAmount: 600_000 }) }),
      order({ id: 2, total: 9_000_000, plan: plan({ kind: 'cash', finalAmount: 9_000_000, adjustmentAmount: -1_000_000 }) }),
      order({ id: 3, total: 5_000_000, subtotal: 5_000_000, items: [{ qty: 2, price: 2_500_000, costPrice: 0 }] }),
    ]);
    assert.equal(report.pay.totals.orders, 1);
    assert.equal(report.pay.totals.fee, 600_000);
    assert.equal(report.pay.totals.realizedFee, 600_000);
    assert.equal(report.pay.types[0]!.type, 'weekly');
    // Revenue excludes the fee: 10,000,000 + 9,000,000 (after the cash discount) + 5,000,000.
    assert.equal(report.market.totals.revenue, 24_000_000);
    assert.equal(report.market.totals.cost, 16_000_000);
    assert.equal(report.market.totals.profit, 8_000_000);
    assert.equal(report.market.totals.realizedProfit, 2_000_000);
    assert.equal(report.market.totals.missingCostLines, 1);
  });
});
