import { Fragment, useEffect, useRef, useState, type MouseEvent, type ReactNode } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  formatMoney,
  formatNumber,
  type InStoreDocumentDTO,
  type InStoreDocumentKind,
  type InStoreReceiptPartDTO,
  type InStoreSummaryDTO,
  type SepidarPartyDTO,
  type SepidarPartyFilter,
  type SepidarSourceDTO,
  type SepidarStatusDTO,
  type SepidarSyncRunDTO,
} from '@tamas/shared';
import { api } from '../../lib/api';
import { Modal } from '../../components/Modal';
import { Link } from 'react-router-dom';
import { useToast } from '../../components/Toast';
import { useDebounced } from '../../storefront/hooks';
import { AdminState, TableState } from '../components/AdminState';
import { ConfirmDialog } from '../components/ConfirmDialog';
import './sepidar-page.css';

/* ----------------------------------------------------------------------------
 * Sepidar in-store sales: watch the 15-minute copy of the shop's walk-in
 * invoices, returns and receipts, and fix which site account each Sepidar
 * customer belongs to.
 * ------------------------------------------------------------------------- */

const PER_PAGE = 50;
const POLL_MS = 3_000;
const TZ = 'Asia/Tehran';

type StatusResponse = { ok: boolean; status: SepidarStatusDTO };
type PartiesResponse = { ok: boolean; parties: SepidarPartyDTO[]; total: number; page: number; perPage: number };
type PartyResponse = { ok: boolean; party: SepidarPartyDTO };
type DocumentsResponse = { ok: boolean; documents: InStoreDocumentDTO[]; total: number; page: number; perPage: number };

const statusKey = ['admin', 'sepidar', 'status'] as const;
const partiesKey = ['admin', 'sepidar', 'parties'] as const;

const FILTERS: { key: SepidarPartyFilter; label: string; count: (c: SepidarStatusDTO['counts']) => number }[] = [
  { key: 'all', label: 'همه', count: (c) => c.parties },
  { key: 'linked', label: 'متصل', count: (c) => c.linked },
  { key: 'waiting', label: 'منتظر ثبت‌نام', count: (c) => c.waiting },
  { key: 'no_mobile', label: 'بدون موبایل', count: (c) => c.noMobile },
  { key: 'shared', label: 'موبایل مشترک', count: (c) => c.shared },
  { key: 'blocked', label: 'مسدود', count: (c) => c.blocked },
];

const TILES: { key: Exclude<SepidarPartyFilter, 'all'>; label: string; hint: string; tone: string; count: (c: SepidarStatusDTO['counts']) => number }[] = [
  { key: 'linked', label: 'متصل به حساب سایت', hint: 'با موبایل یا به‌صورت دستی', tone: 'success', count: (c) => c.linked },
  { key: 'waiting', label: 'منتظر ثبت‌نام مشتری', hint: 'موبایل دارند، هنوز حساب سایت ندارند', tone: 'info', count: (c) => c.waiting },
  { key: 'no_mobile', label: 'بدون موبایل', hint: 'موبایل قابل‌تطبیق در سپیدار ندارند', tone: 'warning', count: (c) => c.noMobile },
  { key: 'shared', label: 'موبایل مشترک', hint: 'موبایل روی چند مشتری ثبت شده', tone: 'warning', count: (c) => c.shared },
  { key: 'blocked', label: 'مسدود', hint: 'اسنادشان به هیچ‌کس نمایش داده نمی‌شود', tone: 'danger', count: (c) => c.blocked },
];

const LINK_STATE: Record<SepidarPartyDTO['linkState'], { label: string; tone: string }> = {
  mobile: { label: 'با موبایل', tone: 'success' },
  manual: { label: 'دستی', tone: 'brand' },
  waiting: { label: 'منتظر ثبت‌نام', tone: 'info' },
  no_mobile: { label: 'بدون موبایل', tone: 'warning' },
  shared: { label: 'موبایل مشترک', tone: 'warning' },
  blocked: { label: 'مسدود', tone: 'danger' },
};

const RUN_STATUS: Record<SepidarSyncRunDTO['status'], { label: string; tone: string }> = {
  running: { label: 'در حال اجرا', tone: 'info' },
  ok: { label: 'موفق', tone: 'success' },
  failed: { label: 'ناموفق', tone: 'danger' },
};

const TRIGGER: Record<SepidarSyncRunDTO['trigger'], string> = { schedule: 'خودکار', manual: 'دستی' };

/** Friendly labels for the free-form counters a sync run reports. */
const STAT_LABELS: Record<string, string> = {
  parties: 'مشتری',
  invoices: 'فاکتور',
  returns: 'برگشت',
  receipts: 'دریافت',
  cheques: 'چک',
  lines: 'ردیف کالا',
  documents: 'سند',
  changed: 'تغییر',
  updated: 'به‌روزشده',
  inserted: 'جدید',
  added: 'افزوده',
  created: 'جدید',
  removed: 'حذف‌شده',
  deleted: 'حذف‌شده',
  unchanged: 'بدون تغییر',
  skipped: 'ردشده',
  linked: 'متصل',
  unlinked: 'جداشده',
  waiting: 'منتظر ثبت‌نام',
  balances: 'مانده',
  sources: 'منبع',
  errors: 'خطا',
  fiscalYears: 'سال مالی',
  durationMs: 'مدت (میلی‌ثانیه)',
};

