import { useDeferredValue, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { TrackingPricePointDTO, TrackingSiteItemDTO } from '@tamas/shared';
import { formatMoney } from '@tamas/shared';
import { Modal } from '../../../components/Modal';
import { api } from '../../../lib/api';
import { AdminState } from '../AdminState';
import { when } from './trackingModel';

export interface ItemRef { itemId: number; title: string; siteName: string }

export function PriceHistoryDialog({ item, onClose }: { item: ItemRef | null; onClose: () => void }) {
  const history = useQuery({
    queryKey: ['admin', 'tracking', 'history', item?.itemId],
    queryFn: () => api.get<{ points: TrackingPricePointDTO[] }>(`/admin/tracking/items/${item!.itemId}/history`),
    enabled: item !== null,
  });
  const points = history.data?.points ?? [];
  return (
    <Modal open={item !== null} size="md" title={item ? `سابقهٔ قیمت در ${item.siteName}` : ''} onClose={onClose}>
      <p className="a-hint mb-3">{item?.title}</p>
      {history.isLoading ? <AdminState kind="loading" compact /> : history.isError ? <AdminState kind="error" compact error={history.error} onRetry={() => void history.refetch()} /> : points.length === 0 ? <AdminState kind="empty" compact title="هنوز قیمتی ثبت نشده است." /> : (
        <ul>{points.map((point, index) => {
            const before = points[index + 1]?.price;
            const change = point.price !== null && before != null ? point.price - before : 0;
            return (
              <li key={`${point.observedAt}-${index}`} className="tracking-row">
                <div className="tracking-row-copy">
                  <strong className="a-strong">{point.price === null ? 'بدون قیمت' : formatMoney(point.price)}</strong>
                  <p className="a-hint">{when(point.observedAt)}{change === 0 ? '' : `، ${formatMoney(Math.abs(change))} ${change > 0 ? 'گران‌تر' : 'ارزان‌تر'} از قبل`}</p>
                </div>
                <span className={`a-badge ${point.inStock ? 'a-badge--success' : 'a-badge--neutral'}`}>{point.inStock ? 'موجود' : 'ناموجود'}</span>
              </li>
            );
        })}</ul>
      )}
    </Modal>
  );
}

export interface PickTarget { productId: number; title: string; siteId: number; siteName: string; search: string }

/** Picks the right product and colour from a site's own catalogue. */
export function PickItemDialog({ target, busy, onPick, onClose }: { target: PickTarget; busy: boolean; onPick: (itemId: number) => void; onClose: () => void }) {
  const [search, setSearch] = useState(target.search);
  const query = useDeferredValue(search.trim());
  const items = useQuery({
    queryKey: ['admin', 'tracking', 'items', target.siteId, query],
    queryFn: () => api.get<{ items: TrackingSiteItemDTO[] }>('/admin/tracking/items', { siteId: target.siteId, q: query || undefined }),
  });
  const rows = items.data?.items ?? [];
  return (
    <Modal open size="lg" title={`انتخاب کالا در ${target.siteName}`} busy={busy} onClose={onClose}>
      <p className="a-hint mb-3">برای «{target.title}» کالا و رنگ درست را انتخاب کنید. انتخاب شما ماندگار است و سیستم آن را عوض نمی‌کند.</p>
      <label className="a-field mb-3">
        <span className="a-label">جست‌وجو در کاتالوگ سایت</span>
        <input className="a-input" type="search" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="مثلاً A17 128 مشکی" autoFocus />
      </label>
      {items.isLoading ? <AdminState kind="loading" compact /> : items.isError ? <AdminState kind="error" compact error={items.error} onRetry={() => void items.refetch()} /> : rows.length === 0 ? <AdminState kind="filtered" compact title="کالایی با این عبارت در سایت نیست." /> : (
        <ul>{rows.map((item) => (
          <li key={item.itemId} className="tracking-row">
            <div className="tracking-row-copy">
              <a className="a-link" href={item.url} target="_blank" rel="noreferrer">{item.siteTitle} — {item.siteColor}</a>
              <p className="a-hint">{item.price === null ? 'بدون قیمت' : formatMoney(item.price)}، {item.inStock ? 'موجود' : 'ناموجود'}</p>
            </div>
            <button type="button" className="a-btn a-btn--secondary a-btn--sm" disabled={busy} aria-busy={busy || undefined} onClick={() => onPick(item.itemId)}>انتخاب</button>
          </li>
        ))}</ul>
      )}
    </Modal>
  );
}
