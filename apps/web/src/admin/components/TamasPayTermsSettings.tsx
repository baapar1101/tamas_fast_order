import { useMemo, useRef, useState } from 'react';
import {
  DEFAULT_TAMAS_PAY_TERMS,
  formatNumber,
  parseTamasPaySheet,
  type BrandDTO,
  type CategoryDTO,
  type PaymentTermsConfig,
  type TamasPayProfile,
  type TamasPayRule,
  type TamasPayTerms,
} from '@tamas/shared';

const loadXlsx = () => import('@e965/xlsx');

interface Props {
  config: PaymentTermsConfig;
  categories: CategoryDTO[];
  brands: BrandDTO[];
  update: (next: PaymentTermsConfig) => void;
}

const WAREHOUSE_LABELS: Record<TamasPayRule['warehouse'], string> = { any: 'هر دو انبار', kerman: 'کرمان', tehran: 'تهران' };
const MOBILE_FILTER = 'mobile';

const numeric = (value: string, fallback = 0): number => {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
};

/**
 * Tamas Pay credit terms by category, brand and warehouse. Admins import the
 * «TamasPay - Plan» sheet (downloaded as Excel) and adjust rules or term fees here.
 */
export function TamasPayTermsSettings({ config, categories, brands, update }: Props) {
  const terms: TamasPayTerms = config.tamasPay ?? DEFAULT_TAMAS_PAY_TERMS;
  const setTerms = (next: TamasPayTerms) => update({ ...config, tamasPay: next });
  const fileRef = useRef<HTMLInputElement>(null);
  const [importing, setImporting] = useState(false);
  const [report, setReport] = useState<{ count: number; warnings: string[] } | null>(null);
  const [filter, setFilter] = useState('');

  const categoryName = useMemo(() => new Map(categories.map((category) => [category.id, category.faName || category.name])), [categories]);
  const brandName = useMemo(() => new Map(brands.map((brand) => [brand.id, brand.faName ? `${brand.name} (${brand.faName})` : brand.name])), [brands]);
  const mobileIds = new Set(config.mobileCategoryIds);

  const indexedRules = terms.rules.map((rule, index) => ({ rule, index }));
  const visible = indexedRules.filter(({ rule }) => !filter
    || (filter === MOBILE_FILTER ? rule.audience === 'mobile' : String(rule.categoryId) === filter));

  const setRule = (index: number, patch: Partial<TamasPayRule>) => setTerms({
    ...terms, rules: terms.rules.map((rule, at) => at === index ? { ...rule, ...patch } : rule),
  });
  const setProfile = (id: string, next: TamasPayProfile) => setTerms({
    ...terms, profiles: terms.profiles.map((profile) => profile.id === id ? next : profile),
  });

  async function importSheet(file: File) {
    setImporting(true);
    setReport(null);
    try {
      const XLSX = await loadXlsx();
      // CSV exports are UTF-8 text; reading them as bytes would garble the Persian.
      const csv = /\.csv$/i.test(file.name);
      const book = csv
        ? XLSX.read(await file.text(), { type: 'string' })
        : XLSX.read(await file.arrayBuffer(), { type: 'array' });
      const rules: TamasPayRule[] = [];
      const warnings: string[] = [];
      const audiences = new Set<TamasPayRule['audience']>();
      for (const sheetName of book.SheetNames) {
        // A CSV holds one tab; its file name says which.
        const name = csv ? file.name.replace(/\.csv$/i, '') : sheetName;
        const rows = XLSX.utils.sheet_to_json<string[]>(book.Sheets[sheetName]!, { header: 1, raw: false, defval: '' });
        const audience = /موبایل/.test(name) && !/غیر/.test(name) ? 'mobile' as const : 'accessory' as const;
        const result = parseTamasPaySheet(rows, {
          audience,
          categories: categories.filter((category) => !mobileIds.has(category.id)),
          brands,
        });
        if (result.rules.length) audiences.add(audience);
        rules.push(...result.rules);
        warnings.push(...result.warnings.map((warning) => `${name}: ${warning}`));
      }
      if (rules.length === 0) {
        setReport({ count: 0, warnings: warnings.length ? warnings : ['هیچ ردیفی شناخته نشد؛ فایل اکسل شیت «TamasPay - Plan» را انتخاب کنید.'] });
        return;
      }
      // A tab replaces the rules of its own audience; a phone-only file keeps the accessory rules.
      setTerms({ ...terms, rules: [...terms.rules.filter((rule) => !audiences.has(rule.audience)), ...rules] });
      setReport({ count: rules.length, warnings });
    } catch {
      setReport({ count: 0, warnings: ['فایل خوانده نشد. خروجی Excel (xlsx) شیت تماس پی را انتخاب کنید.'] });
    } finally {
      setImporting(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  }

  return (
    <section className="a-card">
      <div className="a-card-head a-card-head--split">
        <div>
          <h3 className="a-card-title">تماس پی: خرید اعتباری بر اساس دسته، برند و انبار</h3>
          <p className="a-card-desc">
            با روشن بودن این بخش، قیمت‌ها نقدی‌اند و هیچ روشی تخفیف ندارد؛ خرید اعتباری فقط طبق این جدول با هزینهٔ خدمات تماس پی انجام می‌شود و جدول‌های بالا به‌کار نمی‌روند.
          </p>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={terms.enabled}
          className={`a-switch ${terms.enabled ? 'a-switch--on' : ''}`}
          onClick={() => setTerms({ ...terms, enabled: !terms.enabled })}
          aria-label="فعال بودن شرایط اعتباری تماس پی"
        />
      </div>

      <div className="a-form-grid a-cols--3 mb-4">
        <div className="a-field">
          <span className="a-label">ورود از شیت «TamasPay - Plan»</span>
          <input ref={fileRef} type="file" accept=".xlsx,.xls,.csv" className="hidden" aria-label="انتخاب فایل اکسل شیت تماس پی" onChange={(event) => {
            const file = event.target.files?.[0];
            if (file) void importSheet(file);
          }} />
          <button type="button" className="a-btn a-btn--secondary" disabled={importing} aria-busy={importing || undefined} onClick={() => fileRef.current?.click()}>
            {importing ? 'در حال خواندن…' : 'بارگذاری فایل اکسل شیت'}
          </button>
          <p className="a-note">در گوگل شیت: File ← Download ← Microsoft Excel. برگه‌های «گوشی موبایل» و «غیر موبایلی» خوانده می‌شوند و هر برگه جای قواعد همان بخش را می‌گیرد.</p>
        </div>
        <div className="a-field">
          <label className="a-label" htmlFor="tp-default-accessory">کالای جانبیِ بدون قاعده</label>
          <select id="tp-default-accessory" className="a-select" value={terms.defaultAccessoryProfileId} onChange={(event) => setTerms({ ...terms, defaultAccessoryProfileId: event.target.value })}>
            {terms.profiles.map((profile) => <option key={profile.id} value={profile.id}>{profile.label}</option>)}
          </select>
        </div>
        <div className="a-field">
          <label className="a-label" htmlFor="tp-default-mobile">گوشیِ بدون قاعده</label>
          <select id="tp-default-mobile" className="a-select" value={terms.defaultMobileProfileId} onChange={(event) => setTerms({ ...terms, defaultMobileProfileId: event.target.value })}>
            {terms.profiles.map((profile) => <option key={profile.id} value={profile.id}>{profile.label}</option>)}
          </select>
        </div>
      </div>

      {report && (
        <div className={`a-alert ${report.count ? 'a-alert--info' : 'a-alert--danger'} mb-4`} role="status">
          {report.count > 0 && <p>{formatNumber(report.count)} قاعده خوانده شد. برای اعمال روی سایت «ذخیره شرایط پرداخت» را بزنید.</p>}
          {report.warnings.length > 0 && (
            <details open={report.count === 0}>
              <summary>{formatNumber(report.warnings.length)} ردیف وارد نشد</summary>
              <ul>{report.warnings.map((warning) => <li key={warning}>{warning}</li>)}</ul>
            </details>
          )}
        </div>
      )}

      <h4 className="a-card-title mb-3">طرح‌ها</h4>
      {terms.profiles.map((profile) => (
        <div key={profile.id} className="a-table-wrap mb-4">
          <table className="a-table">
            <thead>
              <tr>
                <th colSpan={4}>
                  <input className="a-input" aria-label={`عنوان طرح ${profile.id}`} value={profile.label} onChange={(event) => setProfile(profile.id, { ...profile, label: event.target.value })} />
                </th>
              </tr>
              {profile.kind === 'installments' && <tr><th className="a-num">ماه (چک)</th><th className="a-num">هفته (سررسید هفتگی)</th><th className="a-num">پیش‌پرداخت ٪</th><th className="a-num">هزینهٔ خدمات ٪</th></tr>}
              {profile.kind === 'daily' && <tr><th className="a-num">حداکثر روز</th><th className="a-num">هزینهٔ روزانه ٪</th><th className="a-num">روزهای بدون کارمزد</th><th>گزینه‌های روز</th></tr>}
            </thead>
            <tbody>
              {profile.kind === 'cash' && <tr><td colSpan={4} className="a-note">فقط پرداخت نقدی؛ بدون خرید اعتباری.</td></tr>}
              {profile.kind === 'installments' && profile.terms.map((term, index) => {
                const setTerm = (patch: Partial<typeof term>) => setProfile(profile.id, {
                  ...profile, terms: profile.terms.map((item, at) => at === index ? { ...item, ...patch } : item),
                });
                return (
                  <tr key={index}>
                    <td><input className="a-input a-ltr" type="number" min="1" aria-label="ماه" value={term.months} onChange={(event) => setTerm({ months: numeric(event.target.value, 1) })} /></td>
                    <td><input className="a-input a-ltr" type="number" min="1" aria-label="هفته" value={term.weeks} onChange={(event) => setTerm({ weeks: numeric(event.target.value, 4) })} /></td>
                    <td><input className="a-input a-ltr" type="number" min="0" max="100" step="0.01" aria-label="پیش‌پرداخت" value={term.upfrontPercent} onChange={(event) => setTerm({ upfrontPercent: numeric(event.target.value) })} /></td>
                    <td><input className="a-input a-ltr" type="number" min="0" max="100" step="0.01" aria-label="هزینهٔ خدمات" value={term.feePercent} onChange={(event) => setTerm({ feePercent: numeric(event.target.value) })} /></td>
                  </tr>
                );
              })}
              {profile.kind === 'daily' && (
                <tr>
                  <td><input className="a-input a-ltr" type="number" min="1" aria-label="حداکثر روز" value={profile.maxDays} onChange={(event) => setProfile(profile.id, { ...profile, maxDays: numeric(event.target.value, 1) })} /></td>
                  <td><input className="a-input a-ltr" type="number" min="0" step="0.01" aria-label="هزینهٔ روزانه" value={profile.dailyPercent} onChange={(event) => setProfile(profile.id, { ...profile, dailyPercent: numeric(event.target.value) })} /></td>
                  <td><input className="a-input a-ltr" type="number" min="0" aria-label="روزهای بدون کارمزد" value={profile.freeDays} onChange={(event) => setProfile(profile.id, { ...profile, freeDays: numeric(event.target.value) })} /></td>
                  <td><input className="a-input a-ltr" aria-label="گزینه‌های روز" value={profile.dayOptions.join(', ')} onChange={(event) => setProfile(profile.id, {
                    ...profile, dayOptions: event.target.value.split(/[،,\s]+/).map((part) => numeric(part, 0)).filter((day) => day > 0),
                  })} /></td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      ))}

      <div className="a-card-head a-card-head--split mt-5">
        <h4 className="a-card-title">قواعد ({formatNumber(terms.rules.length)})</h4>
        <select className="a-select" aria-label="فیلتر قواعد بر اساس دسته" value={filter} onChange={(event) => setFilter(event.target.value)}>
          <option value="">همهٔ دسته‌ها</option>
          <option value={MOBILE_FILTER}>گوشی موبایل</option>
          {categories.filter((category) => !mobileIds.has(category.id)).map((category) => (
            <option key={category.id} value={category.id}>{category.faName || category.name}</option>
          ))}
        </select>
      </div>
      <div className="a-table-wrap">
        <table className="a-table">
          <thead><tr><th>دسته</th><th>برند</th><th>انبار</th><th>طرح</th><th aria-label="عملیات" /></tr></thead>
          <tbody>
            {visible.map(({ rule, index }) => (
              <tr key={index}>
                <td>{rule.audience === 'mobile' ? 'گوشی موبایل' : rule.categoryId == null ? 'همهٔ دسته‌ها' : categoryName.get(rule.categoryId) ?? `دستهٔ ${rule.categoryId}`}</td>
                <td>{rule.brandId == null ? 'بقیهٔ برندها' : brandName.get(rule.brandId) ?? `برند ${rule.brandId}`}</td>
                <td>
                  <select className="a-select" aria-label="انبار" value={rule.warehouse} onChange={(event) => setRule(index, { warehouse: event.target.value as TamasPayRule['warehouse'] })}>
                    {Object.entries(WAREHOUSE_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                  </select>
                </td>
                <td>
                  <select className="a-select" aria-label="طرح" value={rule.profileId} onChange={(event) => setRule(index, { profileId: event.target.value })}>
                    {terms.profiles.map((profile) => <option key={profile.id} value={profile.id}>{profile.label}</option>)}
                  </select>
                </td>
                <td><button type="button" className="a-btn a-btn--danger a-btn--xs" onClick={() => setTerms({ ...terms, rules: terms.rules.filter((_, at) => at !== index) })}>حذف</button></td>
              </tr>
            ))}
            {visible.length === 0 && <tr><td colSpan={5} className="a-note">قاعده‌ای نیست؛ فایل شیت را بارگذاری کنید.</td></tr>}
          </tbody>
        </table>
      </div>
      <AddRule categories={categories.filter((category) => !mobileIds.has(category.id))} brands={brands} profiles={terms.profiles} onAdd={(rule) => setTerms({ ...terms, rules: [...terms.rules, rule] })} />
    </section>
  );
}

function AddRule({ categories, brands, profiles, onAdd }: {
  categories: CategoryDTO[];
  brands: BrandDTO[];
  profiles: TamasPayProfile[];
  onAdd: (rule: TamasPayRule) => void;
}) {
  const [category, setCategory] = useState('');
  const [brand, setBrand] = useState('');
  const [warehouse, setWarehouse] = useState<TamasPayRule['warehouse']>('any');
  const [profileId, setProfileId] = useState(profiles[0]?.id ?? 'cash');
  return (
    <div className="a-form-grid a-cols--3 mt-4">
      <select className="a-select" aria-label="دستهٔ قاعدهٔ جدید" value={category} onChange={(event) => setCategory(event.target.value)}>
        <option value="">دسته…</option>
        <option value={MOBILE_FILTER}>گوشی موبایل</option>
        {categories.map((item) => <option key={item.id} value={item.id}>{item.faName || item.name}</option>)}
      </select>
      <select className="a-select" aria-label="برند قاعدهٔ جدید" value={brand} onChange={(event) => setBrand(event.target.value)}>
        <option value="">بقیهٔ برندها</option>
        {brands.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
      </select>
      <select className="a-select" aria-label="انبار قاعدهٔ جدید" value={warehouse} onChange={(event) => setWarehouse(event.target.value as TamasPayRule['warehouse'])}>
        {Object.entries(WAREHOUSE_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
      </select>
      <select className="a-select" aria-label="طرح قاعدهٔ جدید" value={profileId} onChange={(event) => setProfileId(event.target.value)}>
        {profiles.map((profile) => <option key={profile.id} value={profile.id}>{profile.label}</option>)}
      </select>
      <button type="button" className="a-btn a-btn--secondary" disabled={!category} onClick={() => {
        onAdd({
          categoryId: category === MOBILE_FILTER ? null : Number(category),
          brandId: brand ? Number(brand) : null,
          warehouse,
          audience: category === MOBILE_FILTER ? 'mobile' : 'accessory',
          profileId,
        });
        setBrand('');
      }}>+ افزودن قاعده</button>
    </div>
  );
}
