import { useMemo, useRef, useState, type ReactNode } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  averageOrder,
  campaignCost,
  campaignInsights,
  campaignRecommendations,
  cdnChange,
  countryLabel,
  extraProfit,
  formatNumber,
  isBrandQuery,
  jalaliDay,
  parseSearchExport,
  searchChange,
  searchTotals,
  share,
  spokenAmount,
  type CampaignAnalysis,
  type CdnAnalysis,
  type RankedSale,
  type SearchExport,
  type SearchRow,
} from '@tamas/shared';
import { useToast } from '../../components/Toast';
import { api } from '../../lib/api';
import { AdminState, TableState } from '../components/AdminState';
import { formatMoment } from '../components/FestivalSettings';
import { BarList, Change, ChangeText, ComparisonLegend, DayChart, HourChart } from './charts';
import '../pages/dashboard-page.css';
import './campaign-analysis.css';

const QUERY_KEY = ['admin', 'points-campaign', 'analysis'];
const percentText = (value: number, digits = 0) => `${value.toLocaleString('fa-IR', { maximumFractionDigits: digits })}٪`;
const bytesText = (value: number) => (value >= 1e9 ? `${(value / 1e9).toLocaleString('fa-IR', { maximumFractionDigits: 1 })} گیگابایت` : `${formatNumber(Math.round(value / 1e6))} مگابایت`);
const isoDay = (iso: string) => new Date(Date.parse(iso) + 3.5 * 3_600_000).toISOString().slice(0, 10);

function Kpi({ label, value, unit, children }: { label: string; value: string; unit?: string; children?: ReactNode }) {
  return (
    <div className="a-stat">
      <span className="a-stat-label">{label}{unit && ` (${unit})`}</span>
      <span className="a-stat-value">{value}</span>
      {children && <span className="a-stat-sub">{children}</span>}
    </div>
  );
}

function Card({ title, desc, children, actions }: { title: string; desc?: ReactNode; children: ReactNode; actions?: ReactNode }) {
  return (
    <section className="a-card">
      <div className="a-card-head a-card-head--split">
        <div><h4 className="a-card-title">{title}</h4>{desc && <p className="a-card-desc">{desc}</p>}</div>
        {actions && <div className="a-card-actions">{actions}</div>}
      </div>
      {children}
    </section>
  );
}

const saleRows = (rows: RankedSale[]) => rows.map((row) => ({
  key: row.label, label: row.label, value: row.total, text: `${spokenAmount(row.total)} تومان`, note: <Change now={row.total} before={row.previousTotal} />,
}));

const SECTIONS = [
  ['summary', 'خلاصه'], ['sales', 'فروش'], ['customers', 'مشتریان'], ['traffic', 'بازدید و رفتار'],
  ['search', 'گوگل و سئو'], ['channels', 'کانال‌ها و پیام‌ها'], ['finance', 'سود و هزینه'], ['next', 'پیشنهادها'], ['deck', 'فایل ارائه'],
] as const;

export function CampaignAnalysisTab() {
  const query = useQuery({ queryKey: QUERY_KEY, queryFn: async () => (await api.get<{ analysis: CampaignAnalysis }>('/admin/points-campaign/analysis')).analysis, staleTime: 60_000 });
  if (query.isLoading) return <AdminState kind="loading" title="در حال جمع‌کردن داده‌های کمپین…" />;
  if (query.error || !query.data) return <AdminState kind="error" title="تحلیل کمپین آماده نشد." error={query.error} onRetry={() => query.refetch()} />;
  return <Analysis data={query.data} />;
}

