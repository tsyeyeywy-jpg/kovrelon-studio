import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Check, ChevronDown, ChevronUp, Hand, MousePointerClick, Pause, Play, Square, X, CheckCircle2, AlertTriangle, MinusCircle, Ban, XCircle, Eye } from 'lucide-react';
import { useApp } from '../../store';
import { api, type CuChatAction, type CuChatEntry, type CuChatStatus } from '../../lib/api';
import { desktop } from '../../lib/desktop';
import { computerOverlayPhase, CU_OVERLAY_COLORS, type CuOverlayColor } from './overlayPhase';
import { computerSessionVisible } from './sessionGate';

const VERDICT: Record<CuChatAction['verdict'], { icon: typeof Check; cls: string; label: string; short: string }> = {
  changed: { icon: CheckCircle2, cls: 'text-ok', label: 'проверено: окно изменилось', short: 'готово' },
  unchanged: { icon: MinusCircle, cls: 'text-warn', label: 'изменений не видно', short: 'изменений не видно' },
  closed: { icon: XCircle, cls: 'text-warn', label: 'окно закрылось', short: 'окно закрылось' },
  failed: { icon: AlertTriangle, cls: 'text-danger', label: 'ошибка', short: 'ошибка' },
  blocked: { icon: Ban, cls: 'text-danger', label: 'запрещено политикой', short: 'запрещено' },
  rejected: { icon: X, cls: 'text-faint', label: 'отклонено вами', short: 'отклонено' },
  info: { icon: Eye, cls: 'text-muted', label: '', short: 'готово' },
};

