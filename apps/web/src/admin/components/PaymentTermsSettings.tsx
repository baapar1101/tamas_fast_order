import type {
  AccessoryPaymentRule,
  BrandDTO,
  CategoryDTO,
  MobilePaymentRule,
  PaymentTermsConfig,
} from '@tamas/shared';
import { parsePaymentTermsConfig, storablePaymentTerms } from '@tamas/shared';
import { TamasPayTermsSettings } from './TamasPayTermsSettings';
import './payment-settings.css';

interface Props {
  value: string | undefined;
  categories: CategoryDTO[];
  brands: BrandDTO[];
  onChange: (value: string) => void;
  onSave: () => void;
  isSaving: boolean;
}

const numeric = (value: string, fallback = 0): number => {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
};

const installmentText = (rule: MobilePaymentRule): string => rule.installments
  .map((item) => item.percent == null ? 'اختیاری' : String(item.percent))
  .join('، ');

const parseInstallments = (value: string) => value
  .split(/[،,]/)
  .map((part) => part.trim())
  .filter(Boolean)
  .map((part, index) => ({
    day: index + 1,
    percent: part === '-' || part === 'اختیاری' ? null : numeric(part),
  }));

export function PaymentTermsSettings({ value, categories, brands, onChange, onSave, isSaving }: Props) {
  const config = parsePaymentTermsConfig(value);
  const update = (next: PaymentTermsConfig) => onChange(JSON.stringify(storablePaymentTerms(next)));
  const updateAccessoryRule = (id: string, patch: Partial<AccessoryPaymentRule>) => update({
    ...config,
    accessory: {
      ...config.accessory,
      rules: config.accessory.rules.map((rule) => rule.id === id ? { ...rule, ...patch } : rule),
    },
  });
  const updateMobileRule = (id: string, patch: Partial<MobilePaymentRule>) => update({
    ...config,
    mobile: {
      ...config.mobile,
      rules: config.mobile.rules.map((rule) => rule.id === id ? { ...rule, ...patch } : rule),
    },
  });

  return (
    <div className="a-page-stack a-fade">
      <section className="a-card">
        <div className="a-card-head a-card-head--split">
          <div>
            <h3 className="a-card-title">شرایط پرداخت کالا</h3>
            <p className="a-card-desc">درصد پیش‌پرداخت، تخفیف، هزینه خدمات و برنامه سررسیدها مطابق دستور پرداخت</p>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={config.enabled}
            className={`a-switch ${config.enabled ? 'a-switch--on' : ''}`}
            onClick={() => update({ ...config, enabled: !config.enabled })}
            title={config.enabled ? 'فعال' : 'غیرفعال'}
            aria-label="فعال بودن شرایط پرداخت کالا"
          />
        </div>

        <div className="a-field mb-4">
          <label className="a-label" style={{ display: 'flex', alignItems: 'center', gap: "var(--ds-space-2)" }}>
            <input
              type="checkbox"
              checked={config.creditApprovalRequired !== false}
              onChange={(event) => update({ ...config, creditApprovalRequired: event.target.checked ? undefined : false })}
            />
            <span>خرید اعتباری فقط با پروندهٔ اعتباری تأییدشده و در حد سقف اعتبار</span>
          </label>
          <p className="a-note">روشن: چک، سررسید هفتگی، اعتباری هفتگی و تسویهٔ مدت‌دار فقط برای مشتریانی است که پروندهٔ اعتباری‌شان تأیید شده و سقف دارند؛ مانده چک‌های پاس‌نشده و سفارش‌های اعتباری تسویه‌نشده به‌اضافهٔ سفارش جدید نباید از سقف بیشتر شود. پرداخت نقدی، کیف پول و درگاه برای همه باز است.</p>
        </div>

        <div className="a-field">
          <label className="a-label">دسته‌های کالای موبایل</label>
          <p className="a-note">تمام دسته‌های انتخاب‌نشده، کالای جانبی محسوب می‌شوند.</p>
          <div className="flex flex-wrap gap-2 mt-3">
            {categories.map((category) => {
              const checked = config.mobileCategoryIds.includes(category.id);
              return (
                <label key={category.id} className={`a-btn a-btn--xs ${checked ? 'a-btn--primary' : 'a-btn--secondary'}`}>
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={() => update({
                      ...config,
                      mobileCategoryIds: checked
                        ? config.mobileCategoryIds.filter((id) => id !== category.id)
                        : [...config.mobileCategoryIds, category.id],
                    })}
                    className="pt-chip-check"
                  />
                  {category.faName}
                </label>
              );
            })}
          </div>
        </div>
      </section>

      <TamasPayTermsSettings config={config} categories={categories} brands={brands} update={update} />
      <div className="flex justify-end">
        <button type="button" className="a-btn a-btn--primary" disabled={isSaving} aria-busy={isSaving || undefined} onClick={onSave}>{isSaving ? 'در حال ذخیره…' : 'ذخیره شرایط پرداخت'}</button>
      </div>

      <section className="a-card">
        <div className="a-card-head a-card-head--split">
          <div>
            <h3 className="a-card-title">کالاهای غیرموبایل: شرایط نقدی و چک</h3>
            <p className="a-card-desc">تخفیف نقدی برای همهٔ دسته‌های غیرموبایل و سود اقساط برای هر برنامهٔ چکی از این بخش کنترل می‌شود.</p>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={config.accessory.enabled}
            className={`a-switch ${config.accessory.enabled ? 'a-switch--on' : ''}`}
            onClick={() => update({ ...config, accessory: { ...config.accessory, enabled: !config.accessory.enabled } })}
            aria-label="فعال بودن شرایط کالاهای غیرموبایل"
          />
        </div>
        <div className="a-field mb-4">
          <label className="a-label">توضیح حساب کالاهای جانبی</label>
          <textarea className="a-textarea" rows={2} value={config.accessory.accountInstructions} onChange={(event) => update({
            ...config,
            accessory: { ...config.accessory, accountInstructions: event.target.value },
          })} />
        </div>
        <div className="a-field mb-4">
          <label className="a-label">تخفیف خرید نقدی کالاهای غیرموبایل (درصد)</label>
          <input className="a-input a-ltr" type="number" min="0" max="100" step="0.01" value={config.accessory.cashDiscountPercent} onChange={(event) => update({
            ...config,
            accessory: { ...config.accessory, cashDiscountPercent: numeric(event.target.value) },
          })} />
          <p className="a-note">این درصد روی پرداخت نقدی تمام دسته‌ها به‌جز دسته‌های موبایل انتخاب‌شده در بالا اعمال می‌شود.</p>
        </div>
        <div className="a-field mb-4">
          <label className="a-label">تخفیف نقدی جشنواره (درصد)</label>
          <input className="a-input a-ltr" type="number" min="0" max="100" step="0.01" value={config.accessory.festivalCashDiscountPercent ?? ''} onChange={(event) => update({
            ...config,
            accessory: { ...config.accessory, festivalCashDiscountPercent: event.target.value === '' ? undefined : numeric(event.target.value) },
          })} />
        </div>
        <div className="a-field mb-4">
          <label className="a-label">سقف خرید اعتباری هفتگی جانبی (تومان)</label>
          <input className="a-input a-ltr" type="number" min="0" value={config.accessory.weeklyCreditLimit} onChange={(event) => update({
            ...config,
            accessory: { ...config.accessory, weeklyCreditLimit: numeric(event.target.value) },
          })} />
          <p className="a-note">این سقف مجموع سفارش‌های جانبی هر مشتری از شنبه تا جمعه است؛ سررسید هر سفارش اولین پنجشنبه بعد از ثبت آن خواهد بود.</p>
        </div>
        {(['monthly', 'bimonthly', 'weekly'] as const).map((group) => (
          <div className="a-table-wrap mb-5" key={group}>
            <table className="a-table">
              <thead><tr><th colSpan={10}>{group === 'monthly' ? 'چک‌های ماه‌به‌ماه' : group === 'bimonthly' ? 'چک‌های دوماه‌به‌دوماه' : 'سررسیدهای هفتگی متوالی'}</th></tr><tr><th className="a-center">عادی</th><th className="a-center">جشنواره</th><th>عنوان</th><th className="a-num">مدت ({group === 'weekly' ? 'هفته' : 'ماه'})</th><th className="a-num">پیش‌پرداخت عادی ٪</th><th className="a-num">تخفیف عادی ٪</th><th className="a-num">پیش‌پرداخت جشنواره ٪</th><th className="a-num">تخفیف جشنواره ٪</th><th className="a-num">سود اقساط ٪</th><th aria-label="عملیات" /></tr></thead>
              <tbody>
                {config.accessory.rules.filter((rule) => rule.group === group).map((rule) => (
                  <tr key={rule.id}>
                    <td className="a-center"><input type="checkbox" aria-label={`فعال در حالت عادی: ${rule.label}`} checked={rule.enabled} onChange={(event) => updateAccessoryRule(rule.id, { enabled: event.target.checked })} /></td>
                    <td className="a-center"><input type="checkbox" aria-label={`فعال در جشنواره: ${rule.label}`} checked={rule.festivalEnabled ?? rule.enabled} onChange={(event) => updateAccessoryRule(rule.id, { festivalEnabled: event.target.checked })} /></td>
                    <td><input className="a-input" aria-label="عنوان شرایط" value={rule.label} onChange={(event) => updateAccessoryRule(rule.id, { label: event.target.value })} /></td>
                    <td><input className="a-input a-ltr" type="number" min="0" value={group === 'weekly' ? rule.termWeeks ?? 0 : rule.termMonths} onChange={(event) => updateAccessoryRule(rule.id, group === 'weekly' ? { termWeeks: numeric(event.target.value) } : { termMonths: numeric(event.target.value) })} /></td>
                    <td><input className="a-input a-ltr" type="number" min="0" max="100" step="0.01" value={rule.upfrontPercent} onChange={(event) => updateAccessoryRule(rule.id, { upfrontPercent: numeric(event.target.value) })} /></td>
                    <td>{group !== 'weekly' && rule.termMonths === 0 ? <span className="a-note">از تنظیم تخفیف نقدی</span> : <input className="a-input a-ltr" type="number" min="0" max="100" step="0.01" value={rule.discountPercent} onChange={(event) => updateAccessoryRule(rule.id, { discountPercent: numeric(event.target.value) })} />}</td>
                    <td><input className="a-input a-ltr" type="number" min="0" max="100" step="0.01" placeholder="مانند عادی" value={rule.festivalUpfrontPercent ?? ''} onChange={(event) => updateAccessoryRule(rule.id, { festivalUpfrontPercent: event.target.value === '' ? undefined : numeric(event.target.value) })} /></td>
                    <td>{group !== 'weekly' && rule.termMonths === 0 ? <span className="a-note">از تخفیف نقدی جشنواره</span> : <input className="a-input a-ltr" type="number" min="0" max="100" step="0.01" placeholder="مانند عادی" value={rule.festivalDiscountPercent ?? ''} onChange={(event) => updateAccessoryRule(rule.id, { festivalDiscountPercent: event.target.value === '' ? undefined : numeric(event.target.value) })} />}</td>
                    <td>{group !== 'weekly' && rule.termMonths === 0 ? <span className="a-note">—</span> : <input className="a-input a-ltr" type="number" min="0" max="100" step="0.01" value={rule.installmentProfitPercent} onChange={(event) => updateAccessoryRule(rule.id, { installmentProfitPercent: numeric(event.target.value) })} />}</td>
                    <td><button type="button" className="a-btn a-btn--danger a-btn--xs" aria-label={`حذف ردیف «${rule.label}»`} onClick={() => update({ ...config, accessory: { ...config.accessory, rules: config.accessory.rules.filter((item) => item.id !== rule.id) } })}>حذف</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
            <button type="button" className="a-btn a-btn--secondary a-btn--xs mt-3" onClick={() => update({
              ...config,
              accessory: {
                ...config.accessory,
                rules: [...config.accessory.rules, {
                  id: `accessory-${group}-${Date.now()}`, label: 'شرایط جدید', enabled: true, group,
                  termMonths: group === 'weekly' ? 0 : 1, ...(group === 'weekly' ? { termWeeks: 4 } : {}), upfrontPercent: 0, discountPercent: 0, installmentProfitPercent: 0,
                }],
              },
            })}>+ افزودن ردیف</button>
          </div>
        ))}
      </section>

      <section className="a-card">
        <div className="a-card-head a-card-head--split">
          <div>
            <h3 className="a-card-title">موبایل: تسویهٔ روزانه</h3>
            <p className="a-card-desc">الگوی دریافت را به‌ترتیب روزها با ویرگول وارد کنید؛ برای روز اختیاری بنویسید «اختیاری».</p>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={config.mobile.enabled}
            className={`a-switch ${config.mobile.enabled ? 'a-switch--on' : ''}`}
            onClick={() => update({ ...config, mobile: { ...config.mobile, enabled: !config.mobile.enabled } })}
            aria-label="فعال بودن تسویهٔ روزانهٔ موبایل"
          />
        </div>
        <div className="a-form-grid a-cols--2 mb-4">
          <div className="a-field"><label className="a-label">توضیح حساب پرداخت نقدی</label><textarea className="a-textarea" rows={2} value={config.mobile.cashAccountInstructions} onChange={(event) => update({ ...config, mobile: { ...config.mobile, cashAccountInstructions: event.target.value } })} /></div>
          <div className="a-field"><label className="a-label">توضیح حساب سررسیدهای روزانه</label><textarea className="a-textarea" rows={2} value={config.mobile.dailyAccountInstructions} onChange={(event) => update({ ...config, mobile: { ...config.mobile, dailyAccountInstructions: event.target.value } })} /></div>
        </div>
        <div className="a-table-wrap">
          <table className="a-table">
            <thead><tr><th className="a-center">فعال</th><th>عنوان</th><th className="a-num">روز تسویه</th><th>دریافتی</th><th className="a-num">کارمزد روزانه ٪</th><th className="a-num">کارمزد کل ٪</th><th>روزهای دریافت</th><th aria-label="عملیات" /></tr></thead>
            <tbody>
              {config.mobile.rules.map((rule) => (
                <tr key={rule.id}>
                  <td className="a-center"><input type="checkbox" aria-label={`فعال: ${rule.label}`} checked={rule.enabled} onChange={(event) => updateMobileRule(rule.id, { enabled: event.target.checked })} /></td>
                  <td><input className="a-input" aria-label="عنوان برنامه" value={rule.label} onChange={(event) => updateMobileRule(rule.id, { label: event.target.value })} /></td>
                  <td><input className="a-input a-ltr" type="number" min="0" value={rule.days} onChange={(event) => updateMobileRule(rule.id, { days: numeric(event.target.value) })} /></td>
                  <td><input className="a-input" value={rule.receivedLabel} onChange={(event) => updateMobileRule(rule.id, { receivedLabel: event.target.value })} /></td>
                  <td><input className="a-input a-ltr" type="number" min="0" step="0.01" value={rule.dailyServicePercent} onChange={(event) => updateMobileRule(rule.id, { dailyServicePercent: numeric(event.target.value) })} /></td>
                  <td><input className="a-input a-ltr" type="number" min="0" step="0.01" value={rule.totalServicePercent} onChange={(event) => updateMobileRule(rule.id, { totalServicePercent: numeric(event.target.value) })} /></td>
                  <td><input className="a-input pt-installments" aria-label={`روزهای دریافت: ${rule.label}`} value={installmentText(rule)} onChange={(event) => updateMobileRule(rule.id, { installments: parseInstallments(event.target.value) })} /></td>
                  <td><button type="button" className="a-btn a-btn--danger a-btn--xs" aria-label={`حذف برنامهٔ «${rule.label}»`} onClick={() => update({ ...config, mobile: { ...config.mobile, rules: config.mobile.rules.filter((item) => item.id !== rule.id) } })}>حذف</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="mt-4 flex flex-wrap gap-2">
          <button type="button" className="a-btn a-btn--secondary a-btn--xs" onClick={() => update({
            ...config,
            mobile: {
              ...config.mobile,
              rules: [...config.mobile.rules, {
                id: `mobile-${Date.now()}`, label: 'تسویه جدید', enabled: true, days: 1,
                receivedLabel: 'اختیاری', dailyServicePercent: 0, totalServicePercent: 0,
                installments: [{ day: 1, percent: 100 }],
              }],
            },
          })}>+ افزودن برنامه</button>
          <button type="button" className="a-btn a-btn--primary" disabled={isSaving} aria-busy={isSaving || undefined} onClick={onSave}>{isSaving ? 'در حال ذخیره…' : 'ذخیره شرایط پرداخت'}</button>
        </div>
      </section>
    </div>
  );
}
