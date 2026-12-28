import { useQuery } from '@tanstack/react-query';
import type { LoyaltyLevel, LoyaltyOrderDTO, LoyaltyPublicDTO, LoyaltyStatusDTO, LoyaltyTierId } from '@tamas/shared';
import { api } from '../../lib/api';
import { useAuth } from '../../store/auth';

export const MY_CLUB_PATH = '/account/club';

export const CLUB_EMOJI: Record<LoyaltyTierId, string> = { vip: '💎', gold: '🥇', silver: '🥈', bronze: '🥉' };

/** The club's public rules; the same for guests and members. */
export function useClub() {
  return useQuery({
    queryKey: ['loyalty', 'public'],
    queryFn: async () => (await api.get<{ club: LoyaltyPublicDTO }>('/loyalty')).club,
    staleTime: 5 * 60_000,
  });
}

/** The signed-in customer's own standing. `live` keeps an open page up to date with new purchases. */
export function useMyClub({ live = false }: { live?: boolean } = {}) {
  const userId = useAuth((state) => state.user?.id ?? null);
  return useQuery({
    queryKey: ['loyalty', 'me', userId],
    queryFn: async () => (await api.get<{ status: LoyaltyStatusDTO }>('/loyalty/me')).status,
    enabled: userId != null,
    ...(live ? { staleTime: 0, refetchInterval: 30_000, refetchOnWindowFocus: true } : {}),
  });
}

/**
 * What a member's prices depend on. A cart filled under another key (another
 * account, another level, or a phone discount that has ended) is priced again.
 */
export function clubPriceKey(userId: number | null, status: Pick<LoyaltyStatusDTO, 'benefits'> | undefined): string {
  if (userId == null) return '';
  const benefits = status?.benefits;
  const discounted = benefits && (benefits.mobileDiscountPercent > 0 || benefits.accessoryDiscountPercent > 0);
  return discounted
    ? `${userId}:${benefits.tier}:${benefits.mobileDiscountPercent}:${benefits.accessoryDiscountPercent}:${benefits.stacking}`
    : 'regular';
}

/** What an order got from the club, in the words orders and invoices use. */
export function clubOrderNotes(club: LoyaltyOrderDTO | null | undefined): string[] {
  if (!club) return [];
  return [
    ...(club.extension ? [`${club.extension} مهلت تسویه بیشتر`] : []),
    ...(club.freeShipping ? ['ارسال رایگان با ماهکس'] : []),
  ];
}

export const levelClass = (level: LoyaltyLevel): string => `club-tone-${level}`;

export const clubDate = (iso: string): string =>
  new Date(iso).toLocaleDateString('fa-IR-u-ca-persian', { timeZone: 'Asia/Tehran', day: 'numeric', month: 'long', year: 'numeric' });
