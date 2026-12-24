import { useMemo, useState, type ReactNode } from 'react';
import { Link, Navigate, useLocation, useSearchParams } from 'react-router-dom';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import {
  formatNumber,
  type InStoreChequeDTO,
  type InStoreChequeTone,
  type InStoreDocumentDTO,
  type InStoreDocumentKind,
  type InStoreLineDTO,
  type InStoreReceiptPartDTO,
  type InStoreStatementDTO,
  type InStoreSummaryDTO,
} from '@tamas/shared';
import { Icon, type IconName } from '../components/Icon';
import { Modal } from '../components/Modal';
import { api } from '../lib/api';
import { faText } from '../lib/text';
import { useAuth } from '../store/auth';
import './in-store.css';

/* ------------------------------------------------------------------ *
 * API shapes (packages/shared/src/in-store.ts)
 * ------------------------------------------------------------------ */

interface SummaryResponse { summary: InStoreSummaryDTO }
interface DocumentsResponse { documents: InStoreDocumentDTO[]; total: number; page: number; perPage: number }
interface DocumentResponse { document: InStoreDocumentDTO }
interface StatementResponse { statement: InStoreStatementDTO | null; fiscalYears: string[] }
interface ChequesResponse { cheques: InStoreChequeDTO[] }

const PER_PAGE = 20;

type TabKey = 'invoices' | 'returns' | 'receipts' | 'cheques' | 'statement';
const TAB_KINDS: Partial<Record<TabKey, InStoreDocumentKind>> = { invoices: 'invoice', returns: 'return', receipts: 'receipt' };
const TAB_KEYS: TabKey[] = ['invoices', 'returns', 'receipts', 'cheques', 'statement'];

const KIND_TITLES: Record<InStoreDocumentKind, string> = {
  invoice: 'فاکتور فروش',
  return: 'برگشت از فروش',
  receipt: 'رسید دریافت',
};

const PART_LABELS: Record<InStoreReceiptPartDTO['kind'], string> = {
  cash: 'نقد',
  pos: 'کارت‌خوان',
  draft: 'حواله',
  cheque: 'چک',
};

const PART_ICONS: Record<InStoreReceiptPartDTO['kind'], IconName> = {
  cash: 'cash',
  pos: 'card',
  draft: 'bank',
  cheque: 'doc',
};

/* ------------------------------------------------------------------ *
 * Formatting
 * ------------------------------------------------------------------ */

const TEHRAN = 'Asia/Tehran';
const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;
const dateFormat = new Intl.DateTimeFormat('fa-IR-u-ca-persian', { timeZone: TEHRAN, year: 'numeric', month: '2-digit', day: '2-digit' });
const dateTimeFormat = new Intl.DateTimeFormat('fa-IR-u-ca-persian', {
  timeZone: TEHRAN, year: 'numeric', month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit',
});
const relativeFormat = new Intl.RelativeTimeFormat('fa', { numeric: 'auto' });

function toDate(value: string): Date {
  // A bare day is a Tehran calendar day; noon keeps it on that day in every zone.
  return new Date(DATE_ONLY.test(value) ? `${value}T12:00:00+03:30` : value);
}

function jalali(value: string | null | undefined): string {
  if (!value) return '—';
  const date = toDate(value);
  return Number.isNaN(date.getTime()) ? '—' : dateFormat.format(date);
}

function jalaliDateTime(value: string): string {
  const date = toDate(value);
  return Number.isNaN(date.getTime()) ? '' : dateTimeFormat.format(date);
}

function relativeTime(value: string, now = Date.now()): string {
  const date = toDate(value);
  if (Number.isNaN(date.getTime())) return '';
  const minutes = Math.round((date.getTime() - now) / 60_000);
  if (Math.abs(minutes) < 1) return 'همین حالا';
  if (Math.abs(minutes) < 60) return relativeFormat.format(minutes, 'minute');
  const hours = Math.round(minutes / 60);
  if (Math.abs(hours) < 24) return relativeFormat.format(hours, 'hour');
  return jalaliDateTime(value);
}

