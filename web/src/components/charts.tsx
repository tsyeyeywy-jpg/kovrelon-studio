import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Table2 } from 'lucide-react';

/**
 * Small SVG charts for the Performance Lab. One y-axis per chart (never two),
 * thin marks, recessive grid, a crosshair tooltip that lists every series,
 * and a legend whenever there are two or more series. Series colours come
 * from the validated --series-N variables in index.css (fixed order).
 */

export const SERIES = ['var(--series-1)', 'var(--series-2)', 'var(--series-3)', 'var(--series-4)'];

export interface Series {
  name: string;
  color: string;
  points: [number, number][];
  /** Optional min/max envelope drawn as a band: [x, lo, hi]. */
  band?: [number, number, number][];
}

function useWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [w, setW] = useState(600);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setW(Math.max(200, Math.floor(e!.contentRect.width))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, w] as const;
}

export function niceTicks(lo: number, hi: number, count = 4): number[] {
  if (!(hi > lo)) return [lo];
  const raw = (hi - lo) / count;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw) ?? raw;
  const out: number[] = [];
  for (let v = Math.ceil(lo / step) * step; v <= hi + step * 1e-9; v += step) out.push(Math.round(v * 1e6) / 1e6);
  return out;
}

function nearest(points: [number, number][], x: number): [number, number] | null {
  if (!points.length) return null;
  let lo = 0;
  let hi = points.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (points[mid]![0] < x) lo = mid;
    else hi = mid;
  }
  return Math.abs(points[lo]![0] - x) <= Math.abs(points[hi]![0] - x) ? points[lo]! : points[hi]!;
}

export function Legend({ series }: { series: { name: string; color: string }[] }) {
  if (series.length < 2) return null;
  return (
    <div className="mb-1 flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-muted">
      {series.map((s) => (
        <span key={s.name} className="inline-flex items-center gap-1.5">
          <span className="inline-block h-0.5 w-3.5 rounded" style={{ background: s.color }} />
          {s.name}
        </span>
      ))}
    </div>
  );
}