const DOC_TABS: { key: InStoreDocumentKind; label: string; count: (s: InStoreSummaryDTO) => number }[] = [
  { key: 'invoice', label: 'فاکتورهای فروش', count: (s) => s.invoiceCount },
  { key: 'return', label: 'برگشت از فروش', count: (s) => s.returnCount },
  { key: 'receipt', label: 'دریافت‌ها و چک‌ها', count: (s) => s.receiptCount },
];

const PART_KIND: Record<InStoreReceiptPartDTO['kind'], string> = { cash: 'نقد', cheque: 'چک', draft: 'حواله', pos: 'کارت‌خوان' };
const CHEQUE_TONE: Record<NonNullable<InStoreReceiptPartDTO['tone']>, string> = {
  pending: 'warning',
  cleared: 'success',
  bounced: 'danger',
  returned: 'neutral',
  archived: 'muted',
};

/* --- formatting ---------------------------------------------------------- */

function jDate(iso: string | null | undefined): string {
  if (!iso) return '—';
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? '—' : date.toLocaleDateString('fa-IR', { timeZone: TZ });
}

function jDateTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleString('fa-IR', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
}

/** Fiscal year titles come from Sepidar with Latin digits. */
function faDigits(value: string): string {
  return value.replace(/\d/g, (digit) => '۰۱۲۳۴۵۶۷۸۹'[Number(digit)] ?? digit);
}

function duration(run: SepidarSyncRunDTO): string {
  if (!run.finishedAt) return run.status === 'running' ? 'در حال اجرا' : '—';
  const seconds = Math.max(0, Math.round((new Date(run.finishedAt).getTime() - new Date(run.startedAt).getTime()) / 1000));
  if (seconds < 60) return `${formatNumber(seconds)} ثانیه`;
  const minutes = Math.floor(seconds / 60);
  const rest = seconds % 60;
  return rest ? `${formatNumber(minutes)} دقیقه و ${formatNumber(rest)} ثانیه` : `${formatNumber(minutes)} دقیقه`;
}

function Badge({ tone, children }: { tone: string; children: ReactNode }) {
  return <span className={`a-badge a-badge--${tone}`}>{children}</span>;
}

/** Positive: the customer owes the shop. */
function Balance({ value }: { value: number | null }) {
  if (value === null) return <span className="a-note">—</span>;
  if (value === 0) return <span className="sepidar-balance">تسویه</span>;
  const owes = value > 0;
  return (
    <span className={`sepidar-balance sepidar-balance--${owes ? 'debit' : 'credit'}`}>
      <span className="a-num">{formatMoney(Math.abs(value))}</span>
      <span className="sepidar-balance-side">{owes ? 'بدهکار' : 'بستانکار'}</span>
    </span>
  );
}

function RunStats({ stats }: { stats: Record<string, number> }) {
  const entries = Object.entries(stats ?? {}).filter(([, value]) => typeof value === 'number');
  if (!entries.length) return <span className="a-note">—</span>;
  return (
    <ul className="sepidar-run-stats">
      {entries.map(([key, value]) => (
        <li key={key}>
          <span className="sepidar-run-stat-key">{STAT_LABELS[key] ?? key}</span>
          <span className="a-num">{formatNumber(value)}</span>
        </li>
      ))}
    </ul>
  );
}

function Spinner() {
  return <span className="sepidar-spinner" aria-hidden="true" />;
}

/** The id of the newest finished run, so a manual sync knows when a new one has finished. */
function lastFinishedRunId(status: SepidarStatusDTO | undefined): number | null {
  if (!status) return null;
  if (status.lastRun && status.lastRun.status !== 'running') return status.lastRun.id;
  return status.recentRuns.find((run) => run.status !== 'running')?.id ?? null;
}

/* --- page ---------------------------------------------------------------- */