/** Document and cheque numbers: Persian digits, no thousands separators. */
function digits(value: number | string | null | undefined): string {
  if (value == null || value === '') return '—';
  return String(value).replace(/\d/g, (d) => '۰۱۲۳۴۵۶۷۸۹'[Number(d)]!);
}

function money(value: number): string {
  return `${formatNumber(value)} تومان`;
}

type BalanceTone = 'debit' | 'credit' | 'settled';

function balanceTone(value: number): BalanceTone {
  if (value > 0) return 'debit';
  if (value < 0) return 'credit';
  return 'settled';
}

const BALANCE_LABELS: Record<BalanceTone, string> = { debit: 'بدهکار', credit: 'بستانکار', settled: 'تسویه' };
const BALANCE_SHORT: Record<BalanceTone, string> = { debit: 'بد', credit: 'بس', settled: '' };

const CHEQUE_TONE_LABEL: Partial<Record<InStoreChequeTone, string>> = { archived: 'سیستم قبلی' };

/* ------------------------------------------------------------------ *
 * Small pieces
 * ------------------------------------------------------------------ */

function Amount({ value, unit = false }: { value: number; unit?: boolean }) {
  return (
    <span className="ins-amount">
      {formatNumber(value)}
      {unit && <small> تومان</small>}
    </span>
  );
}

function ArchivedBadge() {
  return <span className="ins-chip is-archived" title="سند از سیستم حسابداری قبلی فروشگاه">سیستم قبلی</span>;
}

function ChequeStatus({ tone, label }: { tone: InStoreChequeTone | null; label: string }) {
  const resolved = tone ?? 'cleared';
  return (
    <span className={`ins-chip is-${resolved}`} title={resolved === 'archived' && label ? label : undefined}>
      {CHEQUE_TONE_LABEL[resolved] ?? (label || '—')}
    </span>
  );
}

function SectionSkeleton({ rows = 4 }: { rows?: number }) {
  return (
    <div className="ins-skeleton" aria-busy="true" aria-label="در حال دریافت">
      {Array.from({ length: rows }, (_, index) => <div key={index} className="skeleton" />)}
    </div>
  );
}

function ErrorState({ error, onRetry }: { error: unknown; onRetry: () => void }) {
  return (
    <div className="ins-error" role="alert">
      <Icon name="warn" />
      <span>{error instanceof Error ? error.message : 'دریافت اطلاعات ناموفق بود.'}</span>
      <button type="button" className="btn sm" onClick={onRetry}>تلاش دوباره</button>
    </div>
  );
}

function EmptyState({ icon, children }: { icon: IconName; children: ReactNode }) {
  return (
    <div className="ins-empty">
      <Icon name={icon} />
      <p>{children}</p>
    </div>
  );
}

/* ------------------------------------------------------------------ *
 * Page
 * ------------------------------------------------------------------ */

