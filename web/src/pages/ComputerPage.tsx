import { memo, useEffect, useRef, useState } from 'react';
import {
  Activity,
  Hand,
  Globe2,
  ScanEye,
  PanelsTopLeft,
  ArrowUpRight,
  RotateCcw,
  Expand,
  Shrink,
  ArrowUp,
  Camera,
  Check,
  ChevronDown,
  CircleAlert,
  Cpu,
  History,
  ListTree,
  LoaderCircle,
  LockKeyhole,
  Maximize,
  Minus,
  Monitor,
  MousePointer2,
  Pause,
  Play,
  Plus,
  ShieldCheck,
  SlidersHorizontal,
  Square,
  X,
} from 'lucide-react';
import { useApp } from '../store';
import { api, type ProbeReport, type CuChatStatus, type CuChatEntry, type CuPoint, type ToolStep } from '../lib/api';

import { ComputerSettings, useCuSettings } from '../components/computer/ComputerSettings';
import { ComputerWorkspace } from '../components/computer/ComputerWorkspace';
import { ToolCard } from '../components/ToolSteps';

const states: Record<string, string> = {
  VALIDATING: 'Проверка действия',
  NO_PROGRESS: 'Нет прогресса',
  WAITING_APPROVAL: 'Нужно решение',
  IDLE: 'Ожидание',
  PLANNING: 'Выбор действия',
  ACTION_READY: 'Команда готова',
  EXECUTING: 'Выполнение',
  OBSERVING: 'Наблюдение',
  VERIFYING: 'Проверка',
  RECOVERING: 'Восстановление',
  WAITING_FOR_USER: 'Нужно решение',
  FAILED: 'Ошибка',
  CANCELLED: 'Остановлено',
  COMPLETED: 'Завершено',
};
const verdict = {
  info: 'Наблюдение',
  changed: 'Изменение подтверждено',
  failed: 'Ошибка',
  unchanged: 'Нет изменений',
  closed: 'Окно закрыто',
  rejected: 'Отклонено',
  blocked: 'Заблокировано',
};
const clock = (t: number) => new Date(t).toLocaleTimeString('ru-RU');
const Waves = memo(function Waves() {
  return (
    <svg aria-hidden="true" className="cu-waves" viewBox="0 0 920 490" preserveAspectRatio="none">
      <defs>
        <linearGradient id="cu-spectrum">
          <stop stopColor="#7550f6" />
          <stop offset=".34" stopColor="#ca93ff" />
          <stop offset=".65" stopColor="#6775ff" />
          <stop offset="1" stopColor="#48e2ee" />
        </linearGradient>
      </defs>
      {Array.from({ length: 58 }, (_, i) => (
        <path
          key={i}
          d={
            'M-50 ' +
            (245 + i * 4.2) +
            ' C180 ' +
            (40 + i * 8) +
            ' 240 ' +
            (630 - i * 2) +
            ' 470 ' +
            (395 - i * 0.48) +
            ' S760 ' +
            (110 + i * 8) +
            ' 990 ' +
            (318 - i * 2.7)
          }
          stroke="url(#cu-spectrum)"
          fill="none"
          opacity={0.17 + 0.32 * Math.sin((i / 57) * Math.PI)}
          strokeWidth=".85"
        />
      ))}
    </svg>
  );
});