export function SepidarPage() {
  const toast = useToast();
  const client = useQueryClient();
  /** Set while a sync this page started (or found running) is being watched. */
  const [watch, setWatch] = useState<{ baseline: number | null; polls: number } | null>(null);
  const [filter, setFilter] = useState<SepidarPartyFilter>('all');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const debounced = useDebounced(search.trim());
  const [preview, setPreview] = useState<SepidarPartyDTO | null>(null);
  const [linkTarget, setLinkTarget] = useState<SepidarPartyDTO | null>(null);
  const [blockTarget, setBlockTarget] = useState<SepidarPartyDTO | null>(null);

  const status = useQuery({
    queryKey: statusKey,
    queryFn: () => api.get<StatusResponse>('/admin/sepidar/status'),
    refetchInterval: (query) => (watch || query.state.data?.status.running ? POLL_MS : 60_000),
  });
  const current = status.data?.status;
  const configured = current?.configured ?? false;

  const parties = useQuery({
    queryKey: [...partiesKey, filter, debounced, page],
    queryFn: () => api.get<PartiesResponse>('/admin/sepidar/parties', { filter, search: debounced || undefined, page, perPage: PER_PAGE }),
    enabled: configured,
    placeholderData: (previous) => previous,
  });

  // Follow a manual sync until a newer run has finished, then report it once.
  const watchRef = useRef(watch);
  watchRef.current = watch;
  useEffect(() => {
    const watching = watchRef.current;
    if (!watching || !current) return;
    const run = current.lastRun;
    const finished = !current.running && run && run.status !== 'running' && run.id !== watching.baseline;
    if (finished) {
      setWatch(null);
      if (run.status === 'ok') toast.ok(`همگام‌سازی سپیدار انجام شد (${duration(run)}).`);
      else toast.error(`همگام‌سازی سپیدار ناموفق بود${run.error ? `: ${run.error}` : '.'}`);
      void client.invalidateQueries({ queryKey: partiesKey });
      void client.invalidateQueries({ queryKey: ['admin', 'sepidar', 'party'] });
      return;
    }
    if (!current.running) {
      // The server says nothing is running and no new run appeared: give up after ~15 s.
      if (watching.polls >= 5) {
        setWatch(null);
        toast.show('همگام‌سازی تازه‌ای ثبت نشد؛ وضعیت را دوباره بررسی کنید.');
        void client.invalidateQueries({ queryKey: partiesKey });
      } else {
        setWatch({ ...watching, polls: watching.polls + 1 });
      }
    }
  }, [status.dataUpdatedAt, current, client, toast]);

  // A scheduled run that finishes while the page is open changes the list too.
  const wasRunning = useRef(false);
  useEffect(() => {
    const isRunning = Boolean(current?.running);
    if (wasRunning.current && !isRunning) void client.invalidateQueries({ queryKey: partiesKey });
    wasRunning.current = isRunning;
  }, [current?.running, client]);

  const sync = useMutation({
    mutationFn: () => api.post<{ ok: boolean; started: boolean; message?: string }>('/admin/sepidar/sync', {}),
    onMutate: () => ({ baseline: lastFinishedRunId(current) }),
    onSuccess: (result, _vars, context) => {
      if (result.started) toast.show('همگام‌سازی سپیدار شروع شد…');
      else toast.show(result.message || 'یک همگام‌سازی در حال اجراست؛ پایان آن را دنبال می‌کنیم.');
      setWatch({ baseline: context?.baseline ?? null, polls: 0 });
      void client.invalidateQueries({ queryKey: statusKey });
    },
    onError: (error: Error) => toast.error(error.message),
  });

  const running = Boolean(current?.running) || sync.isPending || Boolean(watch);

  const chooseFilter = (next: SepidarPartyFilter) => {
    setFilter(next);
    setPage(1);
  };

  const header = (
    <section className="a-page-head">
      <div className="a-titles">
        <h2 className="a-title">فروش حضوری (سپیدار)</h2>
        <p className="a-subtitle">
          فاکتورها، برگشتی‌ها، دریافت‌ها و ماندهٔ مشتریان فروشگاه از سپیدار به سایت کپی و با شمارهٔ موبایل به حساب مشتری وصل می‌شود.
        </p>
      </div>
      {configured && (
        <div className="a-page-actions">
          <button type="button" className="a-btn a-btn--primary" disabled={running} aria-busy={running || undefined} onClick={() => sync.mutate()}>
            {running && <Spinner />}
            {running ? 'در حال همگام‌سازی…' : 'همگام‌سازی الان'}
          </button>
        </div>
      )}
    </section>
  );

  if (status.isError) {
    return (
      <div className="a-page sepidar-page a-fade">
        {header}
        <section className="a-card"><AdminState compact kind="error" error={status.error} onRetry={() => void status.refetch()} /></section>
      </div>
    );
  }
  if (!current) {
    return (
      <div className="a-page sepidar-page a-fade">
        {header}
        <section className="a-card"><AdminState compact kind="loading" /></section>
      </div>
    );
  }
  if (!current.configured) {
    return (
      <div className="a-page sepidar-page a-fade">
        {header}
        <section className="a-card sepidar-setup" role="status">
          <h3 className="a-card-title">اتصال به سپیدار تنظیم نشده است</h3>
          <p className="a-note">
            آدرس سرور، نام کاربری و رمز پایگاه دادهٔ سپیدار را در «تنظیمات ← سپیدار (فروش حضوری)» وارد و تست کنید
            (یا متغیر <code className="a-ltr">SEPIDAR_DATABASE_URL</code> را روی سرور تعریف کنید). پس از آن همگام‌سازی خودکار انجام می‌شود و این صفحه فعال می‌شود.
          </p>
          <div><Link className="a-btn a-btn--primary a-btn--sm" to="/admin/settings?tab=sepidar">رفتن به تنظیمات سپیدار</Link></div>
        </section>
      </div>
    );
  }

  const counts = current.counts;
  const lastRun = current.lastRun;
  const list = parties.data;
  const pageCount = list ? Math.max(1, Math.ceil(list.total / (list.perPage || PER_PAGE))) : 1;

  return (
    <div className="a-page sepidar-page a-fade">
      {header}

      {/* Sync state */}
      <section className="a-card sepidar-sync" aria-label="وضعیت همگام‌سازی">
        <div className="sepidar-sync-row">
          {!current.enabled
            ? <Badge tone="warning">همگام‌سازی در تنظیمات خاموش است</Badge>
            : current.intervalMinutes > 0
              ? <Badge tone="neutral">هر {formatNumber(current.intervalMinutes)} دقیقه خودکار</Badge>
              : <Badge tone="neutral">فقط همگام‌سازی دستی</Badge>}
          <Link className="a-btn a-btn--ghost a-btn--sm" to="/admin/settings?tab=sepidar">تنظیمات اتصال</Link>
          {current.running && <Badge tone="info">در حال همگام‌سازی…</Badge>}
          {lastRun ? (
            <span className="a-note">
              آخرین اجرا: {jDateTime(lastRun.startedAt)} · {TRIGGER[lastRun.trigger] ?? lastRun.trigger} ·{' '}
              <Badge tone={RUN_STATUS[lastRun.status]?.tone ?? 'neutral'}>{RUN_STATUS[lastRun.status]?.label ?? lastRun.status}</Badge>
              {' '}· مدت {duration(lastRun)}
            </span>
          ) : (
            <span className="a-note">هنوز همگام‌سازی‌ای انجام نشده است.</span>
          )}
        </div>
        {lastRun?.status === 'failed' && (
          <div className="a-alert a-alert--error" role="alert">
            <strong>آخرین همگام‌سازی ناموفق بود.</strong>
            <span className="sepidar-error-text">{lastRun.error || 'خطای نامشخص'}</span>
          </div>
        )}
      </section>

      {/* Sources */}
      {current.sources.length > 0 && (
        <section className="sepidar-sources" aria-label="منابع سپیدار">
          {current.sources.map((source) => <SourceCard key={source.name} source={source} />)}
        </section>
      )}

      {/* Matching stats */}
      <section className="sepidar-tiles" aria-label="وضعیت تطبیق مشتریان">
        {TILES.map((tile) => (
          <button
            key={tile.key}
            type="button"
            className={`a-stat sepidar-tile sepidar-tile--${tile.tone}${filter === tile.key ? ' sepidar-tile--on' : ''}`}
            aria-pressed={filter === tile.key}
            title={tile.hint}
            onClick={() => chooseFilter(filter === tile.key ? 'all' : tile.key)}
          >
            <span className="a-stat-label">{tile.label}</span>
            <span className="a-stat-value">{formatNumber(tile.count(counts))}</span>
            <span className="a-hint">{tile.hint}</span>
          </button>
        ))}
      </section>

      {/* Parties */}
      <section className="a-card a-card--flush sepidar-parties" aria-label="مشتریان سپیدار">
        <div className="a-card-head">
          <div>
            <h3 className="a-card-title">مشتریان سپیدار</h3>
            <p className="a-card-sub">برای دیدن آنچه مشتری در پنل خود می‌بیند، روی ردیف بزنید.</p>
          </div>
        </div>
        <div className="sepidar-toolbar">
          <div className="a-tabs" role="group" aria-label="فیلتر مشتریان">
            {FILTERS.map((item) => (
              <button key={item.key} type="button" className={`a-tab${filter === item.key ? ' a-tab--on' : ''}`} aria-pressed={filter === item.key} onClick={() => chooseFilter(item.key)}>
                {item.label} <span className="sepidar-tab-count">{formatNumber(item.count(counts))}</span>
              </button>
            ))}
          </div>
          <div className="a-searchbar sepidar-search">
            <input
              className="a-input"
              type="search"
              aria-label="جست‌وجوی مشتریان سپیدار"
              placeholder="جست‌وجو در نام، موبایل یا کد طرف حساب…"
              value={search}
              onChange={(event) => { setSearch(event.target.value); setPage(1); }}
            />
          </div>
        </div>

        <div className="a-table-wrap">
          <table className="a-table sepidar-table" data-excel-title="مشتریان سپیدار">
            <thead>
              <tr>
                <th>مشتری</th>
                <th>منبع</th>
                <th>موبایل</th>
                <th>حساب سایت</th>
                <th className="a-num">فاکتور</th>
                <th>آخرین خرید</th>
                <th className="a-num">جمع خرید</th>
                <th>مانده</th>
                <th>عملیات</th>
              </tr>
            </thead>
            <tbody>
              {parties.isError ? (
                <TableState colSpan={9} kind="error" error={parties.error} onRetry={() => void parties.refetch()} />
              ) : !list ? (
                <TableState colSpan={9} kind="loading" />
              ) : list.parties.length === 0 ? (
                <TableState colSpan={9} kind={filter !== 'all' || debounced ? 'filtered' : 'empty'} noun="مشتری" />
              ) : (
                list.parties.map((party) => (
                  <PartyRow
                    key={party.id}
                    party={party}
                    onOpen={() => setPreview(party)}
                    onLink={() => setLinkTarget(party)}
                    onBlock={() => setBlockTarget(party)}
                  />
                ))
              )}
            </tbody>
          </table>
        </div>

        {list && list.total > 0 && (
          <footer className="a-pager">
            <span className="a-pager-info a-pager-count">{formatNumber(list.total)} مشتری</span>
            <div className="a-pager-actions">
              {pageCount > 1 && (
                <>
                  <button type="button" className="a-btn a-btn--secondary" disabled={page <= 1 || parties.isFetching} onClick={() => setPage(page - 1)}>صفحهٔ قبل</button>
                  <span className="a-pager-info">صفحه {formatNumber(page)} از {formatNumber(pageCount)}</span>
                  <button type="button" className="a-btn a-btn--secondary" disabled={page >= pageCount || parties.isFetching} onClick={() => setPage(page + 1)}>صفحهٔ بعد</button>
                </>
              )}
            </div>
          </footer>
        )}
      </section>

      {/* Recent runs */}
      <section className="a-card a-card--flush" aria-label="اجراهای اخیر همگام‌سازی">
        <div className="a-card-head">
          <div>
            <h3 className="a-card-title">اجراهای اخیر</h3>
            <p className="a-card-sub">هر همگام‌سازی، خودکار یا دستی، با نتیجه و شمار تغییرات.</p>
          </div>
        </div>
        {current.recentRuns.length === 0 ? (
          <AdminState compact kind="empty" title="هنوز همگام‌سازی‌ای اجرا نشده است." />
        ) : (
          <div className="a-table-wrap">
            <table className="a-table sepidar-runs" data-excel-export="off">
              <thead><tr><th>زمان</th><th>نوع</th><th>وضعیت</th><th>مدت</th><th>آمار</th></tr></thead>
              <tbody>
                {current.recentRuns.map((run) => (
                  <tr key={run.id}>
                    <td className="sepidar-nowrap">{jDateTime(run.startedAt)}</td>
                    <td>{TRIGGER[run.trigger] ?? run.trigger}</td>
                    <td><Badge tone={RUN_STATUS[run.status]?.tone ?? 'neutral'}>{RUN_STATUS[run.status]?.label ?? run.status}</Badge></td>
                    <td className="sepidar-nowrap">{duration(run)}</td>
                    <td>
                      <RunStats stats={run.stats} />
                      {run.error && <div className="sepidar-run-error">{run.error}</div>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {preview && <PartyPreview party={preview} onClose={() => setPreview(null)} />}
      {linkTarget && <LinkDialog party={linkTarget} onClose={() => setLinkTarget(null)} />}
      <BlockDialog party={blockTarget} onClose={() => setBlockTarget(null)} />
    </div>
  );
}

/* --- sources ------------------------------------------------------------- */

function SourceCard({ source }: { source: SepidarSourceDTO }) {
  const archive = source.role === 'archive';
  return (
    <article className="a-card sepidar-source">
      <header className="sepidar-source-head">
        <h3 className="a-card-title a-ltr">{source.name}</h3>
        <Badge tone={archive ? 'muted' : 'success'}>{archive ? 'آرشیو سیستم قبلی' : 'سیستم فعلی'}</Badge>
      </header>
      <dl className="sepidar-source-meta">
        <div><dt>سال‌های مالی</dt><dd>{source.fiscalYears.length ? source.fiscalYears.map(faDigits).join('، ') : '—'}</dd></div>
        <div><dt>بازهٔ اسناد</dt><dd>{source.firstDocumentAt || source.lastDocumentAt ? `${jDate(source.firstDocumentAt)} تا ${jDate(source.lastDocumentAt)}` : '—'}</dd></div>
        {archive && <div><dt>تاریخ جایگزینی</dt><dd>{source.cutoverAt ? `اسناد از ${jDate(source.cutoverAt)} به بعد کنار گذاشته می‌شود` : '—'}</dd></div>}
        <div><dt>آخرین همگام‌سازی</dt><dd>{jDateTime(source.lastSyncedAt)}</dd></div>
      </dl>
      <ul className="sepidar-source-counts">
        <li><span className="a-num">{formatNumber(source.counts.parties)}</span> مشتری</li>
        <li><span className="a-num">{formatNumber(source.counts.invoices)}</span> فاکتور</li>
        <li><span className="a-num">{formatNumber(source.counts.returns)}</span> برگشت</li>
        <li><span className="a-num">{formatNumber(source.counts.receipts)}</span> دریافت</li>
      </ul>
      {source.lastError && (
        <div className="a-alert a-alert--error" role="alert">
          <span className="sepidar-error-text">{source.lastError}</span>
        </div>
      )}
    </article>
  );
}

/* --- parties table ------------------------------------------------------- */

function PartyRow({ party, onOpen, onLink, onBlock }: { party: SepidarPartyDTO; onOpen: () => void; onLink: () => void; onBlock: () => void }) {
  const toast = useToast();
  const client = useQueryClient();
  const auto = useMutation({
    mutationFn: () => api.post<PartyResponse>(`/admin/sepidar/parties/${party.id}/auto`, {}),
    onSuccess: () => {
      toast.ok(`«${party.name}» به تطبیق خودکار با موبایل برگشت.`);
      void client.invalidateQueries({ queryKey: partiesKey });
      void client.invalidateQueries({ queryKey: statusKey });
    },
    onError: (error: Error) => toast.error(error.message),
  });
  const state = LINK_STATE[party.linkState] ?? { label: party.linkState, tone: 'neutral' };
  const stop = (action: () => void) => (event: MouseEvent) => { event.stopPropagation(); action(); };

  return (
    <tr
      className="sepidar-row"
      tabIndex={0}
      onClick={onOpen}
      onKeyDown={(event) => { if (event.key === 'Enter' && event.target === event.currentTarget) onOpen(); }}
    >
      <td>
        <span className="a-strong">{party.name || '—'}</span>
        <div className="a-cell-sub">کد طرف حساب <span className="a-num">{formatNumber(party.partyId)}</span></div>
      </td>
      <td><Badge tone={party.archived ? 'muted' : 'success'}>{party.archived ? 'آرشیو' : 'فعلی'}</Badge></td>
      <td>
        {party.mobiles.length ? party.mobiles.map((mobile) => <div key={mobile} className="a-ltr sepidar-nowrap">{mobile}</div>) : <span className="a-note">—</span>}
      </td>
      <td>
        {party.user ? (
          <>
            <span className="a-strong">{party.user.name || 'بدون نام'}</span>
            <div className="a-cell-sub a-ltr">{party.user.phone}</div>
          </>
        ) : null}
        <Badge tone={state.tone}>{state.label}</Badge>
      </td>
      <td className="a-num">{formatNumber(party.invoiceCount)}</td>
      <td className="sepidar-nowrap">{jDate(party.lastInvoiceAt)}</td>
      <td className="a-num sepidar-nowrap">{formatMoney(party.totalPurchases)}</td>
      <td className="sepidar-nowrap"><Balance value={party.balance} /></td>
      <td>
        <div className="sepidar-actions">
          <button type="button" className="a-btn a-btn--secondary a-btn--xs" onClick={stop(onLink)}>اتصال دستی</button>
          {party.linkMode !== 'blocked' && (
            <button type="button" className="a-btn a-btn--danger a-btn--xs" onClick={stop(onBlock)}>مسدود</button>
          )}
          {party.linkMode !== 'auto' && (
            <button type="button" className="a-btn a-btn--secondary a-btn--xs" disabled={auto.isPending} onClick={stop(() => auto.mutate())}>
              {auto.isPending ? 'در حال بازگشت…' : 'بازگشت به تطبیق خودکار'}
            </button>
          )}
        </div>
      </td>
    </tr>
  );
}

function LinkDialog({ party, onClose }: { party: SepidarPartyDTO; onClose: () => void }) {
  const toast = useToast();
  const client = useQueryClient();
  const [phone, setPhone] = useState(party.user?.phone ?? party.mobiles[0] ?? '');
  const [error, setError] = useState<string | null>(null);
  const normalized = phone.replace(/[۰-۹]/g, (d) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d))).replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d))).replace(/[^\d]/g, '');
  const valid = /^09\d{9}$/.test(normalized);
  const link = useMutation({
    mutationFn: () => api.post<PartyResponse>(`/admin/sepidar/parties/${party.id}/link`, { phone: normalized }),
    onSuccess: (result) => {
      toast.ok(`«${party.name}» به حساب ${result.party.user?.name || result.party.user?.phone || normalized} وصل شد.`);
      void client.invalidateQueries({ queryKey: partiesKey });
      void client.invalidateQueries({ queryKey: statusKey });
      onClose();
    },
    onError: (err: Error) => setError(err.message),
  });

  return (
    <Modal
      open
      size="sm"
      title={`اتصال دستی «${party.name}»`}
      busy={link.isPending}
      onClose={onClose}
      footer={
        <>
          <button type="submit" form="sepidar-link-form" className="a-btn a-btn--primary" disabled={!valid || link.isPending} aria-busy={link.isPending || undefined}>
            {link.isPending ? 'در حال اتصال…' : 'اتصال'}
          </button>
          <button type="button" className="a-btn a-btn--secondary" disabled={link.isPending} onClick={onClose}>انصراف</button>
        </>
      }
    >
      <form
        id="sepidar-link-form"
        className="a-field"
        onSubmit={(event) => { event.preventDefault(); if (valid) { setError(null); link.mutate(); } }}
      >
        <label className="a-label" htmlFor="sepidar-link-phone">موبایل حساب مشتری در سایت</label>
        <input
          id="sepidar-link-phone"
          className="a-input a-ltr"
          inputMode="tel"
          autoComplete="off"
          placeholder="09xxxxxxxxx"
          value={phone}
          aria-invalid={Boolean(error) || undefined}
          onChange={(event) => { setPhone(event.target.value); setError(null); }}
        />
        <span className="a-hint">
          اسناد این مشتری سپیدار به حساب سایتی با این شماره نمایش داده می‌شود و دیگر با موبایل خودکار تطبیق داده نمی‌شود.
        </span>
        {error && <span className="sepidar-field-error" role="alert">{error}</span>}
      </form>
    </Modal>
  );
}

function BlockDialog({ party, onClose }: { party: SepidarPartyDTO | null; onClose: () => void }) {
  const toast = useToast();
  const client = useQueryClient();
  const block = useMutation({
    mutationFn: (id: number) => api.post<PartyResponse>(`/admin/sepidar/parties/${id}/block`, {}),
    onSuccess: () => {
      toast.ok(`«${party?.name ?? ''}» مسدود شد.`);
      void client.invalidateQueries({ queryKey: partiesKey });
      void client.invalidateQueries({ queryKey: statusKey });
      onClose();
    },
    onError: (error: Error) => toast.error(error.message),
  });
  return (
    <ConfirmDialog
      open={party !== null}
      title="مسدود کردن مشتری سپیدار"
      description={
        <>
          اسناد «{party?.name}» دیگر به هیچ حساب سایتی نمایش داده نمی‌شود
          {party?.user ? `، از جمله حساب ${party.user.name || party.user.phone}` : ''}.
          با «بازگشت به تطبیق خودکار» می‌توانید آن را برگردانید.
        </>
      }
      confirmLabel="مسدود"
      busyLabel="در حال مسدود کردن…"
      busy={block.isPending}
      onConfirm={() => { if (party) block.mutate(party.id); }}
      onClose={onClose}
    />
  );
}

/* --- customer preview ---------------------------------------------------- */

function PartyPreview({ party, onClose }: { party: SepidarPartyDTO; onClose: () => void }) {
  const [tab, setTab] = useState<InStoreDocumentKind>('invoice');
  const summary = useQuery({
    queryKey: ['admin', 'sepidar', 'party', party.id, 'summary'],
    queryFn: () => api.get<{ ok: boolean; summary: InStoreSummaryDTO }>(`/admin/sepidar/parties/${party.id}/summary`),
  });
  const data = summary.data?.summary;

  return (
    <Modal
      open
      size="lg"
      title={`نمای مشتری: ${party.name}`}
      onClose={onClose}
      footer={<button type="button" className="a-btn a-btn--secondary" onClick={onClose}>بستن</button>}
    >
      <div className="sepidar-preview">
        <p className="a-note">
          {party.user ? `این همان چیزی است که ${party.user.name || party.user.phone} در «فروش‌های حضوری» پنل خود می‌بیند.` : 'این مشتری هنوز به حساب سایتی وصل نیست؛ پس از اتصال، همین اطلاعات را در «فروش‌های حضوری» پنل خود می‌بیند.'}
        </p>

        {summary.isError ? (
          <AdminState compact kind="error" error={summary.error} onRetry={() => void summary.refetch()} />
        ) : !data ? (
          <AdminState compact kind="loading" />
        ) : (
          <>
            <div className="sepidar-summary">
              <div className="a-stat">
                <span className="a-stat-label">مانده حساب</span>
                <span className="a-stat-value sepidar-summary-value"><Balance value={data.balance} /></span>
                {data.balanceWithoutPendingCheques !== null && data.pendingCheques.count > 0 && (
                  <span className="a-hint">بدون چک‌های در انتظار وصول: <Balance value={data.balanceWithoutPendingCheques} /></span>
                )}
              </div>
              <div className="a-stat">
                <span className="a-stat-label">خرید سال {data.fiscalYear ? faDigits(data.fiscalYear) : 'جاری'}</span>
                <span className="a-stat-value sepidar-summary-value">{formatMoney(data.yearPurchases)}</span>
                <span className="a-hint">کل خرید: {formatMoney(data.totalPurchases)}</span>
              </div>
              <div className="a-stat">
                <span className="a-stat-label">چک‌های در انتظار وصول</span>
                <span className="a-stat-value sepidar-summary-value">{formatNumber(data.pendingCheques.count)}</span>
                <span className="a-hint">{formatMoney(data.pendingCheques.amount)}</span>
              </div>
              <div className="a-stat">
                <span className="a-stat-label">چک‌های برگشتی</span>
                <span className={`a-stat-value sepidar-summary-value${data.bouncedCheques.count ? ' a-stat-value--red' : ''}`}>{formatNumber(data.bouncedCheques.count)}</span>
                <span className="a-hint">{formatMoney(data.bouncedCheques.amount)}</span>
              </div>
            </div>
            <p className="a-hint">
              آخرین خرید: {jDate(data.lastInvoiceAt)} · به‌روزرسانی از سپیدار: {jDateTime(data.syncedAt)}
            </p>

            <div className="a-tabs" role="tablist" aria-label="اسناد مشتری">
              {DOC_TABS.map((item) => (
                <button key={item.key} type="button" role="tab" aria-selected={tab === item.key} className={`a-tab${tab === item.key ? ' a-tab--on' : ''}`} onClick={() => setTab(item.key)}>
                  {item.label} <span className="sepidar-tab-count">{formatNumber(item.count(data))}</span>
                </button>
              ))}
            </div>
            <DocumentList key={tab} partyId={party.id} kind={tab} />
          </>
        )}
      </div>
    </Modal>
  );
}

function DocumentList({ partyId, kind }: { partyId: number; kind: InStoreDocumentKind }) {
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState<number | null>(null);
  const documents = useQuery({
    queryKey: ['admin', 'sepidar', 'party', partyId, 'documents', kind, page],
    queryFn: () => api.get<DocumentsResponse>(`/admin/sepidar/parties/${partyId}/documents`, { kind, page }),
    placeholderData: (previous) => previous,
  });
  const data = documents.data;
  const pageCount = data ? Math.max(1, Math.ceil(data.total / (data.perPage || 1))) : 1;
  const receipt = kind === 'receipt';
  const columns = receipt ? 5 : 7;

  if (documents.isError) return <AdminState compact kind="error" error={documents.error} onRetry={() => void documents.refetch()} />;
  if (!data) return <AdminState compact kind="loading" />;
  if (!data.documents.length) return <AdminState compact kind="empty" title="سندی در این بخش نیست." />;

  return (
    <>
      <div className="a-table-wrap">
        <table className="a-table sepidar-docs" data-excel-export="off">
          <thead>
            <tr>
              <th>شماره</th>
              <th>تاریخ</th>
              {receipt ? <th>شرح</th> : <><th>نوع فروش</th><th>تسویه</th><th className="a-num">اقلام</th></>}
              <th className="a-num">{receipt ? 'مبلغ' : 'مبلغ نهایی'}</th>
              <th aria-label="باز کردن" />
            </tr>
          </thead>
          <tbody>
            {data.documents.map((doc) => (
              <Fragment key={doc.id}>
                <tr className="sepidar-row" aria-expanded={open === doc.id} onClick={() => setOpen(open === doc.id ? null : doc.id)}>
                  <td>
                    <span className="a-num">{formatNumber(doc.number)}</span>
                    {doc.archived && <> <Badge tone="muted">آرشیو</Badge></>}
                  </td>
                  <td className="sepidar-nowrap">{jDate(doc.date)}<div className="a-cell-sub">سال مالی {faDigits(doc.fiscalYear)}</div></td>
                  {receipt ? (
                    <td>{doc.description || '—'}</td>
                  ) : (
                    <>
                      <td>{doc.saleType || '—'}</td>
                      <td>{doc.settlement || '—'}</td>
                      <td className="a-num">{formatNumber(doc.itemCount)}</td>
                    </>
                  )}
                  <td className="a-num sepidar-nowrap a-strong">{formatMoney(doc.net)}</td>
                  <td>
                    <button
                      type="button"
                      className="a-btn a-btn--secondary a-btn--xs"
                      aria-expanded={open === doc.id}
                      onClick={(event) => { event.stopPropagation(); setOpen(open === doc.id ? null : doc.id); }}
                    >
                      {open === doc.id ? 'بستن' : 'جزئیات'}
                    </button>
                  </td>
                </tr>
                {open === doc.id && (
                  <tr className="sepidar-doc-detail-row">
                    <td colSpan={columns}><DocumentDetail id={doc.id} /></td>
                  </tr>
                )}
              </Fragment>
            ))}
          </tbody>
        </table>
      </div>
      {pageCount > 1 && (
        <footer className="a-pager">
          <span className="a-pager-info a-pager-count">{formatNumber(data.total)} سند</span>
          <div className="a-pager-actions">
            <button type="button" className="a-btn a-btn--secondary a-btn--sm" disabled={page <= 1 || documents.isFetching} onClick={() => { setPage(page - 1); setOpen(null); }}>قبلی</button>
            <span className="a-pager-info">صفحه {formatNumber(page)} از {formatNumber(pageCount)}</span>
            <button type="button" className="a-btn a-btn--secondary a-btn--sm" disabled={page >= pageCount || documents.isFetching} onClick={() => { setPage(page + 1); setOpen(null); }}>بعدی</button>
          </div>
        </footer>
      )}
    </>
  );
}

function DocumentDetail({ id }: { id: number }) {
  const detail = useQuery({
    queryKey: ['admin', 'sepidar', 'document', id],
    queryFn: () => api.get<{ ok: boolean; document: InStoreDocumentDTO }>(`/admin/sepidar/documents/${id}`),
  });
  if (detail.isError) return <AdminState compact kind="error" error={detail.error} onRetry={() => void detail.refetch()} />;
  if (!detail.data) return <AdminState compact kind="loading" />;
  const doc = detail.data.document;

  if (doc.kind === 'receipt') {
    const parts = doc.parts ?? [];
    return (
      <div className="sepidar-doc-detail">
        {parts.length === 0 ? <p className="a-note">جزئیاتی برای این دریافت ثبت نشده است.</p> : (
          <table className="a-table sepidar-lines" data-excel-export="off">
            <thead><tr><th>نوع</th><th className="a-num">مبلغ</th><th>شماره</th><th>تاریخ</th><th>بانک</th><th>وضعیت</th></tr></thead>
            <tbody>
              {parts.map((part, index) => (
                <tr key={index}>
                  <td>{PART_KIND[part.kind] ?? part.kind}</td>
                  <td className="a-num sepidar-nowrap">{formatMoney(part.amount)}</td>
                  <td>
                    <span className="a-ltr">{part.number || '—'}</span>
                    {part.sayad && <div className="a-cell-sub">صیادی <span className="a-ltr">{part.sayad}</span></div>}
                  </td>
                  <td className="sepidar-nowrap">{jDate(part.date)}</td>
                  <td>{[part.bank, part.branch].filter(Boolean).join(' · ') || '—'}</td>
                  <td>{part.tone ? <Badge tone={CHEQUE_TONE[part.tone] ?? 'neutral'}>{part.stateLabel || '—'}</Badge> : (part.stateLabel || '—')}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {doc.description && <p className="a-hint">{doc.description}</p>}
      </div>
    );
  }

  const lines = doc.lines ?? [];
  return (
    <div className="sepidar-doc-detail">
      {lines.length === 0 ? <p className="a-note">ردیفی برای این سند ثبت نشده است.</p> : (
        <table className="a-table sepidar-lines" data-excel-export="off">
          <thead><tr><th>#</th><th>کالا</th><th className="a-num">تعداد</th><th className="a-num">فی</th><th className="a-num">تخفیف</th><th className="a-num">مالیات</th><th className="a-num">خالص</th></tr></thead>
          <tbody>
            {lines.map((line) => (
              <tr key={line.row}>
                <td className="a-num">{formatNumber(line.row)}</td>
                <td>
                  {line.productId ? <a href={`/p/${line.productId}`} target="_blank" rel="noreferrer" className="a-strong" onClick={(event) => event.stopPropagation()}>{line.title}</a> : <span className="a-strong">{line.title}</span>}
                  <div className="a-cell-sub"><span className="a-ltr">{line.code}</span>{line.description ? ` · ${line.description}` : ''}</div>
                </td>
                <td className="a-num sepidar-nowrap">{formatNumber(line.quantity)} {line.unit}</td>
                <td className="a-num sepidar-nowrap">{formatMoney(line.fee)}</td>
                <td className="a-num sepidar-nowrap">{line.discount ? formatMoney(line.discount) : '—'}</td>
                <td className="a-num sepidar-nowrap">{line.tax ? formatMoney(line.tax) : '—'}</td>
                <td className="a-num sepidar-nowrap a-strong">{formatMoney(line.net)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <dl className="sepidar-doc-totals">
        <div><dt>جمع</dt><dd className="a-num">{formatMoney(doc.price)}</dd></div>
        {doc.discount > 0 && <div><dt>تخفیف</dt><dd className="a-num">{formatMoney(doc.discount)}</dd></div>}
        {doc.addition > 0 && <div><dt>اضافات</dt><dd className="a-num">{formatMoney(doc.addition)}</dd></div>}
        {doc.tax > 0 && <div><dt>مالیات</dt><dd className="a-num">{formatMoney(doc.tax)}</dd></div>}
        <div className="sepidar-doc-total"><dt>{doc.kind === 'return' ? 'مبلغ برگشتی' : 'قابل پرداخت'}</dt><dd className="a-num">{formatMoney(doc.net)}</dd></div>
      </dl>
    </div>
  );
}