export function InStoreSalesPage() {
  const { user, ready } = useAuth();
  const location = useLocation();
  const [params, setParams] = useSearchParams();
  const [openDocumentId, setOpenDocumentId] = useState<number | null>(null);
  const userId = user?.id ?? null;

  const summaryQuery = useQuery({
    queryKey: ['in-store', userId, 'summary'],
    queryFn: () => api.get<SummaryResponse>('/in-store/summary'),
    enabled: Boolean(user),
    staleTime: 60_000,
  });

  if (!ready) return <div className="ins-page"><SectionSkeleton rows={3} /></div>;
  if (!user) return <Navigate to="/account" replace />;

  const summary = summaryQuery.data?.summary;
  const linked = Boolean(summary?.enabled && summary.linked);

  const tabs: { key: TabKey; title: string; count?: number }[] = summary ? [
    { key: 'invoices', title: 'فاکتورهای فروش', count: summary.invoiceCount },
    ...(summary.returnCount > 0 ? [{ key: 'returns' as const, title: 'برگشت از فروش', count: summary.returnCount }] : []),
    { key: 'receipts', title: 'دریافت‌ها', count: summary.receiptCount },
    { key: 'cheques', title: 'چک‌ها' },
    { key: 'statement', title: 'صورت‌حساب' },
  ] : [];

  const requested = params.get('tab') as TabKey | null;
  const tab: TabKey = requested && TAB_KEYS.includes(requested) && tabs.some((item) => item.key === requested) ? requested : 'invoices';
  const page = Math.max(1, Number(params.get('page')) || 1);
  const year = params.get('year') || undefined;

  const update = (next: Record<string, string | undefined>) => {
    const merged = new URLSearchParams(params);
    for (const [key, value] of Object.entries(next)) {
      if (value) merged.set(key, value);
      else merged.delete(key);
    }
    // Keep the account layout's «ادامه خرید» target across tab changes.
    setParams(merged, { replace: true, state: location.state });
  };
  const selectTab = (key: TabKey) => update({ tab: key === 'invoices' ? undefined : key, page: undefined, year: undefined });

  const kind = TAB_KINDS[tab];

  return (
    <section className="ins-page" dir="rtl">
      <header className="ins-head">
        <div>
          <h1>فروش‌های حضوری</h1>
          <p>خریدهای شما از فروشگاه حضوری تماس مارکت، همان‌طور که در حسابداری فروشگاه ثبت شده است.</p>
        </div>
        {summary?.syncedAt && (
          <span className="ins-synced" title={jalaliDateTime(summary.syncedAt)}>
            <Icon name="clock" /> آخرین به‌روزرسانی: {relativeTime(summary.syncedAt)}
          </span>
        )}
      </header>

      {summaryQuery.isLoading ? (
        <>
          <div className="ins-stats"><SectionSkeleton rows={4} /></div>
          <SectionSkeleton rows={5} />
        </>
      ) : summaryQuery.isError ? (
        <ErrorState error={summaryQuery.error} onRetry={() => void summaryQuery.refetch()} />
      ) : !summary || !linked ? (
        <div className="ins-card ins-unlinked">
          <span className="ins-unlinked-icon"><Icon name="receipt" /></span>
          <h2>هنوز خرید حضوری‌ای به این حساب وصل نشده است</h2>
          <p>
            فاکتورهای فروشگاه حضوری با شماره موبایلی که هنگام خرید در فروشگاه ثبت شده به حساب شما وصل می‌شوند
            (این حساب: <bdi className="ltr-inline">{user.phone}</bdi>).
          </p>
          <p>اگر با شمارهٔ دیگری از فروشگاه خرید کرده‌اید، با پشتیبانی تماس بگیرید تا خریدهایتان به این حساب منتقل شود.</p>
        </div>
      ) : (
        <>
          <SummaryCards summary={summary} onSelect={selectTab} />

          <div className="ins-tabs" role="tablist" aria-label="بخش‌های فروش حضوری">
            {tabs.map((item) => (
              <button
                key={item.key}
                type="button"
                role="tab"
                id={`ins-tab-${item.key}`}
                aria-selected={item.key === tab}
                aria-controls="ins-tabpanel"
                className={`ins-tab${item.key === tab ? ' active' : ''}`}
                onClick={() => selectTab(item.key)}
              >
                {item.title}
                {item.count != null && item.count > 0 && <span className="ins-tab-count">{formatNumber(item.count)}</span>}
              </button>
            ))}
          </div>

          <div className="ins-card ins-panel" role="tabpanel" id="ins-tabpanel" aria-labelledby={`ins-tab-${tab}`}>
            {kind ? (
              <DocumentsTab
                key={kind}
                kind={kind}
                userId={user.id}
                page={page}
                onPage={(next) => update({ page: next > 1 ? String(next) : undefined })}
              />
            ) : tab === 'cheques' ? (
              <ChequesTab userId={user.id} />
            ) : (
              <StatementTab
                userId={user.id}
                year={year}
                onYear={(next) => update({ year: next })}
                onOpenDocument={setOpenDocumentId}
              />
            )}
          </div>
        </>
      )}

      <Modal open={openDocumentId != null} onClose={() => setOpenDocumentId(null)} title="جزئیات سند" size="lg">
        {openDocumentId != null && <DocumentDetail userId={user.id} id={openDocumentId} showMeta />}
      </Modal>
    </section>
  );
}