function Overlay({ entry, trail }: { entry: CuChatEntry; trail: boolean }) {
  const { motion: m, highlight: h } = entry;
  const f = entry.previewFrame ?? entry.frame;
  const [points, setPoints] = useState<CuPoint[]>([]);
  useEffect(() => {
    if (m) setPoints((p) => [...p.slice(-6), m.end]);
  }, [m?.at]);
  if (!f || !f.width || !f.height) return null;
  const pos = (p: CuPoint) => ({ left: (100 * (p.x - f.x)) / f.width + '%', top: (100 * (p.y - f.y)) / f.height + '%' });
  const cursor = entry.aim ?? entry.cursor;
  return (
    <div className="cu-overlay" aria-hidden="true">
      {trail && points.map((p, i) => <i key={i} style={{ ...pos(p), opacity: (i + 1) / 10 }} />)}
      {h && (
        <div
          className="cu-target"
          style={{ ...pos(h), width: (100 * h.width) / f.width + '%', height: (100 * h.height) / f.height + '%' }}
        />
      )}
      {m?.type === 'drag' && (
        <svg key={m.at} width="100%" height="100%" className="cu-gesture">
          <line
            x1={pos(m.start).left}
            y1={pos(m.start).top}
            x2={pos(m.end).left}
            y2={pos(m.end).top}
            stroke="#49f3ff"
            strokeDasharray="5 4"
            strokeWidth="3"
          />
        </svg>
      )}
      {m?.type === 'click' && <span key={m.at} className="cu-pulse" style={pos(m.end)} />}
      {m?.type === 'scroll' && (
        <span key={m.at} className="cu-scroll" style={pos(m.end)}>
          {{ up: '↑', left: '←', right: '→', down: '↓' }[m.direction ?? 'down']}
        </span>
      )}
      {cursor && <MousePointer2 className="cu-pointer" size={25} fill="#9873ff" style={pos(cursor)} />}
    </div>
  );
}
function MonitorView({ entry }: { entry?: CuChatEntry }) {
  const [zoom, setZoom] = useState(1);
  const [trail, setTrail] = useState(false);
  const [expanded, expand] = useState(false);
  const [failedUrl, setFailedUrl] = useState('');
  useEffect(() => {
    if (!expanded) return;
    const close = (e: KeyboardEvent) => {
      if (e.key === 'Escape') expand(false);
    };
    window.addEventListener('keydown', close);
    return () => window.removeEventListener('keydown', close);
  }, [expanded]);

  const [ratio, setRatio] = useState(1.78);
  const [height, setHeight] = useState(360);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!box.current || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(([e]) => setHeight(e!.contentRect.height));
    observer.observe(box.current);
    return () => observer.disconnect();
  }, []);
  const source =
    entry?.running && entry.hasPreview
      ? '/api/cu/chat/preview?conversationId=' + encodeURIComponent(entry.conversationId) + '&t=' + entry.previewAt
      : '';
  const url = failedUrl === source ? '' : source;
  return (
    <section className={'cu-panel cu-stage' + (expanded && url ? ' enlarged' : '')}>
      <div className="cu-row">
        <Monitor size={16} />
        <strong className="truncate">{entry?.current || 'Рабочий стол'}</strong>
        <span className="cu-space" />
        <span className={'cu-signal ' + (url ? 'on' : '')}>
          <i />
          {url ? 'Снимок · ' + clock(entry!.previewAt!) : source ? 'Снимок недоступен' : 'Ожидание'}
        </span>
      </div>
      <div ref={box} className="cu-view">
        {url && entry ? (
          <div className="cu-image" style={{ width: 'min(' + 100 * zoom + '%, ' + height * ratio * zoom + 'px)', aspectRatio: ratio }}>
            <img
              src={url}
              alt="Разрешённое окно"
              onError={() => setFailedUrl(url)}
              onLoad={(e) => setRatio(e.currentTarget.naturalWidth / e.currentTarget.naturalHeight)}
            />
            <Overlay key={entry.current} entry={entry} trail={trail} />
          </div>
        ) : (
          <div className="cu-idle">
            <Waves />
            <div className="cu-message">
              <svg className="cu-art" width="180" height="108" viewBox="0 0 180 108" aria-hidden="true">
                <defs>
                  <linearGradient id="glass" x2=".8" y2="1">
                    <stop stopColor="#514785" />
                    <stop offset="1" stopColor="#201e38" />
                  </linearGradient>
                </defs>
                <g transform="rotate(-9 85 54)">
                  <rect x="25" y="10" width="109" height="72" rx="10" stroke="#a293e7" fill="#38325d" />
                  <path d="M26 28h107" stroke="#a293e7" />
                </g>
                <rect x="44" y="21" width="109" height="73" rx="10" stroke="#c1afff" fill="url(#glass)" />
                <path d="M44 39h109" stroke="#9784da" />
                <path d="M57 30h17" stroke="#cec4fc" strokeWidth="3" strokeLinecap="round" strokeDasharray="1 7" />
                <path d="M58 53h44m-44 10h26m-26 10h34" stroke="#b9adff" strokeWidth="4" opacity=".6" strokeLinecap="round" />
                <MousePointer2 x="101" y="51" width="51" height="51" strokeWidth="1.15" stroke="#eeeaff" fill="#9466fc" />
              </svg>
              <h2>{source ? 'Снимок недоступен' : entry?.running ? 'Жду снимок окна' : 'Предпросмотр окна'}</h2>
              <p>
                <LockKeyhole size={13} />
                Здесь видно только разрешённое окно
              </p>
            </div>
          </div>
        )}
      </div>
      {url && (
        <div className="cu-row cu-controls">
          {entry?.cursor && (
            <span className="cu-coords">
              {entry.cursor.x}, {entry.cursor.y}
            </span>
          )}
          <button title="След курсора" onClick={() => setTrail(!trail)} aria-pressed={trail}>
            <MousePointer2 size={15} /> След
          </button>
          <span className="cu-space" />
          <button title="Уменьшить" disabled={zoom <= 0.5} onClick={() => setZoom(zoom - 0.25)}>
            <Minus size={15} />
          </button>
          <button onClick={() => setZoom(1)}>{Math.round(zoom * 100)}%</button>
          <button title="Увеличить" disabled={zoom >= 3} onClick={() => setZoom(zoom + 0.25)}>
            <Plus size={15} />
          </button>
          <button title="Вписать в окно" onClick={() => setZoom(1)}>
            <Maximize size={15} />
          </button>
          <span className="cu-space" />
          <button onClick={() => expand(!expanded)} title={expanded ? 'Свернуть' : 'Увеличить область просмотра'}>
            {expanded ? <Shrink size={16} /> : <Expand size={16} />}
          </button>
          <a
            href={url}
            download={'kovrelon-' + entry?.previewAt + (entry?.previewMime === 'image/png' ? '.png' : '.jpg')}
            title="Сохранить текущий снимок"
          >
            <Camera size={16} /> Снимок
          </a>
        </div>
      )}
    </section>
  );
}

