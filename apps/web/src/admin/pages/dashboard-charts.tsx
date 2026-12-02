import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { formatNumber, type DashboardStats } from '@tamas/shared';

/* Dashboard charts. Method: the dataviz skill. Curved (monotone) lines that never
   overshoot the data, 2px strokes, a 10%-ish wash under single series, solid
   hairline grids, a crosshair + tooltip on every plot, and validated colours
   (see dashboard-page.css for the tokens). */

type Point = { x: number; y: number };

/** Monotone cubic (Fritsch–Carlson): smooth like a spline, but it never dips
 *  below or peaks above the real values the way a plain Bézier curve does. */
export function smoothPath(points: Point[]): string {
  const n = points.length;
  if (n === 0) return '';
  if (n === 1) return `M${points[0]!.x},${points[0]!.y}`;
  if (n === 2) return `M${points[0]!.x},${points[0]!.y}L${points[1]!.x},${points[1]!.y}`;
  const dx: number[] = [];
  const slope: number[] = [];
  for (let i = 0; i < n - 1; i++) {
    dx.push(points[i + 1]!.x - points[i]!.x);
    slope.push((points[i + 1]!.y - points[i]!.y) / (dx[i] || 1));
  }
  const tangent: number[] = [slope[0]!];
  for (let i = 1; i < n - 1; i++) {
    const a = slope[i - 1]!;
    const b = slope[i]!;
    if (a * b <= 0) tangent.push(0);
    else {
      const w1 = 2 * dx[i]! + dx[i - 1]!;
      const w2 = dx[i]! + 2 * dx[i - 1]!;
      tangent.push((w1 + w2) / (w1 / a + w2 / b));
    }
  }
  tangent.push(slope[n - 2]!);
  let d = `M${points[0]!.x},${points[0]!.y}`;
  for (let i = 0; i < n - 1; i++) {
    const p = points[i]!;
    const q = points[i + 1]!;
    const h = dx[i]! / 3;
    d += `C${p.x + h},${p.y + tangent[i]! * h} ${q.x - h},${q.y - tangent[i + 1]! * h} ${q.x},${q.y}`;
  }
  return d;
}

/** Width of an element in CSS pixels, kept current on resize. */
function useWidth<T extends HTMLElement>(): [React.RefObject<T | null>, number] {
  const ref = useRef<T>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    setWidth(el.clientWidth);
    const observer = new ResizeObserver(() => setWidth(el.clientWidth));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  return [ref, width];
}

/** Clean axis steps: 1, 2, 2.5 or 5 × 10ⁿ, at most `count` gridlines. */
function niceTicks(max: number, count = 4): number[] {
  if (max <= 0) return [0];
  const raw = max / count;
  const power = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * power).find((s) => s >= raw) ?? raw;
  const ticks: number[] = [];
  for (let v = 0; v <= max + step * 0.001; v += step) ticks.push(v);
  if (ticks[ticks.length - 1]! < max) ticks.push(ticks[ticks.length - 1]! + step);
  return ticks;
}

export function formatCompact(value: number): string {
  return new Intl.NumberFormat('fa-IR', { notation: 'compact', maximumFractionDigits: 1 }).format(Math.round(value));
}

function monthLabel(month: string): string {
  const date = new Date(month);
  return Number.isNaN(date.getTime()) ? month : date.toLocaleDateString('fa-IR', { month: 'long' });
}

function dayLabel(day: string): string {
  const date = new Date(day);
  return Number.isNaN(date.getTime()) ? day : date.toLocaleDateString('fa-IR', { day: 'numeric', month: 'long' });
}

