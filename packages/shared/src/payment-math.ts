/** Rounding shared by every payment plan builder. Amounts are toman. */

export const roundedPercent = (amount: number, percent: number): number => Math.round(amount * percent / 100);

/** Cheques are written in whole 10,000-toman units. */
export const roundedChequeAmount = (amount: number): number => Math.max(0, Math.round(amount / 10_000) * 10_000);

export function chequeUpfrontAmount(total: number, percent: number): number {
  if (percent === 100) return total;
  return Math.min(total, roundedChequeAmount(roundedPercent(total, percent)));
}

/** Distribute rounded currency units without ever creating money by rounding
 * each cheque independently. The final cheque also owns any small remainder. */
export function chequeAmounts(total: number, count: number): number[] {
  if (count <= 0) return [];
  const units = Math.floor(Math.max(0, total) / 10_000);
  const regularUnits = Math.floor(units / count);
  const extraUnits = units % count;
  return Array.from({ length: count }, (_, index) => (
    (regularUnits + (index < extraUnits ? 1 : 0)) * 10_000
    + (index === count - 1 ? Math.max(0, total) % 10_000 : 0)
  ));
}