function Analysis({ data }: { data: CampaignAnalysis }) {
  const { current, previous } = data.sales;
  const insights = useMemo(() => campaignInsights(data), [data]);
  const recommendations = useMemo(() => campaignRecommendations(data), [data]);
  const days = data.days.map((day) => day.day);
  const firstStep = data.behaviour.steps[0]?.people ?? 0;
  const visitorsBefore = data.behaviour.comparable ? data.days.map((day) => day.previousVisitors) : null;

  return (
    <div className="ca dash-page">
      <p className="a-card-desc">
        از {jalaliDay(isoDay(data.current.from))} تا {jalaliDay(isoDay(data.current.to))}، {formatNumber(data.dayCount)} روز.
        مقایسه‌ها با {formatNumber(data.dayCount)} روز پیش از آن است: {jalaliDay(isoDay(data.previous.from))} تا {jalaliDay(isoDay(data.previous.to))}.
        {data.phase === 'running' && ' کمپین هنوز در جریان است؛ هر دو دوره تا همین لحظه حساب شده‌اند.'}
      </p>
      <nav className="a-segmented ca-nav" aria-label="بخش‌های تحلیل">
        {SECTIONS.map(([id, label]) => (
          <button key={id} type="button" className="a-seg" onClick={() => document.getElementById(`ca-${id}`)?.scrollIntoView({ behavior: 'smooth' })}>{label}</button>
        ))}
      </nav>

      <section className="ca-section" id="ca-summary">
        <h3>خلاصه</h3>
        <div className="ca-kpis">
          <Kpi label="فروش قطعی" value={spokenAmount(current.finalTotal)} unit="تومان"><Change now={current.finalTotal} before={previous.finalTotal} /></Kpi>
          <Kpi label="سفارش قطعی" value={formatNumber(current.finalOrders)}><Change now={current.finalOrders} before={previous.finalOrders} /></Kpi>
          <Kpi label="میانگین هر سفارش" value={spokenAmount(averageOrder(current))} unit="تومان"><Change now={averageOrder(current)} before={averageOrder(previous)} /></Kpi>
          <ProfitKpi sales={data.sales} />
          <Kpi label="خریدار" value={formatNumber(current.buyers)}>{formatNumber(current.newBuyers)} نفر برای اولین بار</Kpi>
          <Kpi label="ثبت‌نام تازه" value={formatNumber(current.signups)}><Change now={current.signups} before={previous.signups} /></Kpi>
          {data.cdn && <Kpi label="بازدیدکننده (آروان)" value={formatNumber(data.cdn.current.visitors)}><CdnChange cdn={data.cdn} figure="visitors" /></Kpi>}
          <Kpi label="شرکت‌کننده در جدول امتیاز" value={formatNumber(data.points.participants)}>{formatNumber(data.points.total)} امتیاز</Kpi>
        </div>
        <Card title="عددها چه می‌گویند" desc="این جمله‌ها از روی همین داده‌ها ساخته می‌شوند. مقایسه با دورهٔ قبل نشان می‌دهد چه تغییر کرده، نه اینکه علتش فقط کمپین بوده است.">
          <ul className="ca-findings">
            {insights.map((item) => (
              <li key={item.title}>
                <span className={`ca-tone ca-tone--${item.tone}`} aria-hidden="true">{item.tone === 'good' ? '✓' : item.tone === 'bad' ? '!' : 'i'}</span>
                <div><strong>{item.title}</strong><p>{item.text}</p></div>
              </li>
            ))}
          </ul>
        </Card>
      </section>

      <section className="ca-section" id="ca-sales">
        <h3>فروش</h3>
        <Card title="فروش قطعی روزانه" desc="پرداخت‌شده یا تحویل‌شده، بر اساس روز ثبت سفارش (تومان)" actions={<ComparisonLegend />}>
          <DayChart kind="bars" days={days} values={data.days.map((day) => day.finalTotal)} previous={data.days.map((day) => day.previousFinalTotal)} label="فروش قطعی روزانه" unit="تومان" />
        </Card>
        <div className="ca-kpis">
          <Kpi label="سفارش ثبت‌شده (بدون لغو)" value={formatNumber(current.registeredOrders)}>{spokenAmount(current.registeredTotal)} تومان</Kpi>
          <Kpi label="هنوز قطعی نشده" value={formatNumber(current.registeredOrders - current.finalOrders)}>{spokenAmount(current.registeredTotal - current.finalTotal)} تومان</Kpi>
          <Kpi label="لغوشده" value={formatNumber(current.cancelledOrders)}>{spokenAmount(current.cancelledTotal)} تومان</Kpi>
          <Kpi label="تعداد کالای فروخته‌شده" value={formatNumber(current.units)}><Change now={current.units} before={previous.units} /></Kpi>
          <Kpi label="تخفیف داده‌شده" value={spokenAmount(current.discount)} unit="تومان"><Change now={current.discount} before={previous.discount} /></Kpi>
          {data.inStore && <Kpi label="فروش حضوری (سپیدار)" value={spokenAmount(data.inStore.total)} unit="تومان"><Change now={data.inStore.total} before={data.inStore.previousTotal} /></Kpi>}
        </div>
        {data.inStore && <p className="ca-hint">فروش حضوری {formatNumber(data.inStore.invoices)} فاکتور سپیدار در همین روزهاست. اگر سفارش‌های سایت هم در سپیدار فاکتور شوند، این دو عدد را با هم جمع نکنید.</p>}
        <div className="ca-grid">
          <Card title="گوشی و غیر گوشی">
            <BarList empty="فروشی ثبت نشده است." rows={[
              { key: 'phone', label: 'گوشی موبایل', value: current.phoneTotal, text: `${percentText(share(current.phoneTotal, current.finalTotal))} · ${spokenAmount(current.phoneTotal)} تومان`, note: <Change now={current.phoneTotal} before={previous.phoneTotal} /> },
              { key: 'other', label: 'کالای غیر گوشی', value: current.otherTotal, text: `${percentText(share(current.otherTotal, current.finalTotal))} · ${spokenAmount(current.otherTotal)} تومان`, note: <Change now={current.otherTotal} before={previous.otherTotal} /> },
            ]} />
          </Card>
          <Card title="روش پرداخت"><BarList empty="فروشی ثبت نشده است." rows={saleRows(data.payments)} /></Card>
          <Card title="ساعت ثبت سفارش" desc="همهٔ سفارش‌های لغونشده، ساعت تهران"><HourChart hours={data.hours} /></Card>
          <Card title="دسته‌ها"><BarList empty="فروشی ثبت نشده است." rows={saleRows(data.categories)} /></Card>
          <Card title="برندها"><BarList empty="فروشی ثبت نشده است." rows={saleRows(data.brands)} /></Card>
        </div>
        <Card title="پرفروش‌ترین کالاها" desc="تخفیف و کارمزد هر سفارش بین کالاهایش پخش شده است.">
          <div className="a-table-wrap"><table className="a-table">
            <thead><tr><th>کالا</th><th className="a-num">تعداد</th><th className="a-num">فروش (تومان)</th><th className="a-num">سهم</th><th>نسبت به دورهٔ قبل</th></tr></thead>
            <tbody>
              {data.products.map((row) => (
                <tr key={row.label}><td className="ca-title-cell" title={row.label}>{row.label}</td><td className="a-num">{formatNumber(row.units)}</td><td className="a-num a-strong">{formatNumber(row.total)}</td><td className="a-num">{percentText(share(row.total, current.finalTotal))}</td><td><Change now={row.total} before={row.previousTotal} /></td></tr>
              ))}
              {!data.products.length && <TableState colSpan={5} kind="empty" title="فروش قطعی ثبت نشده است." />}
            </tbody>
          </table></div>
        </Card>
      </section>

      <section className="ca-section" id="ca-customers">
        <h3>مشتریان</h3>
        <div className="ca-kpis">
          <Kpi label="خریدار تازه" value={formatNumber(current.newBuyers)}>{percentText(share(current.newBuyers, current.buyers))} خریداران</Kpi>
          <Kpi label="خریدار قبلی" value={formatNumber(current.buyers - current.newBuyers)} />
          <Kpi label="میانگین خرید هر نفر" value={spokenAmount(current.buyers ? current.finalTotal / current.buyers : 0)} unit="تومان" />
          <Kpi label="بیشترین امتیاز" value={formatNumber(data.points.top)} />
        </div>
        <Card title="بزرگ‌ترین خریداران" desc="«تازه» یعنی اولین خرید قطعی او از سایت در کمپین بوده است.">
          <div className="a-table-wrap"><table className="a-table">
            <thead><tr><th>نام</th><th>فروشگاه</th><th className="a-num">سفارش</th><th className="a-num">خرید (تومان)</th><th className="a-num">سهم</th><th className="a-num">امتیاز</th></tr></thead>
            <tbody>
              {data.customers.map((row, index) => (
                <tr key={`${row.name}-${index}`}><td>{row.name || '—'} {row.isNew && <span className="a-badge a-badge--green">تازه</span>}</td><td>{row.storeName || '—'}</td><td className="a-num">{formatNumber(row.orders)}</td><td className="a-num a-strong">{formatNumber(row.total)}</td><td className="a-num">{percentText(share(row.total, current.finalTotal))}</td><td className="a-num">{formatNumber(row.points)}</td></tr>
              ))}
              {!data.customers.length && <TableState colSpan={6} kind="empty" title="هنوز خریداری ثبت نشده است." />}
            </tbody>
          </table></div>
        </Card>
        {data.draw && <p className="ca-hint">نفر اول جدول: {data.draw.first ?? '—'}. برندهٔ قرعه: {data.draw.lottery ?? '—'} با {formatNumber(data.draw.credit)} تومان شارژ، از بین {formatNumber(data.draw.entrants)} نفر.</p>}
      </section>

      <section className="ca-section" id="ca-traffic">
        <h3>بازدید و رفتار</h3>
        {data.cdn ? <CdnCards cdn={data.cdn} days={days} /> : (
          <Card title="آمار آروان"><AdminState kind="empty" title="آمار آروان در دسترس نیست." text={data.cdnError} /></Card>
        )}
        <Card title="بازدیدکنندهٔ سایت در هر روز" desc="شمارش خود سایت: هر مرورگر در هر روز یک بار. از آروان کمتر است، چون فقط صفحه‌های باز‌شده در مرورگر را می‌شمارد." actions={visitorsBefore && <ComparisonLegend />}>
          <DayChart kind="lines" days={days} values={data.days.map((day) => day.visitors)} previous={visitorsBefore} label="بازدیدکنندهٔ روزانهٔ سایت" unit="نفر" />
        </Card>
        <div className="ca-grid">
          <Card title="مسیر خرید" desc="افراد یکتا در هر مرحله؛ درصد نسبت به همهٔ بازدیدکنندگان">
            <BarList empty="بازدیدی ثبت نشده است." rows={data.behaviour.steps.map((step) => ({
              key: step.key, label: step.label, value: step.people, text: `${formatNumber(step.people)} · ${percentText(share(step.people, firstStep), 1)}`,
              note: data.behaviour.comparable ? <Change now={step.people} before={step.previousPeople} /> : undefined,
            }))} />
            <p className="ca-hint">{formatNumber(data.behaviour.campaignPageVisitors)} نفر صفحهٔ کمپین را دیدند (ورود مستقیم یا اسکرول در آن). بخشی از بازدیدکنندگان ناشناس می‌توانند ربات باشند.</p>
          </Card>
          <Card title="پربازدیدترین کالاها" desc="بیننده در برابر خریدار در طول کمپین">
            <div className="a-table-wrap"><table className="a-table">
              <thead><tr><th>کالا</th><th className="a-num">بیننده</th><th className="a-num">خریدار</th></tr></thead>
              <tbody>
                {data.behaviour.viewed.map((row, index) => <tr key={`${row.title}-${index}`}><td className="ca-title-cell" title={row.title}>{row.title}</td><td className="a-num">{formatNumber(row.viewers)}</td><td className="a-num a-strong">{formatNumber(row.buyers)}</td></tr>)}
                {!data.behaviour.viewed.length && <TableState colSpan={3} kind="empty" title="بازدید کالا ثبت نشده است." />}
              </tbody>
            </table></div>
          </Card>
        </div>
      </section>

      <SearchSection data={data} />

      <section className="ca-section" id="ca-channels">
        <h3>کانال‌ها و پیام‌ها</h3>
        <div className="ca-grid">
          <Card title="فروش بر اساس منبع ورود" desc="اولین منبعی که مشتری را با همان مرورگر به سایت آورد">
            <BarList empty="فروشی ثبت نشده است." rows={data.sources.map((row) => ({ key: row.source, label: row.label, value: row.total, text: `${spokenAmount(row.total)} تومان · ${formatNumber(row.orders)} سفارش`, note: <Change now={row.total} before={row.previousTotal} /> }))} />
          </Card>
          <Card title="پیگیری خودکار" desc="ربات و پیامک؛ «سفارش» یعنی گیرنده تا سه روز بعد سفارش ثبت کرد.">
            <div className="a-table-wrap"><table className="a-table">
              <thead><tr><th>پیام</th><th className="a-num">ارسال</th><th className="a-num">رسیده</th><th className="a-num">سفارش</th></tr></thead>
              <tbody>
                {data.messages.map((row) => <tr key={row.label}><td>{row.label}</td><td className="a-num">{formatNumber(row.sent)}</td><td className="a-num">{formatNumber(row.delivered)}</td><td className="a-num a-strong">{formatNumber(row.ordered)}</td></tr>)}
                {!data.messages.length && <TableState colSpan={4} kind="empty" title="پیام خودکاری فرستاده نشده است." />}
              </tbody>
            </table></div>
          </Card>
        </div>
        <Card title="پیامک‌های گروهی" desc="از سه روز پیش از شروع تا پایان کمپین">
          <div className="a-table-wrap"><table className="a-table">
            <thead><tr><th>زمان</th><th>متن</th><th className="a-num">پذیرفته‌شده</th><th className="a-num">ناموفق</th><th className="a-num">سفارش تا سه روز</th></tr></thead>
            <tbody>
              {data.sms.map((row) => <tr key={`${row.at}-${row.body}`}><td className="ca-when">{formatMoment(row.at)}</td><td className="ca-title-cell" title={row.body}>{row.body}</td><td className="a-num">{formatNumber(row.sent)}</td><td className="a-num">{formatNumber(row.failed)}</td><td className="a-num a-strong">{formatNumber(row.ordered)}</td></tr>)}
              {!data.sms.length && <TableState colSpan={5} kind="empty" title="پیامک گروهی فرستاده نشده است." />}
            </tbody>
          </table></div>
        </Card>
      </section>

      <FinanceSection data={data} />

      <section className="ca-section" id="ca-next">
        <h3>پیشنهاد برای کمپین بعدی</h3>
        <Card title="از مهم‌ترین شروع کنید">
          <ul className="ca-findings">
            {recommendations.map((item, index) => (
              <li key={item.title}><span className="ca-tone" aria-hidden="true">{formatNumber(index + 1)}</span><div><strong>{item.title}</strong><p>{item.text}</p></div></li>
            ))}
          </ul>
        </Card>
      </section>

      <DeckSection data={data} />
    </div>
  );
}