/* ------------------------------------------------------------------ *
 * Summary cards
 * ------------------------------------------------------------------ */

function SummaryCards({ summary, onSelect }: { summary: InStoreSummaryDTO; onSelect: (tab: TabKey) => void }) {
  const balance = summary.balance;
  const tone = balance == null ? 'settled' : balanceTone(balance);
  const without = summary.balanceWithoutPendingCheques;
  const showWithout = balance != null && without != null && without !== balance;

  return (
    <div className="ins-stats">
      <button type="button" className={`ins-stat is-${tone === 'debit' ? 'warning' : tone === 'credit' ? 'success' : 'neutral'}`} onClick={() => onSelect('statement')}>
        <span className="ins-stat-label"><Icon name="wallet" /> ماندهٔ حساب</span>
        {balance == null ? (
          <strong>—</strong>
        ) : (
          <strong>
            <Amount value={Math.abs(balance)} unit />
            <span className={`ins-chip is-${tone}`}>{BALANCE_LABELS[tone]}</span>
          </strong>
        )}
        {showWithout && (
          <small>
            با احتساب چک‌های وصول‌نشده؛ بدون آن‌ها: {money(Math.abs(without))}
            {without !== 0 && ` ${BALANCE_LABELS[balanceTone(without)]}`}
          </small>
        )}
      </button>

      <button type="button" className={`ins-stat${summary.pendingCheques.count > 0 ? ' is-info' : ' is-neutral'}`} onClick={() => onSelect('cheques')}>
        <span className="ins-stat-label"><Icon name="doc" /> چک‌های در جریان وصول</span>
        <strong><Amount value={summary.pendingCheques.amount} unit /></strong>
        <small>{summary.pendingCheques.count > 0 ? `${formatNumber(summary.pendingCheques.count)} فقره چک` : 'چک در جریانی ندارید'}</small>
      </button>

      {summary.bouncedCheques.count > 0 && (
        <button type="button" className="ins-stat is-danger" onClick={() => onSelect('cheques')}>
          <span className="ins-stat-label"><Icon name="warn" /> چک برگشتی</span>
          <strong><Amount value={summary.bouncedCheques.amount} unit /></strong>
          <small>{formatNumber(summary.bouncedCheques.count)} فقره؛ برای تسویه با فروشگاه هماهنگ کنید</small>
        </button>
      )}

      <div className="ins-stat is-neutral">
        <span className="ins-stat-label"><Icon name="chart" /> خرید سال {digits(summary.fiscalYear)}</span>
        <strong><Amount value={summary.yearPurchases} unit /></strong>
        <small>پس از کسر برگشتی‌ها</small>
      </div>

      <button type="button" className="ins-stat is-neutral" onClick={() => onSelect('invoices')}>
        <span className="ins-stat-label"><Icon name="receipt" /> تعداد فاکتور</span>
        <strong>{formatNumber(summary.invoiceCount)}</strong>
        <small>{summary.lastInvoiceAt ? `آخرین خرید: ${jalali(summary.lastInvoiceAt)}` : 'هنوز فاکتوری ثبت نشده'}</small>
      </button>
    </div>
  );
}

/* ------------------------------------------------------------------ *
 * Invoices, returns and receipts
 * ------------------------------------------------------------------ */

