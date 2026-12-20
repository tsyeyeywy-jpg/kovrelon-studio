import { useEffect, useState } from 'react';
import { useApp } from '../../store';
import { api, type ContextPlanResponse, type ContextProfileId, type ContextReport, type RuntimeEvent } from '../../lib/api';
import { bytes, compact, promptTokPerSec, sec, tokPerSec } from '../../lib/format';
import { Popover } from './Popover';

const STEPS = [2048, 4096, 8192, 16384, 32768, 65536, 131072];
const EVENT_LABEL: Record<string, string> = {
  ok: 'answer',
  runner_crash: 'runner crash',
  out_of_memory: 'low memory',
  context_overflow: 'context overflow',
  recovery: 'repeat',
  recovered: 'restored',
  recovery_failed: 'recovery failed',
  load: 'loading',
};
const short = (n: number) => (n >= 1024 ? `${Math.round(n / 1024)}K` : String(n));

/**
 * Context Inspector (1.0). Ring next to Send: how full the context of the last answer was.
 * The panel shows the plan of every context size on this machine, the split of the last request,
 * real Ollama numbers (prompt tokens, tokens/s, time to first token, CPU/GPU placement) and the
 * crash/recovery journal. Estimates are labelled as estimates.
 */
export function ContextRing() {
  const current = useApp((s) => s.current);
  const messages = useApp((s) => s.messages);
  const status = useApp((s) => s.status);
  const updateConversation = useApp((s) => s.updateConversation);
  const toast = useApp((s) => s.toast);
  const [open, setOpen] = useState(false);
  const [report, setReport] = useState<ContextReport | null>(null);
  const [plan, setPlan] = useState<ContextPlanResponse | null>(null);
  const [events, setEvents] = useState<RuntimeEvent[]>([]);
  const [custom, setCustom] = useState('');
  const [busy, setBusy] = useState(false);
  const model = current?.model ?? null;
  const isLocal = !!model && !model.startsWith('prov:');
  const lastA = [...messages].reverse().find((m) => m.role === 'assistant' && m.metrics);
  const m = lastA?.metrics ?? null;

  useEffect(() => {
    if (!open || !current || !model || !isLocal) return;
    let alive = true;
    const load = () =>
      Promise.all([
        api.contextReport(current.id).catch(() => ({ report: null })),
        api.contextPlan(model, current.options.contextProfile, current.options.num_ctx).catch(() => null),
        api.contextEvents(model).catch(() => ({ events: [] })),
      ]).then(([r, p, e]) => {
        if (!alive) return;
        setReport(r.report);
        setPlan(p);
        setEvents(e.events.slice(0, 6));
      });
    void load();
    const t = setInterval(load, 5000);
    return () => ((alive = false), clearInterval(t));
  }, [open, current?.id, model, current?.options.num_ctx, current?.options.contextProfile, lastA?.id]);

  if (!current) return null;
  const loaded = status?.loaded?.find((l) => l.name === current.model);
  // Real numbers first: the largest prompt Ollama evaluated in the last answer (+ generated tokens).
  const used = m ? (m.max_context_used ?? m.max_prompt_tokens ?? (m.prompt_eval_count ?? 0) + (m.prompt_eval_cached_count ?? 0) + (m.eval_count ?? 0)) : null;
  const max = m?.ctx_actual ?? loaded?.context_length ?? m?.ctx_planned ?? m?.num_ctx ?? current.options.num_ctx ?? null;
  const pct = used != null && max ? Math.min(1, used / max) : null;
  const R = 8;
  const C = 2 * Math.PI * R;
  const color = pct == null ? 'var(--line)' : pct > 0.9 ? 'var(--danger)' : pct > 0.75 ? 'var(--warn)' : 'var(--accent)';
  const gpuPct = m?.placement_unknown ? null : m?.gpu_pct ?? (loaded?.size ? Math.round(((loaded.size_vram ?? 0) / loaded.size) * 100) : null);
  const requested = current.options.num_ctx;

  const setCtx = async (ctx: number | undefined) => {
    setBusy(true);
    try {
      const { num_ctx: _drop, ...rest } = current.options;
      await updateConversation(current.id, { options: ctx ? { ...rest, num_ctx: ctx } : rest });
      toast('info', ctx ? `Context of this chat: ${ctx.toLocaleString()} tokens. Applies from the next message.` : 'Context: automatic selection.');
    } finally {
      setBusy(false);
    }
  };
  const setProfile = async (p: ContextProfileId) => {
    if (!model) return;
    setBusy(true);
    try {
      await api.setContextProfile(model, p === 'auto' ? null : p);
      const { contextProfile: _x, ...rest } = current.options;
      if (current.options.contextProfile) await updateConversation(current.id, { options: rest });
      setPlan(await api.contextPlan(model, undefined, current.options.num_ctx).catch(() => null));
      toast('info', `Profile «${plan?.profiles.find((x) => x.id === p)?.label ?? p}» saved for model ${model}.`);
    } finally {
      setBusy(false);
    }
  };
  const customN = Number(custom.replace(/\s/g, ''));
  const customOk = Number.isInteger(customN) && customN >= 512 && customN <= (plan?.contextLength ?? 1_048_576);
  const est = report?.estimate;
  const estRows: [string, number][] = est ? [['System instructions', est.system], ['History', est.history], ['Current request', est.current], ['Images', est.images], ['Tools', est.tools], ['Reserve for response and reasoning', est.reserve]] : [];

  return (
    <Popover
      open={open}
      onOpenChange={setOpen}
      width={380}
      align="right"
      label="Context inspector"
      title={pct != null ? `Context: ${compact(used!)} from ${compact(max!)} (${Math.round(pct * 100)}%)${pct > 0.8 ? ' — soon the old part will be compressed automatically' : ''}` : 'Context: no data until first reply'}
      trigger={
        <svg width="20" height="20" viewBox="0 0 20 20" aria-hidden>
          <circle cx="10" cy="10" r={R} fill="none" stroke="var(--line)" strokeWidth="2.5" />
          {pct != null && <circle cx="10" cy="10" r={R} fill="none" stroke={color} strokeWidth="2.5" strokeLinecap="round" strokeDasharray={`${pct * C} ${C}`} transform="rotate(-90 10 10)" />}
        </svg>
      }
    >
      <div className="max-h-[70vh] space-y-0.5 overflow-y-auto p-2 text-xs">
        <div className="pop-head -mx-0.5 px-0">Context</div>
        <Row k="Requested" v={requested ? `${requested.toLocaleString()} (manually)` : `auto${m?.ctx_planned ? ` → ${m.ctx_planned.toLocaleString()}` : ''}`} />
        <Row k="In fact, the model" v={max ? `${max.toLocaleString()}${m?.ctx_actual ? ' (Ollama /api/ps)' : ''}` : 'unknown'} />
        <Row k="Used" v={used != null ? `${used.toLocaleString()} current` : '—'} />
        <Row k="Remaining" v={used != null && max ? `${Math.max(0, max - used).toLocaleString()} current` : '—'} />
        {pct != null && <div className="my-1 h-1.5 overflow-hidden rounded bg-line"><div className="h-full rounded" style={{ width: `${pct * 100}%`, background: color }} /></div>}
        {pct != null && pct > 0.8 && <div className="rounded bg-[color-mix(in_oklab,var(--warn)_15%,transparent)] px-2 py-1 text-[11px]">The context is almost full. Before the next reply, the old part of the conversation will be compressed automatically, the correspondence will remain in the database.</div>}
        {(m?.auto_continues ?? 0) > 0 && <Row k="Auto-continue" v={String(m!.auto_continues)} />}
        {(m?.recoveries ?? 0) > 0 && <Row k="Recovery after a crash" v={String(m!.recoveries)} />}

        {isLocal && (
          <>
            <div className="pop-head -mx-0.5 mt-2 px-0">Context size</div>
            <div className="flex flex-wrap gap-1">
              <button disabled={busy} className={`chip ${!requested ? 'chip-on' : ''}`} onClick={() => void setCtx(undefined)} title="Kovrelon will select the smallest stable size that is sufficient for the request">Auto</button>
              {STEPS.map((c) => {
                const st = plan?.steps.find((s) => s.ctx === c);
                return (
                  <button key={c} disabled={busy || (st ? !st.available && !st.soft : false)} className={`chip ${requested === c ? 'chip-on' : ''}`} title={st ? st.reason : 'the plan has not been uploaded yet'} onClick={() => void setCtx(c)}>
                    {short(c)}
                    {st?.fit === 'hybrid' ? '·' : ''}
                  </button>
                );
              })}
            </div>
            <div className="mt-1 flex gap-1">
              <input className="input h-7 flex-1 text-xs tabular-nums" inputMode="numeric" placeholder="Any size, for example 24000" value={custom} onChange={(e) => setCustom(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && customOk && void setCtx(customN)} />
              <button className="btn h-7 px-2 text-xs" disabled={busy || !customOk} onClick={() => void setCtx(customN)}>Apply</button>
            </div>
            <div className="text-[11px] text-faint">
              Hover over size - reason and placement. Dot: part of the layers in RAM (slower). If there is not enough VRAM, Kovrelon will leave fewer layers on the GPU instead of crashing the model.
              {plan?.contextLength ? ` Model maximum - ${plan.contextLength.toLocaleString()}.` : ''}
            </div>
            {plan && (
              <>
                <div className="pop-head -mx-0.5 mt-2 px-0">Model profile</div>
                <select className="input h-7 w-full text-xs" disabled={busy} value={plan.modelProfile} onChange={(e) => void setProfile(e.target.value as ContextProfileId)}>
                  {plan.profiles.map((p) => (
                    <option key={p.id} value={p.id}>{p.label}</option>
                  ))}
                </select>
                <div className="text-[11px] text-faint">{plan.profiles.find((p) => p.id === plan.modelProfile)?.description}</div>
              </>
            )}
          </>
        )}

        {est && (
          <>
            <div className="pop-head -mx-0.5 mt-2 px-0">What does a request consist of (evaluation)</div>
            {estRows.map(([k, v]) => (
              <Row key={k} k={k} v={`${v.toLocaleString()} current`} />
            ))}
            <Row k="Tools in request" v={report!.tools.count ? `${report!.tools.count}${report!.tools.mode === 'intent' ? ` (on request: ${report!.tools.groups.join(', ')})` : ''}` : 'not transferred'} />
            <Row k="Adjustment of valuation after the fact" v={`×${report!.calibration.toFixed(2)}`} />
            {report!.promptTokens != null && <Row k="Prompt according to Ollama" v={`${report!.promptTokens.toLocaleString()} current`} />}
          </>
        )}

        <div className="pop-head -mx-0.5 mt-2 px-0">Productivity</div>
        <Row k="Generation" v={tokPerSec(m) ? `${tokPerSec(m)!.toFixed(1)} current/s` : '—'} />
        <Row k="Prompt processing" v={promptTokPerSec(m) ? `${promptTokPerSec(m)!.toFixed(0)} current/s` : '—'} />
        <Row k="Until the first token" v={m?.ttft_ms != null ? `${(m.ttft_ms / 1000).toFixed(2)} with` : '—'} />
        <Row k="Loading the model" v={m ? sec(m.load_duration) : '—'} />

        <div className="pop-head -mx-0.5 mt-2 px-0">Memory</div>
        <Row k="Accommodation (Ollama)" v={gpuPct != null ? `GPU ${gpuPct}% / CPU ${100 - gpuPct}%` : m?.placement_unknown ? 'Ollama returned incomplete data' : 'model not loaded'} />
        {report?.numGpu != null && <Row k="Layers per GPU (num_gpu)" v={`${report.numGpu}${report.layers ? ` from ${report.layers}` : ''}`} />}
        {m?.vram_model_mb != null && <Row k="Model in VRAM/RAM" v={`${(m.vram_model_mb / 1024).toFixed(1)} / ${((m.ram_model_mb ?? 0) / 1024).toFixed(1)} GB`} />}
        {report?.memory.kvBytes != null && <Row k="KV cache (rating)" v={bytes(report.memory.kvBytes)} />}
        {plan && <Row k="VRAM free" v={plan.hw.vramTotal != null ? `${bytes(plan.hw.vramFree ?? 0)} from ${bytes(plan.hw.vramTotal)}` : 'not measured (nvidia-smi)'} />}
        {plan && <Row k="RAM free" v={`${bytes(plan.hw.ramFree)} from ${bytes(plan.hw.ramTotal)}`} />}

        {events.length > 0 && (
          <>
            <div className="pop-head -mx-0.5 mt-2 px-0">Model magazine</div>
            {events.map((e) => (
              <div key={e.id} className="flex justify-between gap-2 py-0.5 text-[11px]" title={e.detail ?? ''}>
                <span className={/crash|memory|overflow|failed/.test(e.kind) ? 'text-[var(--danger)]' : 'text-muted'}>{EVENT_LABEL[e.kind] ?? e.kind}</span>
                <span className="tabular-nums text-faint">{e.numCtx ? short(e.numCtx) : '—'}{e.numGpu != null ? ` · GPU ${e.numGpu}` : ''} · {new Date(e.at).toLocaleTimeString()}</span>
              </div>
            ))}
          </>
        )}
        {report?.notes.length ? <div className="mt-2 space-y-1 text-[11px] text-faint">{report.notes.slice(-3).map((n, i) => <div key={i}>{n}</div>)}</div> : null}
      </div>
    </Popover>
  );
}

const Row = ({ k, v }: { k: string; v: string }) => (
  <div className="flex justify-between gap-3 py-0.5"><span className="text-muted">{k}</span><span className="text-right tabular-nums text-text">{v}</span></div>
);
