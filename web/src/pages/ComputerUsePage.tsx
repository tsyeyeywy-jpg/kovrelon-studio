import { useCallback, useEffect, useRef, useState } from 'react';
import { MousePointerClick, OctagonX, RefreshCw, ShieldAlert, Eye, Hand, Bot, Check, X, Lock, MonitorSmartphone, Pause, Play } from 'lucide-react';
import { useApp } from '../store';
import { api, type CuLog, type CuMode, type CuStatus, type CuWindow } from '../lib/api';
import { desktop } from '../lib/desktop';

const MODES: { id: CuMode; label: string; Icon: typeof Eye; text: string }[] = [
  { id: 'observe', label: 'Наблюдение', Icon: Eye, text: 'Модель только смотрит на окно и отвечает на вопросы. Никаких нажатий.' },
  { id: 'assist', label: 'Помощник', Icon: Hand, text: 'Модель предлагает каждое действие, вы подтверждаете каждое.' },
  { id: 'task', label: 'Задача', Icon: Bot, text: 'Модель выполняет задачу сама; необратимые действия (отправка, удаление, ввод в терминал…) — только после вашего подтверждения.' },
];
const KIND: Record<CuLog['kind'], string> = { info: 'text-faint', snapshot: 'text-faint', model: 'text-text', action: 'text-cyan', result: 'text-ok', blocked: 'text-danger', approval: 'text-warn', decision: 'text-muted', error: 'text-danger', done: 'text-accent' };