function DocumentsTab({ kind, userId, page, onPage }: { kind: InStoreDocumentKind; userId: number; page: number; onPage: (page: number) => void }) {
  const [expanded, setExpanded] = useState<number | null>(null);
  const query = useQuery({
    queryKey: ['in-store', userId, 'documents', kind, page],
    queryFn: () => api.get<DocumentsResponse>('/in-store/documents', { kind, page, perPage: PER_PAGE }),
    placeholderData: keepPreviousData,
    staleTime: 60_000,
  });

  if (query.isLoading) return <SectionSkeleton rows={6} />;
  if (query.isError) return <ErrorState error={query.error} onRetry={() => void query.refetch()} />;
  const data = query.data;
  if (!data || data.documents.length === 0) {
    if (page > 1) {
      return (
        <EmptyState icon="receipt">
          این صفحه خالی است. <button type="button" className="ins-linkish" onClick={() => onPage(1)}>بازگشت به صفحهٔ اول</button>
        </EmptyState>
      );
    }
    return (
      <EmptyState icon={kind === 'receipt' ? 'cash' : 'receipt'}>
        {kind === 'invoice' ? 'فاکتور فروشی ثبت نشده است.' : kind === 'return' ? 'برگشت از فروشی ثبت نشده است.' : 'دریافتی ثبت نشده است.'}
      </EmptyState>
    );
  }

  const pages = Math.max(1, Math.ceil(data.total / (data.perPage || PER_PAGE)));
  const receipt = kind === 'receipt';

  return (
    <div className={`ins-docs${query.isPlaceholderData ? ' is-stale' : ''}`}>
      <div className={`ins-doc-head${receipt ? ' is-receipt' : ''}`} aria-hidden="true">
        <span>شماره</span>
        <span>تاریخ</span>
        {receipt ? <span>شرح</span> : <><span>نوع فروش</span><span>تسویه</span><span>اقلام</span></>}
        <span>مبلغ (تومان)</span>
        <span />
      </div>
      <ul className="ins-doc-list">
        {data.documents.map((doc) => {
          const open = expanded === doc.id;
          return (
            <li key={doc.id} className={`ins-doc${open ? ' open' : ''}`}>
              <button
                type="button"
                className={`ins-doc-row${receipt ? ' is-receipt' : ''}`}
                aria-expanded={open}
                aria-controls={`ins-doc-${doc.id}`}
                onClick={() => setExpanded(open ? null : doc.id)}
              >
                <span className="ins-doc-number">
                  <b>{KIND_TITLES[doc.kind]} {digits(doc.number)}</b>
                  {doc.archived && <ArchivedBadge />}
                </span>
                <span className="ins-doc-date"><Icon name="calendar" /> {jalali(doc.date)}</span>
                {receipt ? (
                  <span className="ins-doc-desc">{faText(doc.description) || '—'}</span>
                ) : (
                  <span className="ins-doc-metas">
                    <span className="ins-doc-meta">{faText(doc.saleType) || '—'}</span>
                    <span className="ins-doc-meta">{doc.settlement || '—'}</span>
                    <span className="ins-doc-meta">{formatNumber(doc.itemCount)} قلم</span>
                  </span>
                )}
                <span className="ins-doc-net"><Amount value={doc.net} /><small className="ins-doc-unit"> تومان</small></span>
                <Icon name="chevron" className="ins-doc-arrow" aria-hidden="true" />
              </button>
              {open && (
                <div className="ins-doc-body" id={`ins-doc-${doc.id}`}>
                  <DocumentDetail userId={userId} id={doc.id} />
                </div>
              )}
            </li>
          );
        })}
      </ul>

      {pages > 1 && (
        <nav className="ins-pager" aria-label="صفحه‌بندی">
          <button type="button" className="btn sm ghost" disabled={page <= 1} onClick={() => { setExpanded(null); onPage(page - 1); }}>
            قبلی
          </button>
          <span>صفحهٔ {formatNumber(page)} از {formatNumber(pages)} · {formatNumber(data.total)} سند</span>
          <button type="button" className="btn sm ghost" disabled={page >= pages} onClick={() => { setExpanded(null); onPage(page + 1); }}>
            بعدی
          </button>
        </nav>
      )}
    </div>
  );
}

function DocumentDetail({ userId, id, showMeta = false }: { userId: number; id: number; showMeta?: boolean }) {
  const query = useQuery({
    queryKey: ['in-store', userId, 'document', id],
    queryFn: () => api.get<DocumentResponse>(`/in-store/documents/${id}`),
    staleTime: 5 * 60_000,
  });

  if (query.isLoading) return <SectionSkeleton rows={3} />;
  if (query.isError) return <ErrorState error={query.error} onRetry={() => void query.refetch()} />;
  const doc = query.data?.document;
  if (!doc) return null;

  return (
    <div className="ins-detail">
      {showMeta && (
        <div className="ins-detail-meta">
          <b>{KIND_TITLES[doc.kind]} شمارهٔ {digits(doc.number)}</b>
          <span><Icon name="calendar" /> {jalali(doc.date)}</span>
          {doc.saleType && <span>{faText(doc.saleType)}</span>}
          {doc.settlement && <span>{doc.settlement}</span>}
          {doc.archived && <ArchivedBadge />}
        </div>
      )}
      {doc.kind === 'receipt' ? <ReceiptParts doc={doc} /> : <LineItems doc={doc} />}
    </div>
  );
}

