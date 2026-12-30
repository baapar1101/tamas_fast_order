import { useQuery } from '@tanstack/react-query';
import { DEFAULT_CHEQUE_PLAN, chequePlanPublic, type ChequePlanPublic } from '@tamas/shared';
import { api } from '@web/lib/api';

/** The phone cheque plan as the public pages describe it. Until the server answers it counts as not open yet. */
export function useChequePlan(): ChequePlanPublic {
  const { data } = useQuery({
    queryKey: ['cheque-plan-public'],
    queryFn: () => api.get<{ plan: ChequePlanPublic }>('/payment/cheque-plan'),
    staleTime: 5 * 60_000,
  });
  return data?.plan ?? chequePlanPublic(DEFAULT_CHEQUE_PLAN);
}

export const percentFa = (value: number) => `${value.toLocaleString('fa-IR', { maximumFractionDigits: 3 })}٪`;
export const millionFa = (value: number) => `${(value / 1_000_000).toLocaleString('fa-IR')} میلیون تومان`;
