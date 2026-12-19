import { useEffect, useState } from 'react';
import { useApp } from '../../store';
import { api, type ContextPlanResponse, type ContextProfileId, type ContextReport, type RuntimeEvent } from '../../lib/api';
import { bytes, compact, promptTokPerSec, sec, tokPerSec } from '../../lib/format';
import { Popover } from './Popover';

const STEPS = [2048, 4096, 8192, 16384, 32768, 65536, 131072];
const EVENT_LABEL: Record<string, string> = {
  ok: 'ответ',
  runner_crash: 'сбой раннера',
  out_of_memory: 'нехватка памяти',
  context_overflow: 'переполнение контекста',
  recovery: 'повтор',
  recovered: 'восстановлено',
  recovery_failed: 'восстановление не удалось',
  load: 'загрузка',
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
      toast('info', ctx ? `Контекст этого чата: ${ctx.toLocaleString()} токенов. Применится со следующего сообщения.` : 'Контекст: автоматический выбор.');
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
      toast('info', `Профиль «${plan?.profiles.find((x) => x.id === p)?.label ?? p}» сохранён для модели ${model}.`);
    } finally {
      setBusy(false);
    }
  };
  const customN = Number(custom.replace(/\s/g, ''));
  const customOk = Number.isInteger(customN) && customN >= 512 && customN <= (plan?.contextLength ?? 1_048_576);
  const est = report?.estimate;
  const estRows: [string, number][] = est ? [['Системные инструкции', est.system], ['История', est.history], ['Текущий запрос', est.current], ['Изображения', est.images], ['Инструменты', est.tools], ['Резерв под ответ и рассуждение', est.reserve]] : [];

  return (
    <Popover
      open={open}
      onOpenChange={setOpen}
      width={380}
      align="right"
      label="Инспектор контекста"
      title={pct != null ? `Контекст: ${compact(used!)} из ${compact(max!)} (${Math.round(pct * 100)}%)${pct > 0.8 ? ' — скоро старая часть будет сжата автоматически' : ''}` : 'Контекст: нет данных до первого ответа'}
      trigger={
        <svg width="20" height="20" viewBox="0 0 20 20" aria-hidden>
          <circle cx="10" cy="10" r={R} fill="none" stroke="var(--line)" strokeWidth="2.5" />
          {pct != null && <circle cx="10" cy="10" r={R} fill="none" stroke={color} strokeWidth="2.5" strokeLinecap="round" strokeDasharray={`${pct * C} ${C}`} transform="rotate(-90 10 10)" />}
        </svg>
      }
    >
      <div className="max-h-[70vh] space-y-0.5 overflow-y-auto p-2 text-xs">
        <div className="pop-head -mx-0.5 px-0">Контекст</div>
        <Row k="Запрошено" v={requested ? `${requested.toLocaleString()} (вручную)` : `авто${m?.ctx_planned ? ` → ${m.ctx_planned.toLocaleString()}` : ''}`} />
        <Row k="Фактически у модели" v={max ? `${max.toLocaleString()}${m?.ctx_actual ? ' (Ollama /api/ps)' : ''}` : 'неизвестно'} />
        <Row k="Использовано" v={used != null ? `${used.toLocaleString()} ток.` : '—'} />
        <Row k="Осталось" v={used != null && max ? `${Math.max(0, max - used).toLocaleString()} ток.` : '—'} />
        {pct != null && <div className="my-1 h-1.5 overflow-hidden rounded bg-line"><div className="h-full rounded" style={{ width: `${pct * 100}%`, background: color }} /></div>}
        {pct != null && pct > 0.8 && <div className="rounded bg-[color-mix(in_oklab,var(--warn)_15%,transparent)] px-2 py-1 text-[11px]">Контекст почти заполнен. Перед следующим ответом старая часть разговора будет сжата автоматически, переписка останется в базе.</div>}
        {(m?.auto_continues ?? 0) > 0 && <Row k="Автопродолжений" v={String(m!.auto_continues)} />}
        {(m?.recoveries ?? 0) > 0 && <Row k="Восстановлений после сбоя" v={String(m!.recoveries)} />}

        {isLocal && (
          <>
            <div className="pop-head -mx-0.5 mt-2 px-0">Размер контекста</div>
            <div className="flex flex-wrap gap-1">
              <button disabled={busy} className={`chip ${!requested ? 'chip-on' : ''}`} onClick={() => void setCtx(undefined)} title="Kovrelon выберет наименьший стабильный размер, которого хватает запросу">Авто</button>
              {STEPS.map((c) => {
                const st = plan?.steps.find((s) => s.ctx === c);
                return (
                  <button key={c} disabled={busy || (st ? !st.available && !st.soft : false)} className={`chip ${requested === c ? 'chip-on' : ''}`} title={st ? st.reason : 'план ещё не загружен'} onClick={() => void setCtx(c)}>
                    {short(c)}
                    {st?.fit === 'hybrid' ? '·' : ''}
                  </button>
                );
              })}
            </div>
            <div className="mt-1 flex gap-1">
              <input className="input h-7 flex-1 text-xs tabular-nums" inputMode="numeric" placeholder="Любой размер, например 24000" value={custom} onChange={(e) => setCustom(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && customOk && void setCtx(customN)} />
              <button className="btn h-7 px-2 text-xs" disabled={busy || !customOk} onClick={() => void setCtx(customN)}>Применить</button>
            </div>
            <div className="text-[11px] text-faint">
              Наведите на размер — причина и размещение. Точка: часть слоёв в RAM (медленнее). Если VRAM не хватает, Kovrelon оставит на GPU меньше слоёв, а не уронит модель.
              {plan?.contextLength ? ` Максимум модели — ${plan.contextLength.toLocaleString()}.` : ''}
            </div>
            {plan && (
              <>
                <div className="pop-head -mx-0.5 mt-2 px-0">Профиль модели</div>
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
            <div className="pop-head -mx-0.5 mt-2 px-0">Из чего состоит запрос (оценка)</div>
            {estRows.map(([k, v]) => (
              <Row key={k} k={k} v={`${v.toLocaleString()} ток.`} />
            ))}
            <Row k="Инструменты в запросе" v={report!.tools.count ? `${report!.tools.count}${report!.tools.mode === 'intent' ? ` (по запросу: ${report!.tools.groups.join(', ')})` : ''}` : 'не переданы'} />
            <Row k="Поправка оценки по факту" v={`×${report!.calibration.toFixed(2)}`} />
            {report!.promptTokens != null && <Row k="Промпт по данным Ollama" v={`${report!.promptTokens.toLocaleString()} ток.`} />}
          </>
        )}

        <div className="pop-head -mx-0.5 mt-2 px-0">Производительность</div>
        <Row k="Генерация" v={tokPerSec(m) ? `${tokPerSec(m)!.toFixed(1)} ток/с` : '—'} />
        <Row k="Обработка промпта" v={promptTokPerSec(m) ? `${promptTokPerSec(m)!.toFixed(0)} ток/с` : '—'} />
        <Row k="До первого токена" v={m?.ttft_ms != null ? `${(m.ttft_ms / 1000).toFixed(2)} с` : '—'} />
        <Row k="Загрузка модели" v={m ? sec(m.load_duration) : '—'} />

        <div className="pop-head -mx-0.5 mt-2 px-0">Память</div>
        <Row k="Размещение (Ollama)" v={gpuPct != null ? `GPU ${gpuPct}% / CPU ${100 - gpuPct}%` : m?.placement_unknown ? 'Ollama вернула неполные данные' : 'модель не загружена'} />
        {report?.numGpu != null && <Row k="Слоёв на GPU (num_gpu)" v={`${report.numGpu}${report.layers ? ` из ${report.layers}` : ''}`} />}
        {m?.vram_model_mb != null && <Row k="Модель в VRAM / RAM" v={`${(m.vram_model_mb / 1024).toFixed(1)} / ${((m.ram_model_mb ?? 0) / 1024).toFixed(1)} ГБ`} />}
        {report?.memory.kvBytes != null && <Row k="KV-кэш (оценка)" v={bytes(report.memory.kvBytes)} />}
        {plan && <Row k="VRAM свободно" v={plan.hw.vramTotal != null ? `${bytes(plan.hw.vramFree ?? 0)} из ${bytes(plan.hw.vramTotal)}` : 'не измеряется (nvidia-smi)'} />}
        {plan && <Row k="RAM свободно" v={`${bytes(plan.hw.ramFree)} из ${bytes(plan.hw.ramTotal)}`} />}

        {events.length > 0 && (
          <>
            <div className="pop-head -mx-0.5 mt-2 px-0">Журнал модели</div>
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
