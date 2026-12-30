import { useMemo, useState } from 'react';
import type { TrackingComparisonRowDTO, TrackingOfferDTO, TrackingSiteDTO } from '@tamas/shared';
import { formatMoney, formatNumber } from '@tamas/shared';
import { AdminState } from '../AdminState';
import { ConfirmDialog } from '../ConfirmDialog';
import type { ItemRef, PickTarget } from './TrackingDialogs';
import { COMPARISON_FILTERS, GAP_LABELS, matchesFilter, matchesSearch, priceEffect, SOURCE_LABELS, usable, when, type ComparisonFilter } from './trackingModel';

const PAGE = 40;

interface Props {
  rows: TrackingComparisonRowDTO[];
  sites: TrackingSiteDTO[];
  busy: boolean;
  checkingId: number | null;
  onCheck: (productId: number) => void;
  onHistory: (item: ItemRef) => void;
  onPick: (target: PickTarget) => void;
  onReject: (productId: number, itemId: number) => void;
  onDrivesPrice: (linkIds: number[], drivesPrice: boolean) => Promise<unknown>;
}

export const phoneName = (row: { title: string; color: string | null; colorEn: string | null }) => [row.title, row.color || row.colorEn].filter(Boolean).join(' — ');

function OfferCell({ row, site, offer, ...actions }: { row: TrackingComparisonRowDTO; site: TrackingSiteDTO; offer: TrackingOfferDTO | undefined; onSwitch: () => void } & Pick<Props, 'busy' | 'onHistory' | 'onPick' | 'onReject'>) {
  const pick = () => actions.onPick({ productId: row.id, title: phoneName(row), siteId: site.id, siteName: site.name, search: row.title.split(/\s\d/)[0] ?? row.title });
  const gap = row.gaps.find((entry) => entry.siteId === site.id)?.gap;
  if (!offer) {
    return (
      <div className="flex flex-col items-start gap-1">
        <span className="a-hint">{gap ? GAP_LABELS[gap] : 'بدون لینک'}</span>
        {site.automatic && <button type="button" className="a-btn a-btn--ghost a-btn--xs" onClick={pick}>انتخاب دستی</button>}
      </div>
    );
  }
  const matched = offer.itemId !== null;
  return (
    <div className="flex flex-col items-start gap-1">
      <div className="flex flex-wrap items-center gap-2">
        {offer.price !== null && <strong className={offer.inStock ? 'a-strong' : 'a-hint'}>{formatMoney(offer.price)}</strong>}
        {usable(offer) && <span className={`a-badge ${offer.inStock ? 'a-badge--success' : 'a-badge--neutral'}`}>{offer.inStock ? `${formatNumber(offer.quantity)} عدد` : 'ناموجود'}</span>}
      </div>
      {offer.error && <span className="a-error-text" role="note">{offer.error}</span>}
      {usable(offer) && offer.inStock && offer.sellPrice !== null && offer.sellPrice !== row.price && <small className="a-cell-sub">قیمت فروش با این خرید: {formatMoney(offer.sellPrice)}</small>}
      {offer.siteTitle && <a className="a-link text-xs" href={offer.url} target="_blank" rel="noreferrer">{offer.siteTitle}{offer.siteColor ? ` — ${offer.siteColor}` : ''}</a>}
      {!offer.siteTitle && <a className="a-link text-xs" href={offer.url} target="_blank" rel="noreferrer">باز کردن لینک ثبت‌شده</a>}
      <small className="a-cell-sub" title={offer.reason ?? undefined}>{SOURCE_LABELS[offer.source]}، آخرین بررسی {when(offer.checkedAt)}</small>
      <div className="flex flex-wrap items-center gap-1">
        {matched && (
          <label className="inline-flex items-center gap-1 text-xs">
            <input type="checkbox" checked={offer.drivesPrice} disabled={actions.busy} onChange={actions.onSwitch} />
            قیمت‌گذار ما
          </label>
        )}
        {matched && <button type="button" className="a-btn a-btn--ghost a-btn--xs" onClick={() => actions.onHistory({ itemId: offer.itemId!, title: phoneName(row), siteName: site.name })}>سابقه</button>}
        {site.automatic && <button type="button" className="a-btn a-btn--ghost a-btn--xs" onClick={pick}>تغییر</button>}
        {matched && <button type="button" className="a-btn a-btn--ghost a-btn--xs" disabled={actions.busy} onClick={() => actions.onReject(row.id, offer.itemId!)}>اشتباه است</button>}
      </div>
    </div>
  );
}

