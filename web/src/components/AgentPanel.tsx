import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { Play, Pause, Square, Check, X, Undo2, FileDiff, Settings2, ShieldAlert, Wrench, ChevronRight, History } from 'lucide-react';
import {
  api,
  subscribe,
  type AgentChange,
  type AgentEvent,
  type AgentMode,
  type AgentSettings,
  type Project,
  type RunStatus,
  type ToolName,
} from '../lib/api';
import { useApp } from '../store';
import { confirmDialog } from './Dialogs';
import { LEVELS } from './ReasoningControls';
import { useT, type TKey } from '../lib/i18n';

const DiffView = lazy(() => import('./editor/CodeEditor').then((m) => ({ default: m.DiffView })));

export const MODES: { id: AgentMode; label: string; desc: string }[] = [
  { id: 'review', label: 'REVIEW', desc: 'Регрессии и архитектурные риски по коду и diff. Только чтение.' },
  { id: 'debug', label: 'DEBUG', desc: 'Ошибки, стек вызовов, воспроизведение и проверка исправлений.' },
  { id: 'performance', label: 'PERFORMANCE', desc: 'Замеры кадров, ресурсы и журналы графического движка.' },
  { id: 'code_analysis', label: 'CODE ANALYSIS', desc: 'Проверка кода и ошибок со ссылками на строки. Только чтение.' },
  { id: 'perf_analysis', label: 'PERF ANALYSIS', desc: 'Откройте или отметьте лог FPS, VRAM или CSV с временем кадра игры.' },
  { id: 'patch_review', label: 'PATCH REVIEW', desc: 'Проверка diff из Git или выбранного патча на регрессии.' },
  { id: 'log_analysis', label: 'LOG ANALYSIS', desc: 'Поиск аномалий по отметкам времени в логах и CSV.' },
  { id: 'ask', label: 'ASK', desc: 'Вопросы о проекте. Только чтение файлов.' },
  { id: 'plan', label: 'PLAN', desc: 'Изучить проект и составить план. Ничего не меняет.' },
  { id: 'code', label: 'CODE', desc: 'Правки файлов. Каждая правка — с подтверждением и диффом.' },
  { id: 'build', label: 'BUILD', desc: 'Правки + запуск сборки/тестов (команды — с подтверждением).' },
  { id: 'agent', label: 'AGENT', desc: 'Многошаговая работа: исследовать, править, собирать.' },
  {
    id: 'bypass',
    label: 'BYPASS',
    desc: 'Рутинные правки в проекте без подтверждения. Удаление, команды, сеть — всё равно с подтверждением.',
  },
];
const ALL_TOOLS: { id: ToolName; label: string }[] = [
  { id: 'list_dir', label: 'Список файлов' },
  { id: 'read_file', label: 'Чтение' },
  { id: 'search', label: 'Поиск' },
  { id: 'git_status', label: 'git status' },
  { id: 'git_diff', label: 'git diff' },
  { id: 'write_file', label: 'Запись' },
  { id: 'edit_file', label: 'Правка' },
  { id: 'delete_file', label: 'Удаление' },
  { id: 'run_command', label: 'Команды' },
];
const DEFAULTS: Omit<AgentSettings, 'model' | 'mode'> = {
  policy: 'default',
  maxErrors: 3,
  toolTimeoutMs: 120000,
  modelTimeoutMs: 90000,
  reasoningTokens: 768,
  maxSteps: 20,
  maxMinutes: 20,
  maxTokens: 80000,
  memory: true,
  autoCheckpoints: true,
  review: 'each',
  buildCommands: [],
  routineApprovals: false,
};
const STATUS: Record<RunStatus, string> = {
  no_progress: 'нет прогресса',
  running: 'работает',
  paused: 'на паузе',
  awaiting_approval: 'ждёт подтверждения',
  done: 'завершён',
  stopped: 'остановлен',
  error: 'ошибка',
  limit: 'достигнут лимит',
};
const RISK: Record<string, string> = {
  safe: 'чтение',
  routine: 'рутинное',
  elevated: 'повышенный риск',
  destructive: 'разрушительное',
  external: 'внешнее/сеть',
};

