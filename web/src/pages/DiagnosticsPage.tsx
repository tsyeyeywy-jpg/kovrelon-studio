import { useEffect, useState } from 'react';
import { CheckCircle2, XCircle, AlertTriangle, Info, RefreshCw } from 'lucide-react';
import { api } from '../lib/api';
import { useT } from '../lib/i18n';

type Diag = Awaited<ReturnType<typeof api.diagnostics>>;
const ICON = { ok: CheckCircle2, error: XCircle, warn: AlertTriangle, info: Info } as const;
const CLS = { ok: 'text-ok', error: 'text-danger', warn: 'text-warn', info: 'text-cyan' } as const;

export default function DiagnosticsPage() {
  const t = useT();
  const [d, setD] = useState<Diag | null>(null);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const run = async () => {
    setLoading(true);
    setErr(null);
    try {
      setD(await api.diagnostics());
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setLoading(false);
    }
  };
  useEffect(() => void run(), []);
  return (
    <div className="flex-1 overflow-y-auto bg-bg p-6">
      <div className="mx-auto max-w-3xl">
        <div className="mb-4 flex items-center gap-3">
          <h1 className="text-xl font-semibold">{t('diag.title')}</h1>
          <div className="flex-1" />
          <button className="btn" onClick={run} disabled={loading}><RefreshCw size={14} className={loading ? 'animate-spin' : ''} /> {t('diag.run')}</button>
        </div>
        {err && <div className="card mb-3 p-4 text-danger">{err}</div>}
        <div className="card divide-y divide-line-soft">
          {d?.checks.map((c) => {
            const I = ICON[c.status as keyof typeof ICON] ?? Info;
            return (
              <div key={c.id} className="flex gap-3 p-3.5">
                <I size={18} className={`mt-0.5 shrink-0 ${CLS[c.status as keyof typeof CLS] ?? ''}`} />
                <div className="min-w-0">
                  <div className="text-sm">{c.title}</div>
                  {c.detail && <div className="break-all font-mono text-xs text-faint">{c.detail}</div>}
                  {c.hint && <div className="mt-0.5 text-xs text-muted">{c.hint}</div>}
                </div>
              </div>
            );
          })}
        </div>
        {d && Object.keys(d.endpoints).length > 0 && (
          <div className="card mt-4 p-4">
            <div className="label mb-2">Ollama endpoints {d.ollamaVersion}</div>
            <div className="grid grid-cols-2 gap-x-10 gap-y-1 font-mono text-xs">
              {Object.entries(d.endpoints).map(([k, v]) => (
                <div key={k} className="flex justify-between gap-2"><span>{k}</span><span className={v === 'available' ? 'text-ok' : v === 'missing' ? 'text-danger' : 'text-faint'}>{v}</span></div>
              ))}
            </div>
            <div className="mt-2 text-[11px] text-faint">Validation without side effects: query with non-existent model; “model not found” means that there is an endpoint.</div>
          </div>
        )}
      </div>
    </div>
  );
}