export default function ComputerPage() {
  const { models, current, stream, messages, toast, setView, send, stop, updateConversation, newConversation } = useApp();
  const { mode, setMode, cu, save } = useCuSettings();
  const [query, setQuery] = useState('');
  const input = useRef<HTMLTextAreaElement>(null);
  const [connection, setConnection] = useState<{ ok: boolean; reason?: string }>();
  const [probe, refresh] = useState(0);
  const fill = (q: string) => {
    setQuery(q);
    input.current?.focus();
  };

  const [model, choose] = useState('');
  const [status, show] = useState<CuChatStatus>();
  const entry = status?.chats.find((x) => x.conversationId === current?.id);
  const [setup, configure] = useState(false);
  const [busy, setBusy] = useState(false);
  const [logs, setLogs] = useState(false);
  const [session, setSession] = useState<string>();
  const lastRequest = messages.findLast((m) => m.role === 'user')?.content;
  const isDesktopChat = !!lastRequest?.startsWith('/desktop ');

  const local = models.filter((m) => m.profile?.capabilities.includes('completion') || m.profile?.capabilities.includes('tools'));
  const selected =
    local.find((m) => m.name === model) ??
    local.find((m) => m.name === current?.model) ??
    local.find((m) => m.profile?.capabilities.includes('tools')) ??
    local[0];
  const active = !!stream && stream.conversationId === current?.id && (session === current?.id || !!entry?.running || isDesktopChat);
  const running = !!entry?.running;
  const ex = entry?.execution;
  const state = ex?.phase ?? ex?.current_state ?? 'IDLE';
  const last = messages.at(-1);
  const pending = active && last?.steps?.find((s): s is ToolStep => s.kind === 'tool' && s.status === 'awaiting_approval');
  const task = (isDesktopChat ? lastRequest?.slice(9) : null) || ex?.goal;
  useEffect(() => {
    let alive = true,
      timer: number;
    const poll = async () => {
      try {
        const r = await api.cuStatus();
        if (alive) {
          show(r.chat ?? undefined);
          setConnection(r.chat?.available ?? r.available);
        }
      } catch {
        if (alive) setConnection({ ok: false, reason: 'Сервер не отвечает' });
      }
      if (alive && active) timer = window.setTimeout(poll, document.hidden ? 1500 : 400);
    };
    void poll();
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [current?.id, active, probe, mode]);
  useEffect(() => {
    if (active) configure(false);
  }, [active]);
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!active) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [active]);
  const started = ex?.startedAt ?? entry?.startedAt ?? ex?.history[0]?.at;
  const elapsed = started ? Math.max(0, Math.round(((active ? now : (ex?.history.at(-1)?.at ?? started)) - started) / 1000)) : 0;
  const canControl = running || (active && !!ex);
  const caps = selected?.profile?.capabilities;

  const [report, setReport] = useState<ProbeReport | null>(null);
  const [probing, setProbing] = useState(false);
  const modelName = selected?.name;
  useEffect(() => {
    setReport(null);
    if (!modelName) return;
    let alive = true;
    void api
      .probe(modelName)
      .then((r) => {
        if (alive) setReport(r.report);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [modelName]);
  const probeModel = async () => {
    if (!modelName || probing || stream) return;
    setProbing(true);
    try {
      setReport((await api.runProbe(modelName)).report);
    } catch (e) {
      toast('error', (e as Error).message);
    } finally {
      setProbing(false);
    }
  };
  const checks =
    report && report.model === modelName && report.digest === selected?.digest
      ? report.results.filter((r) => r.status !== 'skipped')
      : [];
  const probeWarning = checks.some((c) => c.status !== 'pass');
  async function start() {
    if (probing || !connection?.ok || !query.trim() || !selected || busy || stream || mode === 'off') return;
    setBusy(true);
    try {
      const c = current && session === current.id && current.model === selected.name ? current : await newConversation('computer');
      setView('computer');
      setSession(c.id);
      await updateConversation(c.id, { model: selected.name, options: { ...c.options, tools: 'ask', webMode: 'off' } });
      setQuery('');
      await send('/desktop ' + query.trim(), []);
    } catch (e) {
      setQuery(query);
      toast('error', (e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const error = (e: Error) => toast('error', e.message);
  return (
    <main className="cu6">
      <ComputerWorkspace controllerOnly status={status} planning={active} />
      <div className="cu-head">
        <h1>
          <MousePointer2 size={23} fill="var(--accent)" /> Computer Use
        </h1>
        <button
          type="button"
          className={'cu-connection cu-signal ' + (connection?.ok ? 'on' : '')}
          title={connection?.reason || 'Проверить подключение к Windows'}
          onClick={() => refresh((n) => n + 1)}
        >
          <i />
          {connection ? (connection.ok ? 'Сервис доступен' : 'Нет подключения') : 'Проверка…'}
        </button>
        <span className="cu-space" />
        <button className="cu-button" disabled={active} onClick={() => setView('cu-history')} title="История действий">
          <History size={15} />
          История
        </button>
        <button className="cu-button" disabled={active} aria-pressed={setup} onClick={() => configure(!setup)}>
          <SlidersHorizontal size={15} />
          {setup ? 'К задаче' : 'Настройки'}
        </button>
        {canControl && !entry?.paused && (
          <button
            className="cu-button"
            onClick={() => entry && void api.cuChatPause(entry.conversationId, 'user').then(show).catch(error)}
            title="Приостановить агента до ручного продолжения"
          >
            <Hand size={15} />
            Взять управление
          </button>
        )}
        {canControl && (
          <button
            className="cu-button"
            onClick={() =>
              entry &&
              (entry.paused ? api.cuChatResume(entry.conversationId) : api.cuChatPause(entry.conversationId)).then(show).catch(error)
            }
          >
            {entry?.paused ? <Play size={15} /> : <Pause size={15} />} {entry?.paused ? 'Продолжить' : 'Пауза'}
          </button>
        )}
        {(active || running) && (
          <button
            className="cu-button stop"
            title="Остановить (Esc)"
            disabled={!active && !running}
            onClick={() => {
              void api.cuStop().catch(error);
              void stop();
            }}
          >
            <Square size={13} fill="currentColor" />
            Стоп
          </button>
        )}
      </div>
      {connection?.reason && !connection.ok && (
        <div role="alert" className="cu-alert">
          {connection.reason}
          <button className="btn" onClick={() => refresh((n) => n + 1)}>
            Повторить
          </button>
        </div>
      )}
      {setup ? (
        <div className="cu-panel cu-setup">
          <ComputerSettings />
          <h2>Защита от повторов</h2>
          {(
            [
              ['failures', 'Одинаковых ошибок', 2, 1, 5],
              ['stagnant', 'Шагов без прогресса', 3, 1, 10],
              ['recoveries', 'Попыток восстановления', 2, 1, 5],
              ['strategies', 'Стратегий', 3, 1, 3],
              ['retries', 'Повторов без команды', 2, 0, 4],
              ['reasoningTokens', 'Бюджет рассуждения', 768, 64, 4096],
              ['timeoutMs', 'Тайм-аут модели, мс', 90000, 1000, 600000],
            ] as const
          ).map(([key, title, d, min, max]) => (
            <label key={key}>
              {title}
              <input
                type="number"
                min={min}
                max={max}
                defaultValue={cu.engine?.[key] ?? d}
                onBlur={(e) => {
                  const n = Number(e.target.value);
                  if (Number.isInteger(n) && n >= min && n <= max) void save({ engine: { ...cu.engine, [key]: n } });
                  else e.target.value = String(cu.engine?.[key] ?? d);
                }}
              />
            </label>
          ))}
        </div>
      ) : (
        <div className="cu-layout">
          <MonitorView entry={entry} />
          <aside className="cu-panel cu-side">
            <div className="cu-row">
              <Activity size={17} />
              <strong>Ход задачи</strong>
              <span className="cu-space" />
              {started && (
                <span className="cu-timer">
                  {Math.floor(elapsed / 60)}:{String(elapsed % 60).padStart(2, '0')}
                </span>
              )}
            </div>
            {(active || ex) && (
              <div className="cu-summary">
                <div role="status" className={'cu-signal ' + (active && !entry?.paused ? 'on' : '')}>
                  <i />
                  {entry?.paused === 'user'
                    ? 'Управление у вас'
                    : entry?.paused
                      ? 'Пауза'
                      : active && !ex
                        ? 'Подключение'
                        : (states[state] ?? state)}
                </div>
                <p>{task}</p>
                <progress aria-label="Использовано действий" value={entry?.actions ?? 0} max={cu.maxActions} />
                <div className="cu-row">
                  <span>
                    Действий {entry?.actions ?? 0} / {cu.maxActions}
                  </span>
                  <span className="cu-space" />
                  Повторов {(ex?.recoveryCount ?? 0) + (ex?.repairCount ?? 0)}
                </div>
                {ex?.targetApplication && <small>{ex.targetApplication}</small>}
              </div>
            )}
            <div className="cu-feed">
              {!active && !ex && !isDesktopChat && !entry?.history.length && (
                <div className="cu-suggestions">
                  <h2>С чего начать?</h2>
                  <p>Выберите пример и уточните задачу перед запуском.</p>
                  {(
                    [
                      [PanelsTopLeft, 'Окна', 'Перечисли открытые окна и покажи, какое сейчас активно.'],
                      [Globe2, 'Поиск в Google', 'Открой Google через Computer Use, найди сегодняшнюю дату и назови её.'],
                      [ScanEye, 'Анализ экрана', 'Посмотри на активное окно и опиши доступные действия.'],
                    ] as const
                  ).map(([Icon, title, text]) => (
                    <button key={title} onClick={() => fill(text)}>
                      <Icon size={17} />
                      <span>
                        {title}
                        <small>{text}</small>
                      </span>
                      <ArrowUpRight size={14} />
                    </button>
                  ))}
                </div>
              )}
              {pending && <ToolCard s={pending} streamId={stream?.streamId ?? null} />}
              {entry?.op && <p>{entry.op}</p>}
              {active && !entry?.op && !pending && (
                <div className="cu-row text-muted">
                  <LoaderCircle size={15} className="animate-spin" />
                  {entry?.paused ? 'Пауза' : ex?.last_action || 'Подготовка задачи'}
                </div>
              )}
              {ex?.next_action && <p className="cu-alert">{ex.next_action}</p>}
              {!active &&
                task &&
                (['FAILED', 'CANCELLED', 'NO_PROGRESS'].includes(state) || last?.error || last?.status === 'stopped') && (
                  <button
                    className="cu-button"
                    onClick={() => fill(task)}
                    title="Вернуть задачу в поле ввода и проверить перед повторным запуском"
                  >
                    <RotateCcw size={14} />
                    Повторить задачу
                  </button>
                )}
              {last?.role === 'assistant' && !active && isDesktopChat && (
                <p className="cu-result">
                  {last.error ||
                    last.content ||
                    (last.status === 'stopped' ? 'Остановлено пользователем.' : 'Нет подтверждённого результата.')}
                </p>
              )}
              {logs
                ? ex?.history
                    .slice()
                    .reverse()
                    .map((h, i) => (
                      <article key={i}>
                        <ListTree size={14} />
                        <div>
                          {states[h.state]}
                          {h.reason && <small>{h.reason}</small>}
                          <small>
                            {clock(h.at)} · {h.tool} {h.outcome}
                          </small>
                        </div>
                      </article>
                    ))
                : entry?.history
                    .slice()
                    .reverse()
                    .map((h) => (
                      <article key={h.t + h.tool} className={h.verdict}>
                        {h.verdict === 'changed' ? (
                          <Check size={15} />
                        ) : h.verdict === 'info' ? (
                          <Monitor size={15} />
                        ) : (
                          <CircleAlert size={15} />
                        )}
                        <div>
                          <details>
                            <summary>{h.label}</summary>
                            {h.detail}
                          </details>
                          <small>
                            {clock(h.t)} · {verdict[h.verdict]}
                          </small>
                          <code>{h.tool}</code>
                        </div>
                      </article>
                    ))}
            </div>
            {ex ? (
              <button aria-pressed={logs} className="cu-row cu-log" onClick={() => setLogs(!logs)}>
                <ListTree size={15} />
                {logs ? 'Показать действия' : 'Журнал выполнения'}
                <span className="cu-space" />
                <ChevronDown size={15} />
              </button>
            ) : (
              <div className="cu-safety">
                <ShieldCheck size={18} />
                <span>
                  Контроль доступа
                  <small>
                    {mode === 'off'
                      ? 'Управление выключено'
                      : mode === 'observe'
                        ? 'Разрешено только наблюдение'
                        : mode === 'assist'
                          ? 'Вы подтверждаете каждый шаг'
                          : 'Важные действия требуют подтверждения'}
                  </small>
                </span>
              </div>
            )}
          </aside>
          <div className="cu-panel cu-compose">
            <textarea
              ref={input}
              rows={2}
              value={query}
              disabled={busy || !!stream}
              aria-label="Задача"
              placeholder="Что сделать на компьютере?"
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  void start();
                }
              }}
            />
            <div className="cu-row">
              <label>
                <Cpu size={15} />
                <select
                  disabled={!!stream || busy || probing}
                  aria-label="Локальная модель"
                  value={selected?.name ?? ''}
                  onChange={(e) => choose(e.target.value)}
                >
                  {!selected && <option>Нет моделей</option>}
                  {local.map((m) => (
                    <option key={m.name}>{m.name}</option>
                  ))}
                </select>
              </label>
              <label>
                <ShieldCheck size={15} />
                <select
                  disabled={!!stream || busy || probing}
                  aria-label="Доступ"
                  value={mode}
                  onChange={(e) => void setMode(e.target.value as typeof mode)}
                >
                  <option value="off">Доступ выключен</option>
                  <option value="observe">Наблюдение</option>
                  <option value="assist">Каждый шаг</option>
                  <option value="task">Важные действия</option>
                </select>
              </label>
              <span className="cu-space" />
              {mode === 'off' ? (
                <button className="cu-start" title="Выберите уровень доступа для новой задачи" onClick={() => configure(true)}>
                  Настроить доступ
                </button>
              ) : (
                <button
                  disabled={probing || !connection?.ok || !selected || !!stream || busy || !query.trim()}
                  title="Запустить задачу (Enter)"
                  onClick={start}
                  className="cu-start"
                >
                  {busy ? <LoaderCircle size={16} className="animate-spin" /> : <ArrowUp size={16} />}Запустить
                </button>
              )}
            </div>
            <div className="cu-meta">
              {selected ? (
                <>
                  <span>{caps?.includes('tools') ? 'Вызов инструментов' : 'JSON-режим'}</span>
                  <span title="Возможности выбранной модели">
                    {caps?.includes('vision') ? 'Vision · снимки окна' : 'Без vision · элементы окон'}
                  </span>
                </>
              ) : (
                <button onClick={() => setView('models')}>Выбрать локальную модель</button>
              )}
              {selected && (
                <button
                  className={probeWarning ? 'text-warn' : 'text-accent'}
                  onClick={() => void probeModel()}
                  disabled={probing || !!stream || busy}
                  title={
                    checks.map((c) => c.id + ' · ' + c.detail).join('\n') || 'Тестовые запросы к Ollama без доступа к рабочему столу'
                  }
                >
                  {probing
                    ? 'Проверяю…'
                    : probeWarning
                      ? 'Есть ограничения'
                      : checks.length
                        ? 'Проверено · ' + checks.length
                        : 'Проверить модель'}
                </button>
              )}
              <span className="cu-space" />
              {active ? 'Esc · остановить' : 'Shift + Enter · новая строка'}
            </div>
          </div>
        </div>
      )}
    </main>
  );
}