/** The day of the comparison period that stands beside this campaign day. */
const dayBefore = (day: string, dayCount: number) => new Date(Date.parse(`${day}T00:00:00Z`) - dayCount * 86_400_000).toISOString().slice(0, 10);

function CdnChange({ cdn, figure }: { cdn: CdnAnalysis; figure: 'visitors' | 'requests' }) {
  const change = cdnChange(cdn, figure);
  return change === null ? null : <ChangeText change={change} />;
}

function ProfitKpi({ sales: { current, previous } }: { sales: CampaignAnalysis['sales'] }) {
  if (current.profit === null) return <Kpi label="سود ناخالص" value="نامعلوم">قیمت خرید {percentText(current.costCoverage)} فروش ثبت شده</Kpi>;
  return <Kpi label="سود ناخالص" value={spokenAmount(current.profit)} unit="تومان">{previous.profit !== null && <Change now={current.profit} before={previous.profit} />}</Kpi>;
}

function CdnCards({ cdn, days }: { cdn: NonNullable<CampaignAnalysis['cdn']>; days: string[] }) {
  const { current, previous } = cdn;
  const requests = current.countries.reduce((sum, row) => sum + row.requests, 0);
  const answers = current.statuses.reduce((sum, row) => sum + row.count, 0);
  const STATUS: Record<string, string> = { '2xx': 'موفق (۲xx)', '3xx': 'انتقال و کش مرورگر (۳xx)', '4xx': 'آدرس نامعتبر یا بدون دسترسی (۴xx)', '5xx': 'خطای سرور (۵xx)' };
  return (
    <>
      <Card title="بازدید آروان در هر روز" desc={`گزارش CDN دامنهٔ ${cdn.domain}؛ روز آروان از ۳:۳۰ بامداد شروع می‌شود.`} actions={previous && <ComparisonLegend />}>
        <DayChart kind="lines" days={days} values={days.map((day) => current.days.find((row) => row.day === day)?.visitors ?? 0)} previous={previous && days.map((day) => previous.days.find((row) => row.day === dayBefore(day, days.length))?.visitors ?? null)} label="بازدید روزانهٔ آروان" unit="بازدیدکننده" />
        {previous?.days.length !== days.length && (
          <p className="ca-hint">{previous
            ? `آروان فقط ۳۰ روز را نگه می‌دارد و از دورهٔ قبل ${formatNumber(previous.days.length)} روز را داشت؛ درصدها میانگین هر روز را مقایسه می‌کنند.`
            : 'آروان گزارش دورهٔ قبل را دیگر نگه نداشته است؛ مقایسه ممکن نیست.'}</p>
        )}
      </Card>
      <div className="ca-kpis">
        <Kpi label="بازدیدکننده" value={formatNumber(current.visitors)}><CdnChange cdn={cdn} figure="visitors" /></Kpi>
        {current.requests !== null && <Kpi label="درخواست" value={spokenAmount(current.requests)}><CdnChange cdn={cdn} figure="requests" /></Kpi>}
        {current.requests !== null && current.savedRequests !== null && <Kpi label="پاسخ از کش" value={percentText(share(current.savedRequests, current.requests), 1)}>{spokenAmount(current.savedRequests)} درخواست به سرور نرسید</Kpi>}
        {current.trafficBytes !== null && <Kpi label="ترافیک" value={bytesText(current.trafficBytes)}>{current.savedTrafficBytes !== null && `${bytesText(current.savedTrafficBytes)} از کش`}</Kpi>}
      </div>
      <div className="ca-grid">
        {current.countries.length > 0 && <Card title="درخواست بر اساس کشور" desc={`۳۰ روز منتهی به ${jalaliDay(isoDay(cdn.fetchedAt))}؛ آروان کشورها را روز به روز نمی‌دهد. فیلترشکن کشور را عوض نشان می‌دهد.`}><BarList empty="" rows={current.countries.slice(0, 6).map((row) => ({ key: row.code || row.name, label: countryLabel(row), value: row.requests, text: percentText(share(row.requests, requests), 1) }))} /></Card>}
        {current.statuses.length > 0 && <Card title="سلامت پاسخ‌ها"><BarList empty="" rows={current.statuses.map((row) => ({ key: row.group, label: STATUS[row.group] ?? row.group, value: row.count, text: `${formatNumber(row.count)} · ${percentText(share(row.count, answers), 1)}` }))} /></Card>}
      </div>
    </>
  );
}

