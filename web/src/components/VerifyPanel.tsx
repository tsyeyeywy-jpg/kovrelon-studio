import { CheckCircle2, CircleSlash, HelpCircle, Loader2, ShieldCheck, XCircle } from 'lucide-react';
import type { VerifyReport } from '../lib/api';

const STATUS = {
  passed: { icon: CheckCircle2, cls: 'text-ok', label: 'пройдено' },
  failed: { icon: XCircle, cls: 'text-danger', label: 'ошибки' },
  unavailable: { icon: CircleSlash, cls: 'text-faint', label: 'недоступно' },
  skipped: { icon: CircleSlash, cls: 'text-faint', label: 'пропущено' },
} as const;
const VERDICT = {
  errors: { cls: 'border-danger/40 text-danger', label: 'найдены ошибки' },
  warnings: { cls: 'border-warn/40 text-warn', label: 'есть замечания' },
  clean: { cls: 'border-ok/40 text-ok', label: 'ошибок не найдено' },
  unverified: { cls: 'border-line text-faint', label: 'не проверено' },
} as const;

/** Result of the optional code verification for one message (Phase 70). Shows only what was actually checked. */
export function VerifyPanel({ report, loading, error }: { report: VerifyReport | null; loading: boolean; error: string | null }) {
  if (loading) return <div className="mt-2 flex items-center gap-2 text-xs text-muted"><Loader2 size={13} className="animate-spin" /> Проверка кода (синтаксис и заголовки SDK, без запуска)…</div>;
  if (error) return <div className="mt-2 text-xs text-danger">Проверка не выполнена: {error}</div>;
  if (!report) return null;
  return (
    <div className="mt-2 rounded-lg border border-line-soft bg-raised/60 p-2.5 text-xs" aria-label="Результат проверки кода">
      <div className="mb-1.5 flex items-center gap-2 font-medium text-text"><ShieldCheck size={14} className="text-accent" /> Проверка кода</div>
      {report.blocks.map((b) => {
        const v = VERDICT[b.verdict];
        return (
          <div key={b.index} className="mb-2 last:mb-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-mono text-[11px] text-muted">блок {b.index + 1} · {b.language} · {b.lines} стр.</span>
              <span className={`chip ${v.cls}`}>{v.label}</span>
            </div>
            <div className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5">
              {b.checks.map((c, i) => {
                const S = STATUS[c.status];
                return <span key={i} className="inline-flex items-center gap-1" title={c.output ?? c.detail}><S.icon size={12} className={S.cls} /> {c.tool}: <span className="text-muted">{c.detail}{c.durationMs != null ? ` · ${(c.durationMs / 1000).toFixed(1)} с` : ''}</span></span>;
              })}
            </div>
            {b.findings.length > 0 && (
              <ul className="mt-1 space-y-0.5">
                {b.findings.map((f, i) => (
                  <li key={i} className="flex items-start gap-1.5">
                    {f.certainty === 'confirmed' ? <XCircle size={12} className={`mt-0.5 shrink-0 ${f.severity === 'error' ? 'text-danger' : 'text-warn'}`} /> : <HelpCircle size={12} className="mt-0.5 shrink-0 text-faint" />}
                    <span>
                      <span className={`mr-1 rounded px-1 text-[10px] uppercase ${f.certainty === 'confirmed' ? 'bg-danger/15 text-danger' : 'bg-line text-muted'}`}>{f.certainty === 'confirmed' ? 'подтверждено' : 'гипотеза'}</span>
                      {f.line != null && <span className="font-mono text-faint">стр. {f.line}: </span>}
                      {f.message} <span className="text-faint">({f.source})</span>
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        );
      })}
      <div className="mt-1.5 text-[11px] text-faint">{report.sdk.found ? `Заголовки SDK: ${report.sdk.source}${report.sdk.version ? ` (${report.sdk.version})` : ''}. ` : 'Заголовки DirectX/Windows SDK не найдены. '}{report.note}</div>
    </div>
  );
}