export function ComparisonTab({ rows, sites, busy, checkingId, onCheck, onHistory, onPick, onReject, onDrivesPrice }: Props) {
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<ComparisonFilter>('linked');
  const [limit, setLimit] = useState(PAGE);
  const [pending, setPending] = useState<{ linkIds: number[]; drivesPrice: boolean } | null>(null);
  const [saving, setSaving] = useState(false);

  const found = useMemo(() => rows.filter((row) => matchesSearch(row, search)), [rows, search]);
  const shown = useMemo(() => found.filter((row) => matchesFilter(row, filter)), [found, filter]);
  const columns = sites.filter((site) => site.isActive && (site.automatic || rows.some((row) => row.offers.some((offer) => offer.siteId === site.id))));
  const watchOnly = shown.flatMap((row) => row.offers.filter((offer) => usable(offer) && !offer.drivesPrice).map((offer) => offer.linkId));
  const effect = pending ? priceEffect(rows, new Set(pending.linkIds)) : null;
  const reset = (change: () => void) => { change(); setLimit(PAGE); };

  return (
    <section className="a-card overflow-hidden">
      <div className="a-card-head tracking-head">
        <div><h2 className="a-card-title">مقایسهٔ قیمت هر رنگ</h2><p className="a-card-desc">فقط لینک‌هایی که «قیمت‌گذار ما» هستند قیمت و موجودی تهران را عوض می‌کنند؛ بقیه فقط نمایش داده می‌شوند.</p></div>
        <input className="a-input" type="search" aria-label="جست‌وجوی گوشی" value={search} onChange={(event) => reset(() => setSearch(event.target.value))} placeholder="مدل، رنگ یا کد کالا…" />
      </div>
      <div className="tracking-filters">
        <nav className="a-segmented a-segmented--wrap" aria-label="فیلتر گوشی‌ها">
          {COMPARISON_FILTERS.map(([key, label]) => (
            <button key={key} type="button" className={`a-seg${filter === key ? ' a-seg--on' : ''}`} aria-pressed={filter === key} onClick={() => reset(() => setFilter(key))}>
              {label} ({formatNumber(found.filter((row) => matchesFilter(row, key)).length)})
            </button>
          ))}
        </nav>
        {filter === 'watch_only' && watchOnly.length > 0 && (
          <button type="button" className="a-btn a-btn--secondary a-btn--sm" disabled={busy} onClick={() => setPending({ linkIds: watchOnly, drivesPrice: true })}>
            قیمت‌گذار کردن {formatNumber(watchOnly.length)} لینک این فهرست
          </button>
        )}
      </div>
      {shown.length === 0 ? (
        rows.length === 0 ? <AdminState kind="empty" noun="گوشی" /> : <AdminState kind="filtered" noun="گوشی" action={<button type="button" className="a-btn a-btn--secondary a-btn--sm" onClick={() => reset(() => { setSearch(''); setFilter('all'); })}>پاک کردن فیلترها</button>} />
      ) : (
        <div className="a-table-wrap"><table className="a-table tracking-table">
          <thead><tr><th>گوشی</th><th>ما</th>{columns.map((site) => <th key={site.id}>{site.name}</th>)}<th>عملیات</th></tr></thead>
          <tbody>{shown.slice(0, limit).map((row) => (
            <tr key={row.id}>
              <td className="tracking-col-phone"><strong className="a-strong">{row.title}</strong><small className="a-cell-sub block">{row.color || row.colorEn || 'بدون رنگ'}{row.active ? '' : '، غیرفعال'}</small><small className="a-cell-sub block a-ltr">{row.productId}</small></td>
              <td className="tracking-col-own" data-label="ما"><strong className="a-strong">{row.price > 0 ? formatMoney(row.price) : 'بدون قیمت'}</strong><small className="a-cell-sub block">تهران: {formatNumber(row.tehranStock)} عدد</small></td>
              {columns.map((site) => {
                const offer = row.offers.find((entry) => entry.siteId === site.id);
                return (
                  <td key={site.id} className="tracking-col-site" data-label={site.name}>
                    <OfferCell row={row} site={site} offer={offer} busy={busy} onHistory={onHistory} onPick={onPick} onReject={onReject} onSwitch={() => offer && setPending({ linkIds: [offer.linkId], drivesPrice: !offer.drivesPrice })} />
                  </td>
                );
              })}
              <td><button type="button" className="a-btn a-btn--secondary a-btn--sm" disabled={row.offers.length === 0 || checkingId !== null} aria-busy={checkingId === row.id || undefined} onClick={() => onCheck(row.id)}>{checkingId === row.id ? 'در حال بررسی…' : 'بررسی'}</button></td>
            </tr>
          ))}</tbody>
        </table></div>
      )}
      {shown.length > limit && <div className="p-4 text-center"><button type="button" className="a-btn a-btn--secondary" onClick={() => setLimit(limit + PAGE)}>نمایش بیشتر ({formatNumber(shown.length - limit)} گوشی دیگر)</button></div>}

      <ConfirmDialog
        open={pending !== null}
        tone="primary"
        title={pending?.drivesPrice ? 'قیمت‌گذار کردن لینک' : 'فقط تماشا کردن لینک'}
        description={!pending || !effect ? '' : pending.drivesPrice
          ? `قیمت فروش و موجودی تهران ${formatNumber(effect.products)} گوشی از این به بعد خودکار از این سایت‌ها هم گرفته می‌شود. ${effect.changes ? `همین حالا قیمت حدود ${formatNumber(effect.changes)} گوشی در سایت عوض می‌شود (${formatNumber(effect.up)} گران‌تر، ${formatNumber(effect.down)} ارزان‌تر).` : 'قیمت فعلی هیچ گوشی‌ای عوض نمی‌شود.'}`
          : 'قیمت و موجودی این گوشی دیگر از این لینک گرفته نمی‌شود. قیمت فعلی همان‌طور که هست می‌ماند.'}
        confirmLabel={pending?.drivesPrice ? 'قیمت‌گذار کردن' : 'فقط تماشا'}
        busyLabel="در حال ذخیره…"
        busy={saving}
        onConfirm={() => {
          if (!pending) return;
          setSaving(true);
          void onDrivesPrice(pending.linkIds, pending.drivesPrice).then(() => setPending(null), () => undefined).finally(() => setSaving(false));
        }}
        onClose={() => { if (!saving) setPending(null); }}
      />
    </section>
  );
}
