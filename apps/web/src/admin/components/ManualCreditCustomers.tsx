import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { CreditApplicationDTO, UserDTO } from '@tamas/shared';
import { CREDIT_STATUS_LABELS, formatMoney, formatNumber } from '@tamas/shared';
import { api } from '../../lib/api';
import { useDebounced } from '../../storefront/hooks';
import { TableState } from './AdminState';

interface UsersResponse {
  items: UserDTO[];
  total: number;
  page: number;
  perPage: number;
}

interface Props {
  applications: CreditApplicationDTO[];
  /** Opens the manual credit dialog for this customer. */
  onGrant: (user: UserDTO, existing: CreditApplicationDTO | null) => void;
}

const PER_PAGE = 30;

const signupDate = (iso: string) => {
  try {
    return new Intl.DateTimeFormat('fa-IR', { year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(iso));
  } catch {
    return '';
  }
};

/** Every registered customer, newest first, so an admin can give any of them Tamas Pay credit by hand. */
export function ManualCreditCustomers({ applications, onGrant }: Props) {
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const debounced = useDebounced(search);
  const query = useMemo(() => ({ q: debounced, role: 'customer', page, perPage: PER_PAGE }), [debounced, page]);

  const customers = useQuery({
    queryKey: ['admin', 'users', 'manual-credit', query],
    queryFn: () => api.get<UsersResponse>('/admin/users', query),
    placeholderData: (prev) => prev,
  });

  const fileByUser = useMemo(() => {
    const map = new Map<number, CreditApplicationDTO>();
    // Applications arrive newest first; keep the latest file per customer.
    for (const item of applications) if (!map.has(item.userId)) map.set(item.userId, item);
    return map;
  }, [applications]);

  const items = customers.data?.items ?? [];
  const total = customers.data?.total ?? 0;
  const pageCount = Math.max(1, Math.ceil(total / PER_PAGE));

  return (
    <>
      <section className="a-filterbar ca-filterbar">
        <input
          type="search"
          className="a-input ca-search"
          placeholder="جستجو بر اساس نام، موبایل یا نام فروشگاه…"
          aria-label="جستجوی مشتریان برای اعتبار دستی"
          value={search}
          onChange={(e) => { setSearch(e.target.value); setPage(1); }}
        />
        <p className="a-hint ca-manual-intro">
          همهٔ مشتریانی که در سایت ثبت‌نام کرده‌اند، از جدیدترین. برای مشتریانی که چک ضمانت نزد شما دارند «اعتبار دادن» را بزنید.
        </p>
      </section>

      <section className="a-card a-card--flush">
        <div className="a-table-wrap">
          <table className="a-table">
            <thead>
              <tr>
                <th>مشتری</th>
                <th>موبایل</th>
                <th>تاریخ ثبت‌نام</th>
                <th>حساب فروشگاه</th>
                <th>پروندهٔ اعتباری</th>
                <th className="a-num">سقف اعتبار</th>
                <th>خرید مجاز</th>
                <th>عملیات</th>
              </tr>
            </thead>
            <tbody>
              {customers.isLoading ? (
                <TableState colSpan={8} kind="loading" />
              ) : customers.isError && items.length === 0 ? (
                <TableState colSpan={8} kind="error" error={customers.error} onRetry={() => void customers.refetch()} />
              ) : items.length === 0 ? (
                <TableState colSpan={8} kind={debounced ? 'filtered' : 'empty'} noun="مشتری" />
              ) : items.map((user) => {
                const file = fileByUser.get(user.id) ?? null;
                const name = `${user.name || ''} ${user.lastName || ''}`.trim() || 'بدون نام';
                const active = file?.status === 'active';
                return (
                  <tr key={user.id}>
                    <td>
                      <span className="a-strong">{name}</span>
                      {user.storeName && <div className="a-cell-sub">{user.storeName}</div>}
                    </td>
                    <td className="a-ltr">{user.phone}</td>
                    <td>{signupDate(user.createdAt)}</td>
                    <td>
                      {user.isActive
                        ? <span className="a-badge a-badge--success">تأییدشده</span>
                        : <span className="a-badge a-badge--warning">در انتظار تأیید</span>}
                    </td>
                    <td>
                      {file
                        ? <span className={`a-badge ${active ? 'a-badge--success' : file.status === 'action_required' ? 'a-badge--danger' : 'a-badge--info'}`}>{CREDIT_STATUS_LABELS[file.status]}</span>
                        : <span className="a-hint">ندارد</span>}
                    </td>
                    <td className="a-num">
                      {active && file.assignedCreditLimit > 0
                        ? <span className="a-money">{formatMoney(file.assignedCreditLimit)}</span>
                        : <span className="a-hint">—</span>}
                    </td>
                    <td>
                      {active ? (
                        <span className="ca-manual-kind-badges">
                          {file.allowCheque !== false && <span className="a-badge a-badge--info">چکی</span>}
                          {file.allowWeekly !== false && <span className="a-badge a-badge--info">هفتگی</span>}
                        </span>
                      ) : <span className="a-hint">—</span>}
                    </td>
                    <td>
                      <button
                        type="button"
                        className={`a-btn a-btn--sm ${active ? 'a-btn--secondary' : 'a-btn--primary'}`}
                        onClick={() => onGrant(user, file)}
                        aria-label={`${active ? 'تغییر سقف اعتبار' : 'اعتبار دادن به'} ${name}`}
                      >
                        {active ? 'تغییر سقف' : 'اعتبار دادن'}
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        {items.length > 0 && (
          <footer className="a-pager">
            <span className="a-pager-info a-pager-count">{formatNumber(total)} مشتری</span>
            <div className="a-pager-actions">
              {pageCount > 1 && (
                <>
                  <button type="button" className="a-btn a-btn--secondary" disabled={page <= 1} onClick={() => setPage(page - 1)}>
                    صفحه قبلی
                  </button>
                  <span className="a-pager-info">صفحه {formatNumber(page)} از {formatNumber(pageCount)}</span>
                  <button type="button" className="a-btn a-btn--secondary" disabled={page >= pageCount} onClick={() => setPage(page + 1)}>
                    صفحه بعدی
                  </button>
                </>
              )}
            </div>
          </footer>
        )}
      </section>
    </>
  );
}
