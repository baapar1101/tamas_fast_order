import { useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { changePercent, formatNumber, jalaliDay } from '@tamas/shared';
import { formatCompact, smoothPath } from '../pages/dashboard-charts';

/* Charts of the campaign analysis. Marks, colours and tooltips are the
   dashboard's (dashboard-page.css, validated dataviz palette): the campaign
   wears the accent, the comparison period the neutral grey. */

function useWidth(): [React.RefObject<HTMLDivElement | null>, number] {
  const ref = useRef<HTMLDivElement>(null);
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

function axisTicks(max: number, count = 4): number[] {
  if (max <= 0) return [0, 1];
  const raw = max / count;
  const power = 10 ** Math.floor(Math.log10(raw));
  const step = Math.max(1, [1, 2, 2.5, 5, 10].map((m) => m * power).find((s) => s >= raw) ?? raw);
  const ticks = [0];
  while (ticks.at(-1)! < max) ticks.push(ticks.at(-1)! + step);
  return ticks;
}

export function ComparisonLegend() {
  return (
    <div className="dash-legend">
      <span className="dash-legend-item"><i className="dash-key" aria-hidden="true" />کمپین</span>
      <span className="dash-legend-item"><i className="dash-key dash-key--previous" aria-hidden="true" />دورهٔ قبل، همان روز</span>
    </div>
  );
}

/** One value per campaign day beside the same day of the comparison period. Time runs right to left. */
export function DayChart({ days, values, previous, kind, label, unit }: {
  /** A null day is one the source no longer has. */
  days: string[]; values: number[]; previous: Array<number | null> | null; kind: 'bars' | 'lines'; label: string; unit: string;
}) {
  const [ref, width] = useWidth();
  const gradientId = useId();
  const [focus, setFocus] = useState<number | null>(null);
  const height = 260;
  const margin = { top: 12, right: 56, bottom: 28, left: 8 };
  const plotW = Math.max(0, width - margin.left - margin.right);
  const baseline = height - margin.bottom;
  const ticks = axisTicks(Math.max(0, ...values, ...(previous ?? []).map((value) => value ?? 0)));
  const slot = plotW / Math.max(1, days.length);
  const x = (index: number) => width - margin.right - slot * (index + 0.5);
  const y = (value: number) => baseline - (value / ticks.at(-1)!) * (baseline - margin.top);
  const bar = Math.max(2, Math.min(18, (slot - 6) / (previous ? 2 : 1)));
  // Every label would collide on a phone.
  const every = Math.max(1, Math.ceil(46 / Math.max(1, slot)));

  const pick = (event: PointerEvent<SVGSVGElement>) => {
    const px = event.clientX - event.currentTarget.getBoundingClientRect().left;
    setFocus(Math.max(0, Math.min(days.length - 1, Math.floor((width - margin.right - px) / slot))));
  };
  const onKey = (event: KeyboardEvent<SVGSVGElement>) => {
    if (event.key === 'Escape') setFocus(null);
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault();
    setFocus((now) => Math.max(0, Math.min(days.length - 1, (now ?? (event.key === 'ArrowLeft' ? -1 : days.length)) + (event.key === 'ArrowLeft' ? 1 : -1))));
  };
  const path = (list: Array<number | null>) => smoothPath(list.flatMap((value, index) => (value === null ? [] : [{ x: x(index), y: y(value) }])));
  const column = (left: number, value: number, className: string, key: string) => value > 0
    && <path key={key} className={className} d={`M${left},${baseline}V${y(value) + Math.min(3, baseline - y(value))}q0,-3 3,-3h${Math.max(0, bar - 6)}q3,0 3,3V${baseline}Z`} />;

  return (
    <div className="ca-chart" ref={ref}>
      {width > 0 && (
        <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} style={{ direction: 'ltr' }} role="img" tabIndex={0}
          aria-label={`${label}، روز به روز. با کلیدهای جهت بین روزها حرکت کنید.`}
          onPointerMove={pick} onPointerLeave={() => setFocus(null)} onKeyDown={onKey} onBlur={() => setFocus(null)}>
          <defs><linearGradient id={gradientId} x1="0" x2="0" y1="0" y2="1"><stop offset="0%" className="dash-trend__wash-top" /><stop offset="100%" className="dash-trend__wash-bottom" /></linearGradient></defs>
          {ticks.map((tick) => (
            <g key={tick}>
              <line x1={margin.left} x2={width - margin.right} y1={y(tick)} y2={y(tick)} className={tick === 0 ? 'dash-axis' : 'dash-grid'} />
              <text x={width - margin.right + 8} y={y(tick)} className="dash-tick" dominantBaseline="middle">{formatCompact(tick)}</text>
            </g>
          ))}
          {focus !== null && <rect x={x(focus) - slot / 2} y={margin.top} width={slot} height={baseline - margin.top} className="ca-focus" />}
          {days.map((day, index) => index % every === 0 && (
            <text key={day} x={x(index)} y={height - 8} className="dash-tick" textAnchor="middle">{jalaliDay(day, slot * every > 60 ? { day: 'numeric', month: 'short' } : { day: 'numeric' })}</text>
          ))}
          {kind === 'bars' ? days.map((day, index) => (
            <g key={day}>
              {column(previous ? x(index) - bar - 1 : x(index) - bar / 2, values[index]!, 'ca-bar', 'now')}
              {previous && column(x(index) + 1, previous[index] ?? 0, 'ca-bar ca-bar--previous', 'before')}
            </g>
          )) : (
            <>
              {previous && <path d={path(previous)} className="dash-trend__previous" />}
              <path d={`${path(values)}L${x(days.length - 1)},${baseline}L${x(0)},${baseline}Z`} fill={`url(#${gradientId})`} />
              <path d={path(values)} className="dash-trend__current" />
              {focus !== null && previous?.[focus] != null && <circle cx={x(focus)} cy={y(previous[focus])} r={4} className="dash-dot dash-dot--muted" />}
              {focus !== null && <circle cx={x(focus)} cy={y(values[focus]!)} r={5} className="dash-dot" />}
            </>
          )}
        </svg>
      )}
      {focus !== null && (
        <div className="dash-tip" role="status" style={{ left: Math.min(Math.max(x(focus), 84), width - 84) }}>
          <span className="dash-tip__title">{jalaliDay(days[focus]!, { weekday: 'long', day: 'numeric', month: 'long' })}</span>
          <span className="dash-tip__row"><i className="dash-key" aria-hidden="true" /><strong>{formatNumber(values[focus]!)}</strong><span>{unit}</span></span>
          {previous && <span className="dash-tip__row"><i className="dash-key dash-key--previous" aria-hidden="true" /><strong>{previous[focus] == null ? '—' : formatNumber(previous[focus])}</strong><span>دورهٔ قبل</span></span>}
        </div>
      )}
      <table className="a-sr-only" data-excel-export="off">
        <caption>{label}</caption>
        <thead><tr><th scope="col">روز</th><th scope="col">کمپین</th>{previous && <th scope="col">دورهٔ قبل</th>}</tr></thead>
        <tbody>{days.map((day, index) => <tr key={day}><th scope="row">{jalaliDay(day)}</th><td>{formatNumber(values[index]!)}</td>{previous && <td>{previous[index] == null ? '—' : formatNumber(previous[index])}</td>}</tr>)}</tbody>
      </table>
    </div>
  );
}

/** Orders by hour of the day. */
export function HourChart({ hours }: { hours: number[] }) {
  const max = Math.max(1, ...hours);
  return (
    <div className="ca-hours" role="img" aria-label={`سفارش در ساعت‌های شبانه‌روز: ${hours.map((value, hour) => (value ? `ساعت ${formatNumber(hour)}، ${formatNumber(value)} سفارش` : '')).filter(Boolean).join('؛ ')}`}>
      {hours.map((value, hour) => (
        <span key={hour} className="ca-hour" title={`ساعت ${formatNumber(hour)}: ${formatNumber(value)} سفارش`}>
          <span className="ca-hour-plot"><i style={{ height: `${(value / max) * 100}%` }} /></span>
          <small>{hour % 3 === 0 ? formatNumber(hour) : ''}</small>
        </span>
      ))}
    </div>
  );
}

export function Change({ now, before }: { now: number; before: number }) {
  const change = changePercent(now, before);
  if (change === null) return <span className="ca-change">{now > 0 ? 'در دورهٔ قبل نبود' : '—'}</span>;
  return <ChangeText change={change} />;
}

export function ChangeText({ change }: { change: number }) {
  if (Math.abs(change) < 0.5) return <span className="ca-change">بدون تغییر</span>;
  return (
    <span className={`ca-change ${change > 0 ? 'ca-change--up' : 'ca-change--down'}`}>
      <span aria-hidden="true">{change > 0 ? '▲' : '▼'}</span> {formatNumber(Math.round(Math.abs(change)))}٪ {change > 0 ? 'بیشتر' : 'کمتر'}
    </span>
  );
}

export interface BarRow { key: string; label: string; value: number; text: string; note?: React.ReactNode }

/** Ranked horizontal bars with the value written beside each one. */
export function BarList({ rows, empty }: { rows: BarRow[]; empty: string }) {
  const max = Math.max(1, ...rows.map((row) => row.value));
  if (!rows.length) return <p className="a-hint">{empty}</p>;
  return (
    <ul className="ca-bars">
      {rows.map((row) => (
        <li key={row.key}>
          <span className="ca-bars-label" title={row.label}>{row.label}</span>
          <span className="ca-bars-value">{row.text}</span>
          <span className="ca-bars-track" aria-hidden="true"><i style={{ width: `${Math.max(row.value > 0 ? 1 : 0, (row.value / max) * 100)}%` }} /></span>
          {row.note && <span className="ca-bars-note">{row.note}</span>}
        </li>
      ))}
    </ul>
  );
}
