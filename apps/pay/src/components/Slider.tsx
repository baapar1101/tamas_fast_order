import { useEffect, useRef, type CSSProperties } from 'react';
import { glideValue } from '../lib/planPreview';

export const calm = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/** Calls `frame` with 0→1 over `ms`; returns a stop function. */
export function animate(ms: number, frame: (progress: number) => void, done?: () => void): () => void {
  let id = 0;
  let start = 0;
  const tick = (now: number) => {
    start ||= now;
    const progress = Math.min(1, (now - start) / ms);
    frame(progress);
    if (progress < 1) id = requestAnimationFrame(tick);
    else done?.();
  };
  id = requestAnimationFrame(tick);
  return () => cancelAnimationFrame(id);
}

interface Stop { value: number; label: string }

export function Slider({ id, label, output, min, max, step = 1, value, stops, onChange }: {
  id: string; label: string; output: string; min: number; max: number; step?: number; value: number; stops: Stop[]; onChange: (value: number) => void;
}) {
  const glide = useRef<() => void>(undefined);
  useEffect(() => () => glide.current?.(), []);
  const at = (point: number) => ({ '--at': Math.min(1, Math.max(0, (point - min) / (max - min))) }) as CSSProperties;
  const go = (target: number) => {
    glide.current?.();
    if (calm()) onChange(target);
    else glide.current = animate(350, (t) => onChange(glideValue(value, target, t, step)));
  };
  return (
    <div className="pl-slider" style={at(value)}>
      <div className="pl-slider__head"><label htmlFor={id}>{label}</label><output htmlFor={id}>{output}</output></div>
      <input id={id} type="range" min={min} max={max} step={step} value={value} aria-valuetext={output}
        onChange={(event) => { glide.current?.(); onChange(Number(event.target.value)); }} />
      <div className="pl-stops">
        {stops.map((stop) => (
          <button key={stop.value} type="button" style={at(stop.value)} className={stop.value === value ? 'is-on' : ''}
            aria-label={`${label}: ${stop.label}`} onClick={() => go(stop.value)}>{stop.label}</button>
        ))}
      </div>
    </div>
  );
}
