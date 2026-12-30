import { useState } from 'react';
import { flushSync } from 'react-dom';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import type { OrderDTO } from '@tamas/shared';
import { ORDER_STATUS_LABELS, WAREHOUSE_LABELS, formatNumber } from '@tamas/shared';
import { Price } from '../components/Price';
import { PrintInvoiceLayout, type PrintInvoiceItem } from '../components/PrintInvoiceLayout';
import { Icon } from '../components/Icon';
import { api } from '../lib/api';
import { useAuth } from '../store/auth';
import { faText } from '../lib/text';
import { OrderPaymentActions, PaymentStatusBadge, orderConfirmed } from './OrderPaymentActions';
import { clubOrderNotes } from './club/club';
import { LevelIcon } from './club/ClubIcon';
import './storefront.css';
import './shopping-flow.css';
import './orders-page.css';

const STATUS_TONE: Record<string, string> = {
  new: 'brand',
  confirmed: 'brand',
  preparing: 'warn',
  shipped: 'warn',
  delivered: 'success',
  cancelled: 'danger',
};

export function OrdersPage() {
  const { user, ready } = useAuth();
  const [printOrderId, setPrintOrderId] = useState<number | null>(null);

  const printOrder = (orderId: number) => {
    flushSync(() => setPrintOrderId(orderId));
    window.print();
  };

  const orders = useQuery({
    queryKey: ['my-orders', user?.id ?? null],
    queryFn: () => api.get<{ orders: OrderDTO[] }>('/orders'),
    enabled: Boolean(user),
  });

  return (
    <section className="ord-page">
        <div className="ord-main-title">
          <h1>سفارش‌های من</h1>
          <p>پیگیری وضعیت سفارش‌ها و دانلود فاکتور</p>
        </div>

        {!ready ? (
          <div className="skeleton" style={{ height: 120 }} />
        ) : !user ? (
          <div className="card ord-state">
            <Icon name="user" />
            <p>برای دیدن سفارش‌ها ابتدا وارد حساب خود شوید.</p>
            <Link to="/shop" className="btn">بازگشت به فروشگاه</Link>
          </div>
        ) : orders.isLoading ? (
          <div className="skeleton" style={{ height: 160 }} />
        ) : orders.isError ? (
          <div className="alert error">دریافت سفارش‌ها ناموفق بود.</div>
        ) : (orders.data?.orders.length ?? 0) === 0 ? (
          <div className="card ord-state">
            <Icon name="box" />
            <p>هنوز سفارشی ثبت نکرده‌اید.</p>
            <Link to="/shop" className="btn primary">مشاهده کالاها</Link>
          </div>
        ) : (
          <div className="stack ord-list">
            {orders.data!.orders.map((order) => {
              const items: PrintInvoiceItem[] = order.items.map((i) => ({
                key: i.id.toString(),
                title: i.title,
                color: i.color,
                warehouse: i.warehouse,
                qty: i.qty,
                price: i.price,
              }));
              const confirmed = orderConfirmed(order);
              const plan = order.paymentPlan;
              return (
                <section className="card ord-card" key={order.id}>
                  <header className="ord-head">
                    <div className="ord-head-main">
                      <div className="ord-track">
                        <span className="ord-track-label">کد پیگیری</span>
                        <b className="ord-track-code ltr-inline">{order.orderCode}</b>
                      </div>
                      <span className={`badge ${STATUS_TONE[order.status] ?? ''}`}>{ORDER_STATUS_LABELS[order.status]}</span>
                      <PaymentStatusBadge order={order} />
                    </div>
                    <div className="ord-head-side">
                      <div className="ord-stat">
                        <span className="ord-stat-label">تاریخ ثبت</span>
                        <b className="ord-stat-value">{new Date(order.createdAt).toLocaleDateString('fa-IR')}</b>
                      </div>
                      <div className="ord-stat ord-stat--total">
                        <span className="ord-stat-label">مبلغ کل</span>
                        <b className="ord-stat-value"><Price amount={order.total} /></b>
                      </div>
                      {order.paymentPlan && (
                        <div className="ord-stat">
                          <span className="ord-stat-label">شرایط پرداخت</span>
                          <b className="ord-stat-value">{order.paymentPlan.label}</b>
                        </div>
                      )}
                    </div>
                  </header>

                  {order.editedAt && order.status !== 'cancelled' && (
                    <p className="ord-final-note" role="note">
                      <Icon name="check" /> فاکتور نهایی — این سفارش در {new Date(order.editedAt).toLocaleDateString('fa-IR')} توسط تماس مارکت اصلاح شد و اقلام و مبلغ زیر نسخهٔ نهایی است.
                    </p>
                  )}

                  {order.club && (order.club.discountAmount > 0 || clubOrderNotes(order.club).length > 0) && (
                    <p className="ord-final-note" role="note">
                      <LevelIcon level={order.club.tier} /> باشگاه مشتریان، سطح {order.club.label}: {[
                        ...(order.club.discountAmount > 0 ? [`${formatNumber(order.club.discountAmount)} تومان تخفیف در قیمت کالاها`] : []),
                        ...clubOrderNotes(order.club),
                      ].join('، ')}
                    </p>
                  )}

                  <div className="ord-items-head" aria-hidden="true">
                    <span>کالا</span>
                    <span>مشخصات</span>
                    <span>مبلغ</span>
                  </div>
                  <ul className="ord-items">
                    {order.items.map((item) => (
                      <li className="ord-item" key={item.id}>
                        <span className="ord-item-title wrap">{faText(item.title)}</span>
                        <span className="ord-item-specs">
                          {item.color && <span className="ord-spec">{item.color}</span>}
                          <span className="ord-spec">{WAREHOUSE_LABELS[item.warehouse]}</span>
                          <span className="ord-spec ord-spec--qty">{formatNumber(item.qty)} عدد</span>
                        </span>
                        <span className="ord-item-price"><Price amount={item.price * item.qty} /></span>
                      </li>
                    ))}
                  </ul>

                  {order.address && (
                    <div className="ord-address">
                      <Icon name="pin" />
                      <span>
                        <strong>آدرس ارسال:</strong> {order.address}
                      </span>
                    </div>
                  )}

                  <footer className="ord-foot">
                    <OrderPaymentActions order={order} />
                    <button
                      type="button"
                      className="btn ghost sm ord-print"
                      disabled={!confirmed}
                      title={confirmed ? undefined : 'فاکتور مهرشده پس از تأیید سفارش توسط تماس مارکت در دسترس است.'}
                      onClick={() => printOrder(order.id)}
                    >
                      <Icon name="printer" /> {confirmed ? 'چاپ فاکتور مهرشده' : 'فاکتور پس از تأیید'}
                    </button>
                  </footer>

                  {confirmed && <PrintInvoiceLayout
                    title={order.editedAt ? 'فاکتور نهایی فروش' : 'فاکتور فروش'}
                    active={printOrderId === order.id}
                    orderId={order.orderCode}
                    date={new Date(order.createdAt).toLocaleDateString('fa-IR')}
                    customerName={order.customerName || user?.name}
                    customerPhone={order.phone || user?.phone}
                    total={order.total}
                    subtotal={order.subtotal}
                    paymentLabel={plan?.label}
                    club={order.club}
                    paymentSavings={plan ? Math.max(0, plan.baseAmount - plan.finalAmount) : 0}
                    paymentSavingsLabel={plan?.kind === 'cash' ? 'سود شما از پرداخت نقدی' : 'سود شما از شرایط پرداخت'}
                    paymentUpfront={plan && plan.kind !== 'cash' ? plan.upfrontAmount ?? undefined : undefined}
                    paymentSchedule={plan?.schedule.map((item) => ({ label: item.dueLabel, amount: item.optional ? null : item.amount }))}
                    items={items}
                    showStamp
                  />}
                </section>
              );
            })}
          </div>
        )}
    </section>
  );
}