/* ------------------------------------------------------------------ */
/* Meter: one ratio against its whole, drawn as a ring.                */
/* ------------------------------------------------------------------ */
export function ActiveMeter({ active, total, loading }: { active: number; total: number; loading: boolean }) {
  const percent = total > 0 ? Math.round((active * 100) / total) : 0;
  const [shown, setShown] = useState(0);
  useEffect(() => {
    if (loading) return;
    const frame = requestAnimationFrame(() => setShown(percent));
    return () => cancelAnimationFrame(frame);
  }, [percent, loading]);
  const r = 54;
  const circumference = 2 * Math.PI * r;
  const label = loading ? 'سهم کالاهای فعال در حال دریافت است' : `سهم کالاهای فعال: ${formatNumber(percent)}٪، ${formatNumber(active)} از ${formatNumber(total)} کالا`;
  return (
    <figure className="dash-meter" role="img" aria-label={label}>
      <svg viewBox="0 0 128 128" width="100%" height="100%" aria-hidden="true">
        <circle className="dash-meter__track" cx="64" cy="64" r={r} />
        <circle
          className="dash-meter__fill"
          cx="64"
          cy="64"
          r={r}
          strokeDasharray={circumference}
          strokeDashoffset={circumference * (1 - shown / 100)}
          transform="rotate(-90 64 64)"
        />
      </svg>
      <figcaption className="dash-meter__text" aria-hidden="true">
        <strong>{loading ? '—' : `${formatNumber(percent)}٪`}</strong>
        <span>کالای فعال</span>
        {!loading && total > 0 && <small>{formatNumber(active)} از {formatNumber(total)}</small>}
      </figcaption>
    </figure>
  );
}

