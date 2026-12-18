import { useEffect, useRef, useState } from 'react';
import { Play, Square, Trash2, TerminalSquare } from 'lucide-react';
import { api, type ProjectRoot, type TermProcess, type WsRef } from '../lib/api';
import { useApp } from '../store';

interface Run { info: TermProcess; out: { stream: string; text: string }[] }

/**
 * Terminal for commands YOU type (PowerShell / CMD / sh), run in the workspace folder.
 * Not a full PTY: each line is one command with its real output, exit code and time.
 * Commands proposed by the model never run from here; they go through the approval card in chat.
 */
export function TerminalPanel({ ws, roots, height = 240 }: { ws: WsRef; roots?: ProjectRoot[]; height?: number }) {
  const toast = useApp((s) => s.toast);
  const [shells, setShells] = useState<TermProcess['shell'][]>([]);
  const [shell, setShell] = useState<TermProcess['shell'] | ''>('');
  const [rootId, setRootId] = useState(ws.rootId);
  const root = roots?.find((r) => r.id === rootId) ?? roots?.[0];
  const [cmd, setCmd] = useState('');
  const [runs, setRuns] = useState<Run[]>([]);
  const [hist, setHist] = useState<string[]>([]);
  const [hi, setHi] = useState(-1);
  const outRef = useRef<HTMLDivElement>(null);
  const sources = useRef(new Map<string, EventSource>());

  useEffect(() => {
    api.termShells().then((r) => (setShells(r.shells), setShell((s) => s || r.shells[0] || ''))).catch((e) => toast('error', e.message));
    const map = sources.current;
    return () => map.forEach((s) => s.close());
  }, [toast]);
  useEffect(() => {
    outRef.current?.scrollTo({ top: outRef.current.scrollHeight });
  }, [runs]);

  const follow = (id: string) => {
    const es = new EventSource(`/api/terminal/${id}/stream`);
    sources.current.set(id, es);
    const upd = (f: (r: Run) => Run) => setRuns((rs) => rs.map((r) => (r.info.id === id ? f(r) : r)));
    es.addEventListener('chunk', (e) => {
      const c = JSON.parse((e as MessageEvent).data) as { stream: string; text: string };
      upd((r) => ({ ...r, out: [...r.out, c] }));
    });
    es.addEventListener('exit', (e) => {
      const info = JSON.parse((e as MessageEvent).data) as TermProcess;
      upd((r) => ({ ...r, info }));
      es.close();
      sources.current.delete(id);
    });
    es.onerror = () => (es.close(), sources.current.delete(id));
  };

  const run = async () => {
    const c = cmd.trim();
    if (!c || !shell) return;
    try {
      const info = await api.termRun({ ...ws, rootId: root?.id ?? ws.rootId }, shell, c);
      setRuns((rs) => [...rs.slice(-19), { info, out: [] }]);
      setHist((h) => [c, ...h.filter((x) => x !== c)].slice(0, 50));
      setHi(-1);
      setCmd('');
      follow(info.id);
    } catch (e) {
      toast('error', (e as Error).message);
    }
  };

  return (
    <div className="flex flex-col border-t border-line bg-panel" style={{ height }}>
      <div className="flex items-center gap-2 border-b border-line px-2 py-1 text-xs">
        <TerminalSquare size={13} className="text-cyan" />
        {roots ? <select aria-label="Рабочая папка терминала" className="input min-w-0 truncate py-0.5 text-xs" value={root?.id ?? ''} onChange={(e) => setRootId(e.target.value)}>
          {roots.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
        </select> : <span className="font-medium">Терминал</span>}
        <select className="input w-auto py-0.5 text-xs" value={shell} onChange={(e) => setShell(e.target.value as TermProcess['shell'])} aria-label="Оболочка">
          {shells.map((s) => <option key={s} value={s}>{s === 'powershell' ? 'Windows PowerShell' : s === 'pwsh' ? 'PowerShell 7' : s === 'cmd' ? 'CMD' : 'sh'}</option>)}
        </select>
        <span className="text-faint">одна строка = одна команда, в папке рабочей области</span>
        <div className="flex-1" />
        <button className="icon-btn" title="Очистить" onClick={() => setRuns((rs) => rs.filter((r) => r.info.status === 'running'))}><Trash2 size={12} /></button>
      </div>
      <div ref={outRef} className="min-h-0 flex-1 overflow-y-auto px-3 py-2 font-mono text-[12px] leading-5">
        {!runs.length && <div className="text-faint">Введите команду ниже, например <code>dir</code>, <code>npm test</code> или <code>cmake --build build</code>.</div>}
        {runs.map((r) => (
          <div key={r.info.id} className="mb-2">
            <div className="flex items-center gap-2 text-cyan">
              <span>{r.info.shell}&gt; {r.info.command}</span>
              {r.info.status === 'running' && <button className="flex items-center gap-1 text-[11px] text-danger" onClick={() => api.termStop(r.info.id)}><Square size={10} className="fill-current" /> стоп</button>}
            </div>
            <pre className="whitespace-pre-wrap break-words">{r.out.filter((o) => !(o.stream === 'system' && /^\s*\[(код выхода|остановлено)/.test(o.text))).map((o, i) => <span key={i} className={o.stream === 'stderr' ? 'text-danger' : o.stream === 'system' ? 'text-faint' : ''}>{o.text}</span>)}</pre>
            {r.info.status !== 'running' && (
              <div className={`text-[11px] ${r.info.code === 0 ? 'text-ok' : 'text-warn'}`}>
                {r.info.status === 'killed' ? 'остановлено' : r.info.status === 'failed' ? `не запустилось: ${r.info.error ?? ''}` : `код выхода ${r.info.code}`}
                {r.info.endedAt ? ` · ${((r.info.endedAt - r.info.startedAt) / 1000).toFixed(1)} с` : ''}
              </div>
            )}
          </div>
        ))}
      </div>
      <form className="flex items-center gap-2 border-t border-line px-2 py-1" onSubmit={(e) => (e.preventDefault(), void run())}>
        <span className="font-mono text-xs text-cyan">&gt;</span>
        <input
          className="flex-1 bg-transparent font-mono text-[12px] outline-none"
          value={cmd}
          onChange={(e) => setCmd(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'ArrowUp' && hist.length) (e.preventDefault(), setHi((i) => Math.min(hist.length - 1, i + 1)), setCmd(hist[Math.min(hist.length - 1, hi + 1)]!));
            if (e.key === 'ArrowDown') (e.preventDefault(), setHi((i) => Math.max(-1, i - 1)), setCmd(hi - 1 >= 0 ? hist[hi - 1]! : ''));
          }}
          placeholder="команда…"
          aria-label="Команда терминала"
          spellCheck={false}
        />
        <button className="icon-btn" disabled={!cmd.trim() || !shell} title="Выполнить (Enter)"><Play size={13} /></button>
      </form>
    </div>
  );
}
