import { useMemo, useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import type { OrderDTO, Warehouse } from '@tamas/shared';
import { WAREHOUSE_LABELS, formatMoney, formatNumber } from '@tamas/shared';
import { api } from '../../lib/api';
import { useToast } from '../../components/Toast';
import { useDebounced } from '../../storefront/hooks';
import './order-full-editor.css';

interface ProductOption {
  productId: string;
  sku: string | null;
  title: string;
  color: string | null;
  price: number;
  kermanStock: number;
  tehranStock: number;
  stock: number;
}

interface LineDraft {
  key: string;
  productId: string;
  title: string;
  color: string | null;
  warehouse: Warehouse;
  qty: number;
  price: number;
}

interface PlanOption { id: string; label: string; kind: string; finalAmount: number; description: string }

type PaymentChoice = { mode: 'keep' } | { mode: 'plan'; planId: string } | { mode: 'method'; method: string };

const SIMPLE_METHODS: Array<{ id: string; label: string }> = [
  { id: 'online', label: 'کارت‌به‌کارت / واریز' },
  { id: 'aqayepardakht', label: 'درگاه پرداخت آنلاین' },
];

const WAREHOUSES: Warehouse[] = ['kerman', 'tehran', 'site'];

let draftSeq = 0;
const nextKey = () => `line-${draftSeq++}`;

/**
 * The staff full order editor (order managers) (Admin → Orders → «ویرایش کامل»):
 * customer details, lines with prices, discount and payment method. The
 * server moves stock, recalculates totals and the payment plan, and settles
 * a wallet payment's difference.
 */
export function OrderFullEditor({ order, onSaved, onCancel }: { order: OrderDTO; onSaved: (order: OrderDTO) => void; onCancel: () => void }) {
  const toast = useToast();
  const [customerName, setCustomerName] = useState(order.customerName);
  const [phone, setPhone] = useState(order.phone);
  const [storeName, setStoreName] = useState(order.storeName ?? '');
  const [address, setAddress] = useState(order.address);
  const [note, setNote] = useState(order.note ?? '');
  const [discount, setDiscount] = useState(order.discountAmount);
  const [lines, setLines] = useState<LineDraft[]>(() => order.items.map((item) => ({
    key: nextKey(), productId: item.productId, title: item.title, color: item.color, warehouse: item.warehouse, qty: item.qty, price: item.price,
  })));
  const [payment, setPayment] = useState<PaymentChoice>({ mode: 'keep' });
  const [search, setSearch] = useState('');
  const debounced = useDebounced(search);
  const walletOrder = order.paymentMethod === 'wallet';

  const options = useQuery({
    queryKey: ['admin', 'orders', 'product-options', 'full-editor', debounced],
    queryFn: () => api.get<{ items: ProductOption[] }>('/admin/orders/product-options', { q: debounced, limit: 12 }),
    enabled: debounced.trim().length > 0,
  });

  const payloadItems = lines.map(({ productId, warehouse, qty, price }) => ({ productId, warehouse, qty, price }));
  const plans = useMutation({
    mutationFn: () => api.post<{ plans: PlanOption[]; message: string | null }>(`/admin/orders/${order.id}/payment-options`, { items: payloadItems }),
    onError: (err: Error) => toast.error(err.message),
  });

  const save = useMutation({
    mutationFn: () => api.put<{ order: OrderDTO; warnings: string[] }>(`/admin/orders/${order.id}/full`, {
      customerName, phone, storeName: storeName || null, address, note: note || null, discountAmount: discount, items: payloadItems, payment,
    }),
    onSuccess: (res) => {
      toast.ok('فاکتور ویرایش شد؛ موجودی، مبلغ و شرایط پرداخت به‌روز شد.');
      for (const warning of res.warnings) toast.error(warning);
      onSaved(res.order);
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const subtotal = lines.reduce((sum, line) => sum + line.price * line.qty, 0);
  const afterDiscount = Math.max(0, subtotal - discount);
  const selectedPlan = payment.mode === 'plan' ? plans.data?.plans.find((plan) => plan.id === payment.planId) : undefined;
  const estimate = useMemo(() => {
    if (payment.mode === 'plan') return selectedPlan ? { amount: Math.round(selectedPlan.finalAmount * afterDiscount / Math.max(1, subtotal)), exact: false } : null;
    if (payment.mode === 'method' || !order.paymentPlan) return { amount: afterDiscount, exact: true };
    return { amount: afterDiscount, exact: false };
  }, [payment.mode, selectedPlan, afterDiscount, subtotal, discount, order.paymentPlan]);

  const update = (key: string, patch: Partial<LineDraft>) => setLines((current) => current.map((line) => (line.key === key ? { ...line, ...patch } : line)));
  const addProduct = (product: ProductOption) => {
    const warehouse: Warehouse = product.kermanStock > 0 ? 'kerman' : product.tehranStock > 0 ? 'tehran' : 'site';
    setLines((current) => [...current, { key: nextKey(), productId: product.productId, title: product.title, color: product.color, warehouse, qty: 1, price: product.price }]);
    setSearch('');
    if (payment.mode === 'plan') plans.reset();
  };
  const valid = lines.length > 0 && lines.every((line) => line.qty >= 1 && line.price >= 0) && customerName.trim() && phone.trim()
    && (payment.mode !== 'plan' || Boolean(selectedPlan));

  return (
    <div className="ofe">
      <p className="a-note ofe-intro">
        تغییرها با «ذخیرهٔ ویرایش» یک‌جا اعمال می‌شوند: موجودی انبار جابه‌جا می‌شود، مبلغ و شرایط پرداخت دوباره حساب می‌شود و مشتری خبردار می‌شود.
        {order.paymentStatus === 'paid' && !walletOrder && ' این سفارش پرداخت‌شده است؛ اگر مبلغ عوض شود، مابه‌التفاوت را خودتان تسویه کنید.'}
        {walletOrder && order.paymentStatus === 'paid' && ' این سفارش از کیف پول پرداخت شده؛ مابه‌التفاوت خودکار از کیف پول کم یا به آن برگردانده می‌شود.'}
      </p>

      <section className="a-card ofe-section" aria-labelledby="ofe-customer">
        <h3 id="ofe-customer" className="a-card-title">اطلاعات خریدار</h3>
        <div className="ofe-grid">
          <label className="a-field"><span className="a-label">نام خریدار</span><input className="a-input" value={customerName} onChange={(e) => setCustomerName(e.target.value)} /></label>
          <label className="a-field"><span className="a-label">شمارهٔ همراه</span><input className="a-input a-ltr" inputMode="tel" value={phone} onChange={(e) => setPhone(e.target.value)} /></label>
          <label className="a-field"><span className="a-label">نام فروشگاه</span><input className="a-input" value={storeName} onChange={(e) => setStoreName(e.target.value)} /></label>
          <label className="a-field ofe-wide"><span className="a-label">آدرس تحویل</span><textarea className="a-textarea" rows={2} value={address} onChange={(e) => setAddress(e.target.value)} /></label>
        </div>
      </section>

      <section className="a-card ofe-section" aria-labelledby="ofe-items">
        <h3 id="ofe-items" className="a-card-title">اقلام و قیمت‌ها</h3>
        <div className="ofe-lines">
          {lines.map((line) => (
            <div key={line.key} className="ofe-line">
              <div className="ofe-line__title">
                <strong>{line.title}</strong>
                <span className="a-note a-ltr">{line.productId}{line.color ? ` · ${line.color}` : ''}</span>
              </div>
              <label className="ofe-line__field"><span className="a-label">انبار</span>
                <select className="a-select" value={line.warehouse} onChange={(e) => update(line.key, { warehouse: e.target.value as Warehouse })}>
                  {WAREHOUSES.map((warehouse) => <option key={warehouse} value={warehouse}>{WAREHOUSE_LABELS[warehouse]}</option>)}
                </select>
              </label>
              <label className="ofe-line__field"><span className="a-label">تعداد</span>
                <input className="a-input a-ltr" type="number" min={1} value={line.qty} onChange={(e) => update(line.key, { qty: Math.max(1, Math.round(Number(e.target.value) || 1)) })} />
              </label>
              <label className="ofe-line__field"><span className="a-label">قیمت واحد (تومان)</span>
                <input className="a-input a-ltr" type="number" min={0} value={line.price} onChange={(e) => update(line.key, { price: Math.max(0, Math.round(Number(e.target.value) || 0)) })} />
              </label>
              <span className="ofe-line__sum">{formatMoney(line.price * line.qty)}</span>
              <button type="button" className="a-btn a-btn--ghost a-btn--sm" aria-label={`حذف ${line.title}`} disabled={lines.length === 1} onClick={() => setLines((current) => current.filter((item) => item.key !== line.key))}>حذف</button>
            </div>
          ))}
        </div>
        <label className="a-field ofe-search"><span className="a-label">افزودن کالا</span>
          <input className="a-input" placeholder="نام، کد یا SKU کالا…" value={search} onChange={(e) => setSearch(e.target.value)} />
        </label>
        {debounced.trim() && (
          <ul className="ofe-options" aria-label="نتیجهٔ جست‌وجوی کالا">
            {options.isLoading && <li className="a-note">در حال جست‌وجو…</li>}
            {options.data?.items.length === 0 && <li className="a-note">کالایی پیدا نشد.</li>}
            {options.data?.items.map((product) => (
              <li key={product.productId}>
                <button type="button" className="ofe-option" onClick={() => addProduct(product)}>
                  <span>{product.title}{product.color ? ` · ${product.color}` : ''}</span>
                  <span className="a-note">کرمان {formatNumber(product.kermanStock)} · تهران {formatNumber(product.tehranStock)} · {formatMoney(product.price)}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="a-card ofe-section" aria-labelledby="ofe-payment">
        <h3 id="ofe-payment" className="a-card-title">تخفیف و نحوهٔ پرداخت</h3>
        <label className="a-field ofe-discount"><span className="a-label">تخفیف (تومان)</span>
          <input className="a-input a-ltr" type="number" min={0} value={discount} onChange={(e) => setDiscount(Math.max(0, Math.round(Number(e.target.value) || 0)))} />
        </label>
        <div className="ofe-pay" role="radiogroup" aria-label="نحوهٔ پرداخت">
          <label className="ofe-pay__option">
            <input type="radio" name="ofe-pay" checked={payment.mode === 'keep'} onChange={() => setPayment({ mode: 'keep' })} />
            بدون تغییر: <strong>{order.paymentPlan?.label ?? order.paymentMethod ?? '—'}</strong>
          </label>
          {!walletOrder && (
            <>
              <label className="ofe-pay__option">
                <input type="radio" name="ofe-pay" checked={payment.mode === 'method'} onChange={() => setPayment({ mode: 'method', method: SIMPLE_METHODS[0]!.id })} />
                پرداخت ساده
                {payment.mode === 'method' && (
                  <select className="a-select ofe-pay__select" value={payment.method} onChange={(e) => setPayment({ mode: 'method', method: e.target.value })}>
                    {SIMPLE_METHODS.map((method) => <option key={method.id} value={method.id}>{method.label}</option>)}
                  </select>
                )}
              </label>
              <div className="ofe-pay__option">
                <label className="ofe-pay__radio">
                  <input type="radio" name="ofe-pay" checked={payment.mode === 'plan'} onChange={() => { setPayment({ mode: 'plan', planId: '' }); plans.mutate(); }} />
                  شرایط پرداخت (نقد، چک، مدت‌دار)
                </label>
                {payment.mode === 'plan' && (
                  <div className="ofe-plans">
                    <button type="button" className="a-btn a-btn--secondary a-btn--sm" disabled={plans.isPending} onClick={() => plans.mutate()}>
                      {plans.isPending ? 'در حال محاسبه…' : 'محاسبهٔ دوباره برای اقلام فعلی'}
                    </button>
                    {plans.data?.message && <p className="a-note">{plans.data.message}</p>}
                    {plans.data?.plans.map((plan) => (
                      <label key={plan.id} className="ofe-plan">
                        <input type="radio" name="ofe-plan" checked={payment.planId === plan.id} onChange={() => setPayment({ mode: 'plan', planId: plan.id })} />
                        <span><strong>{plan.label}</strong> <span className="a-note">{plan.description}</span></span>
                        <span className="ofe-plan__amount">{formatMoney(plan.finalAmount)}</span>
                      </label>
                    ))}
                    {plans.data && plans.data.plans.length === 0 && <p className="a-note">برای این اقلام شرایط پرداختی فعال نیست.</p>}
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      </section>

      <section className="a-card ofe-section" aria-labelledby="ofe-note">
        <label className="a-field"><span id="ofe-note" className="a-label">یادداشت سفارش</span>
          <textarea className="a-textarea" rows={2} value={note} onChange={(e) => setNote(e.target.value)} />
        </label>
      </section>

      <div className="ofe-summary">
        <div><span className="a-note">مبلغ فعلی فاکتور</span><strong>{formatMoney(order.total)}</strong></div>
        <div><span className="a-note">جمع اقلام پس از تخفیف</span><strong>{formatMoney(afterDiscount)}</strong></div>
        <div>
          <span className="a-note">مبلغ جدید {estimate && !estimate.exact ? '(با کارمزد یا تخفیف روش پرداخت، هنگام ذخیره دقیق حساب می‌شود)' : ''}</span>
          <strong>{estimate ? formatMoney(estimate.amount) : '—'}</strong>
        </div>
      </div>

      <div className="ofe-actions">
        <button type="button" className="a-btn a-btn--primary" disabled={!valid || save.isPending} aria-busy={save.isPending || undefined} onClick={() => save.mutate()}>
          {save.isPending ? 'در حال ذخیره…' : 'ذخیرهٔ ویرایش'}
        </button>
        <button type="button" className="a-btn a-btn--secondary" disabled={save.isPending} onClick={onCancel}>انصراف</button>
      </div>
    </div>
  );
}
