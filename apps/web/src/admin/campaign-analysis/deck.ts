import pptxgen from 'pptxgenjs';
import JSZip from 'jszip';
import {
  averageOrder,
  campaignCost,
  campaignInsights,
  campaignRecommendations,
  changePercent,
  countryLabel,
  extraProfit,
  formatNumber,
  isBrandQuery,
  jalaliDay,
  searchChange,
  searchTotals,
  share,
  spokenAmount,
  type CampaignAnalysis,
  type CampaignInsight,
} from '@tamas/shared';

/**
 * The campaign analysis as a PowerPoint file: one message per slide, native
 * (editable) charts, right-to-left Persian. Loaded only when someone asks for
 * the file. Tahoma, because it is on every Windows and Mac and draws Persian.
 */

export const DECK_TYPE = 'application/vnd.openxmlformats-officedocument.presentationml.presentation';

const THEME = {
  name: 'Tamas Yalda',
  font: 'Tahoma',
  colors: {
    dk1: '24161B', lt1: 'FFFFFF', dk2: '4A0D20', lt2: 'F6F1F3', accent1: 'B3203F', accent2: 'A79CA0',
    accent3: '2F7D5B', accent4: 'D99A2B', accent5: '5A4FA3', accent6: 'D9657D', hlink: 'B3203F', folHlink: '4A0D20',
  },
};
const W = 13.33;
const M = 0.6;
const INNER = W - 2 * M;
/** Persian digits in charts, whatever language Office runs in. */
const NUMBER = '[$-3000429]#,##0';
const GRID = 'E7DFE2';
/** Right to left. pptxgenjs writes the value through; only its types leave it out. */
const REVERSED = 'maxMin' as unknown as 'minMax';

const percent = (value: number, digits = 0) => `${value.toLocaleString('fa-IR', { maximumFractionDigits: digits })}٪`;
const million = (value: number) => Math.round(value / 1e5) / 10;
const short = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text);
const dayBefore = (day: string, dayCount: number) => new Date(Date.parse(`${day}T00:00:00Z`) - dayCount * 86_400_000).toISOString().slice(0, 10);
const isoDay = (iso: string) => new Date(Date.parse(iso) + 3.5 * 3_600_000).toISOString().slice(0, 10);

function changeText(now: number, before: number): string {
  return describeChange(changePercent(now, before));
}

function describeChange(change: number | null): string {
  if (change === null) return 'دورهٔ قبل: صفر';
  if (Math.abs(change) < 0.5) return 'برابر با دورهٔ قبل';
  return `${percent(Math.round(Math.abs(change)))} ${change > 0 ? 'بیشتر' : 'کمتر'} از دورهٔ قبل`;
}

/**
 * Latin words inside Persian text as runs of their own, marked English:
 * PowerPoint otherwise treats the digits of «Galaxy A57 256/8» as Persian and
 * shuffles the name.
 */