export default function AgentPanel({
  project,
  onUpdate,
  onChanged,
  onOpenFile,
  selected,
  openFiles,
}: {
  project: Project;
  selected: string[];
  openFiles: string[];
  onUpdate: (p: Project) => void;
  onChanged: (paths: string[]) => void;
  onOpenFile: (p: string) => void;
}) {
  const t = useT();
  const toast = useApp((s) => s.toast);
  const models = useApp((s) => s.models);
  const defaultModel = useApp((s) => s.settings?.defaultModel);
  const toolModels = models.filter((m) => m.profile?.capabilities.includes('tools'));
  const saved = project.settings.agent ?? {};
  const [mode, setModeState] = useState<AgentMode>(saved.mode === 'bypass' ? 'code' : (saved.mode ?? 'code'));
  const [cfg, setCfg] = useState<AgentSettings>(
    () =>
      ({
        ...DEFAULTS,
        model:
          defaultModel && toolModels.some((m) => m.name === defaultModel) ? defaultModel : (toolModels[0]?.name ?? models[0]?.name ?? ''),
        ...saved.byMode?.[mode],
        mode,
      }) as AgentSettings,
  );
  const setView = useApp((s) => s.setView);
  const [criteria, setCriteria] = useState('');
  const [task, setTask] = useState('');
  const [moreModes, toggleModes] = useState(false);
  const primary = ['plan', 'build', 'review', 'debug', 'performance', 'agent'];
  const [showCfg, setShowCfg] = useState(false);
  const [runId, setRunId] = useState<string | null>(null);
  const [events, setEvents] = useState<AgentEvent[]>([]);
  const [status, setStatus] = useState<RunStatus | null>(null);
  const [review, setReview] = useState<AgentChange[] | null>(null);
  const [history, setHistory] = useState<Awaited<ReturnType<typeof api.agentRuns>>['runs']>([]);
  const logRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!cfg.model && (toolModels[0] || models[0])) setCfg((c) => ({ ...c, model: (toolModels[0] ?? models[0])!.name }));
  }, [models, toolModels, cfg.model]);
  useEffect(() => {
    let active = true;
    void api
      .agentRuns(project.id)
      .then(({ runs }) => {
        if (!active) return;
        setHistory(runs);
        const liveRun = runs.find((r) => ['running', 'paused', 'awaiting_approval'].includes(r.status));
        if (liveRun && !runId) {
          setRunId(liveRun.id);
          setStatus(liveRun.status);
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [project.id, status, runId]);

  /** Settings are remembered per project and per mode. */
  const persist = (m: AgentMode, c: AgentSettings) => {
    const { confirmBypass: _c, ...keep } = c;
    const agent = { mode: m, byMode: { ...(project.settings.agent?.byMode ?? {}), [m]: keep } };
    void api
      .updateProject(project.id, { settings: { ...project.settings, agent } })
      .then(onUpdate)
      .catch(() => {});
  };
  const setMode = async (m: AgentMode) => {
    if (
      m === 'bypass' &&
      !(await confirmDialog({
        title: 'Включить BYPASS?',
        body: 'Рутинные правки файлов в этом проекте будут применяться без подтверждения (с чекпоинтами для отката). По-прежнему требуют вашего решения: удаление, любые команды кроме настроенных сборки/тестов, сеть и установка пакетов, git push, доступ вне папки проекта. Остановить агента можно в любой момент кнопкой «Стоп».',
        danger: true,
        okLabel: 'Включить BYPASS',
      }))
    )
      return;
    const next = { ...DEFAULTS, ...cfg, ...project.settings.agent?.byMode?.[m], model: cfg.model, mode: m } as AgentSettings;
    setModeState(m);
    setCfg(next);
    persist(m, next);
  };
  const upd = (p: Partial<AgentSettings>) => {
    const next = { ...cfg, ...p };
    setCfg(next);
    persist(mode, next);
  };

  // Live activity
  useEffect(() => {
    if (!runId) return;
    setEvents([]);
    const changed = new Set<string>();
    const close = subscribe(`/api/agent/runs/${runId}/events`, (e: AgentEvent) => {
      setEvents((x) => (x.some((y) => y.seq === e.seq) ? x : [...x.slice(-499), e]));
      if (e.type === 'status') setStatus(e.status);
      if (e.type === 'tool_result' && e.ok && e.artifacts?.length) {
        for (const a of e.artifacts) changed.add(a.rootId ? `${a.rootId}:${a.relativePath}` : a.path);
        onChanged([...changed]);
      }
    });
    return close;
  }, [runId, onChanged]);
  useEffect(() => {
    logRef.current?.scrollTo?.({ top: logRef.current.scrollHeight });
  }, [events.length]);

  const start = async () => {
    if (!task.trim() || !cfg.model) return;
    try {
      const r = await api.startAgent(project.id, task, {
        ...cfg,
        criteria,
        mode,
        selected,
        openFiles,
        confirmBypass: mode === 'bypass' ? true : undefined,
      });
      setRunId(r.id);
      setStatus(r.status);
      setReview(null);
    } catch (e) {
      toast('error', (e as Error).message);
    }
  };
  const control = (a: 'pause' | 'resume' | 'stop') => runId && api.agentControl(runId, a).catch((e) => toast('error', e.message));
  const pending = useMemo(() => {
    const ap = [...events].reverse().find((e) => e.type === 'approval');
    return ap && !events.some((e) => e.type === 'decision' && e.callId === ap.callId) && status === 'awaiting_approval' ? ap : null;
  }, [events, status]);
  const live = status === 'running' || status === 'paused' || status === 'awaiting_approval';
  const openReview = async () => runId && setReview((await api.agentChanges(runId)).changes);
  const restart = async () => {
    if (!runId) return;
    try {
      const r = await api.restartAgent(runId);
      setRunId(r.id);
      setStatus(r.status);
      setReview(null);
    } catch (e) {
      toast('error', (e as Error).message);
    }
  };
  const rollback = async (paths?: string[]) => {
    if (
      !runId ||
      !(await confirmDialog({
        title: 'Откатить изменения агента?',
        body: 'Файлы вернутся к состоянию до запуска. Файлы, которые после агента меняли вы или другая программа, будут пропущены.',
        danger: true,
        okLabel: 'Откатить',
      }))
    )
      return;
    const r = await api.agentRollback(runId, paths);
    toast(
      'ok',
      `Восстановлено: ${r.restored.length}${r.skipped.length ? `, пропущено: ${r.skipped.map((s) => `${s.path} (${s.reason})`).join(', ')}` : ''}`,
    );
    onChanged(r.restored);
    void openReview();
  };
  const curMode = MODES.find((m) => m.id === mode)!;

  return (
    <div className="flex h-full min-h-0 flex-col text-[12.5px]">
      <div className="border-b border-line p-2">
        <div className="mb-1.5 grid grid-cols-3 gap-0.5 rounded-lg bg-raised p-0.5" role="radiogroup" aria-label="Режим агента">
          {MODES.filter((m) => moreModes || primary.includes(m.id) || mode === m.id)
            .sort((a, b) => (primary.includes(a.id) ? primary.indexOf(a.id) : 8) - (primary.includes(b.id) ? primary.indexOf(b.id) : 8))
            .map((m) => (
              <button
                key={m.id}
                role="radio"
                aria-checked={mode === m.id}
                disabled={live}
                onClick={() => setMode(m.id)}
                title={m.desc}
                className={`rounded-md py-1 text-[10.5px] font-semibold tracking-wide ${mode === m.id ? (m.id === 'bypass' ? 'bg-warn/80 text-black' : 'bg-accent text-white') : 'text-muted hover:text-text'}`}
              >
                {m.label}
              </button>
            ))}
        </div>
        <button
          className="mb-1 flex w-full items-center gap-1 text-left text-[11px] text-muted hover:text-text"
          aria-expanded={moreModes}
          onClick={() => toggleModes(!moreModes)}
        >
          <ChevronRight size={12} className={moreModes ? 'rotate-90' : ''} />
          {moreModes ? 'Скрыть дополнительные режимы' : 'Все режимы · ' + MODES.length}
        </button>
        <div className={`flex items-start gap-1 text-[11px] ${mode === 'bypass' ? 'text-warn' : 'text-faint'}`}>
          {mode === 'bypass' && <ShieldAlert size={12} className="mt-0.5 shrink-0" />}
          {curMode.desc}
        </div>
      </div>

      <div className="max-h-[45%] overflow-y-auto border-b border-line p-2">
        <div className="mb-2 flex items-center justify-between gap-2 text-[11px] text-muted">
          <select
            className="min-w-0 rounded-md border border-line bg-raised px-2 py-1"
            aria-label="Навык агента"
            disabled={live}
            value=""
            onChange={async (e) => {
              const recipe = recipes.find((r) => r.title === e.target.value);
              if (!recipe) return;
              if (recipe.mode === 'computer') {
                setView('computer');
                return;
              }
              await setMode(recipe.mode);
              setTask((t) => recipe.task + (t ? '\n' + t : ''));
            }}
          >
            <option value="">Выбрать навык</option>
            {recipes.map((r) => (
              <option key={r.title}>{r.title}</option>
            ))}
          </select>
          <span>
            Открыто {openFiles.length} · выбрано {selected.length}
          </span>
        </div>
        <textarea
          className="input w-full"
          rows={3}
          placeholder="Задача для агента, например: «Найди, где задаётся bias теней, и уменьши его вдвое»"
          value={task}
          onChange={(e) => setTask(e.target.value)}
          disabled={live}
          onKeyDown={(e) => !live && e.key === 'Enter' && (e.ctrlKey || e.metaKey) && start()}
        />
        <div className="mt-1.5 flex items-center gap-1.5">
          <select
            className="input min-w-0 flex-1"
            value={cfg.model}
            onChange={(e) => upd({ model: e.target.value })}
            disabled={live}
            aria-label="Модель агента"
          >
            {models
              .filter((m) => m.profile?.capabilities.includes('completion'))
              .map((m) => (
                <option key={m.name} value={m.name}>
                  {m.name}
                  {m.profile?.capabilities.includes('tools') ? '' : ' (без tools)'}
                </option>
              ))}
          </select>
          <button className={`icon-btn ${showCfg ? 'text-accent' : ''}`} onClick={() => setShowCfg(!showCfg)} title="Настройки агента">
            <Settings2 size={14} />
          </button>
          {!live ? (
            <button className="btn btn-primary" disabled={!task.trim() || !cfg.model} onClick={start} title="Ctrl+Enter">
              <Play size={13} /> Старт
            </button>
          ) : (
            <>
              {status === 'paused' ? (
                <button className="btn" onClick={() => control('resume')}>
                  <Play size={13} />
                </button>
              ) : (
                <button className="btn" onClick={() => control('pause')} title="Пауза перед следующим действием">
                  <Pause size={13} />
                </button>
              )}
              <button className="btn border-danger/50 text-danger" onClick={() => control('stop')} title="Остановить немедленно">
                <Square size={12} className="fill-current" /> Стоп
              </button>
            </>
          )}
        </div>
        {!toolModels.some((m) => m.name === cfg.model) && !cfg.roles?.auto && (
          <p className="pt-1 text-xs text-warn">Нет native tools. Команды JSON могут потребовать повтора.</p>
        )}
        {showCfg && (
          <fieldset disabled={live}>
            <input
              className="input mt-2 w-full"
              placeholder="Критерии завершения этой задачи"
              maxLength={1200}
              value={criteria}
              onChange={(e) => setCriteria(e.target.value)}
            />
            <ControlPanel cfg={cfg} upd={upd} mode={mode} />
          </fieldset>
        )}
      </div>

      {events
        .filter((e) => e.context)
        .slice(-1)
        .map((e) => (
          <details key={e.seq} className="max-h-28 overflow-auto border-b border-line px-2 py-1 text-[11px] text-muted">
            <summary className="cursor-pointer">{e.text.split('\n')[0]}</summary>
            {e.context.map((line: string, i: number) => (
              <div key={i} className="break-all">
                {line}
              </div>
            ))}
          </details>
        ))}
      {runId && <RuntimeBar events={events} cfg={cfg} />}
      {status && !live && (
        <div className="flex justify-between border-b border-line px-2 py-1 text-xs">
          <button
            className="btn"
            onClick={() => {
              setRunId(null);
              setEvents([]);
              setStatus(null);
            }}
          >
            <History size={12} />
            История
          </button>
          {status !== 'done' && (
            <button
              className="btn text-accent"
              onClick={restart}
              title="Сверить версии файлов и создать связанный запуск с новыми разрешениями"
            >
              Продолжить с проверкой
            </button>
          )}
        </div>
      )}
      {status && (
        <div className="flex items-center gap-2 border-b border-line px-2 py-1.5 text-[11px]">
          <span
            className={`h-2 w-2 rounded-full ${status === 'running' ? 'animate-pulse bg-accent' : status === 'awaiting_approval' ? 'bg-warn' : status === 'done' ? (events.findLast((e) => e.type === 'phase')?.phase === 'FAILED' ? 'bg-warn' : 'bg-ok') : status === 'error' ? 'bg-danger' : 'bg-line'}`}
          />
          <span className="flex-1">
            {events.findLast((e) => e.type === 'phase')?.phase === 'FAILED' && status === 'done' ? 'Действие не выполнено' : STATUS[status]}
          </span>
          <button className="btn" onClick={openReview} disabled={!runId}>
            <FileDiff size={12} /> Изменения
          </button>
          <button className="btn" onClick={() => rollback().catch((e) => toast('error', e.message))} disabled={!runId || live}>
            <Undo2 size={12} /> Откат
          </button>
        </div>
      )}

      <div ref={logRef} className="min-h-0 flex-1 space-y-1.5 overflow-y-auto p-2">
        {!runId && history.length > 0 && (
          <div>
            <div className="mb-1 flex items-center gap-1 text-[11px] text-faint">
              <History size={12} /> Прошлые запуски
            </div>
            {history.slice(0, 15).map((h) => (
              <button
                key={h.id}
                className="block w-full truncate rounded px-2 py-1 text-left text-muted hover:bg-hover"
                onClick={() => (setRunId(h.id), setStatus(h.status))}
              >
                <span className="font-semibold text-faint">{h.mode.toUpperCase()}</span> {h.task.slice(0, 80)}{' '}
                <span className="text-faint">
                  · {STATUS[h.status]}
                  {h.changed ? ` · ${h.changed} файл.` : ''}
                </span>
              </button>
            ))}
          </div>
        )}
        {events.map((e) => (
          <EventRow key={e.seq} e={e} onOpenFile={onOpenFile} />
        ))}
        {pending && runId && (
          <ApprovalCard
            e={pending}
            onDecide={(ok, note, session) =>
              api.agentDecide(runId, pending.callId, ok, note, session).catch((err) => toast('error', err.message))
            }
          />
        )}
      </div>
      {review && (
        <ReviewDialog
          key={review.length}
          undo={live ? undefined : (path) => rollback([path]).catch((e) => toast('error', e.message))}
          changes={review}
          onClose={() => setReview(null)}
          onOpenFile={onOpenFile}
        />
      )}
      <div className="sr-only">{t('r.title' as TKey)}</div>
    </div>
  );
}

function ControlPanel({ cfg, upd, mode }: { cfg: AgentSettings; upd: (p: Partial<AgentSettings>) => void; mode: AgentMode }) {
  const t = useT();
  const models = useApp((s) => s.models).filter((m) => m.profile?.capabilities.includes('completion'));
  const [servers, setServers] = useState<string[]>([]);
  useEffect(() => {
    void api
      .agentServers()
      .then((list) => setServers(list.filter((s) => s.enabled && s.online && s.allow.length).map((s) => s.id)))
      .catch(() => {});
  }, []);
  const [cmd, setCmd] = useState('');
  const Num = ({
    k,
    label,
    min,
    max,
    step = 1,
  }: {
    k: 'maxSteps' | 'maxMinutes' | 'maxTokens' | 'maxErrors' | 'modelTimeoutMs' | 'reasoningTokens' | 'toolTimeoutMs';
    label: string;
    min: number;
    max: number;
    step?: number;
  }) => (
    <label className="flex items-center justify-between gap-2 text-muted">
      {label}
      <input
        type="number"
        className="input w-24"
        min={min}
        max={max}
        step={step}
        value={cfg[k]}
        onChange={(e) => upd({ [k]: Math.max(min, Math.min(max, Number(e.target.value) || min)) })}
      />
    </label>
  );
  return (
    <div className="mt-2 space-y-1.5 rounded-lg border border-line-soft bg-raised p-2 text-[11.5px]">
      <label className="flex items-center gap-2 font-semibold">
        <input type="checkbox" checked={!!cfg.roles} onChange={(e) => upd({ roles: e.target.checked ? { auto: false } : undefined })} />
        Planner → Executor → Reviewer
      </label>
      {cfg.roles && (
        <div className="space-y-2 rounded-lg bg-panel p-2">
          <label className="flex gap-2">
            <input type="checkbox" checked={cfg.roles.auto} onChange={(e) => upd({ roles: { ...cfg.roles, auto: e.target.checked } })} />
            Автовыбор моделей с учётом памяти
          </label>
          <div>Executor · {cfg.roles.auto ? 'автоматически' : cfg.model}</div>
          {(['planner', 'reviewer'] as const).map((role) => (
            <label key={role} className="flex items-center justify-between capitalize">
              {role}
              <select
                className="input max-w-[70%]"
                value={cfg.roles?.[role] ?? ''}
                onChange={(e) => upd({ roles: { ...cfg.roles!, [role]: e.target.value || undefined } })}
              >
                <option value="">{cfg.roles?.auto ? 'Авто' : 'Как Executor'}</option>
                {models.map((m) => (
                  <option key={m.name}>{m.name}</option>
                ))}
              </select>
            </label>
          ))}
        </div>
      )}
      {['build','debug','agent','plan','review','performance'].includes(mode) && (
        <label className="flex items-center justify-between" title="Каждый внешний запрос требует подтверждения. В настройках сети должен быть разрешён веб-поиск.">
          Веб-поиск с подтверждением
          <input type="checkbox" checked={!!cfg.webSearch} onChange={e=>upd({webSearch:e.target.checked})}/>
        </label>
      )}
      {['build', 'debug', 'agent'].includes(mode) && (
        <label className="flex items-center justify-between">
          Сервер MCP
          <select className="input max-w-[65%]" value={cfg.mcpId ?? ''} onChange={(e) => upd({ mcpId: e.target.value || undefined })}>
            <option value="">Отключён</option>
            {servers.map((id) => (
              <option key={id}>{id}</option>
            ))}
          </select>
        </label>
      )}
      <label className="flex justify-between gap-2">
        Температура · {cfg.temperature ?? 0.15}
        <input
          type="range"
          min="0"
          max="1"
          step="0.05"
          value={cfg.temperature ?? 0.15}
          onChange={(e) => upd({ temperature: Number(e.target.value) })}
        />
      </label>
      <label className="flex items-center justify-between gap-2 text-muted">
        Лимит контекста, символов
        <input
          className="input w-24"
          type="number"
          min={512}
          max={64000}
          defaultValue={cfg.contextLimit ?? 8000}
          key={mode}
          onBlur={(e) => upd({ contextLimit: Math.max(512, Math.min(64000, Math.floor(Number(e.target.value) || 8000))) })}
        />
      </label>
      <label className="flex items-center justify-between gap-2">
        Права
        <select
          className="input w-40"
          value={cfg.policy ?? 'default'}
          onChange={(e) =>
            upd({ policy: e.target.value as AgentSettings['policy'], ...(e.target.value === 'custom' && !cfg.tools ? { tools: [] } : {}) })
          }
        >
          <option value="default">Подтверждать правки</option>
          <option value="read_only">Только чтение</option>
          <option value="always_ask">Каждый вызов</option>
          <option value="custom">Только выбранные</option>
          <option value="deny">Без инструментов</option>
        </select>
      </label>
      <Num k="maxErrors" label="Ошибок подряд" min={1} max={10} />
      <Num k="modelTimeoutMs" label="Ответ модели, мс" min={250} max={600000} step={1000} />
      <Num k="reasoningTokens" label="Рассуждение, ≈ токенов" min={64} max={2048} />
      <Num k="toolTimeoutMs" label="Тайм-аут вызова, мс" min={100} max={660000} step={1000} />
      <Num k="maxSteps" label="Макс. шагов" min={1} max={200} />
      <Num k="maxMinutes" label="Макс. время, мин" min={1} max={480} />
      <Num k="maxTokens" label="Макс. токенов (всего)" min={500} max={2000000} step={1000} />
      <label className="flex items-center justify-between gap-2 text-muted">
        Контекст (num_ctx)
        <select
          className="input w-24"
          value={cfg.numCtx ?? ''}
          onChange={(e) => upd({ numCtx: e.target.value ? Number(e.target.value) : undefined })}
        >
          <option value="">авто</option>
          {[4096, 8192, 16384, 32768].map((c) => (
            <option key={c} value={c}>
              {c / 1024}k
            </option>
          ))}
        </select>
      </label>
      <label className="flex items-center justify-between gap-2 text-muted">
        {t('r.title')}
        <select
          className="input w-32"
          value={cfg.reasoning ?? ''}
          onChange={(e) => upd({ reasoning: (e.target.value || undefined) as AgentSettings['reasoning'] })}
        >
          <option value="">как у модели</option>
          {LEVELS.filter((l) => l !== 'ultra' && l !== 'max').map((l) => (
            <option key={l} value={l}>
              {t(`r.${l}` as TKey)}
            </option>
          ))}
        </select>
      </label>
      <label className="flex items-center gap-2 text-muted">
        <input type="checkbox" checked={cfg.memory} onChange={(e) => upd({ memory: e.target.checked })} /> Память проекта в контексте
      </label>
      <label className="flex items-center gap-2 text-muted">
        <input type="checkbox" checked={cfg.autoCheckpoints} onChange={(e) => upd({ autoCheckpoints: e.target.checked })} /> Автоматические
        чекпоинты (для отката)
      </label>
      <div className="flex items-center justify-between text-muted">
        Инструменты
        {cfg.tools && (
          <button
            className="text-accent"
            onClick={() => upd({ tools: undefined, policy: cfg.policy === 'custom' ? 'default' : cfg.policy })}
          >
            Вернуть набор режима
          </button>
        )}
      </div>
      {(['deny', 'always_ask', 'custom'].includes(cfg.policy ?? '') || cfg.tools) && (
        <p className="text-warn">Автоподбор контекста и память отключены для этого набора прав.</p>
      )}
      <div className="flex flex-wrap gap-1">
        {ALL_TOOLS.filter(
          (x) =>
            ['agent', 'bypass'].includes(mode) ||
            !['write_file', 'edit_file', 'delete_file', 'run_command'].includes(x.id) ||
            (['build', 'debug', 'code'].includes(mode) && x.id !== 'delete_file' && (mode !== 'code' || x.id !== 'run_command')),
        ).map((x) => {
          const locked =
            cfg.policy === 'deny' ||
            (cfg.policy === 'read_only' && ['write_file', 'edit_file', 'delete_file', 'run_command'].includes(x.id));
          const on = !locked && (!cfg.tools || cfg.tools.includes(x.id));
          return (
            <button
              key={x.id}
              disabled={locked}
              onClick={() =>
                upd({ tools: on ? (cfg.tools ?? ALL_TOOLS.map((a) => a.id)).filter((y) => y !== x.id) : [...(cfg.tools ?? []), x.id] })
              }
              className={`rounded border px-1.5 py-0.5 ${on ? 'border-accent/60 text-text' : 'border-line text-faint line-through'}`}
            >
              {x.label}
            </button>
          );
        })}
      </div>
      <div className="text-muted">Команды сборки/тестов {mode === 'build' ? '(подтверждаются по отдельности)' : '(точное совпадение)'}</div>
      {cfg.buildCommands.map((c, i) => (
        <div key={i} className="flex items-center gap-1 font-mono">
          <span className="flex-1 truncate">{c}</span>
          <button className="icon-btn h-5 w-5" onClick={() => upd({ buildCommands: cfg.buildCommands.filter((_, j) => j !== i) })}>
            <X size={11} />
          </button>
        </div>
      ))}
      <div className="flex gap-1">
        <input
          className="input flex-1 font-mono"
          placeholder="cmake --build build --config Release"
          value={cmd}
          onChange={(e) => setCmd(e.target.value)}
        />
        <button
          className="btn"
          disabled={!cmd.trim() || cfg.buildCommands.length >= 10}
          onClick={() => (upd({ buildCommands: [...cfg.buildCommands, cmd.trim()] }), setCmd(''))}
        >
          +
        </button>
      </div>
    </div>
  );
}

function EventRow({ e, onOpenFile }: { e: AgentEvent; onOpenFile: (p: string) => void }) {
  const [open, setOpen] = useState(false);
  if (e.type === 'status' || e.type === 'decision' || e.type === 'approval') {
    if (e.type === 'decision')
      return (
        <div className={`text-[11px] ${e.approve ? 'text-ok' : 'text-danger'}`}>
          {e.approve ? '✓ Разрешено' : `✕ Отклонено${e.note ? `: ${e.note}` : ''}`} ({e.callId})
        </div>
      );
    if (e.type === 'status' && e.reason) return <div className="text-[11px] text-warn">{e.reason}</div>;
    if (e.type === 'status' && e.error) return null;
    return null;
  }
  if (e.type === 'phase' && e.phase === 'RECOVERING')
    return <div className="rounded border border-warn/30 bg-warn/5 p-2 text-warn">Восстановление · {e.reason}</div>;
  if (e.type === 'phase' || e.type === 'usage' || e.type === 'task') return null;
  if (e.type === 'step') return <div className="pt-1 text-[10.5px] font-semibold uppercase tracking-wide text-faint">Шаг {e.step}</div>;
  if (e.type === 'note') return e.context ? null : <div className="text-[11px] text-muted">{e.text}</div>;
  if (e.type === 'error')
    return (
      <div className="rounded border border-danger/40 bg-danger/10 p-2 text-[11.5px] text-danger">
        {e.message}
        {e.hint ? <div className="text-faint">{e.hint}</div> : null}
      </div>
    );
  if (e.type === 'assistant')
    return e.content?.trim() ? (
      <div className="whitespace-pre-wrap rounded-md bg-raised px-2 py-1.5">
        {e.content}
        <div className="mt-0.5 text-[10px] text-faint">
          {e.metrics?.eval_count ?? 0} ток. · всего {e.tokens}
        </div>
      </div>
    ) : null;
  if (e.type === 'tool_call')
    return (
      <details>
        <summary className="flex cursor-pointer items-center gap-1.5 font-mono text-[11px] text-muted">
          <Wrench size={11} className="shrink-0 text-amber-400" />
          <span className="font-semibold text-text">{e.name}</span>
          <button
            className="min-w-0 truncate text-left hover:underline"
            onClick={() => typeof e.args?.path === 'string' && onOpenFile(e.args.rootId ? `${e.args.rootId}:${e.args.path}` : e.args.path)}
          >
            {e.args?.rootName && `[${e.args.rootName}] `}
            {e.args?.path ?? e.args?.command ?? e.args?.query ?? ''}
          </button>
          <span
            className={`ml-auto shrink-0 rounded px-1 text-[9.5px] ${e.risk === 'safe' ? 'text-faint' : e.risk === 'routine' ? 'text-accent' : 'text-warn'}`}
          >
            {RISK[e.risk]}
          </span>
        </summary>
        <pre className="max-h-36 overflow-auto whitespace-pre-wrap p-2 text-[11px]">{JSON.stringify(e.args, null, 2)}</pre>
      </details>
    );
  if (e.type === 'tool_result')
    return (
      <div className={`rounded border ${e.ok ? 'border-line-soft' : 'border-danger/30'} text-[11px]`}>
        <button className="flex w-full items-center gap-1 px-2 py-0.5 text-left text-muted" onClick={() => setOpen(!open)}>
          <time>{new Date(e.t).toLocaleTimeString()}</time>
          <ChevronRight size={11} className={open ? 'rotate-90' : ''} /> {e.ok ? 'результат' : 'ошибка'} {e.name} ·{' '}
          {String(e.output).split('\n')[0].slice(0, 70)}
        </button>
        {e.name === 'propose_patch' && e.ok ? (
          <DiffText diff={e.output} />
        ) : (
          (open || e.name === 'compute_metrics') && (
            <pre className="max-h-60 overflow-auto whitespace-pre-wrap border-t border-line-soft px-2 py-1 font-mono text-[10.5px] text-muted">
              {e.output}
            </pre>
          )
        )}
      </div>
    );
  return null;
}

function ApprovalCard({ e, onDecide }: { e: AgentEvent; onDecide: (ok: boolean, note?: string, session?: boolean) => void }) {
  const [note, setNote] = useState('');
  const danger = e.risk !== 'routine';
  return (
    <div
      className={`rounded-lg border p-2 ${danger ? 'border-warn/60 bg-warn/10' : 'border-accent/50 bg-accent/10'}`}
      role="alertdialog"
      aria-label="Подтверждение действия агента"
    >
      <div className="mb-1 flex items-center gap-1.5 font-medium">
        <ShieldAlert size={14} className={danger ? 'text-warn' : 'text-accent'} /> Агент просит: {e.name}
      </div>
      <div className="mb-1 text-[11px] text-muted">
        Риск: {RISK[e.risk]} — {e.reason}
      </div>
      {e.args && (
        <pre className="mb-1 max-h-44 overflow-auto whitespace-pre-wrap break-all rounded bg-code p-1">
          {e.args.json ?? JSON.stringify(e.args, null, 2)}
        </pre>
      )}
      {e.args?.rootName && <div className="mb-1 font-medium">[{e.args.rootName}]</div>}
      {e.args?.command && (
        <pre className="mb-1 overflow-x-auto rounded bg-code p-1.5 font-mono text-[11px]">
          $ {e.args.command}
          {e.args.cwd ? `   (в ${e.args.cwd})` : ''}
        </pre>
      )}
      {e.args?.path && !e.args?.command && (
        <div className="mb-1 font-mono text-[11px]">
          {e.args.path}
          {e.newFile ? ' (новый файл)' : ''}
        </div>
      )}
      {e.diff && <DiffText diff={e.diff} />}
      <input
        className="input mb-1 mt-1 w-full"
        placeholder="Комментарий агенту (необязательно)"
        value={note}
        onChange={(x) => setNote(x.target.value)}
      />
      <div className="flex gap-1.5">
        {e.risk === 'safe' && (
          <button className="btn" title="Разрешить это чтение до конца задачи" onClick={() => onDecide(true, note || undefined, true)}>
            На сеанс
          </button>
        )}
        <button className="btn btn-primary flex-1 justify-center" onClick={() => onDecide(true, note || undefined)}>
          <Check size={13} /> Разрешить
        </button>
        <button className="btn flex-1 justify-center" onClick={() => onDecide(false, note || undefined)}>
          <X size={13} /> Отклонить
        </button>
      </div>
    </div>
  );
}

export function DiffText({ diff, max = 320 }: { diff: string; max?: number }) {
  return (
    <pre
      className="overflow-auto rounded border border-line-soft bg-code p-1.5 font-mono text-[10.5px] leading-snug"
      style={{ maxHeight: max }}
    >
      {diff.split('\n').map((l, i) => (
        <div
          key={i}
          className={
            l.startsWith('+') && !l.startsWith('+++')
              ? 'bg-ok/10 text-ok'
              : l.startsWith('-') && !l.startsWith('---')
                ? 'bg-danger/10 text-danger'
                : l.startsWith('@@')
                  ? 'text-cyan'
                  : 'text-muted'
          }
        >
          {l || ' '}
        </div>
      ))}
    </pre>
  );
}

function changeLabel(change: AgentChange) {
  return change.rootName ? `[${change.rootName}] ${change.path.replace(/^[a-f0-9-]{36}:/i, '')}` : change.path;
}

function ReviewDialog({
  changes,
  onClose,
  onOpenFile,
  undo,
}: {
  undo?: (path: string) => void;
  changes: AgentChange[];
  onClose: () => void;
  onOpenFile: (p: string) => void;
}) {
  const [sel, setSel] = useState(0);
  const c = changes[sel];
  return (
    <div
      className="fixed inset-0 z-50 grid place-items-center bg-black/60 p-6"
      role="dialog"
      aria-modal="true"
      aria-label="Изменения агента"
      onClick={onClose}
    >
      <div
        className="flex h-[80vh] w-full max-w-6xl flex-col rounded-xl border border-line bg-panel shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-2 border-b border-line px-4 py-2.5">
          <FileDiff size={15} className="text-accent" />
          <div className="flex-1 text-sm font-medium">Изменения агента: {changes.length} файл(ов)</div>
          <button className="icon-btn" onClick={onClose} aria-label="Закрыть">
            <X size={15} />
          </button>
        </div>
        {!changes.length ? (
          <div className="p-6 text-sm text-faint">Агент не менял файлы (или изменения откачены).</div>
        ) : (
          <div className="flex min-h-0 flex-1">
            <div className="w-64 shrink-0 overflow-y-auto border-r border-line-soft p-2 text-xs">
              {changes.map((x, i) => (
                <button
                  key={x.path}
                  onClick={() => setSel(i)}
                  className={`block w-full truncate rounded px-2 py-1 text-left ${i === sel ? 'bg-hover text-text' : 'text-muted'}`}
                >
                  <span className={x.op === 'create' ? 'text-ok' : x.op === 'delete' ? 'text-danger' : 'text-accent'}>
                    {x.op === 'create' ? 'A' : x.op === 'delete' ? 'D' : 'M'}
                  </span>{' '}
                  {changeLabel(x)}
                </button>
              ))}
            </div>
            <div className="min-w-0 flex-1 overflow-y-auto p-3">
              {c && (
                <>
                  <div className="mb-2 flex items-center gap-2 text-xs">
                    <span className="font-mono">{changeLabel(c)}</span>
                    <button className="btn" onClick={() => (onOpenFile(c.path), onClose())}>
                      Открыть
                    </button>
                    {undo && (
                      <button className="btn text-warn" onClick={() => undo(c.path)}>
                        Откатить файл
                      </button>
                    )}
                  </div>
                  {c.before != null || c.after != null ? (
                    <Suspense fallback={c.diff ? <DiffText diff={c.diff} max={2000} /> : null}>
                      <DiffView before={c.before ?? ''} after={c.after ?? ''} path={c.path} height={560} />
                    </Suspense>
                  ) : c.diff ? (
                    <DiffText diff={c.diff} max={2000} />
                  ) : (
                    <div className="text-faint">Содержимое не сохранено (чекпоинты были выключены).</div>
                  )}
                </>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

const phases: Record<string, string> = {
  IDLE: 'Ожидание',
  OBSERVING: 'Исследование',
  PLANNING: 'Планирование',
  VALIDATING: 'Проверка вызова',
  WAITING_APPROVAL: 'Запрос разрешения',
  EXECUTING: 'Выполнение',
  VERIFYING: 'Проверка результата',
  RECOVERING: 'Восстановление',
  PAUSED: 'Пауза',
  COMPLETED: 'Завершено',
  FAILED: 'Ошибка',
  CANCELLED: 'Отменено',
  NO_PROGRESS: 'Нет прогресса',
};
export function RuntimeBar({ events, cfg }: { events: AgentEvent[]; cfg: AgentSettings }) {
  const phase = events.findLast((e) => e.type === 'phase');
  const usage = events.findLast((e) => e.type === 'usage');
  const [now, tick] = useState(Date.now);
  const running = phase && !['CANCELLED', 'FAILED', 'NO_PROGRESS', 'COMPLETED'].includes(phase.phase);
  useEffect(() => {
    if (!running) return;
    const timer = window.setInterval(() => tick(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [running]);
  const step = events.findLast((e) => e.type === 'step')?.step;
  const task = events.findLast((e) => e.type === 'task');
  const max = task?.maxSteps ?? cfg.maxSteps;
  const first = events[0],
    last = events.at(-1);
  if (!phase || !first || !last) return null;
  return (
    <section className="border-b border-line bg-gradient-to-r from-violet-500/10 to-cyan-400/5 px-3 py-2 text-[11px]">
      {task && (
        <details className="mb-1 max-h-36 overflow-auto">
          <summary className="cursor-pointer truncate font-medium">{task.goal}</summary>
          <div className="whitespace-pre-wrap break-words py-1">{task.goal}</div>
          {task.criteria && <p>Критерии · {task.criteria}</p>}
          {task.parent && <p className="text-muted">Продолжение · {task.parent.slice(0, 8)}</p>}
          {task.plan.map((p: { title: string; tool: string; after: number | null; result?: string }, i: number) => (
            <details className="my-1 rounded bg-panel p-1.5" key={i}>
              <summary className="cursor-pointer">
                {i + 1}. {p.title}
              </summary>
              {p.after && <div>После шага {p.after}</div>}
              <code>{p.tool}</code> · {p.result ? 'Вызов выполнен · ' + p.result : 'Нет подтверждения'}
            </details>
          ))}
        </details>
      )}
      <div className="flex items-center justify-between gap-2">
        <strong>{phases[phase.phase]}</strong>
        <span className="text-muted">
          {Math.round(((running ? Math.max(now, last.t) : last.t) - (task?.startedAt ?? first.t)) / 1000)} с · шаг {step ?? 0} / {max}
        </span>
      </div>
      <progress className="my-1 h-1 w-full accent-violet-400" value={step ?? 0} max={max} />
      {usage && (
        <div className="flex flex-wrap justify-between gap-1 text-muted">
          <span>
            {usage.model} {usage.tps ? usage.tps + ' ток/с' : ''}
          </span>
          <span>
            {usage.estimated ? '≈ ' : ''}
            {usage.tokens} ток.
          </span>
          {!!usage.context && (
            <span>
              Контекст {usage.context}
              {usage.capacity ? ' / ' + usage.capacity : ''}
            </span>
          )}
        </div>
      )}
    </section>
  );
}

// A skill supplies a task and mode. It never changes approvals or launches a run.
const recipes: { title: string; mode: AgentMode | 'computer'; task: string }[] = [
  {
    title: 'Code Audit',
    mode: 'review',
    task: 'Изучи diff и зависимости. Проверь обработку ошибок, границы доступа и регрессии. Приведи ссылки на строки и предложи тесты.',
  },
  {
    title: 'GameDev Debugging',
    mode: 'debug',
    task: 'Вызови diagnose_log для журнала игры. Найди стек сбоя и соответствующий участок кода. Предложи воспроизведение и минимальную проверяемую правку.',
  },
  {
    title: 'Performance Analysis',
    mode: 'performance',
    task: 'Сравни выбранные замеры через compare_builds или compute_metrics. Покажи изменения P99, 1% low и статтеров с единицами измерения.',
  },
  {
    title: 'D3D12 Diagnostics',
    mode: 'performance',
    task: 'Через diagnose_log проверь D3D12, ошибки устройства, VRAM, компиляцию шейдеров и PSO. Свяжи наблюдения со строками журнала.',
  },
  {
    title: 'Build Fix',
    mode: 'build',
    task: 'Запроси запуск сборки. Изучи первую ошибку и зависимости. Предложи минимальный патч, повтори сборку и тесты.',
  },
  {
    title: 'Refactoring',
    mode: 'build',
    task: 'Найди все места вызова, сохрани контракт, предложи локальный рефакторинг с diff и проверь регрессии.',
  },
  {
    title: 'Project Documentation',
    mode: 'code',
    task: 'Проверь точки входа и скрипты. Подготовь изменение README с инструкцией сборки и картой модулей.',
  },
  { title: 'Computer Use', mode: 'computer', task: '' },
];
