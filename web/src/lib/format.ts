export function bytes(n: number | undefined | null): string {
  if (n == null || !Number.isFinite(n)) return '—';
  const u = ['B', 'KB', 'MB', 'GB', 'TB'];
  let i = 0;
  let v = n;
  while (v >= 1024 && i < u.length - 1) (v /= 1024), i++;
  return `${v.toFixed(v >= 100 || i === 0 ? 0 : 1)} ${u[i]}`;
}
export function tokPerSec(m: Record<string, number> | null | undefined): number | null {
  if (!m?.eval_count || !m.eval_duration) return null;
  return m.eval_count / (m.eval_duration / 1e9);
}
export function promptTokPerSec(m: Record<string, number> | null | undefined): number | null {
  if (!m?.prompt_eval_count || !m.prompt_eval_duration) return null;
  return m.prompt_eval_count / (m.prompt_eval_duration / 1e9);
}
export const sec = (ns?: number) => (ns == null ? '—' : `${(ns / 1e9).toFixed(2)} with`);
export function compact(n?: number) {
  if (n == null) return '—';
  return n >= 1000 ? `${(n / 1000).toFixed(n >= 10000 ? 0 : 1)}k` : String(n);
}
export function relTime(ts: number, lang: string) {
  const d = (Date.now() - ts) / 1000;
  const rtf = new Intl.RelativeTimeFormat(lang, { numeric: 'auto' });
  if (d < 60) return rtf.format(-Math.round(d), 'second');
  if (d < 3600) return rtf.format(-Math.round(d / 60), 'minute');
  if (d < 86400) return rtf.format(-Math.round(d / 3600), 'hour');
  return rtf.format(-Math.round(d / 86400), 'day');
}

/** 75.5 → "1:15.5"; with hours when needed. */
export function clock(s: number, frac = 1): string {
  if (!Number.isFinite(s)) return '—';
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  const ss = r.toFixed(frac).padStart(frac ? 3 + frac : 2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
}
