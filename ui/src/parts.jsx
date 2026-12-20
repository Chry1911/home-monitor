import { useId } from 'react';
import { pctOf } from './lib.js';

// Tracciato: i valori null interrompono la linea invece di essere inventati.
export function Trace({ values, max = 100, min = 0, at, bad, className = '' }) {
  const id = useId(), n = values.length, runs = [];
  values.forEach((v, i) => {
    if (v == null) return;
    const y = 98 - (Math.min(max, Math.max(min, v)) - min) / (max - min) * 96;
    const last = runs[runs.length - 1];
    if (last && last[last.length - 1][0] === i - 1) last.push([i, y]); else runs.push([[i, y]]);
  });
  const line = r => r.length === 1 ? `M${r[0][0] - .5} ${r[0][1]}H${r[0][0] + .5}` : 'M' + r.map(p => p.join(' ')).join('L');
  return (
    <div className={`trace ${bad ? 'is-bad' : ''} ${className}`}>
      <svg viewBox={`0 0 ${n - 1} 100`} preserveAspectRatio="none" aria-hidden="true">
        <defs><linearGradient id={id} x1="0" x2="0" y1="0" y2="1"><stop offset="0" className="fade-a" /><stop offset="1" className="fade-b" /></linearGradient></defs>
        {runs.map((r, i) => <g key={i}>
          {r.length > 1 && <path d={`${line(r)}L${r[r.length - 1][0]} 100L${r[0][0]} 100Z`} fill={`url(#${id})`} />}
          <path d={line(r)} className="trace-line" vectorEffect="non-scaling-stroke" />
        </g>)}
      </svg>
      {at != null && <i className="cross" style={{ left: `${at / (n - 1) * 100}%` }} />}
    </div>
  );
}

export const hover = (n, set) => ({
  onPointerMove: e => {
    const r = e.currentTarget.getBoundingClientRect();
    set(Math.max(0, Math.min(n - 1, Math.round((e.clientX - r.left) / r.width * (n - 1)))));
  },
  onPointerLeave: () => set(null),
});

export function Bar({ value, limit, label }) {
  const p = Math.max(0, Math.min(100, value ?? 0));
  return (
    <div className={`bar ${limit && p >= limit ? 'is-bad' : ''}`} role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(p)}>
      <i style={{ transform: `scaleX(${p / 100})` }} />
    </div>
  );
}
export const DiskBar = ({ disk, limit }) => <Bar value={pctOf(disk)} limit={limit} label={`${disk.name} occupato`} />;

export const None = () => <span className="none" title="Dato non disponibile">n.d.</span>;
export const Val = ({ children, bad }) => children == null ? <None /> : <span className={`measured ${bad ? 'is-bad' : ''}`}>{children}</span>;
export const Button = ({ primary, className = '', ...p }) => <button type="button" className={`btn ${primary ? 'btn--primary' : ''} ${className}`} {...p} />;