function SearchTable({ title, rows, head, link }: { title: string; rows: SearchRow[]; head: string; link?: boolean }) {
  return (
    <Card title={title}>
      <div className="a-table-wrap"><table className="a-table">
        <thead><tr><th>{head}</th><th className="a-num">کلیک</th><th className="a-num">نمایش</th><th className="a-num">نرخ کلیک</th><th className="a-num">رتبه</th></tr></thead>
        <tbody>
          {rows.slice(0, 15).map((row) => (
            <tr key={row.key}><td className="ca-title-cell ca-query" title={row.key}>{link ? <bdi dir="ltr">{decodeSafe(row.key.replace(/^https?:\/\/[^/]+/, '')) || '/'}</bdi> : row.key}{!link && isBrandQuery(row.key) && <> <span className="a-badge a-badge--neutral">نام فروشگاه</span></>}</td><td className="a-num a-strong">{formatNumber(row.clicks)}</td><td className="a-num">{formatNumber(row.impressions)}</td><td className="a-num">{percentText(row.ctr * 100, 1)}</td><td className="a-num">{row.position.toLocaleString('fa-IR', { maximumFractionDigits: 1 })}</td></tr>
          ))}
          {!rows.length && <TableState colSpan={5} kind="empty" title="در فایل موردی نبود." />}
        </tbody>
      </table></div>
    </Card>
  );
}

