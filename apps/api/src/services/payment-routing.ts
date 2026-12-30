import {
  PAYMENT_ROUTING_SETTING_KEY,
  formatPaymentAccount,
  parsePaymentRoutingConfig,
  requiresManualPaymentInstructions,
  selectPaymentAccount,
  type PaymentPlanQuote,
  type PaymentRoutingConfig,
} from '@tamas/shared';
import { getSetting } from './settings.js';

export async function getPaymentRoutingConfig(): Promise<PaymentRoutingConfig> {
  return parsePaymentRoutingConfig(await getSetting(PAYMENT_ROUTING_SETTING_KEY));
}

function withPendingInstructions(plan: PaymentPlanQuote, instructions: string): PaymentPlanQuote {
  return { ...plan, instructions, requiresPaymentInfo: false,
    components: plan.components?.map((component) => withPendingInstructions(component, instructions)) };
}

export function securePaymentPlan(plan: PaymentPlanQuote, config: PaymentRoutingConfig): { plan: PaymentPlanQuote; pending: boolean } {
  // On the phone cheque plan only the cash part and the fee are paid now.
  const dueNow = plan.chequePlan ? plan.upfrontAmount ?? 0 : plan.finalAmount;
  if (!requiresManualPaymentInstructions(dueNow, config)) return { plan, pending: false };
  return {
    pending: true,
    plan: withPendingInstructions(plan, config.pendingMessage),
  };
}

export { formatPaymentAccount, selectPaymentAccount };