function useElapsed(from: number | null) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!from) return;
    const h = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(h);
  }, [from]);
  if (!from) return null;
  const s = Math.max(0, Math.round((now - from) / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

function Fold({ title, open, onToggle, children }: { title: string; open: boolean; onToggle: () => void; children: ReactNode }) {
  return (
    <div className="rounded-xl border border-line-soft">
      <button className="flex w-full items-center gap-1 px-2 py-1.5 text-left text-[12px] text-muted" onClick={onToggle} aria-expanded={open}>
        {open ? <ChevronDown size={13} /> : <ChevronUp size={13} />} {title}
      </button>
      {open && <div className="border-t border-line-soft p-2">{children}</div>}
    </div>
  );
}

/**
 * Computer Use workspace above the composer. Shown only while a desktop session is running
 * (the user asked for desktop control and a window or action tool has started). The setting
 * and an ordinary streaming answer do not open it. The panel never captures the screen.
 */
export function ComputerWorkspace({controllerOnly=false,status,planning=false}:{controllerOnly?:boolean;status?:CuChatStatus|null;planning?:boolean}={}) {
  const enabled = useApp((s) => !!s.settings?.computerUse?.enabled);
  const maxActions = useApp((s) => s.settings?.computerUse?.maxActions ?? 25);
  const currentId = useApp((s) => s.currentId);
  const streaming = useApp((s) => !!s.stream && s.stream.conversationId === s.currentId);
  const streamId = useApp((s) => s.stream?.streamId ?? null);
  const messages = useApp((s) => s.messages);
  const toast = useApp((s) => s.toast);
  const [snapshot, setSt] = useState<CuChatStatus | null>(null);
  const st=controllerOnly?status:snapshot;
  const [open, setOpen] = useState(true);
  const [tick, setTick] = useState(0);
  const [fit, setFit] = useState(true);
  const [zoom, setZoom] = useState(1);
  const [folds, setFolds] = useState({ think: false, shots: true, acts: true, errs: true });
  const [hold, setHold] = useState(8);
  const mine: CuChatEntry | undefined = st?.chats.find((c) => c.conversationId === currentId);
  const sessionOn = computerSessionVisible({ enabled, conversationId: currentId, running: !!mine?.running });
  const acting = streaming && sessionOn;

  useEffect(() => {
    if(controllerOnly)return;
    if (!enabled) return setSt(null);
    let alive = true;
    const load = () => api.cuStatus().then((r) => alive && setSt(r.chat ?? null)).catch(() => {});
    void load();
    const h = streaming ? setInterval(() => (void load(), setTick((t) => t + 1)), 1200) : null;
    return () => {
      alive = false;
      if (h) clearInterval(h);
    };
  }, [enabled, streaming, currentId, controllerOnly]);

  useEffect(() => {
    void desktop()?.cuArm?.(sessionOn || planning, { esc: acting || planning })?.catch?.(() => {});
    return ()=>{if(sessionOn||planning)void desktop()?.cuArm?.(false,{esc:false})?.catch?.(()=>{})};
  }, [sessionOn, acting, planning]);

  useEffect(() => () => { void desktop()?.cuOverlay?.({ on: false }); }, []);

  const pending = useMemo(() => {
    const m = [...messages].reverse().find((x) => x.role === 'assistant');
    const s = m?.steps?.find((x) => x.kind === 'tool' && x.status === 'awaiting_approval' && /^(computer_|browser_)/.test(x.name));
    return s && s.kind === 'tool' ? s : null;
  }, [messages]);

  const overlayColor = useApp((s) => s.settings?.computerUse?.overlayColor);
  const overlayThickness = useApp((s) => s.settings?.computerUse?.overlayThickness);
  const overlayMotion = useApp((s) => s.settings?.computerUse?.overlayMotion);
  const phaseInfo = mine ? computerOverlayPhase({
    running: !!mine.running,
    paused: mine.paused,
    op: mine.op,
    pending: !!(pending || mine.pending),
    actions: mine.actions,
    lastVerdict: [...mine.history].reverse().find((h) => h.tool !== 'computer_status')?.verdict ?? null,
    hasWindow: !!(mine.current || mine.frame),
  }) : null;

  useEffect(() => {
    const d = desktop();
    if (!d?.cuOverlay) return;
    if (!sessionOn || !mine || !phaseInfo) {
      void d.cuOverlay({ on: false });
      return;
    }
    const color = (overlayColor && overlayColor in CU_OVERLAY_COLORS ? overlayColor : 'amber') as CuOverlayColor;
    void d.cuOverlay({
      on: true,
      conversationId: currentId ?? undefined,
      title: mine.current ?? '',
      op: mine.op,
      paused: mine.paused,
      pending: !!(pending || mine.pending),
      phase: phaseInfo.phase,
      label: phaseInfo.label,
      startedAt: mine.startedAt,
      frame: mine.frame ?? null,
      accent: CU_OVERLAY_COLORS[color].hex,
      thickness: overlayThickness ?? 3,
      motion: overlayMotion ?? 'soft',
    });
  }, [sessionOn, mine, currentId, pending, phaseInfo?.phase, phaseInfo?.label, overlayColor, overlayThickness, overlayMotion]);

  const elapsed = useElapsed(acting ? mine?.startedAt ?? null : null);
  useEffect(() => {
    if (mine?.paused !== 'user') return setHold(8);
    setHold(8);
    const h = setInterval(() => setHold((n) => Math.max(0, n - 1)), 1000);
    return () => clearInterval(h);
  }, [mine?.paused]);

  if (controllerOnly || !sessionOn || !st || !mine || !currentId) return null;

  const stop = async () => {
    await api.cuStop().then(() => toast('ok', 'Остановлено')).catch((e) => toast('error', (e as Error).message));
    setSt(await api.cuStatus().then((r) => r.chat ?? null).catch(() => st));
  };
  const pause = async (who: 'pause' | 'user') => setSt(await api.cuChatPause(currentId, who).catch((e) => (toast('error', (e as Error).message), st)));
  const resume = async () => setSt(await api.cuChatResume(currentId).catch((e) => (toast('error', (e as Error).message), st)));
  const forget = async () => setSt(await api.cuRevoke(currentId).catch(() => st));
  const decide = async (approve: boolean) => {
    if (!pending || !streamId) return;
    await api.decide(streamId, pending.callId, approve).catch((e) => toast('error', (e as Error).message));
  };
  const state = !mine.running ? 'stopped' : mine.paused === 'user' ? 'user' : mine.paused ? 'paused' : pending || mine.pending ? 'approval' : 'running';
  const statusLabel = state === 'running' ? 'активно' : state === 'paused' ? 'пауза' : state === 'user' ? 'пауза' : state === 'approval' ? 'подтверждение' : 'остановлено';
  const title = mine.current || mine.windows[0] || 'окно не выбрано';
  const done = mine.history.filter((h) => h.tool !== 'computer_status');
  const errors = done.filter((h) => h.verdict === 'failed' || h.verdict === 'blocked');
  const thinking = [...messages].reverse().find((m) => m.role === 'assistant')?.thinking;
  const dpi = mine.dpi ?? mine.frame?.dpi ?? null;
  return (
    <div className="mx-auto mb-2 w-full max-w-[920px] px-3 sm:px-4" data-testid="cu-workspace">
      <div className="overflow-hidden rounded-2xl border" style={{ borderColor: 'color-mix(in srgb, var(--cyan) 35%, var(--line))', background: 'color-mix(in srgb, var(--panel) 88%, var(--cyan) 4%)' }}>
        {acting && state === 'running' && <div className="progress-line" />}
        <div className="flex flex-wrap items-center gap-2 px-3 py-2 text-[12.5px]">
          <MousePointerClick size={15} className={`shrink-0 text-cyan ${state === 'running' ? 'animate-pulse' : ''}`} />
          <span className="min-w-0 truncate font-medium" title={title}>{title}</span>
          <span className="rounded-full border border-line px-2 py-0.5 text-[11px] text-muted">{statusLabel}</span>
          {elapsed && <span className="tabular-nums text-faint" title="Время с начала ответа">{elapsed}</span>}
          {mine.running && <span className="text-faint" title="Действий в этом ответе / предел">{mine.actions}/{maxActions}</span>}
          <span className="text-faint" title="Ошибки">ошибок {mine.errors ?? errors.length}</span>
          <div className="flex-1" />
          {mine.running && (state === 'paused' || state === 'user' ? (
            <button className="btn h-7 px-2 text-xs" onClick={() => void resume()} title="Продолжить"><Play size={12} /> Продолжить</button>
          ) : (
            <>
              <button className="btn h-7 px-2 text-xs" onClick={() => void pause('pause')} title="Пауза"><Pause size={12} /> Пауза</button>
              <button className="btn h-7 px-2 text-xs" onClick={() => void pause('user')} title="Вернуть управление"><Hand size={12} /> Вернуть управление</button>
            </>
          ))}
          {streaming && <button className="btn h-7 px-2 text-xs text-danger" onClick={() => void stop()} title="Остановить (Esc)"><Square size={11} /> Стоп</button>}
          {!streaming && mine.windows.length > 0 && <button className="btn btn-ghost h-7 px-2 text-xs" onClick={() => void forget()} title="ИИ больше не сможет видеть эти окна без нового разрешения"><X size={12} /> Забыть окна</button>}
          <button className="icon-btn h-7 w-7" onClick={() => setOpen(!open)} aria-expanded={open} aria-label={open ? 'Свернуть' : 'Развернуть'}>{open ? <ChevronDown size={14} /> : <ChevronUp size={14} />}</button>
        </div>
        {state === 'user' && (
          <div className="mx-3 mb-2 flex flex-wrap items-center gap-2 rounded-xl border border-warn/40 bg-warn/10 px-3 py-2 text-[12.5px]">
            <Hand size={14} className="shrink-0 text-warn" />
            <span className="min-w-0 flex-1">Вы управляете — ИИ ждёт{hold > 0 ? ` · ${hold} с` : ''}</span>
            <button className="btn btn-primary h-7 px-2 text-xs" onClick={() => void resume()}>Продолжить</button>
            <button className="btn h-7 px-2 text-xs" onClick={() => void pause('pause')}>Пауза</button>
          </div>
        )}
        {(pending || mine.pending) && (
          <div className="mx-3 mb-2 flex flex-wrap items-center gap-2 rounded-xl border border-warn/40 bg-warn/10 px-3 py-2 text-[12.5px]">
            <AlertTriangle size={14} className="shrink-0 text-warn" />
            <span className="min-w-0 flex-1">{pending?.approval?.command ?? mine.pending?.text}<span className="text-faint"> — {pending?.reason ?? mine.pending?.reason}</span></span>
            {pending && streamId && (
              <>
                <button className="btn btn-primary h-7 px-2.5 text-xs" onClick={() => void decide(true)}><Check size={12} /> Разрешить</button>
                <button className="btn h-7 px-2.5 text-xs" onClick={() => void decide(false)}><X size={12} /> Отклонить</button>
              </>
            )}
          </div>
        )}
        {open && (mine.running || done.length > 0) && (
          <div className="space-y-2 border-t border-line-soft p-3">
            <Fold title="Скриншоты" open={folds.shots} onToggle={() => setFolds((f) => ({ ...f, shots: !f.shots }))}>
              <div className="mb-1 flex items-center gap-2 text-[11px] text-faint">
                <button className="btn h-6 px-2 text-[11px]" onClick={() => setFit(true)}>Вписать</button>
                <button className="btn h-6 px-2 text-[11px]" onClick={() => (setFit(false), setZoom((z) => Math.min(3, z + 0.25)))}>Крупнее</button>
                <button className="btn h-6 px-2 text-[11px]" onClick={() => (setFit(false), setZoom((z) => Math.max(0.5, z - 0.25)))}>Мельче</button>
                <span>{mine.previewAt ? `последний снимок ${new Date(mine.previewAt).toLocaleTimeString()}` : 'снимка ещё нет'}</span>
              </div>
              <div className="min-h-[120px] overflow-auto rounded-xl border border-line-soft bg-code">
                {acting && mine.hasPreview ? (
                  <img key={tick} src={`/api/cu/chat/preview?conversationId=${encodeURIComponent(currentId)}&t=${tick}`} alt={`Живой снимок окна ${mine.current ?? ''}`} className={fit ? 'max-h-[260px] w-full object-contain' : 'max-w-none'} style={fit ? undefined : { width: `${zoom * 100}%` }} />
                ) : (
                  <div className="grid h-full min-h-[120px] place-items-center px-4 text-center text-[12px] text-faint">{acting ? 'Снимка ещё нет: ИИ пока не смотрел на окно' : 'Превью показывается только во время ответа. Снимки не сохраняются на диск.'}</div>
                )}
              </div>
              <div className="mt-1 text-[11px] text-faint">В памяти хранятся только последние {(mine.shots ?? []).length} из 5 отметок снимков.</div>
            </Fold>
            <Fold title="Действия" open={folds.acts} onToggle={() => setFolds((f) => ({ ...f, acts: !f.acts }))}>
              <ol className="max-h-[220px] space-y-1 overflow-y-auto pr-1 text-[12px]">
                {mine.op && <li className="text-cyan">выполняется · {mine.op}</li>}
                {done.length === 0 && !mine.op && <li className="text-faint">Пока ничего не сделано</li>}
                {done.slice(-25).reverse().map((h, i) => {
                  const v = VERDICT[h.verdict];
                  return (
                    <li key={`${h.t}${i}`} className="flex items-start gap-1.5" title={`${h.detail}${h.ms ? ` · ${h.ms} мс` : ''}`}>
                      <v.icon size={13} className={`mt-0.5 shrink-0 ${v.cls}`} />
                      <span className="min-w-0 flex-1"><span className="text-text">{h.tool}</span> · {h.label} <span className={v.cls}>— {v.short}</span>{h.detail && h.verdict !== 'info' ? <span className="text-faint"> · {h.detail}</span> : null}</span>
                      <span className="shrink-0 text-faint">{h.ms} мс</span>
                    </li>
                  );
                })}
              </ol>
            </Fold>
            <Fold title="Ошибки" open={folds.errs} onToggle={() => setFolds((f) => ({ ...f, errs: !f.errs }))}>
              {errors.length === 0 ? <div className="text-[12px] text-faint">Ошибок нет</div> : (
                <ul className="space-y-1 text-[12px] text-danger">{errors.slice(-8).reverse().map((h, i) => <li key={`${h.t}${i}`}>{h.tool}: {h.detail || h.label}</li>)}</ul>
              )}
            </Fold>
            <Fold title="Рассуждения модели" open={folds.think} onToggle={() => setFolds((f) => ({ ...f, think: !f.think }))}>
              <div className="max-h-[140px] overflow-y-auto whitespace-pre-wrap text-[12px] text-muted">{thinking || 'Рассуждений в этом ответе нет.'}</div>
            </Fold>
          </div>
        )}
        <div className="border-t border-line-soft px-3 py-1 text-[11px] text-faint">
          DPI {dpi ? `${Math.round((dpi / 96) * 100)}%` : 'нет данных'} · мониторов {mine.monitors ?? 'нет данных'} · фокус: {mine.current ?? 'нет'} · снимок: {mine.previewAt ? new Date(mine.previewAt).toLocaleTimeString() : 'нет'}
          {acting ? ` · Esc${desktop() ? ' (в любом окне) или Ctrl+Shift+F12' : ''} — стоп. Пауза и «Вернуть управление» не снимают Стоп.` : ''}
        </div>
      </div>
    </div>
  );
}