function decodeSafe(value: string): string {
  try { return decodeURIComponent(value); } catch { return value; }
}

function SearchChange({ search, figure }: { search: CampaignAnalysis['search']; figure: 'clicks' | 'impressions' }) {
  const change = searchChange(search, figure);
  return change === null ? null : <ChangeText change={change} />;
}

function SearchSection({ data }: { data: CampaignAnalysis }) {
  const { current, previous } = data.search;
  const now = current && searchTotals(current);
  const before = previous && searchTotals(previous);
  const google = data.sources.find((row) => row.source === 'google');
  const { catalog } = data;
  return (
    <section className="ca-section" id="ca-search">
      <h3>گوگل و سئو</h3>
      <div className="ca-kpis">
        <Kpi label="فروش از گوگل" value={spokenAmount(google?.total ?? 0)} unit="تومان"><Change now={google?.total ?? 0} before={google?.previousTotal ?? 0} /></Kpi>
        <Kpi label="سفارش از گوگل" value={formatNumber(google?.orders ?? 0)}><Change now={google?.orders ?? 0} before={google?.previousOrders ?? 0} /></Kpi>
        {now && <Kpi label="کلیک در گوگل" value={formatNumber(now.clicks)}><SearchChange search={data.search} figure="clicks" /></Kpi>}
        {now && <Kpi label="نمایش در گوگل" value={formatNumber(now.impressions)}><SearchChange search={data.search} figure="impressions" /></Kpi>}
        {now && <Kpi label="نرخ کلیک" value={percentText(now.ctr * 100, 1)}>{before && `دورهٔ قبل ${percentText(before.ctr * 100, 1)}`}</Kpi>}
        {now && <Kpi label="میانگین رتبه" value={now.position.toLocaleString('fa-IR', { maximumFractionDigits: 1 })}>{before && `دورهٔ قبل ${before.position.toLocaleString('fa-IR', { maximumFractionDigits: 1 })}`}</Kpi>}
      </div>
      {current && (
        <>
          <Card title="کلیک گوگل در هر روز" desc="روزها طبق سرچ کنسول و به وقت گوگل‌اند." actions={previous && <ComparisonLegend />}>
            <DayChart kind="lines" days={current.days.map((row) => row.key)} values={current.days.map((row) => row.clicks)} previous={previous && current.days.map(({ key }) => previous.days.find((row) => row.key === dayBefore(key, data.dayCount))?.clicks ?? null)} label="کلیک روزانهٔ گوگل" unit="کلیک" />
            {previous && previous.days.length !== current.days.length && <p className="ca-hint">گوگل از دورهٔ قبل فقط {formatNumber(previous.days.length)} روز داده دارد؛ درصدها میانگین هر روز را مقایسه می‌کنند.</p>}
          </Card>
          <div className="ca-grid">
            <SearchTable title="جست‌وجوها" head="عبارت" rows={current.queries} />
            <SearchTable title="صفحه‌ها" head="آدرس" rows={current.pages} link />
          </div>
        </>
      )}
      <div className="ca-grid">
        <Card title="گزارش سرچ کنسول گوگل" desc="گوگل این آمار را فقط به صاحب سایت نشان می‌دهد؛ فایلش را یک بار این‌جا بگذارید.">
          <ol className="ca-steps">
            <li>سرچ کنسول را باز کنید و به <bdi dir="ltr">Performance → Search results</bdi> بروید.</li>
            <li>بازهٔ <bdi dir="ltr">Custom</bdi> را روی تاریخ‌های زیر بگذارید.</li>
            <li><bdi dir="ltr">Export → Download Excel</bdi> را بزنید و همان فایل را این‌جا انتخاب کنید.</li>
          </ol>
          <SearchUpload period="current" label="دورهٔ کمپین" from={isoDay(data.current.from)} to={isoDay(data.current.to)} saved={current} />
          <SearchUpload period="previous" label="دورهٔ قبل (برای مقایسه)" from={isoDay(data.previous.from)} to={isoDay(data.previous.to)} saved={previous} />
        </Card>
        <Card title="آمادگی کالاها برای گوگل" desc={`وضعیت امروز ${formatNumber(catalog.live)} کالای فعال`}>
          <BarList empty="کالای فعالی نیست." rows={[
            { key: 'photo', label: 'دارای عکس', value: catalog.withPhoto, text: percentText(share(catalog.withPhoto, catalog.live)) },
            { key: 'description', label: 'دارای توضیح', value: catalog.withDescription, text: percentText(share(catalog.withDescription, catalog.live)) },
          ]} />
          <p className="ca-hint">{formatNumber(catalog.sitemapUrls)} آدرس در نقشهٔ سایت به گوگل معرفی شده است. رنگ‌های یک کالا یک آدرس دارند و کالای ناموجود در آن نمی‌آید.</p>
        </Card>
      </div>
    </section>
  );
}

