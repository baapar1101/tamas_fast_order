import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { DEFAULT_LANDING_CONFIG, LANDING_SETTING_KEY, isoToTehranJalali, tehranJalaliToIso, yaldaOnlyUntil } from '@tamas/shared';
import { api } from '../../lib/api';
import { useToast } from '../../components/Toast';
import { MomentInput, formatMoment } from './FestivalSettings';

const TEHRAN_OFFSET_MS = 3.5 * 3_600_000;

/** The next 20:00 in Tehran (Iran keeps +03:30 all year). */
function nextTehranEvening(now = Date.now()): string {
  const tehran = new Date(now + TEHRAN_OFFSET_MS);
  let at = Date.UTC(tehran.getUTCFullYear(), tehran.getUTCMonth(), tehran.getUTCDate(), 20) - TEHRAN_OFFSET_MS;
  if (at <= now) at += 86_400_000;
  return new Date(at).toISOString();
}

/**
 * «فقط صفحهٔ یلدا»: until the chosen time every storefront address opens the
 * Yalda page. Stored inside the landing_page setting, which the public
 * bootstrap already carries (see yaldaOnlyUntil in @tamas/shared).
 */
export function YaldaOnlySwitch() {
  const toast = useToast();
  const qc = useQueryClient();
  const settings = useQuery({
    queryKey: ['admin', 'settings'],
    queryFn: () => api.get<{ settings: Record<string, string> }>('/admin/settings'),
  });
  const raw = settings.data?.settings[LANDING_SETTING_KEY];
  const until = yaldaOnlyUntil(raw);
  const active = until !== null && Date.now() < until;
  const [moment, setMoment] = useState(() => isoToTehranJalali(nextTehranEvening()) ?? { date: '', time: '20:00' });

  const save = useMutation({
    mutationFn: (next: string | null) => {
      let current: Record<string, unknown> = { ...DEFAULT_LANDING_CONFIG };
      try {
        if (raw) current = JSON.parse(raw) as Record<string, unknown>;
      } catch { /* an unreadable value falls back to the default landing */ }
      return api.put('/admin/settings', { [LANDING_SETTING_KEY]: JSON.stringify({ ...current, yaldaOnlyUntil: next }) });
    },
    onSuccess: async (_data, next) => {
      toast.ok(next ? `سایت تا ${formatMoment(next)} فقط صفحهٔ یلدا را نشان می‌دهد.` : 'همهٔ صفحه‌های سایت دوباره باز شد.');
      await qc.invalidateQueries({ queryKey: ['admin', 'settings'] });
    },
    onError: (error) => toast.error((error as Error).message),
  });

  const chosen = tehranJalaliToIso(moment.date, moment.time);
  const chosenInFuture = chosen !== null && Date.parse(chosen) > Date.now();

  return (
    <section className="a-card mt-4">
      <div className="a-card-head a-card-head--split">
        <div>
          <h3 className="a-card-title">فقط صفحهٔ یلدا</h3>
          <p className="a-card-desc">
            وقتی روشن است، همهٔ صفحه‌های فروشگاه (خانه، فروشگاه، کالا، سبد و پرداخت) به صفحهٔ یلدا می‌روند و خرید بسته است.
            پنل مدیریت باز می‌ماند و در ساعت تعیین‌شده سایت خودکار باز می‌شود.
          </p>
        </div>
        <span className={`a-badge ${active ? 'a-badge--amber' : 'a-badge--neutral'}`}>
          {settings.isLoading ? '…' : active ? `روشن تا ${formatMoment(new Date(until!).toISOString())}` : 'خاموش'}
        </span>
      </div>
      <div className="a-form-grid">
        <MomentInput id="yalda-only-until" label="باز شدن خودکار سایت در" value={moment} onChange={setMoment} />
      </div>
      <div className="a-card-actions mt-3">
        <button
          type="button"
          className="a-btn a-btn--primary"
          disabled={!chosenInFuture || save.isPending || settings.isLoading}
          aria-busy={save.isPending || undefined}
          onClick={() => chosen && save.mutate(chosen)}
        >
          {active ? 'تغییر ساعت' : 'روشن کردن'}
        </button>
        {active && (
          <button type="button" className="a-btn a-btn--secondary" disabled={save.isPending} onClick={() => save.mutate(null)}>
            خاموش کردن (باز کردن سایت)
          </button>
        )}
      </div>
      {!chosenInFuture && moment.date && <p className="a-hint mt-2">ساعت باز شدن باید در آینده باشد.</p>}
    </section>
  );
}