/* ------------------------------------------------------------------ */
/* Sparkline: a stat tile's trend, curved, with a hover readout.       */
/* ------------------------------------------------------------------ */
export function Sparkline({ values, days, format = formatNumber, name }: { values: number[]; days: string[]; format?: (n: number) => string; name: string }) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const gradientId = useId();
  const [hover, setHover] = useState<number | null>(null);
  const height = 48;
  const pad = 5;
  const data = values.length ? values : [0];
  const max = Math.max(1, ...data);
  const points = data.map((value, i) => ({
    // RTL: time runs right to left, so the newest day sits on the left.
    x: data.length === 1 ? width / 2 : width - pad - (i / (data.length - 1)) * Math.max(0, width - pad * 2),
    y: pad + (1 - value / max) * (height - pad * 2),
  }));
  const line = width ? smoothPath(points) : '';
  const area = line ? `${line}L${points[points.length - 1]!.x},${height}L${points[0]!.x},${height}Z` : '';
  const last = points[points.length - 1];
  const active = hover !== null ? points[hover] : null;

  const pick = (event: PointerEvent<SVGSVGElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    const x = event.clientX - rect.left;
    let best = 0;
    for (let i = 1; i < points.length; i++) if (Math.abs(points[i]!.x - x) < Math.abs(points[best]!.x - x)) best = i;
    setHover(best);
  };

  return (
    <div className="dash-spark" ref={ref}>
      {width > 0 && (
        <svg
          width={width}
          height={height}
          viewBox={`0 0 ${width} ${height}`}
          role="img"
          aria-label={`روند ${name} در ${formatNumber(data.length)} روز اخیر`}
          onPointerMove={pick}
          onPointerLeave={() => setHover(null)}
        >
          <defs>
            <linearGradient id={gradientId} x1="0" x2="0" y1="0" y2="1">
              <stop offset="0%" className="dash-spark__wash-top" />
              <stop offset="100%" className="dash-spark__wash-bottom" />
            </linearGradient>
          </defs>
          <path d={area} fill={`url(#${gradientId})`} />
          <path d={line} className="dash-spark__line" />
          {active && <line x1={active.x} x2={active.x} y1={0} y2={height} className="dash-crosshair" />}
          {(active ?? last) && <circle cx={(active ?? last)!.x} cy={(active ?? last)!.y} r={4} className="dash-dot" />}
        </svg>
      )}
      {hover !== null && active && (
        <div className="dash-tip dash-tip--spark" style={{ left: Math.min(Math.max(active.x, 40), width - 40) }} role="status">
          <strong>{format(data[hover]!)}</strong>
          <span>{days[hover] ? dayLabel(days[hover]!) : ''}</span>
        </div>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Revenue trend: this year (accent, washed) against last year (grey). */
/* ------------------------------------------------------------------ */
export function RevenueTrend({ data }: { data: DashboardStats['monthlyRevenue'] }) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const gradientId = useId();
  const [hover, setHover] = useState<number | null>(null);
  const height = 280;
  // RTL: the value axis sits on the right and months run right to left.
  const margin = { top: 16, right: 64, bottom: 32, left: 12 };
  const plotW = Math.max(0, width - margin.left - margin.right);
  const plotH = height - margin.top - margin.bottom;
  const ticks = useMemo(() => niceTicks(Math.max(1, ...data.flatMap((d) => [d.current, d.previous]))), [data]);
  const top = ticks[ticks.length - 1]!;
  const x = (i: number) => width - margin.right - (data.length <= 1 ? plotW / 2 : (i / (data.length - 1)) * plotW);
  const y = (v: number) => margin.top + (1 - v / top) * plotH;
  const current = data.map((d, i) => ({ x: x(i), y: y(d.current) }));
  const previous = data.map((d, i) => ({ x: x(i), y: y(d.previous) }));
  const currentLine = width ? smoothPath(current) : '';
  const previousLine = width ? smoothPath(previous) : '';
  const baseline = margin.top + plotH;
  const area = currentLine ? `${currentLine}L${current[current.length - 1]!.x},${baseline}L${current[0]!.x},${baseline}Z` : '';
  const last = data.length - 1;
  const focus = hover ?? null;

  const pick = (event: PointerEvent<SVGSVGElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    const px = event.clientX - rect.left;
    let best = 0;
    for (let i = 1; i < current.length; i++) if (Math.abs(current[i]!.x - px) < Math.abs(current[best]!.x - px)) best = i;
    setHover(best);
  };
  const onKey = (event: KeyboardEvent<SVGSVGElement>) => {
    if (!data.length) return;
    // Months run right to left: ArrowLeft goes to the next month.
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      event.preventDefault();
      setHover((h) => Math.min(last, Math.max(0, (h ?? last) + (event.key === 'ArrowLeft' ? 1 : -1))));
    } else if (event.key === 'Escape') setHover(null);
  };

  if (data.length === 0) return null;
  const tipX = focus !== null ? current[focus]!.x : 0;

  return (
    <div className="dash-trend" ref={ref}>
      {width > 0 && (
        <svg
          width={width}
          height={height}
          viewBox={`0 0 ${width} ${height}`}
          style={{ direction: 'ltr' }}
          tabIndex={0}
          role="img"
          aria-label="روند ارزش سفارش‌ها در ماه‌های اخیر؛ امسال و سال قبل. با کلیدهای جهت بین ماه‌ها حرکت کنید."
          onPointerMove={pick}
          onPointerLeave={() => setHover(null)}
          onKeyDown={onKey}
          onBlur={() => setHover(null)}
        >
          <defs>
            <linearGradient id={gradientId} x1="0" x2="0" y1="0" y2="1">
              <stop offset="0%" className="dash-trend__wash-top" />
              <stop offset="100%" className="dash-trend__wash-bottom" />
            </linearGradient>
          </defs>
          {ticks.map((t) => (
            <g key={t}>
              <line x1={margin.left} x2={width - margin.right} y1={y(t)} y2={y(t)} className={t === 0 ? 'dash-axis' : 'dash-grid'} />
              <text x={width - margin.right + 10} y={y(t)} className="dash-tick" textAnchor="start" dominantBaseline="middle">
                {t === 0 ? '۰' : formatCompact(t)}
              </text>
            </g>
          ))}
          {data.map((d, i) => (
            <text key={d.month} x={x(i)} y={height - 8} className="dash-tick" textAnchor={i === 0 ? 'end' : i === last ? 'start' : 'middle'}>
              {monthLabel(d.month)}
            </text>
          ))}
          <path d={previousLine} className="dash-trend__previous" />
          <path d={area} fill={`url(#${gradientId})`} className="dash-trend__wash" />
          <path d={currentLine} className="dash-trend__current" />
          {focus !== null && <line x1={tipX} x2={tipX} y1={margin.top} y2={baseline} className="dash-crosshair" />}
          {focus !== null && <circle cx={previous[focus]!.x} cy={previous[focus]!.y} r={4} className="dash-dot dash-dot--muted" />}
          <circle cx={current[focus ?? last]!.x} cy={current[focus ?? last]!.y} r={focus !== null ? 5 : 4} className="dash-dot" />
          {focus === null && (
            <text x={current[last]!.x + 8} y={current[last]!.y - 12} className="dash-endlabel" textAnchor="start">
              {formatCompact(data[last]!.current)}
            </text>
          )}
        </svg>
      )}
      {focus !== null && (
        <div className="dash-tip" style={{ left: Math.min(Math.max(tipX, 90), width - 90) }} role="status">
          <span className="dash-tip__title">{monthLabel(data[focus]!.month)}</span>
          <span className="dash-tip__row">
            <i className="dash-key dash-key--current" aria-hidden="true" />
            <strong>{formatNumber(data[focus]!.current)}</strong>
            <span>امسال</span>
          </span>
          <span className="dash-tip__row">
            <i className="dash-key dash-key--previous" aria-hidden="true" />
            <strong>{formatNumber(data[focus]!.previous)}</strong>
            <span>سال قبل</span>
          </span>
        </div>
      )}
      <table className="a-sr-only" data-excel-export="off">
        <caption>ارزش سفارش‌ها به تومان</caption>
        <thead>
          <tr><th scope="col">ماه</th><th scope="col">امسال</th><th scope="col">سال قبل</th></tr>
        </thead>
        <tbody>
          {data.map((d) => (
            <tr key={d.month}><th scope="row">{monthLabel(d.month)}</th><td>{formatNumber(d.current)}</td><td>{formatNumber(d.previous)}</td></tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Sources: one whole split into parts — a tall segmented bar + list.  */
/* ------------------------------------------------------------------ */

/** Each channel keeps one validated palette slot, whatever its rank. */
const CHANNEL_SLOT: Record<string, number> = { direct: 1, google: 2, instagram: 3, telegram: 4, whatsapp: 5, eitaa: 6 };
const MAX_PARTS = 6;

type Part = { key: string; label: string; count: number; slot: number | 'other' };

export function SourceSplit({ sources }: { sources: DashboardStats['acquisitionSources'] }) {
  const [hover, setHover] = useState<string | null>(null);
  const total = sources.reduce((sum, s) => sum + s.count, 0);
  const parts = useMemo<Part[]>(() => {
    const sorted = [...sources].filter((s) => s.count > 0).sort((a, b) => b.count - a.count);
    let spare = 7;
    const slotOf = (id: string) => CHANNEL_SLOT[id] ?? (spare <= 8 ? spare++ : 'other');
    const head = sorted.slice(0, sorted.length > MAX_PARTS ? MAX_PARTS - 1 : MAX_PARTS).map((s) => ({ key: s.source, label: s.label, count: s.count, slot: slotOf(s.source) as Part['slot'] }));
    const tail = sorted.slice(head.length);
    const other = tail.reduce((sum, s) => sum + s.count, 0);
    return other > 0 ? [...head, { key: 'other', label: 'سایر کانال‌ها', count: other, slot: 'other' }] : head;
  }, [sources]);

  if (total === 0) return null;
  const share = (count: number) => Math.round((count / total) * 100);
  const lead = parts[0]!;

  return (
    <div className="dash-split">
      <p className="dash-split__lead">
        <strong>{formatNumber(share(lead.count))}٪</strong>
        <span>از {formatNumber(total)} سفارش از «{lead.label}» آمده است.</span>
      </p>
      <div className="dash-split__bar" role="img" aria-label={parts.map((p) => `${p.label}: ${formatNumber(share(p.count))}٪`).join('، ')}>
        {parts.map((p) => {
          const pct = (p.count / total) * 100;
          return (
            <span
              key={p.key}
              className={`dash-split__part dash-slot-${p.slot}${hover === p.key ? ' is-hover' : ''}${hover && hover !== p.key ? ' is-dim' : ''}`}
              style={{ flexGrow: p.count }}
              onPointerEnter={() => setHover(p.key)}
              onPointerLeave={() => setHover(null)}
              title={`${p.label}: ${formatNumber(p.count)} سفارش (${formatNumber(share(p.count))}٪)`}
            >
              {pct >= 12 && <b>{formatNumber(share(p.count))}٪</b>}
            </span>
          );
        })}
      </div>
      <ul className="dash-split__list">
        {parts.map((p) => (
          <li
            key={p.key}
            className={hover && hover !== p.key ? 'is-dim' : undefined}
            onPointerEnter={() => setHover(p.key)}
            onPointerLeave={() => setHover(null)}
          >
            <i className={`dash-split__swatch dash-slot-${p.slot}`} aria-hidden="true" />
            <span className="dash-split__name">{p.label}</span>
            <span className="dash-split__count">{formatNumber(p.count)}</span>
            <span className="dash-split__share">{formatNumber(share(p.count))}٪</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
