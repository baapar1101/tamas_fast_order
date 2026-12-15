import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../../lib/api';
import { useToast } from '../../components/Toast';
import { AdminState } from '../components/AdminState';

type Config = {
  enabled: boolean; maxRank: number; startHour: number; endHour: number;
  first: string; second: string; third: string; promoted: string;
};
type Item = { rank: number; kind: 'first' | 'second' | 'third' | 'promoted'; name: string; phone: string; body: string; waiting: boolean };
type State = { config: Config; phase: string; sendingHours: boolean; items: Item[] };

const fa = (n: number) => n.toLocaleString('fa-IR');
const TEXTS: { key: 'first' | 'second' | 'third' | 'promoted'; label: string; hint: string }[] = [
  { key: 'first', label: 'پیامک نفر اول', hint: 'وقتی کسی صدرنشین می‌شود.' },
  { key: 'second', label: 'پیامک نفر دوم', hint: 'وقتی کسی به رتبهٔ دوم می‌رسد یا به آن برمی‌گردد.' },
  { key: 'third', label: 'پیامک نفر سوم', hint: 'وقتی کسی به رتبهٔ سوم می‌رسد یا به آن برمی‌گردد.' },
  { key: 'promoted', label: 'پیامک تبریک تغییر رتبه', hint: 'وقتی رتبهٔ کسی از چهارم به پایین بهتر می‌شود.' },
];