function runs(value: string, options: pptxgen.TextPropsOptions = {}): pptxgen.TextProps[] {
  const parts = value.split(/([A-Za-z][A-Za-z0-9 ._/+&'-]*[A-Za-z0-9+]|[A-Za-z])/).filter(Boolean);
  return parts.map((part, index) => {
    const { breakLine, ...rest } = options;
    return { text: part, options: { ...rest, rtlMode: true, align: options.align ?? 'right', lang: /^[A-Za-z]/.test(part) ? 'en-US' : 'fa-IR', ...(index === parts.length - 1 && breakLine ? { breakLine } : {}) } };
  });
}

type Slide = pptxgen.Slide;
type TextOptions = pptxgen.TextPropsOptions;

export async function buildCampaignDeck(a: CampaignAnalysis): Promise<ArrayBuffer> {
  const pres = new pptxgen();
  pres.layout = 'LAYOUT_WIDE';
  pres.rtlMode = true;
  pres.title = `تحلیل ${a.title}`;
  pres.author = 'تماس مارکت';
  pres.company = 'تماس مارکت';
  pres.theme = { headFontFace: THEME.font, bodyFontFace: THEME.font };
  const C = pres.SchemeColor;
  const { current, previous } = a.sales;
  const insights = campaignInsights(a);
  const period = `${jalaliDay(isoDay(a.current.from))} تا ${jalaliDay(isoDay(a.current.to))}`;
  const fa = { rtlMode: true, align: 'right', lang: 'fa-IR' } as const;

  const title = { name: 'title', type: 'title', x: M, y: 0.45, w: INNER, h: 0.95, margin: 0, fontSize: 28, bold: true, color: C.text2, align: 'right', valign: 'middle' } as const;
  pres.defineSlideMaster({
    title: 'COVER', background: { color: THEME.colors.dk2 },
    objects: [
      { placeholder: { options: { ...title, y: 2.35, h: 1.3, fontSize: 44, color: C.background1 }, text: '' } },
      { placeholder: { options: { name: 'subtitle', type: 'body', x: M, y: 3.75, w: INNER, h: 1, margin: 0, fontSize: 20, color: C.background2, align: 'right', valign: 'top' }, text: '' } },
    ],
  });
  pres.defineSlideMaster({
    title: 'CONTENT', background: { color: THEME.colors.lt1 },
    objects: [
      { placeholder: { options: { ...title }, text: '' } },
      { text: { text: `تماس مارکت · ${a.title} · ${period}`, options: { x: M + 1, y: 7.02, w: INNER - 1, h: 0.3, margin: 0, fontSize: 10, color: C.accent2, align: 'right', rtlMode: true, lang: 'fa-IR' } } },
    ],
    slideNumber: { x: M, y: 7.02, w: 0.6, h: 0.3, margin: 0, fontSize: 10, color: C.accent2, align: 'left' },
  });

  const slide = (heading: string, notes: string): Slide => {
    const s = pres.addSlide({ masterName: 'CONTENT' });
    s.addText(runs(heading), { placeholder: 'title', ...fa });
    s.addNotes(notes);
    return s;
  };
  const text = (s: Slide, value: string, options: TextOptions) => s.addText(runs(value), { ...fa, isTextBox: true, margin: 0, fontSize: 14, color: C.text1, valign: 'top', ...options });
  const stat = (s: Slide, x: number, y: number, w: number, value: string, label: string, note = '', h = note ? 1.55 : 1.15) => {
    s.addShape('roundRect', { x, y, w, h, rectRadius: 0.08, fill: { color: C.background2 }, objectName: `کارت ${label}` });
    text(s, label, { x: x + 0.2, y: y + 0.14, w: w - 0.4, h: 0.3, fontSize: 12 });
    text(s, value, { x: x + 0.2, y: y + 0.46, w: w - 0.4, h: 0.55, fontSize: 24, bold: true, color: C.accent1, valign: 'middle' });
    if (note) text(s, note, { x: x + 0.2, y: y + 1.1, w: w - 0.4, h: 0.3, fontSize: 11 });
  };
  /** Cards in one row, the first at the right. */
  const stats = (s: Slide, y: number, cards: Array<[value: string, label: string, note?: string]>, area = { x: M, w: INNER }) => {
    const w = (area.w - 0.25 * (cards.length - 1)) / cards.length;
    const h = cards.some(([, , note]) => note) ? 1.55 : 1.15;
    cards.forEach(([value, label, note], index) => stat(s, area.x + area.w - w - index * (w + 0.25), y, w, value, label, note, h));
  };
  const findings = (s: Slide, list: CampaignInsight[], box: { x: number; y: number; w: number; h: number }) => s.addText(
    list.flatMap((item, index) => [
      ...runs(item.title, { bold: true, fontSize: 16, color: C.text2, breakLine: true }),
      ...runs(item.text, { fontSize: 14, color: C.text1, breakLine: index < list.length - 1, paraSpaceAfter: 12 }),
    ]),
    { ...box, isTextBox: true, margin: 0, valign: 'top', ...fa },
  );
  const of = (...areas: CampaignInsight['area'][]) => insights.filter((item) => areas.includes(item.area));

  const axis = {
    catAxisLabelFontFace: '+mn-lt', valAxisLabelFontFace: '+mn-lt', catAxisLabelFontSize: 11, valAxisLabelFontSize: 11,
    catAxisLabelColor: C.text1, valAxisLabelColor: C.text1, valAxisLabelFormatCode: NUMBER, valGridLine: { color: GRID, size: 0.75 }, catGridLine: { style: 'none' },
    legendFontFace: '+mn-lt', legendFontSize: 12, legendColor: C.text1, dataLabelFontFace: '+mn-lt', dataLabelFontSize: 11, dataLabelColor: C.text1,
    valAxisLineShow: false, lang: 'fa-IR',
  } as const;
  type Box = { x: number; y: number; w: number; h: number };
  /** Days run right to left, the comparison period first. */
  const overTime = (s: Slide, kind: 'bar' | 'line', labels: string[], now: number[], before: Array<number | null> | null, unit: string, altText: string, box: Box) => {
    const series = [...(before ? [{ name: 'دورهٔ قبل', labels, values: before as number[] }] : []), { name: 'کمپین', labels, values: now }];
    text(s, unit, { x: box.x, y: box.y, w: box.w, h: 0.28, fontSize: 11 });
    s.addChart(kind, series, {
      ...axis, ...box, y: box.y + 0.25, h: box.h - 0.25, altText, catAxisOrientation: REVERSED, chartColors: before ? [C.accent2, C.accent1] : [THEME.colors.accent1],
      showLegend: Boolean(before), legendPos: 't', ...(kind === 'bar' ? { barDir: 'col', barGapWidthPct: 45 } : { lineSize: 2.5, lineDataSymbolSize: 6 }),
    });
  };
  const ranked = (s: Slide, rows: Array<{ label: string; value: number }>, unit: string, altText: string, box: Box) => {
    text(s, unit, { x: box.x, y: box.y, w: box.w, h: 0.28, fontSize: 11 });
    if (!rows.length) { text(s, 'داده‌ای ثبت نشده است.', { ...box, y: box.y + 0.4, h: 0.4 }); return; }
    s.addChart('bar', [{ name: unit, labels: rows.map((row) => short(row.label, 34)), values: rows.map((row) => row.value) }], {
      ...axis, ...box, y: box.y + 0.25, h: Math.min(box.h - 0.25, 0.5 + rows.length * 0.55), altText, barDir: 'bar', barGapWidthPct: 40, catAxisOrientation: REVERSED, valAxisOrientation: REVERSED,
      chartColors: [THEME.colors.accent1], showLegend: false, valAxisHidden: true, valGridLine: { style: 'none' }, showValue: true, dataLabelPosition: 'outEnd', dataLabelFormatCode: Math.max(...rows.map((row) => row.value)) >= 100 ? NUMBER : '[$-3000429]#,##0.0',
    });
  };
  /** Columns are given right to left; the file stores them the other way round. */
  const table = (s: Slide, head: string[], rows: string[][], widths: number[], box: { x: number; y: number; w: number }, rowH = 0.42, prose = false) => {
    const cell = (value: string, index: number, header: boolean) => ({
      text: runs(value, { align: index === 0 || prose ? 'right' : 'center', color: header ? C.background1 : C.text1 }),
      options: { ...fa, align: index === 0 || prose ? 'right' as const : 'center' as const, bold: header, color: header ? C.background1 : C.text1, fill: { color: header ? C.text2 : C.background1 } },
    });
    const total = widths.reduce((sum, width) => sum + width, 0);
    s.addTable([head.map((value, index) => cell(value, index, true)).reverse(), ...rows.map((row) => row.map((value, index) => cell(value, index, false)).reverse())], {
      ...box, colW: widths.map((width) => (width / total) * box.w).reverse(), rowH, fontSize: 12, valign: 'middle', margin: [0.04, 0.1, 0.04, 0.1], border: { type: 'solid', pt: 0.75, color: GRID },
    });
  };

  const cover = pres.addSlide({ masterName: 'COVER' });
  cover.addText(`تحلیل ${a.title}`, { placeholder: 'title', ...fa });
  cover.addText(`${period} · ${formatNumber(a.dayCount)} روز · در مقایسه با ${formatNumber(a.dayCount)} روز پیش از آن`, { placeholder: 'subtitle', ...fa });
  // Pomegranate seeds: the evening's own sign, scattered once.
  const SEEDS: Array<[number, number, number, number]> = [[0.9, 0.8, 0.55, 0], [1.7, 0.55, 0.38, 35], [2.3, 1.15, 0.6, 15], [1.25, 1.6, 0.42, 20], [3.2, 0.65, 0.45, 55], [0.85, 5.9, 0.5, 25], [1.65, 6.3, 0.62, 5], [2.6, 5.75, 0.4, 45], [3.35, 6.35, 0.5, 30]];
  for (const [x, y, size, transparency] of SEEDS) cover.addShape('teardrop', { x, y, w: size, h: size, rotate: 135, fill: { color: C.accent1, transparency }, objectName: 'دانهٔ انار' });
  cover.addNotes('سفارش قطعی یعنی پرداخت‌شده یا تحویل‌شده و لغونشده. همهٔ مقایسه‌ها با دوره‌ای هم‌طول درست پیش از کمپین است.');

  let s = slide(insights[0]!.title, 'خلاصهٔ مدیریتی');
  stats(s, 1.65, [
    [`${spokenAmount(current.finalTotal)}`, 'فروش قطعی (تومان)', changeText(current.finalTotal, previous.finalTotal)],
    [formatNumber(current.finalOrders), 'سفارش قطعی', changeText(current.finalOrders, previous.finalOrders)],
    current.profit !== null
      ? [spokenAmount(current.profit), 'سود ناخالص (تومان)', previous.profit !== null ? changeText(current.profit, previous.profit) : '']
      : [spokenAmount(averageOrder(current)), 'میانگین هر سفارش (تومان)', changeText(averageOrder(current), averageOrder(previous))],
    [formatNumber(current.buyers), 'خریدار', `${formatNumber(current.newBuyers)} نفر برای اولین بار`],
  ]);
  const pickOne = (area: CampaignInsight['area']) => insights.slice(1).find((item) => item.area === area);
  const summary = [insights[0], pickOne('customers'), pickOne('traffic'), pickOne('search')].filter((item): item is CampaignInsight => Boolean(item));
  const half = (INNER - 0.5) / 2;
  findings(s, summary.filter((_, index) => index % 2 === 0), { x: M + half + 0.5, y: 3.6, w: half, h: 3.1 });
  findings(s, summary.filter((_, index) => index % 2 === 1), { x: M, y: 3.6, w: half, h: 3.1 });

  const best = [...a.days].sort((x, y) => y.finalTotal - x.finalTotal)[0];
  s = slide(best && best.finalTotal > 0 ? `${jalaliDay(best.day)} با ${spokenAmount(best.finalTotal)} تومان بهترین روز کمپین بود` : 'فروش قطعی در روزهای کمپین', 'روز بر اساس زمان ثبت سفارش است.');
  const dayLabels = a.days.map((day) => jalaliDay(day.day));
  overTime(s, 'bar', dayLabels, a.days.map((day) => million(day.finalTotal)), a.days.map((day) => million(day.previousFinalTotal)), 'فروش قطعی، میلیون تومان', 'فروش قطعی هر روز کمپین در کنار روز متناظر دورهٔ قبل', { x: M, y: 1.55, w: INNER, h: 4 });
  stats(s, 5.7, [
    [spokenAmount(averageOrder(current)), 'میانگین هر سفارش (تومان)'], [formatNumber(current.registeredOrders - current.finalOrders), 'سفارش هنوز قطعی‌نشده'],
    [formatNumber(current.cancelledOrders), 'سفارش لغوشده'], [formatNumber(current.units), 'کالای فروخته‌شده'],
  ].map(([value, label]) => [value!, label!]));

  const phoneShare = share(current.phoneTotal, current.finalTotal);
  s = slide(current.finalTotal ? `${percent(Math.max(phoneShare, 100 - phoneShare))} فروش از ${phoneShare >= 50 ? 'گوشی موبایل' : 'کالای غیر گوشی'} بود` : 'ترکیب فروش', 'تخفیف و کارمزد هر سفارش بین کالاهایش پخش شده است.');
  ranked(s, a.categories.slice(0, 7).map((row) => ({ label: row.label, value: million(row.total) })), 'دسته‌ها، میلیون تومان', 'فروش قطعی دسته‌ها', { x: M + half + 0.5, y: 1.6, w: half, h: 5 });
  ranked(s, a.payments.slice(0, 5).map((row) => ({ label: row.label, value: million(row.total) })), 'روش پرداخت، میلیون تومان', 'فروش قطعی بر اساس روش پرداخت', { x: M, y: 1.6, w: half, h: 5 });

  if (a.products.length) {
    s = slide(`«${short(a.products[0]!.label, 48)}» پرفروش‌ترین کالا بود`, 'رنگ‌های یک کالا یک ردیف‌اند.');
    table(s, ['کالا', 'تعداد', 'فروش (تومان)', 'سهم از فروش', 'دورهٔ قبل (تومان)'], a.products.slice(0, 10).map((row) => [
      short(row.label, 62), formatNumber(row.units), formatNumber(row.total), percent(share(row.total, current.finalTotal), 1), row.previousTotal ? formatNumber(row.previousTotal) : '—',
    ]), [5.6, 0.9, 1.9, 1.4, 1.9], { x: M, y: 1.6, w: INNER });
  }

  if (a.customers.length) {
    const top3 = share(a.customers.slice(0, 3).reduce((sum, row) => sum + row.total, 0), current.finalTotal);
    s = slide(a.customers.length > 3 ? `سه خریدار اول ${percent(top3)} فروش را ساختند` : `${formatNumber(current.buyers)} نفر در کمپین خرید کردند`, 'نام خریداران در این اسلاید هست؛ پیش از نمایش بیرون از شرکت، آن را حذف کنید.');
    ranked(s, a.customers.slice(0, 8).map((row) => ({ label: row.name || row.storeName || 'بدون نام', value: million(row.total) })), 'خرید قطعی، میلیون تومان', 'بزرگ‌ترین خریداران کمپین', { x: M + 4.6, y: 1.6, w: INNER - 4.6, h: 5.1 });
    stat(s, M, 1.85, 4.1, formatNumber(current.newBuyers), 'خریدار تازه', `${percent(share(current.newBuyers, current.buyers))} خریداران`);
    stat(s, M, 3.6, 4.1, formatNumber(current.signups), 'ثبت‌نام تازه', changeText(current.signups, previous.signups));
    stat(s, M, 5.35, 4.1, spokenAmount(current.buyers ? current.finalTotal / current.buyers : 0), 'میانگین خرید هر نفر (تومان)');
  }

  s = slide(of('traffic').find((item) => item.title.includes('سبد'))?.title ?? 'مسیر بازدید تا خرید', 'افراد یکتا، شمارش خود سایت. بخشی از بازدیدکنندگان ناشناس می‌توانند ربات باشند.');
  const visits = a.behaviour.steps[0]?.people ?? 0;
  // Signing in is not a stage everyone passes through, so the next stage is measured from the visit.
  const before = (index: number) => a.behaviour.steps.slice(0, index).findLast((step) => step.key !== 'logged_in')?.people ?? 0;
  table(s, ['مرحله', 'نفر', 'از همهٔ بازدیدکنندگان', 'از مرحلهٔ قبل', ...(a.behaviour.comparable ? ['دورهٔ قبل (نفر)'] : [])], a.behaviour.steps.map((step, index) => [
    step.label, formatNumber(step.people), percent(share(step.people, visits), 1), before(index) ? percent(share(step.people, before(index)), 1) : '—', ...(a.behaviour.comparable ? [formatNumber(step.previousPeople)] : []),
  ]), [3.4, 1.2, 2, 1.6, ...(a.behaviour.comparable ? [1.6] : [])], { x: M + 4.9, y: 1.6, w: INNER - 4.9 }, 0.55);
  text(s, 'کالاهای پربازدید', { x: M, y: 1.6, w: 4.4, h: 0.35, fontSize: 16, bold: true, color: C.text2 });
  s.addText(a.behaviour.viewed.slice(0, 6).flatMap((row, index, list) => [
    ...runs(short(row.title, 46), { fontSize: 13, breakLine: true }),
    ...runs(`${formatNumber(row.viewers)} بیننده، ${formatNumber(row.buyers)} خریدار`, { fontSize: 12, bold: true, color: C.accent1, breakLine: index < list.length - 1, paraSpaceAfter: 8 }),
  ]), { x: M, y: 2.05, w: 4.4, h: 4.6, isTextBox: true, margin: 0, valign: 'top', ...fa });

  if (a.cdn) {
    const { current: now, previous: before } = a.cdn;
    s = slide(of('traffic').find((item) => item.title.includes('آروان'))?.title ?? `${formatNumber(now.visitors)} بازدیدکننده در آروان`, `گزارش CDN آروان برای ${a.cdn.domain}. روز آروان از ۳:۳۰ بامداد شروع می‌شود.`);
    overTime(s, 'line', dayLabels, now.days.map((day) => day.visitors), before && now.days.map(({ day }) => before.days.find((row) => row.day === dayBefore(day, a.dayCount))?.visitors ?? null), 'بازدیدکنندهٔ روزانه (آروان)', 'بازدیدکنندهٔ روزانهٔ آروان', { x: M, y: 1.55, w: INNER, h: 4 });
    const requests = now.countries.reduce((sum, row) => sum + row.requests, 0);
    const answers = now.statuses.reduce((sum, row) => sum + row.count, 0);
    stats(s, 5.7, [
      [formatNumber(now.visitors), 'بازدیدکننده'] as [string, string],
      ...(now.requests !== null ? [[spokenAmount(now.requests), 'درخواست'] as [string, string]] : []),
      ...(now.requests && now.savedRequests !== null ? [[percent(share(now.savedRequests, now.requests), 1), 'پاسخ از کش'] as [string, string]] : []),
      ...(now.countries[0] ? [[percent(share(now.countries[0].requests, requests)), `درخواست از ${countryLabel(now.countries[0])} (۳۰ روز)`] as [string, string]] : []),
      ...(answers ? [[percent(share(now.statuses.find((row) => row.group === '5xx')?.count ?? 0, answers), 2), 'خطای سرور'] as [string, string]] : []),
    ]);
  }

  const google = a.sources.find((row) => row.source === 'google');
  if (a.search.current) {
    const now = searchTotals(a.search.current);
    const before = a.search.previous ? searchTotals(a.search.previous) : null;
    s = slide(of('search').find((item) => item.title.includes('کلیک'))?.title ?? 'سایت در گوگل', `منبع: Google Search Console.${a.search.previous && a.search.previous.days.length !== a.search.current.days.length ? ` گوگل از دورهٔ قبل ${formatNumber(a.search.previous.days.length)} روز داده دارد؛ درصدها میانگین هر روز است.` : ''}`);
    stats(s, 1.6, [
      [formatNumber(now.clicks), 'کلیک', before ? describeChange(searchChange(a.search, 'clicks')) : ''], [formatNumber(now.impressions), 'نمایش', before ? describeChange(searchChange(a.search, 'impressions')) : ''],
      [percent(now.ctr * 100, 1), 'نرخ کلیک', before ? `دورهٔ قبل ${percent(before.ctr * 100, 1)}` : ''], [now.position.toLocaleString('fa-IR', { maximumFractionDigits: 1 }), 'میانگین رتبه', before ? `دورهٔ قبل ${before.position.toLocaleString('fa-IR', { maximumFractionDigits: 1 })}` : ''],
    ]);
    overTime(s, 'line', a.search.current.days.map((row) => jalaliDay(row.key)), a.search.current.days.map((row) => row.clicks), null, 'کلیک روزانه', 'کلیک روزانهٔ گوگل', { x: M + half + 0.5, y: 3.4, w: half, h: 3.4 });
    table(s, ['جست‌وجو', 'کلیک', 'نمایش', 'رتبه'], a.search.current.queries.slice(0, 7).map((row) => [short(row.key, 32) + (isBrandQuery(row.key) ? ' (نام ما)' : ''), formatNumber(row.clicks), formatNumber(row.impressions), row.position.toLocaleString('fa-IR', { maximumFractionDigits: 1 })]), [3.2, 0.9, 1, 0.8], { x: M, y: 3.45, w: half }, 0.4);
  } else {
    s = slide(google?.orders ? `گوگل ${spokenAmount(google.total)} تومان فروش آورد` : 'در این کمپین سفارش قطعی از گوگل ثبت نشد', 'گزارش سرچ کنسول هنوز به تحلیل اضافه نشده است.');
    stats(s, 1.65, [
      [spokenAmount(google?.total ?? 0), 'فروش از گوگل (تومان)', changeText(google?.total ?? 0, google?.previousTotal ?? 0)], [formatNumber(google?.orders ?? 0), 'سفارش از گوگل'],
      [formatNumber(a.catalog.sitemapUrls), 'آدرس معرفی‌شده به گوگل'], [percent(share(a.catalog.withDescription, a.catalog.live)), 'کالای دارای توضیح', `از ${formatNumber(a.catalog.live)} کالای فعال`],
    ]);
    findings(s, of('search'), { x: M, y: 3.65, w: INNER, h: 1.6 });
    text(s, 'کلیک، نمایش، رتبه و عبارت‌های جست‌وجو در این فایل نیست، چون گزارش سرچ کنسول اضافه نشده است.', { x: M, y: 5.5, w: INNER, h: 0.6, fontSize: 14 });
  }

  const known = a.sources.filter((row) => row.total > 0);
  const channel = known.find((row) => row.source !== 'direct');
  s = slide(channel ? `${channel.label} بزرگ‌ترین منبع شناخته‌شدهٔ فروش بود` : 'کانال‌های ورود و پیام‌ها', 'منبع هر سفارش اولین ورود مشتری با همان مرورگر است. سفارش بعد از پیام لزوماً به‌خاطر پیام نیست.');
  ranked(s, known.slice(0, 6).map((row) => ({ label: row.label, value: million(row.total) })), 'فروش قطعی بر اساس منبع ورود، میلیون تومان', 'فروش بر اساس منبع ورود', { x: M + half + 0.5, y: 1.6, w: half, h: 5 });
  const messages = [...a.sms.map((row) => [short(row.body.replace(/\s+/g, ' '), 38), formatNumber(row.sent), formatNumber(row.ordered)]), ...a.messages.map((row) => [row.label, formatNumber(row.sent), formatNumber(row.ordered)])].slice(0, 10);
  if (messages.length) table(s, ['پیام', 'ارسال', 'سفارش تا ۳ روز'], messages, [3.4, 0.9, 1.4], { x: M, y: 1.7, w: half });
  else text(s, 'در این دوره پیامی فرستاده نشده است.', { x: M, y: 1.7, w: half, h: 0.4 });

  const cost = campaignCost(a);
  const extra = extraProfit(a);
  const extraSales = current.finalTotal - previous.finalTotal;
  s = slide(of('finance').at(-1)?.title ?? 'سود و هزینه', 'سود یعنی مبلغ سفارش منهای کارمزد تماس پی و قیمت خرید ثبت‌شده روی همان سفارش.');
  ranked(s, [
    ...(current.profit !== null && previous.profit !== null
      ? [{ label: 'سود دورهٔ قبل', value: million(previous.profit) }, { label: 'سود کمپین', value: million(current.profit) }]
      : [{ label: 'فروش دورهٔ قبل', value: million(previous.finalTotal) }, { label: 'فروش کمپین', value: million(current.finalTotal) }]),
    ...(cost !== null ? [{ label: 'هزینهٔ کمپین', value: million(cost) }] : []),
  ], 'میلیون تومان', 'دو دوره و هزینهٔ کمپین کنار هم', { x: M + 4.6, y: 1.6, w: INNER - 4.6, h: 3 });
  if (current.profit !== null) stat(s, M, 1.7, 4.1, percent(share(current.profit, current.finalTotal), 1), 'حاشیهٔ سود', previous.profit !== null ? `دورهٔ قبل ${percent(share(previous.profit, previous.finalTotal), 1)}` : '', 1.55);
  else stat(s, M, 1.7, 4.1, spokenAmount(extraSales), 'فروش بیشتر از دورهٔ قبل (تومان)', '', 1.55);
  if (extra !== null) stat(s, M, 3.45, 4.1, spokenAmount(cost === null ? extra : extra - cost), cost === null ? 'سود بیشتر از دورهٔ قبل (تومان)' : 'سود اضافه پس از هزینه (تومان)');
  else if (cost !== null && extraSales > 0) stat(s, M, 3.45, 4.1, percent(share(cost, extraSales), 1), 'هزینه به فروش اضافه');
  findings(s, of('finance'), { x: M, y: 5.3, w: INNER, h: 1.5 });
  if (cost === null) text(s, 'هزینهٔ سفر و تبلیغات وارد نشده است؛ سودآوری نهایی قابل قضاوت نیست.', { x: M + 4.6, y: 4.65, w: INNER - 4.6, h: 0.4, fontSize: 13 });

  if (a.draw) {
    s = slide(`${formatNumber(a.points.participants)} نفر در جدول امتیاز رقابت کردند`, 'مبلغ شارژ برندهٔ قرعه از خرید غیرموبایلی خودش حساب شده است.');
    stats(s, 1.7, [[formatNumber(a.points.total), 'مجموع امتیازها'], [formatNumber(a.points.top), 'بیشترین امتیاز'], [formatNumber(a.draw.entrants), 'نفر در قرعه‌کشی']]);
    const prize = (x: number, heading: string, name: string, detail: string) => {
      s.addShape('roundRect', { x, y: 3.7, w: half, h: 2.6, rectRadius: 0.08, fill: { color: C.text2 }, objectName: heading });
      text(s, heading, { x: x + 0.35, y: 4, w: half - 0.7, h: 0.35, fontSize: 14, color: C.background2 });
      text(s, name, { x: x + 0.35, y: 4.45, w: half - 0.7, h: 0.7, fontSize: 28, bold: true, color: C.background1, valign: 'middle' });
      text(s, detail, { x: x + 0.35, y: 5.3, w: half - 0.7, h: 0.6, fontSize: 14, color: C.background2 });
    };
    prize(M + half + 0.5, 'نفر اول جدول', a.draw.first ?? '—', a.yalda ? 'سفر کیش برای دو نفر' : 'جایزهٔ نفر اول');
    prize(M, 'برندهٔ قرعه‌کشی', a.draw.lottery ?? '—', a.draw.credit ? `${formatNumber(a.draw.credit)} تومان شارژ کیف پول` : 'جایزهٔ قرعه‌کشی');
  }

  const next = campaignRecommendations(a).slice(0, 6);
  s = slide(`${formatNumber(next.length)} کار برای کمپین بعدی`, 'هر پیشنهاد به عددی در همین فایل وصل است.');
  next.forEach((item, index) => {
    const x = index % 2 === 0 ? M + half + 0.5 : M;
    const y = 1.7 + Math.floor(index / 2) * 1.75;
    s.addText(formatNumber(index + 1), { shape: 'ellipse', x: x + half - 0.55, y, w: 0.55, h: 0.55, margin: 0, align: 'center', valign: 'middle', fontSize: 16, bold: true, color: C.background1, fill: { color: C.accent1 }, objectName: `شمارهٔ ${index + 1}` });
    text(s, item.title, { x, y: y + 0.08, w: half - 0.75, h: 0.4, fontSize: 16, bold: true, color: C.text2 });
    text(s, item.text, { x, y: y + 0.55, w: half - 0.75, h: 1.05, fontSize: 13 });
  });

  s = slide('این عددها چطور حساب شده‌اند', 'تعریف‌ها و منبع‌ها');
  table(s, ['عدد', 'تعریف و منبع'], [
    ['فروش قطعی', 'سفارش پرداخت‌شده یا تحویل‌شده و لغونشده؛ تاریخ از زمان ثبت سفارش است.'],
    ['دورهٔ قبل', `${jalaliDay(isoDay(a.previous.from))} تا ${jalaliDay(isoDay(a.previous.to))}؛ هم‌طول و درست پیش از کمپین. اثر فصل و مناسبت‌ها جدا نشده است.`],
    ['سود ناخالص', 'مبلغ سفارش منهای کارمزد تماس پی و قیمت خرید ثبت‌شده؛ هزینهٔ ارسال و نیروی کار در آن نیست.'],
    ['بازدید', a.cdn ? 'آروان همهٔ درخواست‌ها را می‌شمارد؛ مسیر خرید شمارش خود سایت در مرورگر است.' : 'شمارش خود سایت در مرورگر؛ گزارش آروان در دسترس نبود.'],
    ['منبع ورود', 'اولین منبعی که مشتری را با همان مرورگر به سایت آورد.'],
    ['گوگل', a.search.current ? `سرچ کنسول، ${jalaliDay(a.search.current.from)} تا ${jalaliDay(a.search.current.to)}.` : 'گزارش سرچ کنسول اضافه نشده؛ فقط سفارش‌های آمده از گوگل شمرده شده است.'],
    ...(a.inStore ? [['فروش حضوری', `${formatNumber(a.inStore.invoices)} فاکتور سپیدار به مبلغ ${spokenAmount(a.inStore.total)} تومان در همین روزها؛ در عددهای این فایل جمع نشده است.`]] : []),
  ], [1.6, 8.4], { x: M, y: 1.65, w: INNER }, 0.55, true);

  return applyTheme(await pres.write({ outputType: 'arraybuffer' }) as ArrayBuffer);
}

/** pptxgenjs always writes Office's own palette; the deck's colours and its Persian font go in here. */
async function applyTheme(deck: ArrayBuffer): Promise<ArrayBuffer> {
  const zip = await JSZip.loadAsync(deck);
  const part = 'ppt/theme/theme1.xml';
  const xml = await zip.file(part)!.async('string');
  const scheme = `<a:clrScheme name="${THEME.name}">${Object.entries(THEME.colors).map(([slot, hex]) => `<a:${slot}><a:srgbClr val="${hex}"/></a:${slot}>`).join('')}</a:clrScheme>`;
  zip.file(part, xml.replace(/<a:clrScheme\b[\s\S]*?<\/a:clrScheme>/, scheme).replace(/<a:cs typeface=""/g, `<a:cs typeface="${THEME.font}"`));
  // Slide numbers follow the deck's language only when their field says so.
  for (const name of Object.keys(zip.files).filter((file) => /^ppt\/slideLayouts\/slideLayout\d+\.xml$/.test(file))) {
    zip.file(name, (await zip.file(name)!.async('string')).replace(/(type="slidenum">\s*<a:rPr[^>]*?)lang="en-US"/g, '$1lang="fa-IR"'));
  }
  for (const name of Object.keys(zip.files)) if (zip.files[name]!.dir) delete zip.files[name];
  return zip.generateAsync({ type: 'arraybuffer', compression: 'DEFLATE' });
}
