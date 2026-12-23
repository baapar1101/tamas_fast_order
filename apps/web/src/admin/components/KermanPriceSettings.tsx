import { DEFAULT_KERMAN_PRICE_RULE, formatMoney, kermanPriceFor, parseKermanPriceRule, type KermanPriceRule } from '@tamas/shared';
import './kerman-price-settings.css';

const EXAMPLES = [450_000, 2_100_000, 18_750_000, 58_400_000];

/**
 * Settings → «قیمت انبار کرمان»: how the Kerman price of a product in stock in
 * both warehouses follows its Tehran price. The shop, checkout, the bot and
 * order edits all use this rule.
 */
export function KermanPriceSettings({ value, onChange, onSave, isSaving }: {
  value: string | undefined;
  onChange: (value: string) => void;
  onSave: () => void;
  isSaving: boolean;
}) {
  const rule = parseKermanPriceRule(value ?? null);
  const set = (patch: Partial<KermanPriceRule>) => onChange(JSON.stringify({ ...rule, ...patch }));

  return (
    <div className="a-page-stack a-fade">
      <section className="a-card kps">
        <div className="a-card-head">
          <div>
            <h3 className="a-card-title">قیمت انبار کرمان</h3>
            <p className="a-card-desc">
              وقتی کالایی هم در انبار تهران و هم در انبار کرمان موجود است، قیمت کرمان با این فرمول از قیمت تهران ساخته می‌شود.
              کالایی که فقط در یک انبار موجود است همان قیمت خودش را دارد.
            </p>
          </div>
        </div>

        <div className="kps-grid">
          <label className="a-field"><span className="a-label">فرمول</span>
            <select
              className="a-select"
              value={rule.mode}
              onChange={(e) => {
                const mode = e.target.value as KermanPriceRule['mode'];
                // A percentage and an amount are different scales: start each mode from a sensible value.
                set({ mode, value: mode === 'fixed' ? 50_000 : mode === 'percent' ? 1 : rule.value });
              }}
            >
              <option value="percent">درصد بیشتر از قیمت تهران</option>
              <option value="fixed">مبلغ ثابت بیشتر از قیمت تهران</option>
              <option value="same">همان قیمت تهران</option>
            </select>
          </label>
          {rule.mode !== 'same' && (
            <label className="a-field"><span className="a-label">{rule.mode === 'percent' ? 'درصد افزایش' : 'مبلغ افزایش (تومان)'}</span>
              <input className="a-input a-ltr" type="number" min={0} step={rule.mode === 'percent' ? 0.1 : 1000} value={rule.value}
                onChange={(e) => set({ value: Math.max(0, Number(e.target.value) || 0) })} />
            </label>
          )}
          {rule.mode !== 'same' && (
            <label className="a-field"><span className="a-label">گرد کردن</span>
              <select className="a-select" value={rule.rounding} onChange={(e) => set({ rounding: e.target.value as KermanPriceRule['rounding'] })}>
                <option value="smart">هوشمند (پایان ۹۹٬۰۰۰ یا ۹۹۹، مثل الان)</option>
                <option value="step">رو به بالا تا مضرب مشخص</option>
                <option value="none">بدون گرد کردن</option>
              </select>
            </label>
          )}
          {rule.mode !== 'same' && rule.rounding === 'step' && (
            <label className="a-field"><span className="a-label">مضرب گرد کردن (تومان)</span>
              <input className="a-input a-ltr" type="number" min={1} step={1000} value={rule.step}
                onChange={(e) => set({ step: Math.max(1, Math.round(Number(e.target.value) || 1)) })} />
            </label>
          )}
        </div>

        <div className="kps-examples" aria-label="نمونهٔ محاسبه">
          <span className="a-label">نمونه</span>
          <table className="a-table kps-table">
            <thead><tr><th>قیمت تهران</th><th>قیمت کرمان</th><th>اختلاف</th></tr></thead>
            <tbody>
              {EXAMPLES.map((price) => {
                const kerman = kermanPriceFor(price, rule);
                return (
                  <tr key={price}>
                    <td>{formatMoney(price)}</td>
                    <td><strong>{formatMoney(kerman)}</strong></td>
                    <td>{formatMoney(kerman - price)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        <div className="kps-actions">
          <button type="button" className="a-btn a-btn--primary" disabled={isSaving} aria-busy={isSaving || undefined} onClick={onSave}>
            {isSaving ? 'در حال ذخیره…' : 'ذخیرهٔ فرمول'}
          </button>
          <button type="button" className="a-btn a-btn--secondary" disabled={isSaving} onClick={() => onChange(JSON.stringify(DEFAULT_KERMAN_PRICE_RULE))}>
            بازگشت به حالت پیش‌فرض (۱٪ + گرد کردن هوشمند)
          </button>
        </div>
        <p className="a-note">
          قیمت فاکتورهایی که قبلاً ثبت شده‌اند عوض نمی‌شود؛ فرمول جدید روی قیمت‌های سایت، سبدها و سفارش‌های تازه اعمال می‌شود.
        </p>
      </section>
    </div>
  );
}