/** Automatic leaderboard SMS for the points campaign. */
export function RankSmsPanel() {
  const toast = useToast();
  const client = useQueryClient();
  const state = useQuery({ queryKey: ['admin', 'sms', 'rank-auto'], queryFn: () => api.get<State>('/admin/sms/rank-auto'), refetchInterval: 60_000 });
  const [draft, setDraft] = useState<Config | null>(null);
  useEffect(() => { if (state.data && !draft) setDraft(state.data.config); }, [state.data, draft]);
  const save = useMutation({
    mutationFn: (config: Config) => api.put<State>('/admin/sms/rank-auto', config),
    onSuccess: (result) => {
      client.setQueryData(['admin', 'sms', 'rank-auto'], result);
      setDraft(result.config);
      toast.ok(result.config.enabled ? 'ارسال خودکار روشن است.' : 'تنظیمات ذخیره شد؛ ارسال خودکار خاموش است.');
    },
    onError: (error: Error) => toast.error(error.message),
  });

  if (state.isError && !state.data) return <section className="a-card"><AdminState compact kind="error" error={state.error} onRetry={() => void state.refetch()} /></section>;
  if (!state.data || !draft) return <section className="a-card"><AdminState compact kind="loading" /></section>;
  const saved = state.data.config;
  const dirty = JSON.stringify(saved) !== JSON.stringify(draft);
  const waiting = state.data.items.filter(item => item.waiting).length;

  return <section className="a-card">
    <div className="a-card-head a-card-head--split">
      <div>
        <h3 className="a-card-title">پیامک خودکار رتبهٔ جشنواره</h3>
        <p className="a-card-desc">
          جدول هر ۱۰ دقیقه بررسی می‌شود. نفرات اول تا سوم با تغییر جایگاه، و بقیه تا رتبهٔ {fa(draft.maxRank)} با بهتر شدن رتبه پیامک می‌گیرند.
          هر مشتری حداکثر یک پیامک در ۲۴ ساعت می‌گیرد و فقط بین ساعت {fa(draft.startHour)} تا {fa(draft.endHour)} (به وقت تهران) ارسال می‌شود.
        </p>
      </div>
      <button type="button" role="switch" className="a-switch" aria-checked={draft.enabled} aria-label="روشن بودن پیامک خودکار رتبه" onClick={() => setDraft({ ...draft, enabled: !draft.enabled })} />
    </div>
    <div className="a-form-grid a-cols--2">
      {TEXTS.map(text => <div key={text.key} className="a-field">
        <label className="a-label" htmlFor={`rank-sms-${text.key}`}>{text.label}</label>
        <textarea id={`rank-sms-${text.key}`} className="a-textarea" rows={3} dir="rtl" maxLength={500} value={draft[text.key]} onChange={event => setDraft({ ...draft, [text.key]: event.target.value })} />
        <span className="a-note">{text.hint}</span>
      </div>)}
      <div className="a-field">
        <label className="a-label" htmlFor="rank-sms-max">پیامک تبریک تا رتبهٔ</label>
        <input id="rank-sms-max" className="a-input a-ltr" type="number" min={3} max={100} value={draft.maxRank} onChange={event => setDraft({ ...draft, maxRank: Number(event.target.value) })} />
      </div>
      <div className="a-field">
        <span className="a-label">ساعت ارسال (وقت تهران)</span>
        <div className="flex items-center gap-2">
          <input aria-label="از ساعت" className="a-input a-ltr" type="number" min={0} max={23} value={draft.startHour} onChange={event => setDraft({ ...draft, startHour: Number(event.target.value) })} />
          <span>تا</span>
          <input aria-label="تا ساعت" className="a-input a-ltr" type="number" min={1} max={24} value={draft.endHour} onChange={event => setDraft({ ...draft, endHour: Number(event.target.value) })} />
        </div>
      </div>
    </div>
    <p className="a-note">متغیرها: <code>{'{نام}'}</code>، <code>{'{اختلاف_امتیاز}'}</code> (فاصله تا امتیاز نفر اول)، <code>{'{رتبه_جدید}'}</code></p>
    <div className="mt-4 flex flex-wrap gap-2">
      <button type="button" className="a-btn a-btn--primary" disabled={!dirty || save.isPending} aria-busy={save.isPending || undefined} onClick={() => save.mutate(draft)}>
        {save.isPending ? 'در حال ذخیره…' : 'ذخیره'}
      </button>
      {dirty && <button type="button" className="a-btn a-btn--secondary" onClick={() => setDraft(saved)}>بازگردانی</button>}
    </div>
    <div className="mt-5 space-y-3">
      <h4 className="text-sm font-semibold">پیامک‌های نوبت بعدی ({fa(state.data.items.length)})</h4>
      <p className="a-note">
        {state.data.phase !== 'running' ? 'جشنواره در حال برگزاری نیست؛ پیامکی ارسال نمی‌شود.'
          : !saved.enabled ? 'ارسال خودکار خاموش است؛ این پیامک‌ها با روشن کردن کلید و ذخیره ارسال می‌شوند.'
          : !state.data.sendingHours ? 'اکنون خارج از ساعت ارسال است؛ از شروع ساعت ارسال فرستاده می‌شوند.'
          : 'در بررسی بعدی (حداکثر ۱۰ دقیقه) در صف ارسال قرار می‌گیرند.'}
        {waiting > 0 && ` ${fa(waiting)} مورد به خاطر پیامک ۲۴ ساعت اخیر منتظر می‌ماند.`}
      </p>
      {state.data.items.length === 0 ? <AdminState compact kind="empty" title="فعلاً تغییری در جدول نیست که پیامک بخواهد." /> :
        <div className="a-table-wrap"><table className="a-table"><thead><tr><th className="a-num">رتبه</th><th>مشتری</th><th>متن</th><th>وضعیت</th></tr></thead><tbody>
          {state.data.items.map(item => <tr key={`${item.rank}-${item.phone}`}>
            <td className="a-num">{fa(item.rank)}</td>
            <td>{item.name} <span className="a-note a-ltr">{item.phone}</span></td>
            <td className="max-w-96 whitespace-normal">{item.body}</td>
            <td>{item.waiting ? 'منتظر (پیامک ۲۴ ساعت اخیر)' : 'آمادهٔ ارسال'}</td>
          </tr>)}
        </tbody></table></div>}
    </div>
  </section>;
}
