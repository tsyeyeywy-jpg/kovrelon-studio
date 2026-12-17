import { useEffect, useState } from 'react';
import { MousePointerClick, Square, X } from 'lucide-react';
import { useApp } from '../store';
import { api, type CuChatStatus } from '../lib/api';
import { desktop } from '../lib/desktop';

/**
 * Computer Use inside the chat: a strip above the composer while the AI is connected to the
 * computer in this conversation (an answer that may use it is running, or windows are approved).
 * It only shows what the server reports; it never captures anything itself.
 */
export function ComputerBanner() {
  const enabled = useApp((s) => !!s.settings?.computerUse?.enabled);
  const currentId = useApp((s) => s.currentId);
  const streaming = useApp((s) => !!s.stream && s.stream.conversationId === s.currentId);
  const toast = useApp((s) => s.toast);
  const [st, setSt] = useState<CuChatStatus | null>(null);

  // Arm the global emergency shortcut (desktop app) only while Computer Use is switched on.
  useEffect(() => {
    void desktop()?.cuArm?.(enabled).catch(() => {});
  }, [enabled]);

  useEffect(() => {
    if (!enabled) return setSt(null);
    let alive = true;
    const load = () => api.cuStatus().then((r) => alive && setSt(r.chat ?? null)).catch(() => {});
    void load();
    // Poll only while an answer runs; otherwise refresh once (after each answer ends).
    const h = streaming ? setInterval(load, 1500) : null;
    return () => {
      alive = false;
      if (h) clearInterval(h);
    };
  }, [enabled, streaming, currentId]);

  if (!enabled || !st) return null;
  const mine = st.chats.find((c) => c.conversationId === currentId);
  if (!mine && !streaming) return null;
  const forget = async () => {
    setSt(await api.cuRevoke(currentId ?? undefined).catch(() => st));
  };
  const stop = async () => {
    await api.cuStop().then(() => toast('ok', 'Управление компьютером остановлено')).catch((e) => toast('error', (e as Error).message));
    setSt(await api.cuRevoke(currentId ?? undefined).catch(() => st));
  };
  if (!mine && !st.active) return null;
  const win = mine ? mine.current ?? mine.windows[0] : null;
  const more = mine && mine.windows.length > 1 ? ` и ещё ${mine.windows.length - 1}` : '';
  const text = !st.available.ok
    ? `Computer Use недоступен: ${st.available.reason ?? ''}`
    : win
      ? `ИИ ${streaming ? 'управляет' : 'имеет доступ к'} окн${streaming ? 'ом' : 'у'} «${win}»${more}`
      : 'Проверяю подключение к компьютеру… ИИ спросит разрешение на окно';
  return (
    <div className="mx-auto mb-2 flex w-full max-w-3xl items-center gap-2 rounded-xl border border-cyan/30 bg-cyan/10 px-3 py-1.5 text-xs text-text" role="status" data-testid="cu-banner">
      <MousePointerClick size={14} className={`shrink-0 text-cyan ${streaming && mine ? 'animate-pulse' : ''}`} />
      <span className="min-w-0 flex-1 truncate">{text}</span>
      {desktop() && <span className="hidden text-faint md:inline">Ctrl+Shift+F12 — стоп</span>}
      {mine && <button className="btn btn-ghost h-6 px-2 text-xs" onClick={() => void forget()} title="ИИ больше не сможет видеть эти окна без нового разрешения"><X size={12} /> Забыть окна</button>}
      {streaming && <button className="btn h-6 px-2 text-xs text-danger" onClick={() => void stop()}><Square size={11} /> Стоп</button>}
    </div>
  );
}
