import { useEffect, useRef, useState } from 'react';
import { Play, Square, Swords, Trash2 } from 'lucide-react';
import { useApp } from '../store';
import { api, type ArenaRun, type ArenaSide, type ArenaStat } from '../lib/api';
import { bytes, relTime } from '../lib/format';
import { Markdown } from '../components/Markdown';

type Live = { text: string; status: 'idle' | 'running' | 'done'; side?: ArenaSide };
const ms = (v?: number | null) => (v == null ? '—' : v < 1000 ? `${Math.round(v)} ms` : `${(v / 1000).toFixed(1)} with`);

/** Phase 102: same prompt to two local models, one after the other. Only measured numbers are shown. */
export default function ArenaPage() {
  const { models, toast, settings } = useApp();
  const chatModels = models.filter((m) => m.profile?.capabilities.includes('completion')).map((m) => m.name);
  const [a, setA] = useState('');
  const [b, setB] = useState('');
  const [prompt, setPrompt] = useState('');
  const [numCtx, setNumCtx] = useState(4096);
  const [verify, setVerify] = useState(true);
  const [live, setLive] = useState<{ a: Live; b: Live }>({ a: { text: '', status: 'idle' }, b: { text: '', status: 'idle' } });
  const [runId, setRunId] = useState<string | null>(null);
  const [voted, setVoted] = useState<string | null>(null);
  const [hist, setHist] = useState<{ runs: ArenaRun[]; stats: ArenaStat[] } | null>(null);
  const ac = useRef<AbortController | null>(null);
  const [running, setRunning] = useState(false);
  const load = () => api.arena().then(setHist).catch(() => {});
  useEffect(() => void load(), []);
  useEffect(() => {
    if (!a && chatModels[0]) setA(chatModels[0]);
    if (!b && chatModels[1]) setB(chatModels[1]);
  }, [chatModels.join()]);

  const run = async () => {
    ac.current = new AbortController();
    setRunning(true);
    setLive({ a: { text: '', status: 'idle' }, b: { text: '', status: 'idle' } });
    setRunId(null);
    setVoted(null);
    try {
      const r = await fetch('/api/arena/run', { method: 'POST', headers: { 'content-type': 'application/json', 'x-nexus-client': '1' }, body: JSON.stringify({ prompt, a, b, numCtx, verify }), signal: ac.current.signal });
      if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error ?? `HTTP ${r.status}`);
      const reader = r.body!.getReader();
      const dec = new TextDecoder();
      let buf = '';
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        let i;
        while ((i = buf.indexOf('\n\n')) >= 0) {
          const block = buf.slice(0, i);
          buf = buf.slice(i + 2);
          const ev = /^event: (.*)$/m.exec(block)?.[1];
          const raw = /^data: (.*)$/m.exec(block)?.[1];
          if (!ev || raw === undefined) continue;
          const d = JSON.parse(raw);
          if (ev === 'delta') setLive((l) => ({ ...l, [d.side]: { ...l[d.side as 'a' | 'b'], text: l[d.side as 'a' | 'b'].text + d.content } }));
          else if (ev === 'side') setLive((l) => ({ ...l, [d.side]: { ...l[d.side as 'a' | 'b'], status: d.status, side: d.status === 'done' ? d : undefined } }));
          else if (ev === 'done') setRunId(d.id);
          else if (ev === 'error') toast('error', d.message);
        }
      }
    } catch (e) {
      if ((e as Error).name !== 'AbortError') toast('error', (e as Error).message);
    } finally {
      ac.current = null;
      setRunning(false);
      void load();
    }
  };
  const vote = async (v: 'a' | 'b' | 'tie' | 'both_bad') => {
    if (!runId) return;
    await api.arenaVote(runId, v).catch((e) => toast('error', e.message));
    setVoted(v);
    void load();
  };
  const Col = ({ k, model }: { k: 'a' | 'b'; model: string }) => {
    const s = live[k];
    const m = s.side?.metrics;
    return (
      <div className="card flex min-h-64 min-w-0 flex-1 flex-col p-3">
        <div className="mb-2 flex items-center gap-2 text-sm"><b>{k.toUpperCase()}</b><span className="font-mono text-muted">{model}</span><span className="ml-auto text-xs text-faint">{s.status === 'running' ? 'generates...' : s.status === 'done' ? 'ready' : running ? 'waiting in line' : ''}</span></div>
        <div className="min-h-32 flex-1 overflow-auto text-sm"><Markdown text={s.text || (s.status === 'idle' ? '' : '…')} /></div>
        {m && (
          <table className="mt-2 w-full text-xs text-muted">
            <tbody>
              <tr><td>Until the first token</td><td className="text-right text-text">{ms(m.ttft_ms)}</td></tr>
              <tr><td>Generation speed</td><td className="text-right text-text">{m.tps ? `${m.tps.toFixed(1)} current/s` : '—'}</td></tr>
              <tr><td>Total</td><td className="text-right text-text">{ms(m.wall_ms)}{m.load_duration ? ` (loading ${ms(m.load_duration / 1e6)})` : ''}</td></tr>
              <tr><td>Prompt/response tokens</td><td className="text-right text-text">{m.prompt_eval_count ?? '—'} / {m.eval_count ?? '—'}</td></tr>
              <tr><td>Context busy</td><td className="text-right text-text">{m.ctx_used_pct ? `${m.ctx_used_pct.toFixed(1)}% of ${numCtx}` : '—'}</td></tr>
              <tr><td>Model memory (Ollama)</td><td className="text-right text-text">{s.side?.memory ? `${bytes(s.side.memory.size)}${s.side.memory.sizeVram != null ? `, in VRAM ${bytes(s.side.memory.sizeVram)}` : ''}` : 'no data'}</td></tr>
              {s.side?.verify && <tr><td>Code review</td><td className="text-right text-text">{s.side.verify.verdicts.length ? `${s.side.verify.verdicts.join(', ')}${s.side.verify.compiled ? ' (compiler)' : ''}` : s.side.verify.note}</td></tr>}
            </tbody>
          </table>
        )}
      </div>
    );
  };
  return (
    <div className="flex-1 overflow-y-auto bg-bg p-6">
      <div className="mx-auto max-w-6xl space-y-4">
        <div className="flex items-center gap-3"><Swords className="text-accent" /><h1 className="text-xl font-semibold">Model Arena</h1></div>
        <div className="card space-y-2 p-4">
          <p className="text-xs text-faint">The same request goes to two local models in turn (the first is unloaded before the second, so as not to share VRAM). The numbers are measurements of this launch on this PC; You give the rating.</p>
          <div className="flex flex-wrap gap-2">
            <select className="input w-56" value={a} onChange={(e) => setA(e.target.value)} aria-label="Model A">{chatModels.map((m) => <option key={m}>{m}</option>)}</select>
            <span className="self-center text-faint">against</span>
            <select className="input w-56" value={b} onChange={(e) => setB(e.target.value)} aria-label="Model B">{chatModels.map((m) => <option key={m}>{m}</option>)}</select>
            <label className="flex items-center gap-1 text-xs text-muted">num_ctx <input type="number" className="input w-24" min={512} max={131072} step={512} value={numCtx} onChange={(e) => setNumCtx(Number(e.target.value) || 4096)} /></label>
            <label className="flex items-center gap-1 text-xs text-muted"><input type="checkbox" checked={verify} onChange={(e) => setVerify(e.target.checked)} /> check code with compiler</label>
          </div>
          <textarea className="input min-h-24" placeholder="Request for both models" value={prompt} onChange={(e) => setPrompt(e.target.value)} />
          <div className="flex gap-2">
            {running ? <button className="btn" onClick={() => ac.current?.abort()}><Square size={13} /> Stop</button> : <button className="btn btn-primary" disabled={!prompt.trim() || !a || !b || a === b} onClick={() => void run()}><Play size={14} /> Compare</button>}
            {a === b && a && <span className="self-center text-xs text-warn">Choose two different models</span>}
          </div>
        </div>
        <div className="flex flex-col gap-3 md:flex-row"><Col k="a" model={a} /><Col k="b" model={b} /></div>
        {runId && (
          <div className="card flex flex-wrap items-center gap-2 p-3 text-sm">
            <span>Which answer is better?</span>
            {([['a', 'A'], ['b', 'B'], ['tie', 'Equally'], ['both_bad', 'Both are bad']] as const).map(([v, l]) => <button key={v} className={`btn ${voted === v ? 'btn-primary' : ''}`} onClick={() => void vote(v)}>{l}</button>)}
          </div>
        )}
        {hist && hist.stats.length > 0 && (
          <div className="card p-4">
            <div className="mb-2 text-sm font-medium">Results according to your estimates</div>
            <table className="w-full text-xs">
              <thead className="text-faint"><tr><th className="text-left">Model</th><th>Launches</th><th>Victory</th><th>Nobody's</th><th>Defeats</th><th>Avg. current/s</th><th>Avg. up to 1 token</th></tr></thead>
              <tbody>{hist.stats.map((s) => <tr key={s.model} className="text-center text-muted"><td className="text-left font-mono text-text">{s.model}</td><td>{s.runs}</td><td className="text-ok">{s.wins}</td><td>{s.ties}</td><td className="text-danger">{s.losses}</td><td>{s.avgTps ? s.avgTps.toFixed(1) : '—'}</td><td>{ms(s.avgTtftMs)}</td></tr>)}</tbody>
            </table>
          </div>
        )}
        {hist && hist.runs.length > 0 && (
          <div className="space-y-1">
            {hist.runs.slice(0, 20).map((r) => (
              <div key={r.id} className="flex items-center gap-2 rounded-md border border-line-soft px-3 py-1.5 text-xs text-muted">
                <span className="min-w-0 flex-1 truncate text-text">{r.prompt}</span>
                <span className="font-mono">{r.result.a?.model} / {r.result.b?.model}</span>
                <span>{r.vote ? { a: 'victory A', b: 'victory B', tie: 'draw', both_bad: 'both are bad' }[r.vote] : 'no rating'}</span>
                <span className="text-faint">{relTime(r.createdAt, settings?.language ?? 'en')}</span>
                <button className="icon-btn" onClick={() => void api.arenaDelete(r.id).then(load)} aria-label="Delete"><Trash2 size={12} /></button>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