function LineItems({ doc }: { doc: InStoreDocumentDTO }) {
  const lines: InStoreLineDTO[] = doc.lines ?? [];
  const totals = [
    { label: 'جمع', value: doc.price },
    { label: 'تخفیف', value: doc.discount },
    { label: 'اضافات', value: doc.addition },
    { label: 'مالیات', value: doc.tax },
  ].filter((row) => row.value !== 0);

  return (
    <>
      {lines.length === 0 ? (
        <EmptyState icon="box">اقلام این سند در دسترس نیست.</EmptyState>
      ) : (
        <table className="ins-table ins-table--stack ins-lines" data-excel-export="off">
          <thead>
            <tr>
              <th>ردیف</th>
              <th>کد کالا</th>
              <th>شرح کالا</th>
              <th>تعداد</th>
              <th>فی</th>
              <th>تخفیف</th>
              <th>مبلغ</th>
            </tr>
          </thead>
          <tbody>
            {lines.map((line) => (
              <tr key={line.row}>
                <td className="ins-cell-row" data-label="ردیف">{formatNumber(line.row)}</td>
                <td data-label="کد کالا"><bdi className="ltr-inline ins-code">{line.code || '—'}</bdi></td>
                <td className="ins-cell-title" data-label="شرح کالا">
                  {line.productId ? <Link to={`/p/${line.productId}`}>{faText(line.title)}</Link> : <span>{faText(line.title)}</span>}
                  {line.description && <small>{faText(line.description)}</small>}
                </td>
                <td data-label="تعداد">{formatNumber(line.quantity)}{line.unit ? ` ${line.unit}` : ''}</td>
                <td data-label="فی">{formatNumber(line.fee)}</td>
                <td data-label="تخفیف">{line.discount ? formatNumber(line.discount) : '—'}</td>
                <td className="ins-cell-net" data-label="مبلغ">{formatNumber(line.net)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <dl className="ins-totals">
        {totals.map((row) => (
          <div key={row.label}>
            <dt>{row.label}</dt>
            <dd>{row.label === 'تخفیف' ? '− ' : ''}{money(row.value)}</dd>
          </div>
        ))}
        <div className="is-net">
          <dt>{doc.kind === 'return' ? 'مبلغ برگشتی' : 'مبلغ نهایی'}</dt>
          <dd>{money(doc.net)}</dd>
        </div>
      </dl>
    </>
  );
}

function ReceiptParts({ doc }: { doc: InStoreDocumentDTO }) {
  const parts = doc.parts ?? [];
  return (
    <>
      {doc.description && <p className="ins-detail-note">{faText(doc.description)}</p>}
      {parts.length === 0 ? (
        <EmptyState icon="cash">جزئیات این دریافت در دسترس نیست.</EmptyState>
      ) : (
        <ul className="ins-parts">
          {parts.map((part, index) => (
            <li key={`${part.kind}-${part.number}-${index}`} className={`ins-part is-${part.kind}`}>
              <span className="ins-part-icon"><Icon name={PART_ICONS[part.kind]} /></span>
              <div className="ins-part-main">
                <div className="ins-part-title">
                  <b>{PART_LABELS[part.kind]}</b>
                  {part.kind === 'cheque' && <ChequeStatus tone={part.tone} label={part.stateLabel} />}
                </div>
                <div className="ins-part-meta">
                  {part.number && <span>شماره: <bdi className="ltr-inline ins-code">{part.number}</bdi></span>}
                  {part.date && <span>{part.kind === 'cheque' ? 'سررسید' : 'تاریخ'}: {jalali(part.date)}</span>}
                  {part.sayad && <span>صیادی: <bdi className="ltr-inline ins-code">{part.sayad}</bdi></span>}
                  {part.bank && <span>{part.bank}{part.branch ? ` · ${part.branch}` : ''}</span>}
                </div>
                {part.description && <small>{faText(part.description)}</small>}
              </div>
              <strong className="ins-part-amount">{money(part.amount)}</strong>
            </li>
          ))}
        </ul>
      )}
      <dl className="ins-totals">
        <div className="is-net">
          <dt>جمع دریافت</dt>
          <dd>{money(doc.net)}</dd>
        </div>
      </dl>
    </>
  );
}

/* ------------------------------------------------------------------ *
 * Cheques
 * ------------------------------------------------------------------ */

function dueTime(value: string | null): number {
  if (!value) return Number.POSITIVE_INFINITY;
  const time = toDate(value).getTime();
  return Number.isNaN(time) ? Number.POSITIVE_INFINITY : time;
}

function ChequesTab({ userId }: { userId: number }) {
  const query = useQuery({
    queryKey: ['in-store', userId, 'cheques'],
    queryFn: () => api.get<ChequesResponse>('/in-store/cheques'),
    staleTime: 60_000,
  });

  const cheques = useMemo(() => {
    const all = query.data?.cheques ?? [];
    // Cheques still to be cashed come first, the nearest due date on top; the rest keep the API's order.
    const pending = all.filter((cheque) => cheque.tone === 'pending').sort((a, b) => dueTime(a.date) - dueTime(b.date));
    return [...pending, ...all.filter((cheque) => cheque.tone !== 'pending')];
  }, [query.data]);

  if (query.isLoading) return <SectionSkeleton rows={5} />;
  if (query.isError) return <ErrorState error={query.error} onRetry={() => void query.refetch()} />;
  if (cheques.length === 0) return <EmptyState icon="doc">چکی از شما در فروشگاه ثبت نشده است.</EmptyState>;

  const pending = cheques.filter((cheque) => cheque.tone === 'pending');
  const bounced = cheques.filter((cheque) => cheque.tone === 'bounced');
  const sum = (list: InStoreChequeDTO[]) => list.reduce((total, cheque) => total + cheque.amount, 0);

  return (
    <div className="ins-cheques">
      <div className="ins-cheque-totals">
        <span className="ins-chip is-pending">در جریان وصول: {formatNumber(pending.length)} فقره · {money(sum(pending))}</span>
        {bounced.length > 0 && <span className="ins-chip is-bounced">برگشتی: {formatNumber(bounced.length)} فقره · {money(sum(bounced))}</span>}
        <span className="ins-chip is-neutral">همهٔ چک‌ها: {formatNumber(cheques.length)} فقره</span>
      </div>
      <table className="ins-table ins-table--stack" data-excel-title="چک‌های دریافتی">
        <thead>
          <tr>
            <th>سررسید</th>
            <th>شماره چک</th>
            <th>شناسهٔ صیادی</th>
            <th>بانک</th>
            <th>مبلغ (تومان)</th>
            <th>وضعیت</th>
          </tr>
        </thead>
        <tbody>
          {cheques.map((cheque, index) => (
            <tr key={`${cheque.receiptId}-${cheque.number}-${index}`} className={cheque.tone === 'pending' ? 'is-pending' : cheque.tone === 'bounced' ? 'is-bounced' : undefined}>
              <td data-label="سررسید"><b>{jalali(cheque.date)}</b></td>
              <td data-label="شماره چک"><bdi className="ltr-inline ins-code">{cheque.number || '—'}</bdi></td>
              <td data-label="شناسهٔ صیادی"><bdi className="ltr-inline ins-code">{cheque.sayad || '—'}</bdi></td>
              <td data-label="بانک">{cheque.bank || '—'}{cheque.branch ? <small> · {cheque.branch}</small> : null}</td>
              <td className="ins-cell-net" data-label="مبلغ">{formatNumber(cheque.amount)}</td>
              <td data-label="وضعیت"><ChequeStatus tone={cheque.tone} label={cheque.stateLabel} /></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/* ------------------------------------------------------------------ *
 * Statement
 * ------------------------------------------------------------------ */

function BalanceCell({ value }: { value: number }) {
  const tone = balanceTone(value);
  return (
    <span className={`ins-balance is-${tone}`}>
      {formatNumber(Math.abs(value))}
      {BALANCE_SHORT[tone] && <small>{BALANCE_SHORT[tone]}</small>}
    </span>
  );
}

function StatementTab({ userId, year, onYear, onOpenDocument }: {
  userId: number;
  year: string | undefined;
  onYear: (year: string | undefined) => void;
  onOpenDocument: (id: number) => void;
}) {
  const query = useQuery({
    queryKey: ['in-store', userId, 'statement', year ?? 'current'],
    queryFn: () => api.get<StatementResponse>('/in-store/statement', { fiscalYear: year }),
    placeholderData: keepPreviousData,
    staleTime: 60_000,
  });

  if (query.isLoading) return <SectionSkeleton rows={6} />;
  if (query.isError) return <ErrorState error={query.error} onRetry={() => void query.refetch()} />;
  const statement = query.data?.statement ?? null;
  const years = query.data?.fiscalYears ?? [];
  const selected = year ?? statement?.fiscalYear ?? '';

  return (
    <div className={`ins-statement${query.isPlaceholderData ? ' is-stale' : ''}`}>
      <div className="ins-statement-bar">
        <h2>صورت‌حساب سال مالی {digits(statement?.fiscalYear ?? selected)}</h2>
        {years.length > 1 && (
          <label className="ins-year">
            <span>سال مالی</span>
            <select className="select" value={selected} onChange={(event) => onYear(event.target.value || undefined)}>
              {!years.includes(selected) && selected && <option value={selected}>{digits(selected)}</option>}
              {years.map((item) => <option key={item} value={item}>{digits(item)}</option>)}
            </select>
          </label>
        )}
      </div>

      {!statement ? (
        <EmptyState icon="book">برای این سال مالی گردشی ثبت نشده است.</EmptyState>
      ) : (
        <>
          <div className="ins-scroll">
            <table className="ins-table ins-statement-table" data-excel-title="صورت‌حساب فروش حضوری">
              <thead>
                <tr>
                  <th>تاریخ</th>
                  <th>شرح</th>
                  <th>شماره</th>
                  <th>بدهکار</th>
                  <th>بستانکار</th>
                  <th>مانده</th>
                </tr>
              </thead>
              <tbody>
                <tr className="is-opening">
                  <td>—</td>
                  <td colSpan={4}>ماندهٔ ابتدای دوره</td>
                  <td><BalanceCell value={statement.opening} /></td>
                </tr>
                {statement.lines.map((line, index) => (
                  <tr key={`${line.date}-${line.number ?? 'x'}-${index}`} className={line.documentId ? 'is-link' : undefined}>
                    <td>{jalali(line.date)}</td>
                    <td>
                      {line.documentId ? (
                        <button type="button" className="ins-linkish" onClick={() => onOpenDocument(line.documentId!)}>
                          {faText(line.kind)} <Icon name="eye" />
                        </button>
                      ) : faText(line.kind)}
                    </td>
                    <td>{line.number != null ? digits(line.number) : '—'}</td>
                    <td className="is-debit">{line.debit ? formatNumber(line.debit) : '—'}</td>
                    <td className="is-credit">{line.credit ? formatNumber(line.credit) : '—'}</td>
                    <td><BalanceCell value={line.balance} /></td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr>
                  <td colSpan={3}>جمع گردش و ماندهٔ پایان دوره</td>
                  <td className="is-debit">{formatNumber(statement.debit)}</td>
                  <td className="is-credit">{formatNumber(statement.credit)}</td>
                  <td><BalanceCell value={statement.closing} /></td>
                </tr>
              </tfoot>
            </table>
          </div>
          <p className="ins-footnote">مبالغ به تومان است. «بد» یعنی بدهکار به فروشگاه و «بس» یعنی بستانکار. چک‌های وصول‌نشده در این صورت‌حساب پرداخت‌شده حساب می‌شوند.</p>
        </>
      )}
    </div>
  );
}