function SearchUpload({ period, label, from, to, saved }: { period: 'current' | 'previous'; label: string; from: string; to: string; saved: SearchExport | null }) {
  const toast = useToast();
  const qc = useQueryClient();
  const input = useRef<HTMLInputElement>(null);
  const save = useMutation({
    mutationFn: async (file: File | null) => {
      let data: SearchExport | null = null;
      if (file) {
        const XLSX = await import('@e965/xlsx');
        const book = XLSX.read(await file.arrayBuffer());
        data = parseSearchExport(book.SheetNames.map((name) => ({ name, rows: XLSX.utils.sheet_to_json<unknown[]>(book.Sheets[name]!, { header: 1, raw: true }) })), file.name);
        if (data.to < from || data.from > to) throw new Error(`تاریخ‌های این فایل (${jalaliDay(data.from)} تا ${jalaliDay(data.to)}) با این دوره نمی‌خواند.`);
      }
      return api.put<{ message: string }>('/admin/points-campaign/analysis/search', { period, data });
    },
    onSuccess: (result) => { toast.ok(result.message); void qc.invalidateQueries({ queryKey: QUERY_KEY }); },
    onError: (error: Error) => toast.error(error.message),
  });
  const mismatch = saved && (saved.from !== from || saved.to !== to);
  return (
    <div className="ca-upload">
      <p>{label}<small>{jalaliDay(from)} تا {jalaliDay(to)} · <bdi dir="ltr">{from} → {to}</bdi></small>
        {saved && <small>{saved.fileName}{mismatch && ` · فایل ${jalaliDay(saved.from)} تا ${jalaliDay(saved.to)} را پوشش می‌دهد`}</small>}</p>
      <div className="a-card-actions">
        <input ref={input} type="file" hidden accept=".xlsx" aria-label={`فایل سرچ کنسول، ${label}`} onChange={(event) => { const file = event.target.files?.[0]; event.target.value = ''; if (file) save.mutate(file); }} />
        <button type="button" className="a-btn a-btn--secondary" disabled={save.isPending} aria-busy={save.isPending || undefined} onClick={() => input.current?.click()}>{save.isPending ? 'در حال خواندن…' : saved ? 'فایل دیگر' : 'انتخاب فایل'}</button>
        {saved && <button type="button" className="a-btn a-btn--ghost" disabled={save.isPending} onClick={() => save.mutate(null)}>حذف</button>}
      </div>
    </div>
  );
}