export function LineChart({
  series, height = 170, xFmt = (v) => String(v), yFmt = (v) => String(v), yMin, yMax, refs = [], strokeWidth = 2, label,
}: {
  series: Series[];
  height?: number;
  xFmt?: (v: number) => string;
  yFmt?: (v: number) => string;
  yMin?: number;
  yMax?: number;
  refs?: { y: number; label: string }[];
  strokeWidth?: number;
  label: string;
}) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [hx, setHx] = useState<number | null>(null);
  const m = { l: 46, r: 10, t: 8, b: 22 };
  const iw = width - m.l - m.r;
  const ih = height - m.t - m.b;
  const dom = useMemo(() => {
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (const s of series) {
      for (const [x, y] of s.points) (x0 = Math.min(x0, x)), (x1 = Math.max(x1, x)), (y0 = Math.min(y0, y)), (y1 = Math.max(y1, y));
      for (const [x, lo, hi] of s.band ?? []) (x0 = Math.min(x0, x)), (x1 = Math.max(x1, x)), (y0 = Math.min(y0, lo)), (y1 = Math.max(y1, hi));
    }
    for (const r of refs) y1 = Math.max(y1, r.y);
    if (!Number.isFinite(x0)) return null;
    const lo = yMin ?? Math.min(0, y0);
    const top = yMax ?? (y1 > lo ? y1 * 1.08 : lo + 1);
    const ticks = niceTicks(lo, top);
    return { x0, x1: x1 > x0 ? x1 : x0 + 1, y0: lo, y1: Math.max(top, ticks.at(-1) ?? top), ticks };
  }, [series, refs, yMin, yMax]);

  if (!dom) return <div ref={ref} className="flex items-center justify-center text-xs text-faint" style={{ height }}>Нет данных</div>;
  const sx = (x: number) => m.l + ((x - dom.x0) / (dom.x1 - dom.x0)) * iw;
  const sy = (y: number) => m.t + ih - ((Math.min(Math.max(y, dom.y0), dom.y1) - dom.y0) / (dom.y1 - dom.y0)) * ih;
  const path = (pts: [number, number][]) => pts.map(([x, y], i) => `${i ? 'L' : 'M'}${sx(x).toFixed(1)},${sy(y).toFixed(1)}`).join('');
  const bandPath = (b: [number, number, number][]) => `${b.map(([x, , hi], i) => `${i ? 'L' : 'M'}${sx(x).toFixed(1)},${sy(hi).toFixed(1)}`).join('')}${[...b].reverse().map(([x, lo]) => `L${sx(x).toFixed(1)},${sy(lo).toFixed(1)}`).join('')}Z`;
  const xt = niceTicks(dom.x0, dom.x1, Math.max(2, Math.floor(iw / 90)));

  const hover = hx === null ? null : series.map((s) => ({ s, p: nearest(s.points.length ? s.points : (s.band ?? []).map(([x, , hi]) => [x, hi] as [number, number]), hx) }));
  const snapX = hover?.[0]?.p?.[0] ?? null;

  return (
    <div ref={ref} className="relative select-none">
      <Legend series={series} />
      <svg
        width={width}
        height={height}
        role="img"
        aria-label={label}
        onPointerMove={(e) => {
          const r = (e.currentTarget as SVGSVGElement).getBoundingClientRect();
          const px = e.clientX - r.left;
          if (px < m.l || px > width - m.r) return setHx(null);
          setHx(dom.x0 + ((px - m.l) / iw) * (dom.x1 - dom.x0));
        }}
        onPointerLeave={() => setHx(null)}
      >
        {dom.ticks.map((t) => (
          <g key={t}>
            <line x1={m.l} x2={width - m.r} y1={sy(t)} y2={sy(t)} stroke="var(--line-soft)" />
            <text x={m.l - 6} y={sy(t) + 3} textAnchor="end" fontSize={10} fill="var(--faint)">{yFmt(t)}</text>
          </g>
        ))}
        {xt.map((t) => (
          <text key={t} x={sx(t)} y={height - 6} textAnchor="middle" fontSize={10} fill="var(--faint)">{xFmt(t)}</text>
        ))}
        {refs.map((r) => (
          <g key={r.label}>
            <line x1={m.l} x2={width - m.r} y1={sy(r.y)} y2={sy(r.y)} stroke="var(--muted)" strokeDasharray="4 4" strokeWidth={1} />
            <text x={width - m.r - 2} y={sy(r.y) - 4} textAnchor="end" fontSize={10} fill="var(--muted)">{r.label}</text>
          </g>
        ))}
        {series.map((s) => s.band && <path key={`b${s.name}`} d={bandPath(s.band)} fill={s.color} opacity={0.28} />)}
        {series.map((s) => s.points.length > 0 && <path key={s.name} d={path(s.points)} fill="none" stroke={s.color} strokeWidth={strokeWidth} strokeLinejoin="round" strokeLinecap="round" />)}
        {snapX !== null && <line x1={sx(snapX)} x2={sx(snapX)} y1={m.t} y2={m.t + ih} stroke="var(--muted)" strokeWidth={1} />}
        {hover?.map(({ s, p }) => p && s.points.length > 0 && <circle key={s.name} cx={sx(p[0])} cy={sy(p[1])} r={4} fill={s.color} stroke="var(--panel)" strokeWidth={2} />)}
      </svg>
      {hover && snapX !== null && (
        <div
          className="pointer-events-none absolute z-10 rounded-md border border-line bg-raised px-2 py-1.5 text-[11px] shadow-lg"
          style={{ left: Math.min(sx(snapX) + 10, width - 170), top: 18, minWidth: 140 }}
        >
          <div className="mb-0.5 text-faint">{xFmt(snapX)}</div>
          {hover.map(({ s, p }) => {
            const band = s.band ? s.band.reduce((best, b) => (Math.abs(b[0] - snapX) < Math.abs(best[0] - snapX) ? b : best), s.band[0]!) : null;
            return (
              <div key={s.name} className="flex items-center gap-1.5">
                <span className="inline-block h-0.5 w-3 rounded" style={{ background: s.color }} />
                <span className="font-semibold text-text">{band ? `${yFmt(band[1])}–${yFmt(band[2])}` : p ? yFmt(p[1]) : '—'}</span>
                {series.length > 1 && <span className="truncate text-muted">{s.name}</span>}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

/** Single-series histogram: one bar per bin, 2px gaps, per-bar tooltip. */
export function Histogram({ bins, color = SERIES[0]!, label, height = 150 }: { bins: { fromMs: number; toMs: number; count: number }[]; color?: string; label: string; height?: number }) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [hi, setHi] = useState<number | null>(null);
  const m = { l: 46, r: 10, t: 8, b: 22 };
  const iw = width - m.l - m.r;
  const ih = height - m.t - m.b;
  const total = bins.reduce((a, b) => a + b.count, 0) || 1;
  const pct = bins.map((b) => (b.count / total) * 100);
  const max = Math.max(...pct, 0.0001);
  const ticks = niceTicks(0, max * 1.08);
  const top = Math.max(max * 1.08, ticks.at(-1) ?? 1);
  const bw = iw / bins.length;
  const sy = (v: number) => m.t + ih - (v / top) * ih;
  const xt = niceTicks(bins[0]?.fromMs ?? 0, bins.at(-1)?.toMs ?? 1, Math.max(2, Math.floor(iw / 80)));
  const x0 = bins[0]?.fromMs ?? 0;
  const span = (bins.at(-1)?.toMs ?? 1) - x0 || 1;
  return (
    <div ref={ref} className="relative select-none">
      <svg width={width} height={height} role="img" aria-label={label} onPointerLeave={() => setHi(null)}>
        {ticks.map((t) => (
          <g key={t}>
            <line x1={m.l} x2={width - m.r} y1={sy(t)} y2={sy(t)} stroke="var(--line-soft)" />
            <text x={m.l - 6} y={sy(t) + 3} textAnchor="end" fontSize={10} fill="var(--faint)">{t}%</text>
          </g>
        ))}
        {xt.map((t) => (
          <text key={t} x={m.l + ((t - x0) / span) * iw} y={height - 6} textAnchor="middle" fontSize={10} fill="var(--faint)">{t} мс</text>
        ))}
        {bins.map((b, i) => {
          const h = Math.max(0, m.t + ih - sy(pct[i]!));
          const w = Math.max(1, bw - 2);
          return (
            <g key={i} onPointerEnter={() => setHi(i)}>
              <rect x={m.l + i * bw} y={m.t} width={bw} height={ih} fill="transparent" />
              {h > 0 && <rect x={m.l + i * bw + 1} y={sy(pct[i]!)} width={w} height={h} rx={Math.min(2, w / 2)} fill={color} opacity={hi === null || hi === i ? 1 : 0.55} />}
            </g>
          );
        })}
      </svg>
      {hi !== null && (
        <div className="pointer-events-none absolute z-10 rounded-md border border-line bg-raised px-2 py-1.5 text-[11px] shadow-lg" style={{ left: Math.min(m.l + hi * bw + 10, width - 160), top: 10 }}>
          <div className="font-semibold text-text">{pct[hi]!.toFixed(2)}% · {bins[hi]!.count} кадров</div>
          <div className="text-muted">{bins[hi]!.fromMs.toFixed(2)}–{bins[hi]!.toMs.toFixed(2)} мс</div>
        </div>
      )}
    </div>
  );
}

/** Card with a title and a "table" toggle, so every chart value is reachable without hovering. */
export function ChartCard({ title, sub, children, table }: { title: string; sub?: ReactNode; children: ReactNode; table?: { head: string[]; rows: (string | number)[][] } }) {
  const [asTable, setAsTable] = useState(false);
  return (
    <div className="card p-3">
      <div className="mb-1 flex items-center gap-2">
        <div className="text-xs font-medium">{title}</div>
        {sub && <div className="text-[11px] text-faint">{sub}</div>}
        {table && (
          <button className={`ml-auto rounded p-1 ${asTable ? 'bg-hover text-text' : 'text-faint hover:text-text'}`} title="Показать данные таблицей" aria-pressed={asTable} onClick={() => setAsTable((v) => !v)}>
            <Table2 size={13} />
          </button>
        )}
      </div>
      {asTable && table ? (
        <div className="max-h-64 overflow-auto">
          <table className="w-full text-[11px]">
            <thead className="sticky top-0 bg-panel text-left text-faint">
              <tr>{table.head.map((h) => <th key={h} className="px-2 py-1 font-normal">{h}</th>)}</tr>
            </thead>
            <tbody className="font-mono">
              {table.rows.map((r, i) => (
                <tr key={i} className="border-t border-line-soft">{r.map((c, j) => <td key={j} className="px-2 py-0.5">{c}</td>)}</tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        children
      )}
    </div>
  );
}

export function Tile({ label, value, sub, title }: { label: string; value: ReactNode; sub?: ReactNode; title?: string }) {
  return (
    <div className="card px-3 py-2" title={title}>
      <div className="text-[11px] text-faint">{label}</div>
      <div className="text-lg font-semibold tabular-nums">{value}</div>
      {sub && <div className="text-[11px] text-muted">{sub}</div>}
    </div>
  );
}
