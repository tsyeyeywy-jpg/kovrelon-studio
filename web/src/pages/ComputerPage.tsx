import { memo, useEffect, useRef, useState } from 'react';
import {
  Activity,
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
import { api, type CuChatStatus, type CuChatEntry, type CuPoint, type ToolStep } from '../lib/api';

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
  const [ratio, setRatio] = useState(1.78);
  const [height, setHeight] = useState(360);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!box.current || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(([e]) => setHeight(e!.contentRect.height));
    observer.observe(box.current);
    return () => observer.disconnect();
  }, []);
  const url = entry?.hasPreview
    ? '/api/cu/chat/preview?conversationId=' + encodeURIComponent(entry.conversationId) + '&t=' + entry.previewAt
    : '';
  return (
    <section className="cu-panel cu-stage">
      <div className="cu-row">
        <Monitor size={16} />
        <strong className="truncate">{entry?.current || 'Рабочий стол'}</strong>
        <span className="cu-space" />
        <span className={'cu-signal ' + (url ? 'on' : '')}>
          <i />
          {url ? 'Снимок · ' + clock(entry!.previewAt!) : 'Нет изображения'}
        </span>
      </div>
      <div ref={box} className="cu-view">
        {url && entry ? (
          <div
            className="cu-image"
            style={{ width: 'min(' + 100 * zoom + '%, ' + height * ratio * zoom + 'px)', aspectRatio: ratio }}
          >
            <img
              src={url}
              alt="Разрешённое окно"
              onLoad={(e) => setRatio(e.currentTarget.naturalWidth / e.currentTarget.naturalHeight)}
            />
            <Overlay key={entry.current} entry={entry} trail={trail} />
          </div>
        ) : (
          <div className="cu-idle">
            <Waves />
            <div className="cu-message">
              <div className="cu-screen-icon">
                <Monitor size={38} strokeWidth={1.35} />
                <MousePointer2 size={25} fill="#ad99ff" />
              </div>
              <h2>{entry?.running ? 'Ожидание снимка' : 'Предпросмотр окна'}</h2>
              <p>
                <LockKeyhole size={13} />
                Здесь появится только разрешённое окно
              </p>
            </div>
          </div>
        )}
      </div>
      <div className="cu-row cu-controls">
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
        {url ? (
          <a
            href={url}
            download={'kovrelon-' + entry?.previewAt + (entry?.previewMime === 'image/png' ? '.png' : '.jpg')}
            title="Сохранить текущий снимок"
          >
            <Camera size={16} /> Снимок
          </a>
        ) : (
          <button disabled>
            <Camera size={16} /> Снимок
          </button>
        )}
      </div>
    </section>
  );
}

