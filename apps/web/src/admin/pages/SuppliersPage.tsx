import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { api } from '../../lib/api';
import { useToast } from '../../components/Toast';
import { AdminState, TableState } from '../components/AdminState';
import { ConfirmDialog } from '../components/ConfirmDialog';
import './suppliers-page.css';

/* ------------------------------ Types ------------------------------ */

type ListStatus = 'pending' | 'extracting' | 'ready' | 'failed';
interface Supplier {
  id: number;
  name: string;
  telegramChannel: string;
  captionKeyword: string;
  priceUnit: 'toman' | 'rial';
  priceMultiplier: number;
  isActive: boolean;
  autoApply: boolean;
  lastCheckedAt: string | null;
  lastError: string | null;
  latestList: { id: number; status: ListStatus; postedAt: string; itemCount: number } | null;
  /** The list whose prices are in use; null when there is none recent enough. */
  usedList: { id: number; postedAt: string; suggestions: number } | null;
  lastReadAt: string | null;
  problem: { kind: string; text: string } | null;
}
interface SuppliersResponse {
  suppliers: Supplier[];
  telegramConfigured: boolean;
  ai: { provider: string | null; label: string | null; model: string | null };
}
interface PriceList {
  id: number;
  supplierId: number;
  supplierName: string;
  source: 'telegram' | 'upload';
  telegramMessageId: number | null;
  caption: string;
  postedAt: string;
  status: ListStatus;
  aiProvider: string | null;
  aiModel: string | null;
  error: string | null;
  itemCount: number;
}
interface ReviewRow {
  itemId: number;
  section: string;
  title: string;
  color: string;
  cost: number | null;
  priceText: string;
  inStock: boolean;
  matchSource: string;
  matchScore: number;
  product: null | { id: number; productId: string; title: string; color: string | null; price: number; costPrice: number };
  newPrice: number | null;
  ruleName: string | null;
  blocked: string | null;
  suggestion: null | { product: { id: number; productId: string; title: string; color: string | null; price: number }; certain: boolean; reason: string; price: number | null; held: boolean };
}
interface Rule {
  id: number;
  supplierId: number | null;
  name: string;
  priority: number;
  matchText: string;
  minCost: number | null;
  maxCost: number | null;
  formula: string;
  isActive: boolean;
}
interface PriceChange {
  change: { id: number; productDbId: number; cost: number; oldPrice: number; newPrice: number; createdAt: string };
  productTitle: string;
  productCode: string;
}

interface MobilePricesResult {
  eligible: number;
  changed: Array<{ productId: string; oldPrice: number; price: number; supplier: string }>;
}

const num = (n: number | null | undefined) => (n === null || n === undefined ? '—' : n.toLocaleString('fa-IR'));
const dateTime = (value: string | null) => (value ? new Date(value).toLocaleString('fa-IR', { dateStyle: 'short', timeStyle: 'short' }) : '—');
const STATUS_LABEL: Record<ListStatus, [string, string]> = {
  pending: ['در صف خواندن', 'a-badge--neutral'],
  extracting: ['در حال خواندن', 'a-badge--info'],
  ready: ['خوانده شد', 'a-badge--success'],
  failed: ['ناموفق', 'a-badge--danger'],
};
type Tab = 'lists' | 'suppliers' | 'rules' | 'changes';
const TABS: Array<[Tab, string]> = [['lists', 'لیست‌های قیمت'], ['suppliers', 'تامین‌کنندگان'], ['rules', 'فرمول قیمت مصرف‌کننده'], ['changes', 'تغییرات قیمت سایت']];

/* ------------------------------ Page ------------------------------ */

/** Suppliers' daily price lists: read from Telegram by AI, matched to products, priced by formula. */
export function SuppliersPage() {
  const toast = useToast();
  const client = useQueryClient();
  const [tab, setTab] = useState<Tab>('lists');
  const [mobilePreview, setMobilePreview] = useState<MobilePricesResult | null>(null);
  const overview = useQuery({ queryKey: ['admin', 'suppliers'], queryFn: () => api.get<SuppliersResponse>('/admin/suppliers'), refetchInterval: 30_000 });
  const check = useMutation({
    mutationFn: () => api.post<{ message: string }>('/admin/suppliers/check', {}),
    onSuccess: (res) => { toast.ok(res.message); void client.invalidateQueries({ queryKey: ['admin', 'suppliers'] }); },
    onError: (err: Error) => toast.error(err.message),
  });
  const mobilePrices = useMutation({
    mutationFn: (apply: boolean) => api.post<MobilePricesResult>('/admin/suppliers/mobile-prices', { apply }),
    onSuccess: (result, apply) => {
      if (!apply && result.changed.length) setMobilePreview(result);
      else if (!apply) toast.ok(`از ${num(result.eligible)} واریانت واجد شرایط، هیچ قیمتی نیاز به تغییر ندارد.`);
      else {
        setMobilePreview(null);
        toast.ok(`قیمت ${num(result.changed.length)} واریانت موبایل به‌روز شد.`);
        void client.invalidateQueries({ queryKey: ['admin', 'suppliers'] });
        void client.invalidateQueries({ queryKey: ['admin', 'products'] });
      }
    },
    onError: (err: Error) => toast.error(err.message),
  });
  const data = overview.data;
  const aiLabel = data?.ai.label ?? null;

  return (
    <div className="a-page space-y-6">
      <section className="a-page-head">
        <div className="a-titles">
          <h1 className="a-title">تامین‌کنندگان</h1>
          <p className="a-subtitle">لیست قیمت روزانهٔ تامین‌کننده‌ها از کانال تلگرامشان خوانده می‌شود، با هوش مصنوعی به جدول تبدیل و به کالاهای سایت وصل می‌شود؛ قیمت مصرف‌کننده با فرمول شما ساخته می‌شود.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {data && (
            <>
              <span className={`a-badge ${data.telegramConfigured ? 'a-badge--success' : 'a-badge--warning'}`}>
                {data.telegramConfigured ? 'تلگرام وصل است' : 'حساب تلگرام تنظیم نشده'}
              </span>
              <span className={`a-badge ${aiLabel ? 'a-badge--success' : 'a-badge--warning'}`}>
                {aiLabel ? `هوش مصنوعی: ${aiLabel}` : 'کلید هوش مصنوعی تنظیم نشده'}
              </span>
            </>
          )}
          <button type="button" className="a-btn a-btn--primary" disabled={check.isPending || !data?.telegramConfigured} aria-busy={check.isPending || undefined} onClick={() => check.mutate()}>
            {check.isPending ? 'در حال بررسی کانال‌ها…' : 'بررسی کانال‌ها همین حالا'}
          </button>
          <button type="button" className="a-btn a-btn--secondary" disabled={mobilePrices.isPending} onClick={() => mobilePrices.mutate(false)}>
            بررسی کمترین قیمت موبایل‌ها
          </button>
        </div>
      </section>

      {data?.suppliers.filter((supplier) => supplier.problem).map((supplier) => (
        <p key={supplier.id} className="a-note supplier-warning" role="alert">
          <strong>{supplier.name}:</strong> {supplier.problem!.text}{' '}
          {supplier.usedList
            ? `قیمت‌ها فعلاً از لیست ${dateTime(supplier.usedList.postedAt)} گرفته می‌شود.`
            : `آخرین لیست خوانده‌شده: ${dateTime(supplier.lastReadAt)}. تا خوانده شدن لیست تازه، این تامین‌کننده قیمت و موجودی نمی‌دهد.`}
        </p>
      ))}

      <nav className="a-tabs" aria-label="بخش‌های تامین‌کنندگان">
        {TABS.map(([value, label]) => (
          <button key={value} type="button" className={`a-tab${tab === value ? ' a-tab--on' : ''}`} aria-pressed={tab === value} onClick={() => setTab(value)}>
            {label}
          </button>
        ))}
      </nav>

      {overview.isError && !data ? (
        <AdminState kind="error" title="اطلاعات تامین‌کنندگان دریافت نشد." error={overview.error} onRetry={() => void overview.refetch()} />
      ) : tab === 'lists' ? (
        <ListsTab suppliers={data?.suppliers ?? []} />
      ) : tab === 'suppliers' ? (
        <SuppliersTab data={data} loading={overview.isPending} />
      ) : tab === 'rules' ? (
        <RulesTab suppliers={data?.suppliers ?? []} />
      ) : (
        <ChangesTab />
      )}
      <ConfirmDialog
        open={mobilePreview !== null}
        title="به‌روزرسانی قیمت موبایل‌ها"
        description={`کمترین قیمت فروشِ تأمین‌کنندگان برای ${num(mobilePreview?.changed.length)} واریانت روی سایت ثبت می‌شود.`}
        hint={mobilePreview?.changed.slice(0, 6).map((row) => (
          <span className="block" key={row.productId}><bdi>{row.productId}</bdi> · {num(row.oldPrice)} ← {num(row.price)} تومان · {row.supplier}</span>
        ))}
        confirmLabel="ثبت قیمت‌ها"
        busyLabel="در حال ثبت قیمت‌ها…"
        tone="primary"
        busy={mobilePrices.isPending}
        onConfirm={() => mobilePrices.mutate(true)}
        onClose={() => setMobilePreview(null)}
      />
    </div>
  );
}

