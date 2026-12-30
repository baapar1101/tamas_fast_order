import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { TrackingOverviewDTO } from '@tamas/shared';
import { formatNumber } from '@tamas/shared';
import { api } from '../../lib/api';
import { useToast } from '../../components/Toast';
import { AdminState } from '../components/AdminState';
import { ComparisonTab } from '../components/tracking/ComparisonTab';
import { ReviewTab } from '../components/tracking/ReviewTab';
import { SitesTab } from '../components/tracking/SitesTab';
import { PickItemDialog, PriceHistoryDialog, type ItemRef, type PickTarget } from '../components/tracking/TrackingDialogs';
import { matchesFilter } from '../components/tracking/trackingModel';
import '../components/tracking/tracking.css';

type Tab = 'compare' | 'review' | 'sites';
type Decision = { productDbId: number; itemId: number; decision: 'confirmed' | 'rejected' };

export function TargetSitesPage() {
  const toast = useToast();
  const queryClient = useQueryClient();
  const [tab, setTab] = useState<Tab>('compare');
  const [history, setHistory] = useState<ItemRef | null>(null);
  const [picking, setPicking] = useState<PickTarget | null>(null);
  const failed = (error: unknown) => toast.error((error as Error).message);

  const overview = useQuery({
    queryKey: ['admin', 'tracking', 'overview'],
    queryFn: () => api.get<TrackingOverviewDTO>('/admin/tracking/overview'),
  });
  const refresh = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['admin', 'tracking'] }),
      queryClient.invalidateQueries({ queryKey: ['admin', 'tracking-sites'] }),
      queryClient.invalidateQueries({ queryKey: ['admin', 'products'] }),
    ]);
  };

  const sync = useMutation({
    mutationFn: () => api.post<{ ok: boolean; message: string }>('/admin/tracking/sync', {}),
    onSuccess: async (response) => { response.ok ? toast.ok(response.message) : toast.error(response.message); await refresh(); },
    onError: failed,
  });
  const check = useMutation({
    mutationFn: (id: number) => api.post<{ message: string }>(`/admin/tracking/products/${id}/sync`, {}),
    onSuccess: async (response) => { toast.ok(response.message); await refresh(); },
    onError: failed,
  });
  const decide = useMutation({
    mutationFn: (body: Decision) => api.post<{ message: string }>('/admin/tracking/decisions', body),
    onSuccess: async (response) => { toast.ok(response.message); setPicking(null); await refresh(); },
    onError: failed,
  });
  const drivesPrice = useMutation({
    mutationFn: (body: { linkIds: number[]; drivesPrice: boolean }) => api.post<{ message: string }>('/admin/tracking/drives-price', body),
    onSuccess: async (response) => { toast.ok(response.message); await refresh(); },
    onError: failed,
  });
  const aiEnabled = useMutation({
    mutationFn: (enabled: boolean) => api.patch<{ message: string }>('/admin/tracking/ai', { enabled }),
    onSuccess: async (response) => { toast.ok(response.message); await refresh(); },
    onError: failed,
  });

  const data = overview.data;
  const broken = data?.sites.filter((site) => site.isActive && site.lastError) ?? [];
  const count = (test: (row: TrackingOverviewDTO['rows'][number]) => boolean) => data?.rows.filter(test).length ?? 0;
  const tabs: Array<[Tab, string]> = [
    ['compare', 'مقایسهٔ قیمت'],
    ['review', data?.reviews.length ? `صف بازبینی (${formatNumber(data.reviews.length)})` : 'صف بازبینی'],
    ['sites', 'سایت‌ها'],
  ];
  const stats: Array<[string, number]> = [
    ['گوشی تطبیق‌شده', count((row) => matchesFilter(row, 'linked'))],
    ['منتظر بازبینی', data?.reviews.length ?? 0],
    ['فقط تماشا', count((row) => matchesFilter(row, 'watch_only'))],
    ['دارای خطا', count((row) => matchesFilter(row, 'errors'))],
  ];

  return (
    <div className="a-page space-y-6">
      <section className="a-page-head">
        <div className="a-titles">
          <h1 className="a-title">رهگیری سایت‌ها</h1>
          <p className="a-subtitle">قیمت و موجودی هر رنگ گوشی در همراه‌تل و اکسون‌تل، کنار قیمت خودمان.</p>
        </div>
        <button type="button" className="a-btn a-btn--primary" disabled={sync.isPending} aria-busy={sync.isPending || undefined} onClick={() => sync.mutate()}>
          {sync.isPending ? 'در حال خواندن سایت‌ها…' : 'خواندن دوبارهٔ سایت‌ها'}
        </button>
      </section>

      {broken.map((site) => (
        <div key={site.id} className="a-alert a-alert--error" role="alert">خواندن «{site.name}» انجام نشد: {site.lastError} تا دو ساعت آخرین قیمت‌های سالم نمایش داده می‌شود.</div>
      ))}

      {!data ? (
        <section className="a-card">{overview.isError ? <AdminState kind="error" error={overview.error} onRetry={() => void overview.refetch()} /> : <AdminState kind="loading" title="در حال دریافت اطلاعات رهگیری…" />}</section>
      ) : (
        <>
          <section className="grid grid-cols-2 lg:grid-cols-4 gap-4" aria-label="خلاصهٔ رهگیری">
            {stats.map(([label, value]) => <div className="a-card p-5" key={label}><div className="a-stat-label">{label}</div><div className="a-stat-value mt-1">{formatNumber(value)}</div></div>)}
          </section>
          <div className="a-tabs" role="group" aria-label="بخش‌های رهگیری">
            {tabs.map(([key, label]) => <button key={key} type="button" aria-pressed={tab === key} className={`a-tab${tab === key ? ' a-tab--on' : ''}`} onClick={() => setTab(key)}>{label}</button>)}
          </div>
          {tab === 'compare' && (
            <ComparisonTab
              rows={data.rows} sites={data.sites} busy={decide.isPending || drivesPrice.isPending}
              checkingId={check.isPending ? check.variables : null}
              onCheck={(id) => check.mutate(id)} onHistory={setHistory} onPick={setPicking}
              onReject={(productDbId, itemId) => decide.mutate({ productDbId, itemId, decision: 'rejected' })}
              onDrivesPrice={(linkIds, value) => drivesPrice.mutateAsync({ linkIds, drivesPrice: value })}
            />
          )}
          {tab === 'review' && (
            <ReviewTab
              reviews={data.reviews} ai={data.ai} busy={decide.isPending || aiEnabled.isPending} onPick={setPicking}
              onDecide={(productDbId, itemId, decision) => decide.mutate({ productDbId, itemId, decision })}
              onAiEnabled={(enabled) => aiEnabled.mutate(enabled)}
            />
          )}
          {tab === 'sites' && <SitesTab sites={data.sites} refresh={refresh} />}
        </>
      )}

      <PriceHistoryDialog item={history} onClose={() => setHistory(null)} />
      {picking && <PickItemDialog key={`${picking.productId}-${picking.siteId}`} target={picking} busy={decide.isPending} onPick={(itemId) => decide.mutate({ productDbId: picking.productId, itemId, decision: 'confirmed' })} onClose={() => { if (!decide.isPending) setPicking(null); }} />}
    </div>
  );
}
