import type { PaymentPlanQuote } from '@tamas/shared';

export interface SettlementRow {
  label: string;
  dueDate: string | null;
  /** null: an optional instalment with no fixed amount. */
  amount: number | null;
}

export interface SettlementSummary {
  planLabel: string;
  total: number;
  /** 0 when the plan asks for nothing upfront. */
  upfrontAmount: number;
  upfrontPercent: number | null;
  rows: SettlementRow[];
}

type PlanLike = Pick<PaymentPlanQuote, 'label' | 'kind' | 'finalAmount' | 'upfrontAmount' | 'upfrontPercent' | 'schedule'>;

/**
 * What a credit invoice is paid with: the upfront payment and each due amount.
 * Cash plans (and orders without a plan) have no settlement to show.
 */
export function settlementSummary(plan: PlanLike | null | undefined, total: number): SettlementSummary | null {
  if (!plan || plan.kind === 'cash') return null;
  const rows = (plan.schedule ?? []).map((item) => ({
    label: item.dueLabel,
    dueDate: item.dueDate,
    amount: item.optional ? null : item.amount,
  }));
  const scheduled = rows.reduce((sum, row) => sum + (row.amount ?? 0), 0);
  // Older plans may lack upfrontAmount: what the fixed instalments leave of the total is the upfront part.
  const fallback = rows.length > 0 && rows.every((row) => row.amount != null) ? Math.max(0, total - scheduled) : 0;
  const upfrontAmount = Math.max(0, plan.upfrontAmount ?? fallback);
  if (rows.length === 0 && upfrontAmount === 0) return null;
  return {
    planLabel: plan.label,
    total,
    upfrontAmount,
    upfrontPercent: upfrontAmount > 0 && total > 0
      ? plan.upfrontPercent ?? Math.round((upfrontAmount * 1000) / total) / 10
      : null,
    rows,
  };
}