const COST_FIELDS = [['trip', 'سفر کیش (دو نفر)'], ['ads', 'تبلیغات و پیامک'], ['other', 'سایر هزینه‌ها']] as const;
const toDigits = (value: string) => value.replace(/[۰-۹]/g, (digit) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(digit))).replace(/[٠-٩]/g, (digit) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(digit))).replace(/\D/g, '').slice(0, 13);

function FinanceSection({ data }: { data: CampaignAnalysis }) {
  const toast = useToast();
  const qc = useQueryClient();
  const { current, previous } = data.sales;
  const [costs, setCosts] = useState(() => Object.fromEntries(COST_FIELDS.map(([key]) => [key, data.costs[key] == null ? '' : String(data.costs[key])])) as Record<(typeof COST_FIELDS)[number][0], string>);
  const save = useMutation({
    mutationFn: () => api.put<{ message: string }>('/admin/points-campaign/analysis/costs', Object.fromEntries(COST_FIELDS.map(([key]) => [key, costs[key] === '' ? null : Number(costs[key])]))),
    onSuccess: (result) => { toast.ok(result.message); void qc.invalidateQueries({ queryKey: QUERY_KEY }); },
    onError: (error: Error) => toast.error(error.message),
  });
  const cost = campaignCost(data);
  const extra = extraProfit(data);
  const extraSales = current.finalTotal - previous.finalTotal;
  return (
    <section className="ca-section" id="ca-finance">
      <h3>سود و هزینه</h3>
      <div className="ca-kpis">
        <ProfitKpi sales={data.sales} />
        {current.profit !== null && <Kpi label="حاشیهٔ سود" value={percentText(share(current.profit, current.finalTotal), 1)}>{previous.profit !== null && `دورهٔ قبل ${percentText(share(previous.profit, previous.finalTotal), 1)}`}</Kpi>}
        <Kpi label="فروش بیشتر از دورهٔ قبل" value={spokenAmount(extraSales)} unit="تومان" />
        {extra !== null && <Kpi label="سود بیشتر از دورهٔ قبل" value={spokenAmount(extra)} unit="تومان" />}
        <Kpi label="هزینهٔ کمپین" value={cost === null ? 'وارد نشده' : spokenAmount(cost)} unit={cost === null ? undefined : 'تومان'}>{data.draw && `شامل ${spokenAmount(data.draw.credit)} تومان جایزهٔ قرعه`}</Kpi>
        {cost !== null && extra !== null && <Kpi label="سود اضافه پس از هزینه" value={spokenAmount(extra - cost)} unit="تومان" />}
        {cost !== null && extra === null && extraSales > 0 && <Kpi label="هزینه به فروش اضافه" value={percentText(share(cost, extraSales), 1)}>کمترین حاشیهٔ سود لازم برای پوشاندن هزینه</Kpi>}
      </div>
      <p className="ca-hint">
        سود یعنی مبلغ سفارش منهای کارمزد تماس پی و قیمت خرید ثبت‌شده روی همان سفارش.
        {current.profit === null && ` قیمت خرید فقط برای ${percentText(current.costCoverage)} فروش کمپین ثبت شده است و با این مقدار، عدد سود گمراه‌کننده می‌شد.`}
      </p>
      <form className="a-card a-form" onSubmit={(event) => { event.preventDefault(); save.mutate(); }}>
        <div className="a-card-head"><h4 className="a-card-title">هزینه‌های کمپین</h4><p className="a-card-desc">شارژ برندهٔ قرعه خودکار حساب می‌شود؛ این‌جا فقط بقیهٔ هزینه‌ها را به تومان بنویسید.</p></div>
        <div className="a-form-grid">
          {COST_FIELDS.map(([key, label]) => (
            <label key={key} className="a-field"><span className="a-label">{label}</span>
              <input className="a-input a-ltr" inputMode="numeric" value={costs[key] === '' ? '' : formatNumber(Number(costs[key]))} onChange={(event) => setCosts({ ...costs, [key]: toDigits(event.target.value) })} placeholder="تومان" />
            </label>
          ))}
        </div>
        <div className="flex justify-end mt-3"><button type="submit" className="a-btn a-btn--primary" disabled={save.isPending} aria-busy={save.isPending || undefined}>{save.isPending ? 'در حال ذخیره…' : 'ذخیرهٔ هزینه‌ها'}</button></div>
      </form>
    </section>
  );
}