export default function ComputerPage() {
  const { models, current, stream, messages, toast, setView, send, stop, updateConversation, newConversation } = useApp();
  const { mode, setMode, cu, save } = useCuSettings();
  const [query, setQuery] = useState('');
  const [model, choose] = useState('');
  const [status, show] = useState<CuChatStatus>();
  const entry = status?.chats.find((x) => x.conversationId === current?.id);
  const [setup, configure] = useState(false);
  const [busy, setBusy] = useState(false);
  const [logs, setLogs] = useState(false);
  const [session, setSession] = useState<string>();
  const local = models.filter((m) => m.profile?.capabilities.includes('completion') || m.profile?.capabilities.includes('tools'));
  const selected =
    local.find((m) => m.name === model) ??
    local.find((m) => m.name === current?.model) ??
    local.find((m) => m.profile?.capabilities.includes('tools')) ??
    local[0];
  const active =
    !!stream &&
    stream.conversationId === current?.id &&
    (session === current?.id ||
      !!entry?.running ||
      !!messages.findLast((m) => m.role === 'user')?.content.startsWith('/desktop '));
  const running = !!entry?.running;
  const ex = entry?.execution;
  const state = ex?.phase ?? ex?.current_state ?? 'IDLE';
  const last = messages.at(-1);
  const pending = active && last?.steps?.find((s): s is ToolStep => s.kind === 'tool' && s.status === 'awaiting_approval');
  const task = ex?.goal || (active ? messages.findLast((m) => m.role === 'user')?.content.replace(/^\/desktop /, '') : null);
  useEffect(() => {
    let alive = true,
      timer: number;
    const poll = async () => {
      try {
        const r = await api.cuStatus();
        if (alive) show(r.chat ?? undefined);
      } catch {
        if (alive) show(undefined);
      }
      if (alive && active) timer = window.setTimeout(poll, document.hidden ? 1500 : 400);
    };
    void poll();
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [current?.id, active]);
  async function start() {
    if (!query.trim() || !selected || busy || stream || mode === 'off') return;
    setBusy(true);
    try {
      const c =
        current && session === current.id && current.model === selected.name ? current : await newConversation('computer');
      setView('computer');
      setSession(c.id);
      await updateConversation(c.id, { model: selected.name, options: { ...c.options, tools: 'ask', webMode: 'off' } });
      setQuery('');
      await send('/desktop ' + query.trim(), []);
    } catch (e) {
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
          Computer User <small>6.0</small>
        </h1>
        <span className="cu-space" />
        <button className="cu-button" onClick={() => configure(!setup)}>
          <SlidersHorizontal size={15} />
          {setup ? 'К задаче' : 'Настройки'}
        </button>
        <button
          className="cu-button"
          disabled={!running && !(active && ex)}
          onClick={() =>
            entry && (entry.paused ? api.cuChatResume(entry.conversationId) : api.cuChatPause(entry.conversationId)).catch(error)
          }
        >
          {entry?.paused ? <Play size={15} /> : <Pause size={15} />} {entry?.paused ? 'Продолжить' : 'Пауза'}
        </button>
        <button
          className="cu-button stop"
          disabled={!active && !running}
          onClick={() => {
            void api.cuStop().catch(error);
            void stop();
          }}
        >
          <Square size={13} fill="currentColor" />
          Стоп
        </button>
      </div>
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
              <button onClick={() => setView('cu-history')} title="История">
                <History size={16} />
              </button>
            </div>
            <div className="cu-summary">
              <div className={'cu-signal ' + (active ? 'on' : '')}>
                <i />
                {entry?.paused ? 'Пауза' : active && !ex ? 'Подключение' : (states[state] ?? state)}
              </div>
              <p>{task || 'Задача не задана'}</p>
              <progress value={entry?.actions ?? 0} max={cu.maxActions} />
              <div className="cu-row">
                <span>
                  Действий {entry?.actions ?? 0} / {cu.maxActions}
                </span>
                <span className="cu-space" />
                Повторов {ex?.recoveryCount ?? 0}
              </div>
            </div>
            <div className="cu-feed">
              {pending && <ToolCard s={pending} streamId={stream?.streamId ?? null} />}
              {entry?.op && <p>{entry.op}</p>}
              {ex?.next_action && <p>{ex.next_action}</p>}
              {last?.role === 'assistant' && !active && session != null && session === current?.id && (
                <p className="cu-result">{last.error || last.content}</p>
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
              {!entry?.history.length && !active && (
                <div className="cu-empty">
                  <ListTree size={24} />
                  <strong>Журнал пока пуст</strong>
                  <span>Здесь будут действия агента и результаты проверок.</span>
                </div>
              )}
            </div>
            <button className="cu-row cu-log" onClick={() => setLogs(!logs)}>
              <ListTree size={15} />
              {logs ? 'Показать действия' : 'Журнал выполнения'}
              <span className="cu-space" />
              <ChevronDown size={15} />
            </button>
          </aside>
          <div className="cu-panel cu-compose">
            <textarea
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
                  disabled={!!stream}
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
                  disabled={!!stream}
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
                <button className="cu-start" onClick={() => configure(true)}>
                  Настроить доступ
                </button>
              ) : (
                <button disabled={!selected || !!stream || busy || !query.trim()} onClick={start} className="cu-start">
                  {busy ? <LoaderCircle size={16} className="animate-spin" /> : <ArrowUp size={16} />}Запустить
                </button>
              )}
            </div>
            {selected && !selected.profile?.capabilities.includes('tools') ? (
              <small>Текстовый JSON-режим. Модель не заявляет поддержку инструментов.</small>
            ) : selected && !selected.profile?.capabilities.includes('vision') ? (
              <small>Без vision модель видит только элементы Windows и описание окна.</small>
            ) : null}
          </div>
        </div>
      )}
    </main>
  );
}
