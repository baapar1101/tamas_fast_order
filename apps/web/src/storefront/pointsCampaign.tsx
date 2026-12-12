import { useEffect, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { formatNumber, type PointsCampaignShowcase } from '@tamas/shared';
import { api } from '../lib/api';
import { useAuth } from '../store/auth';
import { cn } from '../components/ui/cn';
import './pointsCampaign.css';

export const POINTS_CAMPAIGN_PATH = '/campaign';
export const YALDA_PATH = '/yalda';
const POINTS_CAMPAIGN_QUERY_KEY = ['points-campaign'];
const YALDA_ENTRY_CLOSES_AT = Date.parse('2026-12-12T22:00:00+03:30');

/**
 * The points campaign and the customer's own standing. Polling remains
 * available when the connection for live updates cannot reach the site.
 */
export function usePointsCampaign() {
  const userId = useAuth((state) => state.user?.id ?? null);
  return useQuery({
    queryKey: [...POINTS_CAMPAIGN_QUERY_KEY, userId],
    queryFn: ({ signal }) => api.get<{ campaign: PointsCampaignShowcase | null }>('/catalog/points-campaign', undefined, signal),
    select: (data) => data.campaign,
    staleTime: 10_000,
    refetchInterval: (query) => {
      const campaign = query.state.data?.campaign;
      if (campaign?.phase === 'running') return 15_000;
      if (campaign?.phase === 'upcoming' && campaign.startsAt) {
        const elapsed = Date.now() - query.state.dataUpdatedAt;
        const untilStart = Date.parse(campaign.startsAt) - Date.parse(campaign.serverTime) - elapsed;
        return Math.max(1_000, Math.min(5 * 60_000, untilStart + 500));
      }
      return 5 * 60_000;
    },
  });
}

const LIVE_RETRY_MS = 5_000;

function pause(ms: number, signal: AbortSignal) {
  return new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, ms);
    signal.addEventListener('abort', () => { clearTimeout(timer); resolve(); }, { once: true });
  });
}

/**
 * Refreshes the board within seconds of a change. A long poll, not a stream:
 * the CDN in front of the site holds streamed responses back, but passes each
 * complete answer on at once.
 */
export function useLivePointsCampaign(running: boolean) {
  const client = useQueryClient();
  useEffect(() => {
    if (!running) return;
    const controller = new AbortController();
    const { signal } = controller;
    void (async () => {
      let rev = '';
      while (!signal.aborted) {
        try {
          const res = await api.get<{ rev: string }>('/catalog/points-campaign/live', { rev }, signal);
          if (rev && res.rev !== rev) void client.invalidateQueries({ queryKey: POINTS_CAMPAIGN_QUERY_KEY });
          rev = res.rev;
        } catch {
          await pause(LIVE_RETRY_MS, signal);
        }
      }
    })();
    return () => controller.abort();
  }, [client, running]);
}

/** Shown while the campaign is announced or running. */
export function campaignVisible(campaign: PointsCampaignShowcase | null | undefined): campaign is PointsCampaignShowcase {
  return Boolean(campaign && (campaign.phase === 'upcoming' || campaign.phase === 'running'));
}

/** «+۱۵ امتیاز» on a product card while the campaign is visible. */
export function PointsBadge({ points, className }: { points: number; className?: string }) {
  const { data: campaign } = usePointsCampaign();
  if (!campaignVisible(campaign)) return null;
  const yalda = campaign.theme === 'yalda-1405';
  if (points <= 0 || (yalda && campaign.phase !== 'running')) return null;
  return (
    <span className={cn('sell-badge points-badge', yalda && 'points-badge--yalda', className)} title={`${campaign.title}: هر عدد ${formatNumber(points)} امتیاز`}>
      ★ {formatNumber(points)} امتیاز
    </span>
  );
}

/** Header pill linking to the campaign page; hidden when the campaign is off or over without results. */
export function CampaignTab({ className, yaldaOnly }: { className?: string; yaldaOnly?: boolean }) {
  const { data: campaign, dataUpdatedAt } = usePointsCampaign();
  const location = useLocation();
  const yalda = campaign?.theme === 'yalda-1405';
  // Use the campaign response's clock so the cutoff follows Tehran time on any device.
  const entryDeadline = yalda && campaign.phase === 'running'
    ? dataUpdatedAt + (YALDA_ENTRY_CLOSES_AT - Date.parse(campaign.serverTime))
    : null;
  const [entryClosed, setEntryClosed] = useState(false);
  useEffect(() => {
    if (entryDeadline === null || entryClosed) return;
    const remaining = entryDeadline - Date.now();
    if (remaining <= 0) return;
    const timer = window.setTimeout(() => setEntryClosed(true), remaining);
    return () => window.clearTimeout(timer);
  }, [entryDeadline, entryClosed]);

  if (!campaign || campaign.phase === 'unscheduled' || (campaign.phase === 'ended' && !campaign.winners)) return null;
  if ((yaldaOnly && !yalda) || (yalda && campaign.phase === 'upcoming')) return null;
  if (entryDeadline !== null && (entryClosed || Date.now() >= entryDeadline)) return null;
  const path = yalda ? YALDA_PATH : POINTS_CAMPAIGN_PATH;
  return (
    <Link
      to={path}
      className={cn('campaign-tab', yalda && 'campaign-tab--yalda', className)}
      aria-current={location.pathname === path ? 'page' : undefined}
    >
      {!yalda && <span aria-hidden="true">🏆</span>}
      <span>{campaign.phase === 'ended' ? 'برندگان کمپین' : yalda ? 'ورود به یلدا' : 'کمپین امتیاز'}</span>
      {campaign.me && campaign.me.points > 0 && <span className="campaign-tab-points">{formatNumber(campaign.me.points)}</span>}
    </Link>
  );
}

export function YaldaAccountStanding() {
  const { data: campaign } = usePointsCampaign();
  const running = campaign?.theme === 'yalda-1405' && campaign.phase === 'running';
  useLivePointsCampaign(running);
  if (!running || !campaign.me) return null;
  return (
    <section className="yalda-account-standing" aria-label="امتیاز یلدای من">
      <div>
        <p>امتیاز یلدای من</p>
        <strong>{formatNumber(campaign.me.points)} امتیاز</strong>
        {campaign.me.rank && <span> رتبهٔ {formatNumber(campaign.me.rank)}</span>}
      </div>
      <Link className="campaign-tab campaign-tab--yalda" to={YALDA_PATH}>جدول زندهٔ یلدا</Link>
    </section>
  );
}