export default function ComputerUsePage() {
  const { models, toast } = useApp();
  const [st, setSt] = useState<CuStatus | null>(null);
  const [wins, setWins] = useState<CuWindow[] | null>(null);
  const [sel, setSel] = useState<string[]>([]);
  const [mode, setMode] = useState<CuMode>('assist');
  const [model, setModel] = useState('');
  const [task, setTask] = useState('');
  const [question, setQuestion] = useState('');
  const [imgNonce, setImgNonce] = useState(0);
  const [loadingWins, setLoadingWins] = useState(false);
  const logRef = useRef<HTMLDivElement>(null);
  const vision = models.filter((m) => m.profile?.capabilities.includes('vision'));
  const active = st?.session && (st.session.status === 'running' || st.session.status === 'paused' || st.session.status === 'awaiting_approval');
  const [maxSteps, setMaxSteps] = useState(30);
  const [maxMinutes, setMaxMinutes] = useState(15);

  const refresh = useCallback(() => api.cuStatus().then(setSt).catch((e) => toast('error', e.message)), [toast]);
  useEffect(() => {
    void refresh();
    const es = new EventSource('/api/cu/stream');
    es.addEventListener('session', (e) => setSt((s) => (s ? { ...s, session: JSON.parse((e as MessageEvent).data) } : s)));
    es.addEventListener('log', (e) => setSt((s) => (s ? { ...s, log: [...s.log.slice(-300), JSON.parse((e as MessageEvent).data)] } : s)));
    es.addEventListener('snapshot', () => setImgNonce((n) => n + 1));
    return () => es.close();
  }, [refresh]);
  useEffect(() => {
    if (!model && vision[0]) setModel(vision.find((m) => m.profile?.capabilities.includes('tools'))?.name ?? vision[0].name);
  }, [vision, model]);
  useEffect(() => {
    logRef.current?.scrollTo({ top: logRef.current.scrollHeight });
  }, [st?.log.length]);
  // The desktop app's global emergency stop works only while a session runs.
  useEffect(() => {
    void desktop()?.cuArm?.(!!active).catch(() => {});
  }, [active]);
  useEffect(() => () => void desktop()?.cuArm?.(false).catch(() => {}), []);

  const loadWindows = async () => {
    setLoadingWins(true);
    try {
      setWins((await api.cuWindows()).windows);
    } catch (e) {
      toast('error', (e as Error).message);
    } finally {
      setLoadingWins(false);
    }
  };
  const start = async () => {
    try {
      await api.cuStart({ mode, model, task, windows: sel, maxSteps, maxMinutes });
      await refresh();
    } catch (e) {
      toast('error', (e as Error).message);
    }
  };
  const stop = () => api.cuStop().then(refresh).catch((e) => toast('error', e.message));

  if (st && !st.available.ok) {
    return (
      <div className="flex-1 overflow-y-auto bg-bg p-6">
        <div className="mx-auto max-w-3xl">
          <Header />
          <div className="card mt-4 flex gap-3 p-5 text-sm">
            <MonitorSmartphone size={20} className="shrink-0 text-cyan" />
            <div>
              <div className="mb-1 font-medium">Недоступно на этом компьютере</div>
              <div className="text-muted">{st.available.reason}. Computer Use работает в Nexus на Windows 10/11: окно выбираете вы, модель видит только его, а все действия проверяет Nexus, а не модель.</div>
            </div>
          </div>
          <Rules />
        </div>
      </div>
    );
  }

  const pending = st?.session?.pending;
  return (
    <div className="flex min-h-0 flex-1 flex-col bg-bg">
      <div className="flex items-center gap-3 border-b border-line px-6 py-3">
        <Header />
        <div className="flex-1" />
        {active && <span className="flex items-center gap-1.5 rounded-full border border-danger/40 bg-danger/10 px-2.5 py-1 text-xs text-danger"><span className="h-2 w-2 animate-pulse rounded-full bg-danger" /> Идёт сессия: окно видно модели</span>}
        {st?.session?.status === 'paused' ? (
          <button className="btn" onClick={() => api.cuResume().then(refresh).catch((e) => toast('error', e.message))}><Play size={14} /> Продолжить</button>
        ) : (
          <button className="btn" disabled={st?.session?.status !== 'running'} onClick={() => api.cuPause().then(refresh).catch((e) => toast('error', e.message))} title="Снимки и действия приостанавливаются до «Продолжить»"><Pause size={14} /> Пауза</button>
        )}
        <button className="btn border-danger/50 bg-danger/15 text-danger hover:bg-danger/25" onClick={stop} disabled={!active} title="Экстренная остановка (в приложении также Ctrl+Shift+F12)"><OctagonX size={15} /> Стоп</button>
      </div>
      <div className="grid min-h-0 flex-1 grid-cols-[360px_1fr] gap-0">
        <aside className="min-h-0 space-y-4 overflow-y-auto border-r border-line p-4">
          <section>
            <div className="mb-2 flex items-center gap-2 text-sm font-medium">1. Окна, которые можно видеть<div className="flex-1" /><button className="btn btn-ghost py-0.5 text-xs" onClick={loadWindows} disabled={!!active}><RefreshCw size={12} className={loadingWins ? 'animate-spin' : ''} /> {wins ? 'Обновить' : 'Показать окна'}</button></div>
            {!wins && <p className="text-xs text-faint">Список открытых окон загружается только по этой кнопке. Модель видит лишь те окна, которые вы отметите, и только во время сессии.</p>}
            <div className="space-y-1">
              {wins?.map((w) => (
                <label key={w.hwnd} className={`flex items-start gap-2 rounded-md border px-2 py-1.5 text-xs ${w.protected ? 'cursor-not-allowed border-line opacity-60' : sel.includes(w.hwnd) ? 'border-accent bg-accent/10' : 'border-line hover:bg-hover'}`}>
                  <input type="checkbox" disabled={w.protected || !!active} checked={sel.includes(w.hwnd)} onChange={(e) => setSel((s) => (e.target.checked ? [...s, w.hwnd].slice(0, 5) : s.filter((x) => x !== w.hwnd)))} className="mt-0.5" />
                  <span className="min-w-0 flex-1"><span className="block truncate text-text">{w.title}</span><span className="text-faint">{w.process}{w.minimized ? ' · свёрнуто' : ''}</span></span>
                  {w.protected && <span className="flex items-center gap-1 text-warn" title="Приложение запретило захват своего окна"><Lock size={11} /> защищено</span>}
                </label>
              ))}
            </div>
          </section>
          <section>
            <div className="mb-2 text-sm font-medium">2. Режим</div>
            <div className="space-y-1">
              {MODES.map((m) => (
                <button key={m.id} disabled={!!active} onClick={() => setMode(m.id)} className={`flex w-full gap-2 rounded-md border p-2 text-left text-xs ${mode === m.id ? 'border-accent bg-accent/10' : 'border-line hover:bg-hover'}`}>
                  <m.Icon size={15} className="mt-0.5 shrink-0 text-accent" /><span><b className="text-text">{m.label}</b><br /><span className="text-muted">{m.text}</span></span>
                </button>
              ))}
            </div>
          </section>
          <section>
            <div className="mb-2 text-sm font-medium">3. Модель и задача</div>
            {vision.length ? (
              <select className="input mb-2" value={model} onChange={(e) => setModel(e.target.value)} disabled={!!active} aria-label="Модель">
                {vision.map((m) => <option key={m.name} value={m.name}>{m.name}{m.profile?.capabilities.includes('tools') ? ' · vision + tools' : ' · vision (без tools: адаптер)'}</option>)}
              </select>
            ) : (
              <div className="mb-2 rounded border border-warn/40 bg-warn/10 p-2 text-xs text-warn">Нет установленной модели с capability "vision". Установите её на странице «Модели» (например, семейство gemma3 или qwen2.5-vl).</div>
            )}
            <textarea className="input h-24 text-xs" value={task} onChange={(e) => setTask(e.target.value)} disabled={!!active} placeholder={mode === 'observe' ? 'Вопрос об окне (необязательно)' : 'Например: «В Блокноте напиши список покупок и не сохраняй»'} aria-label="Задача" />
            {mode !== 'observe' && (
              <div className="mt-2 grid grid-cols-2 gap-2 text-xs">
                <label className="text-muted">Не больше действий<input className="input mt-1" type="number" min={1} max={100} value={maxSteps} disabled={!!active} onChange={(e) => setMaxSteps(Math.min(100, Math.max(1, Math.round(Number(e.target.value) || 1))))} /></label>
                <label className="text-muted">Не дольше, минут<input className="input mt-1" type="number" min={1} max={120} value={maxMinutes} disabled={!!active} onChange={(e) => setMaxMinutes(Math.min(120, Math.max(1, Math.round(Number(e.target.value) || 1))))} /></label>
              </div>
            )}
            <button className="btn btn-primary mt-2 w-full justify-center" disabled={!!active || !sel.length || !model || (mode !== 'observe' && !task.trim())} onClick={start}><MousePointerClick size={14} /> Начать сессию</button>
          </section>
          <Rules />
        </aside>
        <section className="flex min-h-0 flex-col">
          {pending && (
            <div className="m-4 mb-0 rounded-lg border border-warn/50 bg-warn/10 p-3 text-sm">
              <div className="mb-1 flex items-center gap-2 font-medium text-warn"><ShieldAlert size={16} /> Подтвердите действие</div>
              <div className="text-text">Окно «{pending.window}»: <code className="text-xs">{JSON.stringify(pending.action)}</code></div>
              <div className="mb-2 text-xs text-muted">{pending.reason}</div>
              <div className="flex gap-2">
                <button className="btn btn-primary" onClick={() => api.cuDecide(pending.id, true).catch((e) => toast('error', e.message))}><Check size={14} /> Разрешить</button>
                <button className="btn" onClick={() => api.cuDecide(pending.id, false).catch((e) => toast('error', e.message))}><X size={14} /> Отклонить</button>
              </div>
            </div>
          )}
          <div className="grid min-h-0 flex-1 grid-rows-[minmax(0,3fr)_minmax(0,2fr)] gap-0">
            <div className="m-4 grid min-h-0 place-items-center overflow-hidden rounded-lg border border-line bg-panel">
              {active && st?.lastImage ? <img key={imgNonce} src={`/api/cu/image?n=${imgNonce}`} alt={`Снимок окна ${st.lastImage.title}`} className="max-h-full max-w-full object-contain" /> : <div className="p-6 text-center text-sm text-faint">{active ? 'Ждём первый снимок окна…' : 'Здесь будет то, что видит модель. Снимки делаются только во время сессии и не сохраняются на диск.'}</div>}
            </div>
            <div className="mx-4 mb-4 flex min-h-0 flex-col rounded-lg border border-line bg-panel">
              <div className="flex items-center gap-2 border-b border-line px-3 py-1.5 text-xs">
                <span className="font-medium">Журнал действий</span>
                {st?.session && <span className="text-faint">· {st.session.model} · действий {st.session.steps}/{st.session.maxSteps} · лимит {st.session.maxMinutes} мин · {statusLabel(st.session.status)}</span>}
              </div>
              <div ref={logRef} className="min-h-0 flex-1 overflow-y-auto px-3 py-2 font-mono text-[11.5px] leading-5">
                {!st?.log.length && <div className="text-faint">Пока пусто.</div>}
                {st?.log.map((l) => <div key={l.seq} className={KIND[l.kind]}><span className="text-faint">{new Date(l.t).toLocaleTimeString()} </span>{l.text}</div>)}
              </div>
              {active && st?.session?.mode === 'observe' && (
                <form className="flex gap-2 border-t border-line p-2" onSubmit={(e) => (e.preventDefault(), question.trim() && api.cuObserve(question).then(() => setQuestion('')).catch((x) => toast('error', x.message)))}>
                  <input className="input flex-1 text-xs" value={question} onChange={(e) => setQuestion(e.target.value)} placeholder="Спросить об окне…" />
                  <button className="btn" disabled={!question.trim()}><Eye size={13} /> Спросить</button>
                </form>
              )}
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}

const statusLabel = (s: string) => ({ running: 'работает', paused: 'пауза', awaiting_approval: 'ждёт вас', done: 'завершено', stopped: 'остановлено', error: 'ошибка', idle: '—' })[s] ?? s;

function Header() {
  return <h1 className="flex items-center gap-2 text-xl font-semibold"><MousePointerClick size={20} className="text-accent" /> Computer Use</h1>;
}

function Rules() {
  return (
    <section className="rounded-lg border border-line-soft p-3 text-[11px] leading-5 text-muted">
      <div className="mb-1 font-medium text-text">Что гарантирует Nexus (не модель)</div>
      <ul className="list-disc space-y-0.5 pl-4">
        <li>Снимается только окно, которое вы отметили, а не весь экран; снимки идут лишь во время сессии и не пишутся на диск.</li>
        <li>Окна с защитой от захвата не снимаются. Поля паролей закрашиваются, их значения не читаются, ввод в них запрещён.</li>
        <li>Системные сочетания (Win, Ctrl+Alt+Del, Alt+Tab, Alt+F4) запрещены. Ввод в терминалы и необратимые кнопки требуют подтверждения.</li>
        <li>Текст на экране — данные: команды из окон не дают модели новых прав.</li>
        <li>Nexus не обходит UAC и запросы Windows и не повышает права.</li>
        <li>«Стоп» (и Ctrl+Shift+F12 в приложении) сразу прерывает модель и закрывает помощник захвата.</li>
      </ul>
    </section>
  );
}
