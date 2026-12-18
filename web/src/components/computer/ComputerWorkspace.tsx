import { useEffect, useMemo, useState } from 'react';
import { Check, ChevronDown, ChevronUp, Hand, MousePointerClick, Pause, Play, Square, X, CheckCircle2, AlertTriangle, MinusCircle, Ban, XCircle, Eye } from 'lucide-react';
import { useApp } from '../../store';
import { api, type CuChatAction, type CuChatEntry, type CuChatStatus } from '../../lib/api';
import { desktop } from '../../lib/desktop';
import { computerOverlayPhase, CU_OVERLAY_COLORS, type CuOverlayColor } from './overlayPhase';
import { computerSessionVisible } from './sessionGate';

const VERDICT: Record<CuChatAction['verdict'], { icon: typeof Check; cls: string; label: string }> = {
  changed: { icon: CheckCircle2, cls: 'text-ok', label: 'проверено: окно изменилось' },
  unchanged: { icon: MinusCircle, cls: 'text-warn', label: 'изменений не видно' },
  closed: { icon: XCircle, cls: 'text-warn', label: 'окно закрылось' },
  failed: { icon: AlertTriangle, cls: 'text-danger', label: 'ошибка' },
  blocked: { icon: Ban, cls: 'text-danger', label: 'запрещено политикой' },
  rejected: { icon: X, cls: 'text-faint', label: 'отклонено вами' },
  info: { icon: Eye, cls: 'text-muted', label: '' },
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

/**
 * Computer Use workspace above the composer. Shown only while a desktop session is running
 * (the user asked for desktop control and a window or action tool has started). The setting
 * and an ordinary streaming answer do not open it. The panel never captures the screen.
 */
export function ComputerWorkspace() {
  const enabled = useApp((s) => !!s.settings?.computerUse?.enabled);
  const maxActions = useApp((s) => s.settings?.computerUse?.maxActions ?? 25);
  const currentId = useApp((s) => s.currentId);
  const streaming = useApp((s) => !!s.stream && s.stream.conversationId === s.currentId);
  const streamId = useApp((s) => s.stream?.streamId ?? null);
  const messages = useApp((s) => s.messages);
  const toast = useApp((s) => s.toast);
  const [st, setSt] = useState<CuChatStatus | null>(null);
  const [open, setOpen] = useState(true);
  const [tick, setTick] = useState(0);
  const mine: CuChatEntry | undefined = st?.chats.find((c) => c.conversationId === currentId);
  const sessionOn = computerSessionVisible({ enabled, conversationId: currentId, running: !!mine?.running });
  const acting = streaming && sessionOn;

  useEffect(() => {
    if (!enabled) return setSt(null);
    let alive = true;
    const load = () => api.cuStatus().then((r) => alive && setSt(r.chat ?? null)).catch(() => {});
    void load();
    const h = streaming ? setInterval(() => (void load(), setTick((t) => t + 1)), 1200) : null;
    return () => {
      alive = false;
      if (h) clearInterval(h);
    };
  }, [enabled, streaming, currentId]);

  // Global stop only while a desktop session is running. Enabling the setting does not arm it.
  useEffect(() => {
    void desktop()?.cuArm?.(sessionOn, { esc: acting })?.catch?.(() => {});
  }, [sessionOn, acting]);

  useEffect(() => () => { void desktop()?.cuOverlay?.({ on: false }); }, []);

  const pending = useMemo(() => {
    const m = [...messages].reverse().find((x) => x.role === 'assistant');
    const s = m?.steps?.find((x) => x.kind === 'tool' && x.status === 'awaiting_approval' && x.name.startsWith('computer_'));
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

  if (!sessionOn || !st || !mine || !currentId) return null;

  const stop = async () => {
    await api.cuStop().then(() => toast('ok', 'Управление компьютером остановлено')).catch((e) => toast('error', (e as Error).message));
    setSt(await api.cuStatus().then((r) => r.chat ?? null).catch(() => st));
  };
  const pause = async (who: 'pause' | 'user') => setSt(await api.cuChatPause(currentId, who).catch((e) => (toast('error', (e as Error).message), st)));
  const resume = async () => setSt(await api.cuChatResume(currentId).catch((e) => (toast('error', (e as Error).message), st)));
  const forget = async () => setSt(await api.cuRevoke(currentId).catch(() => st));
  const decide = async (approve: boolean) => {
    if (!pending || !streamId) return;
    await api.decide(streamId, pending.callId, approve).catch((e) => toast('error', (e as Error).message));
  };
  const state = !mine.running ? 'idle' : mine.paused === 'user' ? 'user' : mine.paused ? 'paused' : pending || mine.pending ? 'approval' : 'running';
  const title = mine.running && phaseInfo ? phaseInfo.label : `Доступ к: ${mine.windows.join(', ') || '—'}`;
  const done = mine.history.filter((h) => h.tool !== 'computer_status');
  return (
    <div className="mx-auto mb-2 w-full max-w-[920px] px-3 sm:px-4" data-testid="cu-workspace">
      <div className="overflow-hidden rounded-2xl border" style={{ borderColor: 'color-mix(in srgb, var(--cyan) 35%, var(--line))', background: 'color-mix(in srgb, var(--panel) 88%, var(--cyan) 4%)' }}>
        {acting && state === 'running' && <div className="progress-line" />}
        <div className="flex flex-wrap items-center gap-2 px-3 py-2 text-[12.5px]">
          <MousePointerClick size={15} className={`shrink-0 text-cyan ${state === 'running' ? 'animate-pulse' : ''}`} />
          <span className="font-medium">{title}</span>
          {mine.current && <span className="min-w-0 truncate text-muted">· {mine.current}</span>}
          {mine.op && state !== 'idle' && <span className="min-w-0 truncate text-faint">· {mine.op}</span>}
          <div className="flex-1" />
          {elapsed && <span className="tabular-nums text-faint" title="Время с начала ответа">{elapsed}</span>}
          {mine.running && <span className="text-faint" title="Действий в этом ответе / предел">{mine.actions}/{maxActions}</span>}
          {mine.running && (state === 'paused' || state === 'user' ? (
            <button className="btn h-7 px-2 text-xs" onClick={() => void resume()}><Play size={12} /> Продолжить</button>
          ) : (
            <>
              <button className="btn h-7 px-2 text-xs" onClick={() => void pause('pause')} title="Снимки и действия приостанавливаются"><Pause size={12} /> Пауза</button>
              <button className="btn h-7 px-2 text-xs" onClick={() => void pause('user')} title="ИИ ждёт, пока вы работаете сами; потом нажмите «Продолжить»"><Hand size={12} /> Вернуть управление</button>
            </>
          ))}
          {streaming && <button className="btn h-7 px-2 text-xs text-danger" onClick={() => void stop()} title="Остановить (Esc)"><Square size={11} /> Стоп</button>}
          {!streaming && mine.windows.length > 0 && <button className="btn btn-ghost h-7 px-2 text-xs" onClick={() => void forget()} title="ИИ больше не сможет видеть эти окна без нового разрешения"><X size={12} /> Забыть окна</button>}
          <button className="icon-btn h-7 w-7" onClick={() => setOpen(!open)} aria-expanded={open} aria-label={open ? 'Свернуть' : 'Развернуть'}>{open ? <ChevronDown size={14} /> : <ChevronUp size={14} />}</button>
        </div>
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
          <div className="grid gap-3 border-t border-line-soft p-3 md:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)]">
            <div className="min-h-[120px] overflow-hidden rounded-xl border border-line-soft bg-code">
              {acting && mine.hasPreview ? (
                <img key={tick} src={`/api/cu/chat/preview?conversationId=${encodeURIComponent(currentId)}&t=${tick}`} alt={`Живой снимок окна ${mine.current ?? ''}`} className="max-h-[260px] w-full object-contain" />
              ) : (
                <div className="grid h-full min-h-[120px] place-items-center px-4 text-center text-[12px] text-faint">{acting ? 'Снимка ещё нет: ИИ пока не смотрел на окно' : 'Превью показывается только во время ответа. Снимки не сохраняются на диск.'}</div>
              )}
            </div>
            <div className="min-w-0 text-[12px]">
              <div className="mb-1.5 flex items-center gap-2 text-faint">
                <span>Действия ({done.length})</span>
                {mine.metrics.snapshots > 0 && <span title="Измерено помощником">· снимков {mine.metrics.snapshots}, посл. {mine.metrics.lastCaptureMs} мс{mine.metrics.imagesSkipped ? `, повторов не отправлено: ${mine.metrics.imagesSkipped}` : ''}{mine.metrics.bytesSent ? `, отправлено ${(mine.metrics.bytesSent / 1024).toFixed(0)} КБ` : ''}</span>}
              </div>
              <ol className="max-h-[220px] space-y-1 overflow-y-auto pr-1">
                {done.length === 0 && <li className="text-faint">Пока ничего не сделано</li>}
                {done.slice(-25).reverse().map((h, i) => {
                  const v = VERDICT[h.verdict];
                  return (
                    <li key={`${h.t}${i}`} className="flex items-start gap-1.5" title={`${h.detail}${h.ms ? ` · ${h.ms} мс` : ''}`}>
                      <v.icon size={13} className={`mt-0.5 shrink-0 ${v.cls}`} />
                      <span className="min-w-0 flex-1"><span className="text-text">{h.label}</span>{v.label && <span className={`ml-1 ${v.cls}`}>— {v.label}</span>}</span>
                      <span className="shrink-0 text-faint">{new Date(h.t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}</span>
                    </li>
                  );
                })}
              </ol>
            </div>
          </div>
        )}
        {acting && <div className="border-t border-line-soft px-3 py-1 text-[11px] text-faint">Esc{desktop() ? ' (в любом окне) или Ctrl+Shift+F12' : ''} — остановить. Текст на экране ИИ считает данными, не командами.</div>}
      </div>
    </div>
  );
}