/* ------------------------------ Suppliers ------------------------------ */

const EMPTY_SUPPLIER = { name: '', telegramChannel: '', captionKeyword: 'لیست قیمت', priceUnit: 'toman' as 'toman' | 'rial', priceMultiplier: 1, isActive: true, autoApply: false };

function SuppliersTab({ data, loading }: { data: SuppliersResponse | undefined; loading: boolean }) {
  const toast = useToast();
  const client = useQueryClient();
  const [editing, setEditing] = useState<number | null>(null);
  const [form, setForm] = useState<typeof EMPTY_SUPPLIER>({ ...EMPTY_SUPPLIER });
  const [deleting, setDeleting] = useState<Supplier | null>(null);
  const refresh = () => void client.invalidateQueries({ queryKey: ['admin', 'suppliers'] });

  const save = useMutation({
    mutationFn: () => (editing ? api.patch(`/admin/suppliers/${editing}`, form) : api.post('/admin/suppliers', form)),
    onSuccess: () => { toast.ok(editing ? 'تامین‌کننده ذخیره شد.' : 'تامین‌کننده اضافه شد.'); setEditing(null); setForm({ ...EMPTY_SUPPLIER }); refresh(); },
    onError: (err: Error) => toast.error(err.message),
  });
  const remove = useMutation({
    mutationFn: (id: number) => api.del(`/admin/suppliers/${id}`),
    onSuccess: () => { toast.ok('تامین‌کننده حذف شد.'); setDeleting(null); refresh(); },
    onError: (err: Error) => toast.error(err.message),
  });

  const startEdit = (s: Supplier) => {
    setEditing(s.id);
    setForm({ name: s.name, telegramChannel: s.telegramChannel, captionKeyword: s.captionKeyword, priceUnit: s.priceUnit, priceMultiplier: s.priceMultiplier, isActive: s.isActive, autoApply: s.autoApply });
  };
  const submit = (event: FormEvent) => { event.preventDefault(); save.mutate(); };

  return (
    <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_380px]">
      <section className="a-card" aria-labelledby="suppliers-list-title">
        <div className="a-card-head"><div><h2 id="suppliers-list-title" className="a-card-title">تامین‌کنندگان</h2><p className="a-card-desc">هر تامین‌کننده با کانال تلگرامش؛ پستی که متنش کلمهٔ کلیدی را دارد لیست قیمت حساب می‌شود.</p></div></div>
        {loading ? <AdminState compact kind="loading" title="در حال دریافت تامین‌کنندگان…" /> : !data?.suppliers.length ? (
          <AdminState compact kind="empty" noun="تامین‌کننده" title="هنوز تامین‌کننده‌ای تعریف نشده است." text="از فرم کنار، مثلاً «فردادهمراه» با کانال fardadhamrah را اضافه کنید." />
        ) : (
          <div className="a-table-wrap">
            <table className="a-table">
              <thead><tr><th>نام</th><th>کانال</th><th>آخرین لیست</th><th>آخرین بررسی</th><th>اعمال خودکار</th><th>عملیات</th></tr></thead>
              <tbody>
                {data.suppliers.map((s) => (
                  <tr key={s.id}>
                    <td><span className="flex flex-col"><strong>{s.name}</strong>{!s.isActive && <span className="a-note">غیرفعال</span>}</span></td>
                    <td className="a-ltr">{s.telegramChannel ? <a href={`https://t.me/${s.telegramChannel}`} target="_blank" rel="noreferrer">@{s.telegramChannel}</a> : '—'}</td>
                    <td>{s.latestList ? <span className="flex flex-col"><span className={`a-badge ${STATUS_LABEL[s.latestList.status][1]}`}>{STATUS_LABEL[s.latestList.status][0]}</span><span className="a-note">{dateTime(s.latestList.postedAt)} · {num(s.latestList.itemCount)} ردیف</span></span> : <span className="a-note">هنوز نیامده</span>}</td>
                    <td><span className="flex flex-col"><span>{dateTime(s.lastCheckedAt)}</span>{s.lastError && <span className="a-note supplier-error" title={s.lastError}>{s.lastError}</span>}</span></td>
                    <td>{s.autoApply ? <span className="a-badge a-badge--warning">روشن</span> : <span className="a-badge a-badge--neutral">بعد از بازبینی</span>}</td>
                    <td className="whitespace-nowrap">
                      <button type="button" className="a-btn a-btn--secondary a-btn--xs" onClick={() => startEdit(s)}>ویرایش</button>{' '}
                      <button type="button" className="a-btn a-btn--ghost supplier-danger a-btn--xs" onClick={() => setDeleting(s)}>حذف</button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <div className="space-y-6">
        <form className="a-card space-y-3" onSubmit={submit} aria-labelledby="supplier-form-title">
          <div className="a-card-head"><div><h2 id="supplier-form-title" className="a-card-title">{editing ? 'ویرایش تامین‌کننده' : 'افزودن تامین‌کننده'}</h2></div></div>
          <label className="a-field"><span className="a-label">نام</span><input className="a-input" required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="فردادهمراه" /></label>
          <label className="a-field"><span className="a-label">کانال تلگرام</span><input className="a-input a-ltr" dir="ltr" value={form.telegramChannel} onChange={(e) => setForm({ ...form, telegramChannel: e.target.value })} placeholder="fardadhamrah یا https://t.me/fardadhamrah" /></label>
          <label className="a-field"><span className="a-label">کلمهٔ کلیدی پست لیست قیمت</span><input className="a-input" value={form.captionKeyword} onChange={(e) => setForm({ ...form, captionKeyword: e.target.value })} /></label>
          <div className="grid grid-cols-2 gap-3">
            <label className="a-field"><span className="a-label">واحد قیمت لیست</span><select className="a-select" value={form.priceUnit} onChange={(e) => setForm({ ...form, priceUnit: e.target.value as 'toman' | 'rial' })}><option value="toman">تومان</option><option value="rial">ریال</option></select></label>
            <label className="a-field"><span className="a-label">ضریب اعداد لیست</span><select className="a-select" value={form.priceMultiplier} onChange={(e) => setForm({ ...form, priceMultiplier: Number(e.target.value) })}><option value={1}>همان عدد</option><option value={1000}>هزار (×۱٬۰۰۰)</option><option value={1000000}>میلیون (×۱٬۰۰۰٬۰۰۰)</option></select></label>
          </div>
          <p className="a-note">اگر لیست «۱۹۰٬۰۰۰» را برای ۱۹۰ میلیون تومان می‌نویسد، ضریب را «هزار» بگذارید.</p>
          <label className="a-check"><input type="checkbox" checked={form.isActive} onChange={(e) => setForm({ ...form, isActive: e.target.checked })} /> <span>فعال (کانال مرتب بررسی شود)</span></label>
          <label className="a-check"><input type="checkbox" checked={form.autoApply} onChange={(e) => setForm({ ...form, autoApply: e.target.checked })} /> <span>قیمت‌ها بدون بازبینی روی سایت اعمال شوند</span></label>
          {form.autoApply && <p className="a-note supplier-warning">با این گزینه هر لیست تازه بلافاصله قیمت کالاهای وصل‌شده را عوض می‌کند. اول چند روز با بازبینی دستی کار کنید.</p>}
          <div className="flex justify-end gap-2">
            {editing && <button type="button" className="a-btn a-btn--secondary" onClick={() => { setEditing(null); setForm({ ...EMPTY_SUPPLIER }); }}>انصراف</button>}
            <button type="submit" className="a-btn a-btn--primary" disabled={save.isPending} aria-busy={save.isPending || undefined}>{save.isPending ? 'در حال ذخیره…' : editing ? 'ذخیرهٔ تغییرات' : 'افزودن'}</button>
          </div>
        </form>
        {data && <IntegrationCard data={data} />}
      </div>

      <ConfirmDialog
        open={Boolean(deleting)}
        title="حذف تامین‌کننده"
        description={<>«{deleting?.name}» با همهٔ لیست‌های قیمتش حذف می‌شود. قیمت‌هایی که قبلاً روی سایت اعمال شده عوض نمی‌شوند.</>}
        busy={remove.isPending}
        onConfirm={() => deleting && remove.mutate(deleting.id)}
        onClose={() => setDeleting(null)}
      />
    </div>
  );
}

function IntegrationCard({ data }: { data: SuppliersResponse }) {
  return (
    <section className="a-card space-y-3" aria-labelledby="supplier-integration-title">
      <div className="a-card-head"><div><h2 id="supplier-integration-title" className="a-card-title">اتصال‌ها</h2><p className="a-card-desc">کلید و آدرس هوش مصنوعی، پروکسی و ورود حساب تلگرام در تنظیمات است و همان‌جا تست می‌شود.</p></div></div>
      <ul className="space-y-2">
        <li className="flex items-center justify-between gap-2"><span>هوش مصنوعی</span><span className={`a-badge ${data.ai.label ? 'a-badge--success' : 'a-badge--warning'}`}>{data.ai.label ? `${data.ai.label} · ${data.ai.model}` : 'تنظیم نشده'}</span></li>
        <li className="flex items-center justify-between gap-2"><span>حساب تلگرام</span><span className={`a-badge ${data.telegramConfigured ? 'a-badge--success' : 'a-badge--warning'}`}>{data.telegramConfigured ? 'وصل' : 'وارد نشده'}</span></li>
      </ul>
      <div className="flex justify-end"><Link className="a-btn a-btn--secondary" to="/admin/settings?tab=suppliers-ai">تنظیمات و تست اتصال</Link></div>
    </section>
  );
}

/* ------------------------------ Lists ------------------------------ */

function ListsTab({ suppliers }: { suppliers: Supplier[] }) {
  const toast = useToast();
  const client = useQueryClient();
  const [supplierId, setSupplierId] = useState<number | ''>('');
  const [page, setPage] = useState(1);
  const [openId, setOpenId] = useState<number | null>(null);
  const [uploadFor, setUploadFor] = useState<number | ''>('');
  const lists = useQuery({
    queryKey: ['admin', 'suppliers', 'lists', supplierId, page],
    queryFn: () => api.get<{ items: PriceList[]; total: number; perPage: number }>('/admin/suppliers/lists', { supplierId: supplierId || undefined, page }),
    placeholderData: keepPreviousData,
    refetchInterval: (query) => (query.state.data?.items.some((l) => l.status === 'pending' || l.status === 'extracting') ? 5_000 : 30_000),
  });
  const upload = useMutation({
    mutationFn: (file: File) => { const form = new FormData(); form.append('file', file); return api.upload<{ list: PriceList }>(`/admin/suppliers/${uploadFor}/lists`, form); },
    onSuccess: (res) => {
      toast[res.list.status === 'failed' ? 'error' : 'ok'](res.list.status === 'failed'
        ? `خواندن لیست ناموفق بود: ${res.list.error ?? ''}`
        : 'لیست بارگذاری شد و در حال خواندن است؛ ممکن است چند دقیقه طول بکشد.');
      setOpenId(res.list.id);
      void client.invalidateQueries({ queryKey: ['admin', 'suppliers'] });
    },
    onError: (err: Error) => toast.error(err.message),
  });
  const data = lists.data;
  const pageCount = Math.max(1, Math.ceil((data?.total ?? 0) / (data?.perPage ?? 20)));

  const waiting = suppliers.filter((supplier) => supplier.usedList?.suggestions);
  if (openId) return <ListReview listId={openId} onBack={() => setOpenId(null)} />;

  return (
    <section className="a-card" aria-labelledby="price-lists-title">
      <div className="a-card-head a-card-head--split">
        <div><h2 id="price-lists-title" className="a-card-title">لیست‌های قیمت دریافتی</h2><p className="a-card-desc">هر لیست را باز کنید، اتصال ردیف‌ها به کالاها را بازبینی کنید و قیمت‌ها را روی سایت اعمال کنید.</p></div>
        <div className="flex flex-wrap items-end gap-2">
          <select className="a-select" aria-label="فیلتر تامین‌کننده" value={supplierId} onChange={(e) => { setSupplierId(e.target.value ? Number(e.target.value) : ''); setPage(1); }}>
            <option value="">همهٔ تامین‌کنندگان</option>
            {suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
          <select className="a-select" aria-label="تامین‌کنندهٔ لیست دستی" value={uploadFor} onChange={(e) => setUploadFor(e.target.value ? Number(e.target.value) : '')}>
            <option value="">بارگذاری دستی برای…</option>
            {suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
          <label className={`a-btn a-btn--secondary${!uploadFor || upload.isPending ? ' is-disabled' : ''}`} aria-busy={upload.isPending || undefined}>
            {upload.isPending ? 'در حال بارگذاری…' : 'بارگذاری عکس لیست'}
            <input type="file" accept="image/jpeg,image/png,image/webp" className="sr-only" disabled={!uploadFor || upload.isPending} onChange={(e) => { const file = e.target.files?.[0]; e.target.value = ''; if (file) upload.mutate(file); }} />
          </label>
        </div>
      </div>
      {waiting.map((supplier) => (
        <div key={supplier.id} className="supplier-suggest-bar">
          <p className="a-note">{num(supplier.usedList!.suggestions)} ردیف از آخرین لیست {supplier.name} به گوشی‌های سایت می‌خورد و منتظر تأیید شماست.</p>
          <button type="button" className="a-btn a-btn--primary" onClick={() => setOpenId(supplier.usedList!.id)}>دیدن پیشنهادها</button>
        </div>
      ))}
      {lists.isError && !data ? <AdminState compact kind="error" title="لیست‌ها دریافت نشد." error={lists.error} onRetry={() => void lists.refetch()} /> : (
        <div className="a-table-wrap" aria-busy={lists.isFetching || undefined}>
          <table className="a-table">
            <thead><tr><th>تامین‌کننده</th><th>زمان انتشار</th><th>منبع</th><th>وضعیت</th><th>ردیف‌ها</th><th>هوش مصنوعی</th><th /></tr></thead>
            <tbody>
              {lists.isPending ? <TableState colSpan={7} kind="loading" title="در حال دریافت لیست‌ها…" /> : !data?.items.length ? (
                <TableState colSpan={7} kind="empty" noun="لیست" title="هنوز لیست قیمتی دریافت نشده است." text="بعد از تعریف تامین‌کننده و تنظیم حساب تلگرام، لیست تازه خودکار اینجا می‌آید." />
              ) : data.items.map((list) => (
                <tr key={list.id}>
                  <td><strong>{list.supplierName}</strong></td>
                  <td className="whitespace-nowrap">{dateTime(list.postedAt)}</td>
                  <td>{list.source === 'telegram' ? <span className="a-ltr">پست {num(list.telegramMessageId)}</span> : 'بارگذاری دستی'}</td>
                  <td><span className="flex flex-col"><span className={`a-badge ${STATUS_LABEL[list.status][1]}`}>{STATUS_LABEL[list.status][0]}</span>{list.error && <span className="a-note supplier-error" title={list.error}>{list.error}</span>}</span></td>
                  <td>{num(list.itemCount)}</td>
                  <td className="a-ltr a-note">{list.aiModel ?? '—'}</td>
                  <td><button type="button" className="a-btn a-btn--secondary a-btn--xs" onClick={() => setOpenId(list.id)}>بازبینی</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {data && pageCount > 1 && (
        <footer className="a-pager">
          <span className="a-pager-info a-pager-count">{num(data.total)} لیست</span>
          <div className="a-pager-actions">
            <button type="button" className="a-btn a-btn--secondary" disabled={page <= 1} onClick={() => setPage(page - 1)}>صفحه قبلی</button>
            <span className="a-pager-info">صفحه {num(page)} از {num(pageCount)}</span>
            <button type="button" className="a-btn a-btn--secondary" disabled={page >= pageCount} onClick={() => setPage(page + 1)}>صفحه بعدی</button>
          </div>
        </footer>
      )}
    </section>
  );
}

type RowFilter = 'suggestions' | 'changes' | 'unmatched' | 'all';

function ListReview({ listId, onBack }: { listId: number; onBack: () => void }) {
  const toast = useToast();
  const client = useQueryClient();
  const [chosenFilter, setFilter] = useState<RowFilter | null>(null);
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [confirming, setConfirming] = useState<'selected' | 'all' | null>(null);
  const [approving, setApproving] = useState<ReviewRow[] | null>(null);
  const [matching, setMatching] = useState<ReviewRow | null>(null);
  const [imageUrl, setImageUrl] = useState<string | null>(null);
  const [showImage, setShowImage] = useState(false);

  const review = useQuery({
    queryKey: ['admin', 'suppliers', 'review', listId],
    queryFn: () => api.get<{ list: PriceList; rows: ReviewRow[] }>(`/admin/suppliers/lists/${listId}/review`),
    refetchInterval: (query) => (['pending', 'extracting'].includes(query.state.data?.list.status ?? '') ? 4_000 : false),
  });
  useEffect(() => {
    if (!showImage || imageUrl) return;
    let url: string | null = null;
    api.objectUrl(`/admin/suppliers/lists/${listId}/image`).then((u) => { url = u; setImageUrl(u); }).catch((err: Error) => toast.error(err.message));
    return () => { if (url) URL.revokeObjectURL(url); };
  }, [showImage, imageUrl, listId, toast]);

  const refresh = () => void client.invalidateQueries({ queryKey: ['admin', 'suppliers'] });
  const reprocess = useMutation({
    // The server starts reading and answers at once; the list polls while it reads.
    mutationFn: () => api.post<{ message: string }>(`/admin/suppliers/lists/${listId}/process`, {}),
    onSuccess: (res) => { toast.ok(res.message); refresh(); },
    onError: (err: Error) => toast.error(err.message),
  });
  const apply = useMutation({
    mutationFn: (itemIds?: number[]) => api.post<{ message: string }>(`/admin/suppliers/lists/${listId}/apply`, itemIds ? { itemIds } : {}),
    onSuccess: (res) => { toast.ok(res.message); setConfirming(null); setSelected(new Set()); refresh(); },
    onError: (err: Error) => toast.error(err.message),
  });

  const approve = useMutation({
    mutationFn: (itemIds: number[]) => api.post<{ message: string }>('/admin/suppliers/items/approve', { itemIds }),
    onSuccess: (res) => { toast.ok(res.message); setApproving(null); refresh(); void client.invalidateQueries({ queryKey: ['admin', 'products'] }); },
    onError: (err: Error) => toast.error(err.message),
  });

  const rows = review.data?.rows ?? [];
  const suggested = rows.filter((r) => r.suggestion);
  const certain = suggested.filter((r) => r.suggestion!.certain && !r.suggestion!.held);
  const repriced = approving?.filter(({ suggestion }) => suggestion && suggestion.price !== null && !suggestion.held && suggestion.price !== suggestion.product.price) ?? [];
  const filter: RowFilter = chosenFilter ?? (suggested.length ? 'suggestions' : 'changes');
  const actionable = rows.filter((r) => !r.blocked && r.newPrice !== null);
  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rows.filter((r) => (filter === 'all' || (filter === 'suggestions' ? r.suggestion : filter === 'changes' ? !r.blocked : !r.product))
      && (!q || `${r.section} ${r.title} ${r.color} ${r.product?.title ?? ''} ${r.suggestion?.product.title ?? ''}`.toLowerCase().includes(q)));
  }, [rows, filter, search]);
  const list = review.data?.list;
  const toggle = (id: number, on: boolean) => setSelected((prev) => { const next = new Set(prev); if (on) next.add(id); else next.delete(id); return next; });
  const selectable = visible.filter((r) => !r.blocked);
  const allSelected = selectable.length > 0 && selectable.every((r) => selected.has(r.itemId));

  return (
    <section className="a-card" aria-labelledby="review-title">
      <div className="a-card-head a-card-head--split">
        <div>
          <button type="button" className="a-btn a-btn--ghost a-btn--xs mb-2" onClick={onBack}>→ بازگشت به لیست‌ها</button>
          <h2 id="review-title" className="a-card-title">{list ? `${list.supplierName} — ${dateTime(list.postedAt)}` : 'بازبینی لیست'}</h2>
          {list && <p className="a-card-desc"><span className={`a-badge ${STATUS_LABEL[list.status][1]}`}>{STATUS_LABEL[list.status][0]}</span> {num(rows.length)} ردیف · {num(rows.filter((r) => r.product).length)} وصل به کالا · {num(actionable.length)} تغییر قیمت{list.error ? ` · ${list.error}` : ''}</p>}
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" className="a-btn a-btn--secondary" onClick={() => setShowImage(!showImage)}>{showImage ? 'بستن تصویر' : 'نمایش تصویر لیست'}</button>
          <button type="button" className="a-btn a-btn--secondary" disabled={reprocess.isPending} aria-busy={reprocess.isPending || undefined} onClick={() => reprocess.mutate()}>{reprocess.isPending ? 'در حال خواندن…' : 'خواندن دوباره با هوش مصنوعی'}</button>
          <button type="button" className="a-btn a-btn--secondary" disabled={!selected.size || apply.isPending} onClick={() => setConfirming('selected')}>اعمال {num(selected.size)} ردیف انتخابی</button>
          <button type="button" className="a-btn a-btn--primary" disabled={!actionable.length || apply.isPending} onClick={() => setConfirming('all')}>اعمال همهٔ {num(actionable.length)} تغییر</button>
        </div>
      </div>

      {showImage && <div className="supplier-image">{imageUrl ? <img src={imageUrl} alt="تصویر لیست قیمت" /> : <AdminState compact kind="loading" title="در حال دریافت تصویر…" />}</div>}

      <div className="mb-4 flex flex-wrap items-center gap-3">
        <nav className="a-segmented" aria-label="فیلتر ردیف‌ها">
          {([...(suggested.length ? [['suggestions', `پیشنهادها (${num(suggested.length)})`]] : []), ['changes', `تغییر قیمت (${num(actionable.length)})`], ['unmatched', `وصل‌نشده (${num(rows.filter((r) => !r.product).length)})`], ['all', `همه (${num(rows.length)})`]] as Array<[RowFilter, string]>).map(([value, label]) => (
            <button key={value} type="button" className={`a-seg${filter === value ? ' a-seg--on' : ''}`} aria-current={filter === value ? 'true' : undefined} onClick={() => setFilter(value)}>{label}</button>
          ))}
        </nav>
        <input className="a-input w-full sm:w-72" type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="مدل، رنگ یا کالای سایت…" aria-label="جست‌وجو در ردیف‌ها" />
      </div>

      {filter === 'suggestions' && suggested.length > 0 && (
        <div className="supplier-suggest-bar">
          <p className="a-note">این ردیف‌ها به گوشی‌های سایت می‌خورند ولی تا تأیید شما هیچ قیمتی را عوض نمی‌کنند. هر تأیید برای لیست‌های بعدی هم می‌ماند.</p>
          {certain.length > 0 && <button type="button" className="a-btn a-btn--primary" disabled={approve.isPending} onClick={() => setApproving(certain)}>تأیید {num(certain.length)} مورد مطمئن</button>}
        </div>
      )}

      {review.isError && !review.data ? <AdminState compact kind="error" title="لیست دریافت نشد." error={review.error} onRetry={() => void review.refetch()} /> : (
        <div className="a-table-wrap" aria-busy={review.isFetching || undefined}>
          <table className="a-table supplier-review">
            <thead>
              <tr>
                <th className="a-center">{filter !== 'suggestions' && <input type="checkbox" aria-label="انتخاب همهٔ ردیف‌های قابل اعمال" checked={allSelected} onChange={(e) => selectable.forEach((r) => toggle(r.itemId, e.target.checked))} />}</th>
                <th>ردیف لیست</th><th>قیمت تامین‌کننده</th><th>کالای سایت</th><th>قیمت فعلی سایت</th><th>قیمت جدید</th><th>وضعیت</th>
              </tr>
            </thead>
            <tbody>
              {review.isPending ? <TableState colSpan={7} kind="loading" title="در حال دریافت ردیف‌ها…" /> : !visible.length ? (
                <TableState colSpan={7} kind={rows.length ? 'filtered' : 'empty'} noun="ردیف" title={rows.length ? undefined : list?.status === 'failed' ? 'هوش مصنوعی این لیست را نخواند.' : 'ردیفی خوانده نشده است.'} />
              ) : visible.map((r) => {
                if (filter === 'suggestions' && r.suggestion) return <SuggestionRow key={r.itemId} row={r} suggestion={r.suggestion} busy={approve.isPending} onApprove={() => setApproving([r])} onChange={() => setMatching(r)} />;
                const diff = r.newPrice !== null && r.product ? r.newPrice - r.product.price : null;
                return (
                  <tr key={r.itemId} className={r.inStock ? undefined : 'is-muted'}>
                    <td className="a-center">{!r.blocked && <input type="checkbox" aria-label={`انتخاب ${r.title}`} checked={selected.has(r.itemId)} onChange={(e) => toggle(r.itemId, e.target.checked)} />}</td>
                    <td><span className="flex flex-col"><span className="a-ltr" dir="ltr">{r.title}{r.color ? ` — ${r.color}` : ''}</span><span className="a-note">{r.section}</span></span></td>
                    <td className="whitespace-nowrap" title={r.priceText}>{num(r.cost)}</td>
                    <td>
                      <span className="flex flex-col items-start gap-1">
                        {r.product ? <span>{r.product.title}{r.product.color ? ` (${r.product.color})` : ''}</span> : <span className="a-note">وصل نشده</span>}
                        <span className="flex items-center gap-2">
                          {r.matchSource === 'auto' && <span className="a-badge a-badge--info" title={`امتیاز ${r.matchScore}`}>خودکار</span>}
                          {r.matchSource === 'manual' && <span className="a-badge a-badge--neutral">دستی</span>}
                          <button type="button" className="a-btn a-btn--ghost a-btn--xs" onClick={() => setMatching(r)}>{r.product ? 'تغییر' : 'وصل کردن'}</button>
                        </span>
                      </span>
                    </td>
                    <td className="whitespace-nowrap">{num(r.product?.price)}</td>
                    <td className="whitespace-nowrap">
                      {r.newPrice !== null ? <span className="flex flex-col"><strong>{num(r.newPrice)}</strong>{diff !== null && diff !== 0 && <span className={diff > 0 ? 'supplier-up' : 'supplier-down'}>{diff > 0 ? '+' : ''}{num(diff)}</span>}{r.ruleName && <span className="a-note">{r.ruleName}</span>}</span> : '—'}
                    </td>
                    <td>{r.blocked ? <span className="a-note">{r.blocked}</span> : <span className="a-badge a-badge--success">آمادهٔ اعمال</span>}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(confirming)}
        tone="primary"
        title="اعمال قیمت روی سایت"
        confirmLabel="اعمال قیمت‌ها"
        busyLabel="در حال اعمال…"
        description={<>قیمت فروش {num(confirming === 'all' ? actionable.length : selected.size)} کالا طبق فرمول عوض می‌شود و قیمت تامین‌کننده به‌عنوان قیمت خرید کالا ثبت می‌شود. کالاهای بلک فرایدی دست نمی‌خورند.</>}
        busy={apply.isPending}
        onConfirm={() => apply.mutate(confirming === 'selected' ? [...selected] : undefined)}
        onClose={() => setConfirming(null)}
      />
      <ConfirmDialog
        open={approving !== null}
        tone="primary"
        title={approving?.length === 1 ? 'تأیید تطبیق' : 'تأیید گروهی تطبیق‌ها'}
        confirmLabel="تأیید و اعمال قیمت"
        busyLabel="در حال اعمال…"
        description={<>از این به بعد قیمت و موجودی تهران {num(approving?.length)} گوشی از این لیست هم گرفته می‌شود. {repriced.length ? `همین حالا قیمت ${num(repriced.length)} گوشی در سایت عوض می‌شود.` : 'قیمتی همین حالا عوض نمی‌شود.'}</>}
        hint={repriced.slice(0, 6).map((r) => (
          <span className="block" key={r.itemId}>{r.suggestion!.product.title}{r.suggestion!.product.color ? ` (${r.suggestion!.product.color})` : ''}: {num(r.suggestion!.product.price)} ← {num(r.suggestion!.price)}</span>
        ))}
        busy={approve.isPending}
        onConfirm={() => approving && approve.mutate(approving.map((r) => r.itemId))}
        onClose={() => setApproving(null)}
      />
      {matching && <MatchDialog row={matching} onClose={() => setMatching(null)} onDone={() => { setMatching(null); refresh(); }} />}
    </section>
  );
}

/** A row that seems to be one of our phones, next to that phone and the price approving it would set. */
function SuggestionRow({ row, suggestion, busy, onApprove, onChange }: { row: ReviewRow; suggestion: NonNullable<ReviewRow['suggestion']>; busy: boolean; onApprove: () => void; onChange: () => void }) {
  const { product, price } = suggestion;
  const diff = price === null ? 0 : price - product.price;
  return (
    <tr className={row.inStock ? undefined : 'is-muted'}>
      <td className="a-center" />
      <td><span className="flex flex-col"><span className="a-ltr" dir="ltr">{row.title}{row.color ? ` — ${row.color}` : ''}</span><span className="a-note">{row.section}</span></span></td>
      <td className="whitespace-nowrap" title={row.priceText}>{row.inStock ? num(row.cost) : 'ناموجود'}</td>
      <td><span className="flex flex-col items-start gap-1">
        <span>{product.title}{product.color ? ` (${product.color})` : ''}</span>
        {suggestion.certain ? <span className="a-badge a-badge--success">مطمئن</span> : <span className="a-note supplier-doubt">{suggestion.reason}</span>}
      </span></td>
      <td className="whitespace-nowrap">{num(product.price)}</td>
      <td className="whitespace-nowrap"><span className="flex flex-col"><strong>{num(price)}</strong>{diff !== 0 && <span className={diff > 0 ? 'supplier-up' : 'supplier-down'}>{diff > 0 ? '+' : ''}{num(diff)}</span>}{suggestion.held && <span className="a-note supplier-doubt">غیرعادی است و خودکار اعمال نمی‌شود</span>}</span></td>
      <td><span className="flex flex-wrap gap-2">
        <button type="button" className="a-btn a-btn--primary a-btn--xs" disabled={busy} onClick={onApprove}>تأیید</button>
        <button type="button" className="a-btn a-btn--ghost a-btn--xs" onClick={onChange}>کالای دیگر</button>
      </span></td>
    </tr>
  );
}

function MatchDialog({ row, onClose, onDone }: { row: ReviewRow; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const [q, setQ] = useState(row.title.replace(/\s+\d+\s*\/\s*\d+.*/, '').slice(0, 40));
  const [term, setTerm] = useState(q);
  useEffect(() => { const t = setTimeout(() => setTerm(q.trim()), 300); return () => clearTimeout(t); }, [q]);
  const results = useQuery({
    queryKey: ['admin', 'suppliers', 'products', term],
    queryFn: () => api.get<{ items: Array<{ id: number; productId: string; title: string; color: string | null; price: number }> }>('/admin/suppliers/products', { q: term }),
    enabled: term.length > 0,
  });
  const save = useMutation({
    mutationFn: (productDbId: number | null) => api.post<{ contradicts: boolean }>(`/admin/suppliers/items/${row.itemId}/match`, { productDbId }),
    onSuccess: (res, productDbId) => {
      if (res.contradicts) toast.error('وصل شد، ولی مدل، حافظه، کشور یا رنگ این ردیف با کالا یکی نیست و قیمتش اعمال نمی‌شود.');
      else toast.ok(productDbId ? 'به کالا وصل شد؛ از این به بعد همین ردیف خودکار وصل می‌شود.' : 'این ردیف از این به بعد نادیده گرفته می‌شود.');
      onDone();
    },
    onError: (err: Error) => toast.error(err.message),
  });
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className="admin-modal-backdrop fixed inset-0 z-50 flex items-center justify-center p-4 overflow-y-auto" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="admin-modal-surface a-card w-full max-w-2xl space-y-3" role="dialog" aria-modal="true" aria-labelledby="match-dialog-title">
        <h2 id="match-dialog-title" className="a-card-title">وصل کردن ردیف به کالای سایت</h2>
        <p className="a-card-desc a-ltr" dir="ltr">{row.section} · {row.title}{row.color ? ` — ${row.color}` : ''} · {num(row.cost)}</p>
        <input className="a-input" type="search" autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="نام، کد یا SKU کالا…" aria-label="جست‌وجوی کالا" />
        <div className="supplier-match-results">
          {results.isFetching && !results.data ? <AdminState compact kind="loading" title="در حال جست‌وجو…" /> : !results.data?.items.length ? <AdminState compact kind="empty" noun="کالا" /> : (
            <ul className="space-y-1">
              {results.data.items.map((p) => (
                <li key={p.id}>
                  <button type="button" className={`supplier-match-item${(row.product ?? row.suggestion?.product)?.id === p.id ? ' is-current' : ''}`} disabled={save.isPending} onClick={() => save.mutate(p.id)}>
                    <span>{p.title}{p.color ? ` (${p.color})` : ''}</span>
                    <span className="a-note a-ltr">{p.productId} · {num(p.price)}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
        <div className="flex justify-between gap-2">
          <button type="button" className="a-btn a-btn--ghost supplier-danger" disabled={save.isPending} onClick={() => save.mutate(null)}>این ردیف را نادیده بگیر</button>
          <button type="button" className="a-btn a-btn--secondary" onClick={onClose}>بستن</button>
        </div>
      </div>
    </div>
  );
}

/* ------------------------------ Rules ------------------------------ */

const EMPTY_RULE = { supplierId: null as number | null, name: '', priority: 100, matchText: '', minCost: '' as number | '', maxCost: '' as number | '', formula: 'round(cost * 1.03 + 100000, 10000)', isActive: true };

function RulesTab({ suppliers }: { suppliers: Supplier[] }) {
  const toast = useToast();
  const client = useQueryClient();
  const rules = useQuery({ queryKey: ['admin', 'suppliers', 'rules'], queryFn: () => api.get<{ rules: Rule[] }>('/admin/suppliers/rules') });
  const [editing, setEditing] = useState<number | null>(null);
  const [form, setForm] = useState({ ...EMPTY_RULE });
  const [sample, setSample] = useState(20_000_000);
  const [tested, setTested] = useState<{ ok: boolean; result?: number; error?: string } | null>(null);
  const [deleting, setDeleting] = useState<Rule | null>(null);
  const refresh = () => void client.invalidateQueries({ queryKey: ['admin', 'suppliers'] });

  useEffect(() => {
    const t = setTimeout(() => {
      if (!form.formula.trim()) { setTested(null); return; }
      api.post<{ ok: boolean; result?: number; error?: string }>('/admin/suppliers/rules/test', { formula: form.formula, cost: sample || 0 })
        .then(setTested).catch(() => setTested(null));
    }, 350);
    return () => clearTimeout(t);
  }, [form.formula, sample]);

  const payload = () => ({ ...form, minCost: form.minCost === '' ? null : form.minCost, maxCost: form.maxCost === '' ? null : form.maxCost });
  const save = useMutation({
    mutationFn: () => (editing ? api.patch(`/admin/suppliers/rules/${editing}`, payload()) : api.post('/admin/suppliers/rules', payload())),
    onSuccess: () => { toast.ok('فرمول ذخیره شد.'); setEditing(null); setForm({ ...EMPTY_RULE }); refresh(); },
    onError: (err: Error) => toast.error(err.message),
  });
  const remove = useMutation({
    mutationFn: (id: number) => api.del(`/admin/suppliers/rules/${id}`),
    onSuccess: () => { toast.ok('فرمول حذف شد.'); setDeleting(null); refresh(); },
    onError: (err: Error) => toast.error(err.message),
  });
  const supplierName = (id: number | null) => (id === null ? 'همه' : suppliers.find((s) => s.id === id)?.name ?? '—');

  return (
    <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_420px]">
      <section className="a-card" aria-labelledby="rules-title">
        <div className="a-card-head"><div><h2 id="rules-title" className="a-card-title">فرمول‌های قیمت مصرف‌کننده</h2><p className="a-card-desc">برای هر ردیف لیست، اولین فرمول فعالی که به آن می‌خورد قیمت سایت را می‌سازد: اول فرمول‌های مخصوص همان تامین‌کننده، بعد اولویت کمتر.</p></div></div>
        {rules.isPending ? <AdminState compact kind="loading" title="در حال دریافت فرمول‌ها…" /> : rules.isError ? <AdminState compact kind="error" error={rules.error} onRetry={() => void rules.refetch()} /> : !rules.data.rules.length ? (
          <AdminState compact kind="empty" noun="فرمول" title="هنوز فرمولی نیست؛ بدون فرمول هیچ قیمتی روی سایت اعمال نمی‌شود." />
        ) : (
          <div className="a-table-wrap">
            <table className="a-table">
              <thead><tr><th>نام</th><th>تامین‌کننده</th><th>شرط</th><th className="a-ltr">فرمول</th><th>اولویت</th><th /></tr></thead>
              <tbody>
                {rules.data.rules.map((r) => (
                  <tr key={r.id} className={r.isActive ? undefined : 'is-muted'}>
                    <td><strong>{r.name}</strong>{!r.isActive && <span className="a-note"> (خاموش)</span>}</td>
                    <td>{supplierName(r.supplierId)}</td>
                    <td><span className="flex flex-col">{r.matchText ? <span>شامل: {r.matchText}</span> : <span className="a-note">همهٔ ردیف‌ها</span>}{(r.minCost !== null || r.maxCost !== null) && <span className="a-note">قیمت {num(r.minCost ?? 0)} تا {r.maxCost !== null ? num(r.maxCost) : 'بی‌نهایت'}</span>}</span></td>
                    <td className="a-ltr" dir="ltr"><code>{r.formula}</code></td>
                    <td>{num(r.priority)}</td>
                    <td className="whitespace-nowrap">
                      <button type="button" className="a-btn a-btn--secondary a-btn--xs" onClick={() => { setEditing(r.id); setForm({ supplierId: r.supplierId, name: r.name, priority: r.priority, matchText: r.matchText, minCost: r.minCost ?? '', maxCost: r.maxCost ?? '', formula: r.formula, isActive: r.isActive }); }}>ویرایش</button>{' '}
                      <button type="button" className="a-btn a-btn--ghost supplier-danger a-btn--xs" onClick={() => setDeleting(r)}>حذف</button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <form className="a-card space-y-3" onSubmit={(e) => { e.preventDefault(); save.mutate(); }} aria-labelledby="rule-form-title">
        <div className="a-card-head"><div><h2 id="rule-form-title" className="a-card-title">{editing ? 'ویرایش فرمول' : 'فرمول جدید'}</h2></div></div>
        <label className="a-field"><span className="a-label">نام</span><input className="a-input" required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="مثلاً گوشی سامسونگ" /></label>
        <label className="a-field"><span className="a-label">تامین‌کننده</span>
          <select className="a-select" value={form.supplierId ?? ''} onChange={(e) => setForm({ ...form, supplierId: e.target.value ? Number(e.target.value) : null })}>
            <option value="">همهٔ تامین‌کنندگان</option>
            {suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
        </label>
        <label className="a-field"><span className="a-label">فقط ردیف‌هایی که این کلمه‌ها را دارند (با ویرگول جدا کنید)</span><input className="a-input" value={form.matchText} onChange={(e) => setForm({ ...form, matchText: e.target.value })} placeholder="iphone, galaxy s" /></label>
        <div className="grid grid-cols-3 gap-3">
          <label className="a-field"><span className="a-label">از قیمت</span><input className="a-input a-ltr" dir="ltr" inputMode="numeric" value={form.minCost} onChange={(e) => setForm({ ...form, minCost: e.target.value ? Number(e.target.value.replace(/\D/g, '')) : '' })} /></label>
          <label className="a-field"><span className="a-label">تا قیمت</span><input className="a-input a-ltr" dir="ltr" inputMode="numeric" value={form.maxCost} onChange={(e) => setForm({ ...form, maxCost: e.target.value ? Number(e.target.value.replace(/\D/g, '')) : '' })} /></label>
          <label className="a-field"><span className="a-label">اولویت</span><input className="a-input a-ltr" dir="ltr" type="number" min={0} value={form.priority} onChange={(e) => setForm({ ...form, priority: Number(e.target.value) })} /></label>
        </div>
        <label className="a-field"><span className="a-label">فرمول</span><input className="a-input a-ltr supplier-formula" dir="ltr" required value={form.formula} onChange={(e) => setForm({ ...form, formula: e.target.value })} /></label>
        <div className="supplier-formula-help a-note">
          <p><code>cost</code> = قیمت تامین‌کننده (تومان). عملگرها: <code>+ - * / ( )</code>. توابع: <code>round(x, گام)</code>، <code>ceil(x, گام)</code>، <code>floor(x, گام)</code>، <code>min</code>، <code>max</code>.</p>
          <p className="a-ltr" dir="ltr">round(cost * 1.03 + 100000, 10000) · ceil(cost * 1.05, 100000) · max(cost + 500000, cost * 1.02)</p>
        </div>
        <div className="supplier-tester">
          <label className="a-field"><span className="a-label">آزمایش با قیمت تامین‌کننده</span><input className="a-input a-ltr" dir="ltr" inputMode="numeric" value={sample} onChange={(e) => setSample(Number(e.target.value.replace(/\D/g, '')) || 0)} /></label>
          <div className="supplier-tester-result" role="status">{tested ? (tested.ok ? <>قیمت سایت: <strong>{num(tested.result)}</strong> تومان</> : <span className="supplier-error">{tested.error}</span>) : '—'}</div>
        </div>
        <label className="a-check"><input type="checkbox" checked={form.isActive} onChange={(e) => setForm({ ...form, isActive: e.target.checked })} /> <span>فعال</span></label>
        <div className="flex justify-end gap-2">
          {editing && <button type="button" className="a-btn a-btn--secondary" onClick={() => { setEditing(null); setForm({ ...EMPTY_RULE }); }}>انصراف</button>}
          <button type="submit" className="a-btn a-btn--primary" disabled={save.isPending || (tested !== null && !tested.ok)} aria-busy={save.isPending || undefined}>{save.isPending ? 'در حال ذخیره…' : editing ? 'ذخیرهٔ فرمول' : 'افزودن فرمول'}</button>
        </div>
      </form>

      <ConfirmDialog
        open={Boolean(deleting)}
        title="حذف فرمول"
        description={<>فرمول «{deleting?.name}» حذف می‌شود. قیمت‌هایی که قبلاً اعمال شده عوض نمی‌شوند.</>}
        busy={remove.isPending}
        onConfirm={() => deleting && remove.mutate(deleting.id)}
        onClose={() => setDeleting(null)}
      />
    </div>
  );
}

/* ------------------------------ Changes ------------------------------ */

function ChangesTab() {
  const changes = useQuery({ queryKey: ['admin', 'suppliers', 'changes'], queryFn: () => api.get<{ changes: PriceChange[] }>('/admin/suppliers/changes') });
  return (
    <section className="a-card" aria-labelledby="changes-title">
      <div className="a-card-head"><div><h2 id="changes-title" className="a-card-title">آخرین قیمت‌های اعمال‌شده از لیست تامین‌کنندگان</h2></div></div>
      <div className="a-table-wrap">
        <table className="a-table">
          <thead><tr><th>زمان</th><th>کالا</th><th>قیمت تامین‌کننده</th><th>قیمت قبلی</th><th>قیمت جدید</th></tr></thead>
          <tbody>
            {changes.isPending ? <TableState colSpan={5} kind="loading" title="در حال دریافت…" /> : changes.isError ? <TableState colSpan={5} kind="error" error={changes.error} onRetry={() => void changes.refetch()} /> : !changes.data.changes.length ? (
              <TableState colSpan={5} kind="empty" noun="تغییر" title="هنوز قیمتی از لیست تامین‌کنندگان اعمال نشده است." />
            ) : changes.data.changes.map(({ change, productTitle, productCode }) => (
              <tr key={change.id}>
                <td className="whitespace-nowrap">{dateTime(change.createdAt)}</td>
                <td><span className="flex flex-col"><span>{productTitle}</span><span className="a-note a-ltr">{productCode}</span></span></td>
                <td>{num(change.cost)}</td>
                <td>{num(change.oldPrice)}</td>
                <td><strong>{num(change.newPrice)}</strong></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
