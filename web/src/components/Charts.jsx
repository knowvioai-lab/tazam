import { useState } from 'react';

/** Single-series column chart: one hue, 4px rounded data ends, 2px gaps, recessive axis, hover tooltip. */
export function Bars({ data, value, label, format = (v) => v, height = 160, color = '#A78BFA', title }) {
  const [hover, setHover] = useState(null);
  const vals = data.map(value);
  const max = Math.max(1, ...vals);
  const W = 100 / Math.max(1, data.length);
  return (
    <figure className="relative" aria-label={title}>
      <div className="relative flex items-end gap-[2px] border-b border-white/10" style={{ height }} onMouseLeave={() => setHover(null)}>
        {[0.5, 1].map((g) => <div key={g} className="absolute inset-x-0 border-t border-dashed border-white/[.06] pointer-events-none" style={{ bottom: `${g * 100}%` }} />)}
        {data.map((d, i) => (
          <div key={i} className="relative h-full flex items-end flex-1 cursor-default" onMouseEnter={() => setHover(i)} onTouchStart={() => setHover(i)}>
            <div className="w-full rounded-t-[4px] transition-opacity" style={{ height: `${(vals[i] / max) * 100}%`, minHeight: vals[i] ? 2 : 0, background: color, opacity: hover == null || hover === i ? 1 : 0.45 }} />
          </div>
        ))}
        {hover != null && (
          <div className="absolute -top-2 -translate-y-full px-2.5 py-1.5 rounded-lg bg-ink-600 border border-white/10 text-xs whitespace-nowrap pointer-events-none z-10 shadow-xl"
            style={{ left: `${Math.min(85, Math.max(0, (hover + 0.5) * W))}%`, transform: 'translate(-50%, -100%)' }}>
            <div className="text-fg-dim">{label(data[hover])}</div><div className="font-semibold tabular-nums">{format(vals[hover])}</div>
          </div>
        )}
      </div>
      <div className="flex justify-between text-[10px] text-fg-dim mt-1.5 tabular-nums"><span>{data.length ? label(data[0]) : ''}</span><span>max {format(max)}</span><span>{data.length ? label(data[data.length - 1]) : ''}</span></div>
      <table className="sr-only"><caption>{title}</caption><tbody>{data.map((d, i) => <tr key={i}><td>{label(d)}</td><td>{format(vals[i])}</td></tr>)}</tbody></table>
    </figure>
  );
}

/** Horizontal magnitude bars with direct labels (for ≤ ~10 categories). */
export function HBars({ data, label, value, format = (v) => v, color = '#A78BFA' }) {
  const max = Math.max(1, ...data.map(value));
  return (
    <div className="flex flex-col gap-2.5">
      {data.map((d, i) => (
        <div key={i} className="text-sm" title={`${label(d)}: ${format(value(d))}`}>
          <div className="flex justify-between mb-1"><span className="text-fg-muted truncate">{label(d)}</span><span className="tabular-nums">{format(value(d))}</span></div>
          <div className="h-2 rounded-full bg-white/[.06]"><div className="h-full rounded-full" style={{ width: `${(value(d) / max) * 100}%`, background: color }} /></div>
        </div>
      ))}
    </div>
  );
}
