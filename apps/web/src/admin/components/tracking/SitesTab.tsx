import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import type { TrackingSiteDTO } from '@tamas/shared';
import { formatNumber } from '@tamas/shared';
import { useToast } from '../../../components/Toast';
import { api } from '../../../lib/api';
import { AdminState } from '../AdminState';
import { ConfirmDialog } from '../ConfirmDialog';
import { when } from './trackingModel';

export function SitesTab({ sites, refresh }: { sites: TrackingSiteDTO[]; refresh: () => Promise<void> }) {
  const toast = useToast();
  const [name, setName] = useState('');
  const [url, setUrl] = useState('');
  const [priceUnit, setPriceUnit] = useState<'toman' | 'rial'>('toman');
  const [pendingDelete, setPendingDelete] = useState<TrackingSiteDTO | null>(null);
  const failed = (error: unknown) => toast.error((error as Error).message);

  const addSite = useMutation({
    mutationFn: () => api.post<{ message: string }>('/admin/tracking-sites', { name: name.trim(), baseUrl: url.trim() || null, priceUnit, isActive: true }),
    onSuccess: async (response) => { toast.ok(response.message); setName(''); setUrl(''); setPriceUnit('toman'); await refresh(); },
    onError: failed,
  });
  const updateSite = useMutation({
    mutationFn: ({ id, isActive }: { id: number; isActive: boolean }) => api.patch<{ message: string }>(`/admin/tracking-sites/${id}`, { isActive }),
    onSuccess: async (response) => { toast.ok(response.message); await refresh(); },
    onError: failed,
  });
  const deleteSite = useMutation({
    mutationFn: (id: number) => api.del<{ message: string }>(`/admin/tracking-sites/${id}`),
    onSuccess: async (response) => { toast.ok(response.message); setPendingDelete(null); await refresh(); },
    onError: failed,
  });

  return (
    <div className="space-y-4">
      <section className="tracking-sites">
        {sites.length === 0 ? <div className="a-card"><AdminState kind="empty" compact noun="سایت" title="هنوز سایتی تعریف نشده است." /></div> : sites.map((site) => (
          <article key={site.id} className="a-card p-5">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0"><h2 className="a-card-title">{site.name}</h2>{site.baseUrl ? <p className="a-cell-sub a-ltr truncate mt-1" title={site.baseUrl}>{site.baseUrl}</p> : <p className="a-cell-sub truncate mt-1">دامنه ثبت نشده</p>}</div>
              <span className={`a-badge ${!site.isActive ? 'a-badge--neutral' : site.lastError ? 'a-badge--danger' : 'a-badge--success'}`}>{!site.isActive ? 'غیرفعال' : site.lastError ? 'خطا' : 'فعال'}</span>
            </div>
            <p className="a-hint mt-4">{site.automatic ? `همهٔ گوشی‌ها خودکار خوانده می‌شوند. آخرین خواندن موفق: ${when(site.lastSuccessAt)}` : 'خواندن خودکار گوشی برای این سایت هنوز ساخته نشده است.'}</p>
            {site.lastError && <p className="a-error-text mt-2" role="note">آخرین تلاش ({when(site.lastAttemptAt)}) ناموفق بود: {site.lastError}</p>}
            <div className="a-hint flex items-center justify-between mt-3"><span>{formatNumber(site.linkCount ?? 0)} لینک محصول</span><span>قیمت: {site.priceUnit === 'rial' ? 'ریال ← تومان' : 'تومان'}</span></div>
            <div className="flex gap-2 mt-4"><button type="button" className="a-btn a-btn--secondary a-btn--sm" disabled={updateSite.isPending} onClick={() => updateSite.mutate({ id: site.id, isActive: !site.isActive })}>{site.isActive ? 'غیرفعال کردن' : 'فعال کردن'}</button><button type="button" className="a-btn a-btn--danger a-btn--sm" onClick={() => setPendingDelete(site)}>حذف</button></div>
          </article>
        ))}
      </section>

      <section className="a-card p-5">
        <div className="a-card-head"><div><h2 className="a-card-title">افزودن سایت</h2><p className="a-card-desc">خواندن خودکار گوشی‌ها فعلاً برای همراه‌تل و اکسون‌تل آماده است.</p></div></div>
        <form className="a-form-grid" onSubmit={(event) => { event.preventDefault(); if (!name.trim()) return toast.error('نام سایت را وارد کنید.'); addSite.mutate(); }}>
          <label className="a-field"><span className="a-label">نام سایت</span><input className="a-input" value={name} onChange={(event) => setName(event.target.value)} placeholder="مثلاً همراه‌تل" required /></label>
          <label className="a-field"><span className="a-label">آدرس اصلی سایت</span><input className="a-input a-ltr" type="url" dir="ltr" value={url} onChange={(event) => setUrl(event.target.value)} placeholder="https://example.com" /></label>
          <label className="a-field"><span className="a-label">واحد قیمت سایت</span><select className="a-select" value={priceUnit} onChange={(event) => setPriceUnit(event.target.value as 'toman' | 'rial')}><option value="toman">تومان</option><option value="rial">ریال</option></select></label>
          <div className="a-field flex justify-end"><span className="a-label">&nbsp;</span><button type="submit" className="a-btn a-btn--primary" disabled={addSite.isPending} aria-busy={addSite.isPending || undefined}>{addSite.isPending ? 'در حال افزودن…' : 'افزودن سایت'}</button></div>
        </form>
      </section>

      <ConfirmDialog
        open={pendingDelete !== null}
        title="حذف سایت رهگیری"
        description={pendingDelete ? `سایت «${pendingDelete.name}»، همهٔ لینک‌ها، تصمیم‌های بازبینی و سابقهٔ قیمت آن حذف می‌شود؛ حذف برگشت ندارد.` : ''}
        confirmLabel="حذف"
        busy={deleteSite.isPending}
        onConfirm={() => pendingDelete && deleteSite.mutate(pendingDelete.id)}
        onClose={() => { if (!deleteSite.isPending) setPendingDelete(null); }}
      />
    </div>
  );
}
