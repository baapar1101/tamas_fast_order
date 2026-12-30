import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { CREDIT_STATUS_LABELS, formatMoney, type CreditDashboardDTO, type OrderDTO } from '@tamas/shared';
import { Icon } from '@web/components/Icon';
import { api } from '@web/lib/api';
import { useAuth } from '@web/store/auth';
import { OrderPaymentActions, PaymentStatusBadge } from '@web/storefront/OrderPaymentActions';
import { PayState } from '../components/PayState';

interface WalletSummary {
  wallet: { balance: number; isFrozen: boolean };
  transactions: Array<{ id: number; direction: 'credit' | 'debit'; amount: number; description: string; createdAt: string }>;
  config: { enabled: boolean };
}

function awaitsPayment(order: OrderDTO): boolean {
  return order.status !== 'cancelled' && order.paymentStatus !== 'paid';
}

function dateFa(value: string): string {
  return new Date(value).toLocaleDateString('fa-IR', { year: 'numeric', month: 'long', day: 'numeric' });
}

export function HomePage() {
  const user = useAuth((state) => state.user);
  // Same query keys as the wallet and orders pages, so they share one cache.
  const wallet = useQuery({ queryKey: ['wallet', user?.id ?? null], queryFn: () => api.get<WalletSummary>('/wallet'), enabled: Boolean(user) });
  const credit = useQuery({ queryKey: ['credit-dashboard', user?.id ?? null], queryFn: () => api.get<CreditDashboardDTO>('/credit/dashboard'), enabled: Boolean(user) });
  const orders = useQuery({ queryKey: ['my-orders', user?.id ?? null], queryFn: () => api.get<{ orders: OrderDTO[] }>('/orders'), enabled: Boolean(user) });

  const unpaid = (orders.data?.orders ?? []).filter(awaitsPayment);
  const application = credit.data?.application ?? null;
  const installmentsDue = (credit.data?.installmentOrders ?? []).length;
  const chequesDue = (credit.data?.chequeOrders ?? []).length;
  const chequePlan = credit.data?.chequePlan;
  const openCheque = chequePlan?.orders.find((order) => !order.released);

  return (
    <div className="pay-page">
      <div className="pay-page__head">
        <div>
          <span className="pay-eyebrow">پیشخوان مالی</span>
          <h1>{user?.name ? `${user.name} عزیز، خوش آمدید` : 'خوش آمدید'}</h1>
          <p>موجودی کیف پول، اعتبار خرید، چک‌ها و پرداخت‌های در انتظار شما در یک‌جا.</p>
        </div>
      </div>

      <div className="pay-grid pay-grid--hero">
        <section className="pay-card pay-card--balance" aria-labelledby="balance-title">
          <div className="pay-card__row">
            <span className="pay-card__label" id="balance-title"><Icon name="wallet" /> موجودی کیف پول</span>
            {wallet.data?.wallet.isFrozen && <span className="pay-badge pay-badge--danger">مسدود</span>}
          </div>
          {wallet.isLoading ? <span className="pay-skeleton pay-skeleton--amount" aria-label="در حال دریافت موجودی" />
            : wallet.isError ? <p className="pay-inline-error">{(wallet.error as Error).message}</p>
            : <strong className="pay-amount">{formatMoney(wallet.data?.wallet.balance ?? 0)}</strong>}
          <div className="pay-card__actions">
            <Link to="/wallet" className="pay-btn pay-btn--on-navy">شارژ کیف پول</Link>
            <Link to="/wallet" className="pay-btn pay-btn--ghost-on-navy">گردش حساب</Link>
          </div>
        </section>

        <section className="pay-card" aria-labelledby="credit-title">
          <div className="pay-card__row">
            <span className="pay-card__label" id="credit-title"><Icon name="card" /> اعتبار خرید</span>
            {application && <span className={`pay-badge pay-badge--${application.status === 'active' ? 'success' : application.status === 'action_required' ? 'danger' : 'warning'}`}>{CREDIT_STATUS_LABELS[application.status]}</span>}
          </div>
          {credit.isLoading ? <span className="pay-skeleton pay-skeleton--amount" aria-label="در حال دریافت اعتبار" />
            : credit.isError ? <p className="pay-inline-error">{(credit.error as Error).message}</p>
            : application?.status === 'active' ? (
              <>
                <strong className="pay-amount pay-amount--ink">{formatMoney(credit.data?.remainingCredit ?? 0)}</strong>
                <p className="pay-muted">اعتبار باقی‌مانده از سقف {formatMoney(credit.data?.totalCreditLimit ?? 0)}</p>
                <div className="pay-meter" role="meter" aria-label="اعتبار مصرف‌شده" aria-valuemin={0} aria-valuemax={credit.data?.totalCreditLimit || 1} aria-valuenow={credit.data?.usedCredit ?? 0}>
                  <span style={{ width: `${Math.min(100, Math.round(((credit.data?.usedCredit ?? 0) / Math.max(1, credit.data?.totalCreditLimit ?? 1)) * 100))}%` }} />
                </div>
              </>
            ) : (
              <p className="pay-muted">{application ? 'درخواست اعتبار شما ثبت شده است؛ وضعیت را در بخش اعتبار ببینید.' : 'پس از تأیید پروندهٔ اعتباری، خرید لوازم جانبی با چک تا ۶ ماه یا سررسید هفتگی تا ۱۶ هفته برایتان فعال می‌شود.'}</p>
            )}
          <div className="pay-card__actions">
            <Link to="/credit" className="pay-btn pay-btn--secondary">{application ? 'مدیریت اعتبار، چک و اقساط' : 'درخواست اعتبار خرید'}</Link>
          </div>
          {(installmentsDue > 0 || chequesDue > 0) && (
            <p className="pay-note"><Icon name="calendar" /> {chequesDue > 0 && `${chequesDue.toLocaleString('fa-IR')} سفارش چکی`}{chequesDue > 0 && installmentsDue > 0 && ' و '}{installmentsDue > 0 && `${installmentsDue.toLocaleString('fa-IR')} سفارش قسطی`} در جریان است.</p>
          )}
        </section>
      </div>

      {chequePlan && (chequePlan.enabled || chequePlan.orders.length > 0) && (
        <section className="pay-card pay-cheque" aria-labelledby="phone-cheque-title">
          <div className="pay-card__row">
            <span className="pay-card__label" id="phone-cheque-title"><Icon name="doc" /> چک دیجیتال گوشی سامسونگ و شیائومی</span>
            <span className={`pay-badge pay-badge--${openCheque ? 'warning' : chequePlan.refusal || !chequePlan.enabled ? 'danger' : 'success'}`}>{openCheque ? 'چک باز دارید' : chequePlan.refusal || !chequePlan.enabled ? 'غیرفعال' : 'آمادهٔ خرید'}</span>
          </div>
          <dl className="pay-facts">
            <dt>سقف چک شما</dt><dd>{chequePlan.limit > 0 ? formatMoney(chequePlan.limit) : 'هنوز تعیین نشده'}</dd>
            <dt>مهلت چک</dt><dd>{chequePlan.days.toLocaleString('fa-IR')} روز</dd>
            {openCheque && <><dt>چک در جریان</dt><dd>{formatMoney(openCheque.principal)}، سررسید {openCheque.dueLabel}</dd></>}
          </dl>
          {chequePlan.refusal && <p className="pay-muted">{chequePlan.refusal}</p>}
          <p className="pay-muted">این سقف از اعتبار خرید بالا جداست. <Link to="/phone-cheque" className="pay-link">محاسبهٔ کارمزد و شرایط طرح</Link></p>
        </section>
      )}

      <section className="pay-section" aria-labelledby="unpaid-title">
        <div className="pay-section__head">
          <h2 id="unpaid-title">پرداخت‌های در انتظار</h2>
        </div>
        {orders.isLoading ? <PayState kind="loading" title="در حال دریافت سفارش‌ها…" />
          : orders.isError ? <PayState kind="error" title="سفارش‌ها دریافت نشد" text={(orders.error as Error).message} />
          : unpaid.length === 0 ? <PayState kind="empty" icon="check" title="پرداخت معوقی ندارید" text="همهٔ سفارش‌های شما تسویه شده‌اند." />
          : (
            <ul className="pay-list">
              {unpaid.map((order) => (
                <li key={order.id} className="pay-list__item">
                  <div className="pay-list__main">
                    <b>سفارش <span className="pay-ltr">{order.orderCode}</span></b>
                    <span className="pay-muted">{dateFa(order.createdAt)} · {formatMoney(order.total)}</span>
                  </div>
                  <PaymentStatusBadge order={order} />
                  <div className="pay-list__actions"><OrderPaymentActions order={order} /></div>
                </li>
              ))}
            </ul>
          )}
      </section>

      {wallet.data && wallet.data.transactions.length > 0 && (
        <section className="pay-section" aria-labelledby="recent-title">
          <div className="pay-section__head">
            <h2 id="recent-title">آخرین تراکنش‌های کیف پول</h2>
            <Link to="/wallet" className="pay-link">همه تراکنش‌ها</Link>
          </div>
          <ul className="pay-list">
            {wallet.data.transactions.slice(0, 5).map((entry) => (
              <li key={entry.id} className="pay-list__item">
                <span className={`pay-dir pay-dir--${entry.direction}`} aria-hidden="true">{entry.direction === 'credit' ? '+' : '−'}</span>
                <div className="pay-list__main">
                  <b>{entry.description}</b>
                  <span className="pay-muted">{dateFa(entry.createdAt)}</span>
                </div>
                <strong className={`pay-dir-amount pay-dir-amount--${entry.direction}`}>{entry.direction === 'credit' ? '+' : '−'} {formatMoney(entry.amount)}</strong>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