function DeckSection({ data }: { data: CampaignAnalysis }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const download = async () => {
    setBusy(true);
    try {
      const { buildCampaignDeck, DECK_TYPE } = await import('./deck');
      const url = URL.createObjectURL(new Blob([await buildCampaignDeck(data)], { type: DECK_TYPE }));
      const link = document.createElement('a');
      link.href = url;
      link.download = `yalda-campaign-report-${isoDay(data.current.to)}.pptx`;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
    } catch (error) {
      toast.error(`فایل ارائه ساخته نشد: ${(error as Error).message}`);
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="ca-section" id="ca-deck">
      <h3>فایل ارائه</h3>
      <Card
        title="ارائهٔ تحلیلی کمپین (PowerPoint)"
        desc="همین تحلیل در قالب اسلاید، با نمودارهای قابل ویرایش. نام خریداران بزرگ در آن هست ولی شمارهٔ تماس نیست."
        actions={<button type="button" className="a-btn a-btn--primary" disabled={busy} aria-busy={busy || undefined} onClick={() => void download()}>{busy ? 'در حال ساخت…' : 'دریافت فایل ارائه'}</button>}
      >
        {(!data.search.current || campaignCost(data) === null) && (
          <p className="ca-hint">
            {[!data.search.current && 'گزارش سرچ کنسول', campaignCost(data) === null && 'هزینه‌های کمپین'].filter(Boolean).join(' و ')} هنوز اضافه نشده است. فایل بدون آن هم ساخته می‌شود؛ اگر اضافه کنید، کامل‌تر می‌شود.
          </p>
        )}
      </Card>
    </section>
  );
}
