import { SourcesPanel } from './research/Sources';
import { useEffect, useRef, useState } from 'react';
import { Brain, ChevronRight, ListChecks, ArrowDownToLine, EyeOff, Workflow, BookOpen, Globe, Loader2 } from 'lucide-react';
import { useApp } from '../store';
import type { Message } from '../lib/api';
import { Markdown } from './Markdown';

const pref = (k: string, d: boolean) => {
  const v = localStorage.getItem(`nexus.reasoning.${k}`);
  return v === null ? d : v === '1';
};
const setPref = (k: string, v: boolean) => localStorage.setItem(`nexus.reasoning.${k}`, v ? '1' : '0');

const fmtMs = (ms: number) => (ms < 1000 ? `${ms} мс` : ms < 60_000 ? `${(ms / 1000).toFixed(1)} с` : `${Math.floor(ms / 60_000)} мин ${Math.round((ms % 60_000) / 1000)} с`);

/**
 * Model reasoning trace. Time shown is real: measured by the server from the
 * first to the last reasoning chunk (or, while streaming, elapsed in this tab).
 * No synthetic progress.
 */
export function ThinkingBlock({ thinking, active, thinkingMs, label = 'Рассуждения модели' }: { thinking: string; active: boolean; thinkingMs?: number; label?: string }) {
  const [hide, setHide] = useState(() => pref('hide', false));
  const [auto, setAuto] = useState(() => pref('autoscroll', true));
  const [open, setOpen] = useState<boolean | null>(null);
  const started = useRef<number | null>(null);
  const [now, setNow] = useState(Date.now());
  const box = useRef<HTMLDivElement>(null);
  if (active && started.current === null) started.current = Date.now();
  useEffect(() => {
    if (!active) return;
    const h = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(h);
  }, [active]);
  useEffect(() => {
    if (auto && active && box.current) box.current.scrollTop = box.current.scrollHeight;
  }, [thinking, auto, active]);
  const expanded = open ?? (active && !hide);
  const elapsed = active && started.current ? now - started.current : thinkingMs;
  return (
    <div className="mb-2 rounded-lg border border-line-soft bg-raised/50">
      <div className="flex items-center gap-1.5 px-3 py-1.5 text-xs text-muted">
        <button className="flex flex-1 items-center gap-1.5 text-left" onClick={() => setOpen(!expanded)} aria-expanded={expanded}>
          <ChevronRight size={13} className={expanded ? 'rotate-90' : ''} />
          <Brain size={13} className={`text-accent ${active ? 'animate-pulse' : ''}`} />
          {active ? `${label}…` : label}
          <span className="text-faint">
            {elapsed != null ? ` · ${active ? 'идёт ' : ''}${fmtMs(elapsed)}` : ''} · {thinking.length.toLocaleString('ru')} симв.
          </span>
        </button>
        <button className={`icon-btn h-6 w-6 ${auto ? 'text-accent' : ''}`} title={`Автопрокрутка: ${auto ? 'вкл' : 'выкл'}`} onClick={() => (setAuto(!auto), setPref('autoscroll', !auto))}><ArrowDownToLine size={12} /></button>
        <button className={`icon-btn h-6 w-6 ${hide ? 'text-accent' : ''}`} title={`Скрывать рассуждения по умолчанию: ${hide ? 'да' : 'нет'}`} onClick={() => (setHide(!hide), setPref('hide', !hide))}><EyeOff size={12} /></button>
      </div>
      {expanded && <div ref={box} className="max-h-80 overflow-y-auto whitespace-pre-wrap border-t border-line-soft px-3 py-2 text-[12.5px] text-muted">{thinking}</div>}
    </div>
  );
}

/** Earlier app-level passes (Ultra/Max). Clearly not the model's native reasoning. */
const STAGE: Record<string, string> = { plan: 'План', code: 'Код', review: 'Проверка другой моделью', verify: 'Проверка компилятором' };
const STAGE_ST: Record<string, string> = { done: 'готово', skipped: 'пропущено', error: 'ошибка', running: 'идёт…' };

/** Phase 101: the stages that actually ran, with the model that ran each and its measured time. */
function PipelineBlock({ m, steps }: { m: Message; steps: NonNullable<Message['workflow']> }) {
  const live = useApp((s) => (s.stream?.messageId === m.id ? s.stream.stage : undefined));
  const [open, setOpen] = useState<number | null>(null);
  const done = new Set(steps.map((s) => s.stage));
  return (
    <div className="mb-2 rounded-lg border border-line-soft bg-raised/30 text-xs" data-testid="pipeline">
      <div className="flex items-center gap-1.5 px-3 py-1.5 text-muted">
        <Workflow size={13} className="text-cyan" /> Конвейер моделей
        {live && !done.has(live.stage) && live.status === 'running' && (
          <span className="ml-auto flex items-center gap-1 text-accent"><Loader2 size={12} className="animate-spin" /> {STAGE[live.stage]}{live.model ? ` · ${live.model}` : ''}…</span>
        )}
      </div>
      {steps.map((s, i) => (
        <div key={i} className="border-t border-line-soft">
          <button className="flex w-full items-center gap-1.5 px-3 py-1 text-left text-faint hover:text-text" onClick={() => setOpen(open === i ? null : i)}>
            <ChevronRight size={12} className={open === i ? 'rotate-90' : ''} />
            <span className="font-medium text-muted">{i + 1}. {STAGE[s.stage ?? ''] ?? s.stage}</span>
            {s.model && <span className="font-mono">{s.model}</span>}
            <span className={s.status === 'error' ? 'text-danger' : s.status === 'skipped' ? 'text-warn' : 'text-ok'}>{STAGE_ST[s.status ?? 'done']}</span>
            {s.metrics?.wall_ms !== undefined && <span>· {fmtMs(s.metrics.wall_ms)}</span>}
          </button>
          {open === i && <div className="px-3 pb-2 text-[12.5px] text-muted"><Markdown text={s.content} /></div>}
        </div>
      ))}
    </div>
  );
}

/** Phases 103–104: passages and pages the answer was given, with their file names / URLs. */
function SourcesBlock({ sources }: { sources: NonNullable<NonNullable<Message['workflow']>[number]['sources']> }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="mb-2 rounded-lg border border-line-soft bg-raised/30 text-xs" data-testid="sources">
      <button className="flex w-full items-center gap-1.5 px-3 py-1.5 text-left text-muted" onClick={() => setOpen(!open)}>
        <ChevronRight size={12} className={open ? 'rotate-90' : ''} /> Источники ({sources.length})
        <span className="truncate text-faint">{[...new Set(sources.map((s) => s.title))].slice(0, 3).join(' · ')}</span>
      </button>
      {open && (
        <ol className="space-y-1.5 border-t border-line-soft px-3 py-2">
          {sources.map((s, i) => (
            <li key={i} className="flex gap-2">
              {s.kind === 'kb' ? <BookOpen size={12} className="mt-0.5 shrink-0 text-accent" /> : <Globe size={12} className="mt-0.5 shrink-0 text-cyan" />}
              <div className="min-w-0">
                <div className="text-text">
                  [{i + 1}] {s.url ? <a href={s.url} target="_blank" rel="noreferrer noopener" className="underline decoration-dotted">{s.title}</a> : s.title}
                  {s.ref && <span className="text-faint"> · {s.ref}</span>}
                  {s.kind === 'web' && <span className="text-faint"> · {s.fetched ? 'страница прочитана' : s.error ? `не загружена: ${s.error}` : 'только сниппет'}</span>}
                </div>
                <div className="line-clamp-3 text-faint">{s.snippet}</div>
              </div>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

export function WorkflowBlock({ m, phaseLabel }: { m: Message; phaseLabel?: string }) {
  const [open, setOpen] = useState<number | null>(null);
  const all = m.workflow ?? [];
  const stages = all.filter((s) => s.phase === 'stage');
  const srcSteps = all.filter((s) => s.phase === 'sources');
  const sources = srcSteps.flatMap((s) => s.sources ?? []);
  const research = srcSteps.find((s) => s.research || s.sources?.some((x) => x.kind === 'web'));
  const steps = all.filter((s) => s.phase === 'draft' || s.phase === 'review');
  const live = useApp((s) => (s.stream?.messageId === m.id ? s.stream.stage : undefined));
  const extra = (
    <>
      {research ? <SourcesPanel m={m} step={research} /> : sources.length > 0 && <SourcesBlock sources={sources} />}
      {(stages.length > 0 || live) && <PipelineBlock m={m} steps={stages} />}
    </>
  );
  if (!steps.length && !phaseLabel) return extra;
  return (
    <>
    {extra}
    <div className="mb-2 rounded-lg border border-line-soft bg-raised/30 text-xs">
      <div className="flex items-center gap-1.5 px-3 py-1.5 text-muted">
        <ListChecks size={13} className="text-cyan" /> Проверка приложением Kovrelon
        <span className="text-faint">· {m.metrics?.app_passes ?? steps.length} доп. проход(а){m.metrics?.total_wall_ms ? ` · всего ${fmtMs(m.metrics.total_wall_ms)}` : ''}</span>
        {phaseLabel && <span className="ml-auto animate-pulse text-accent">{phaseLabel}…</span>}
      </div>
      {steps.map((s, i) => (
        <div key={i} className="border-t border-line-soft">
          <button className="flex w-full items-center gap-1.5 px-3 py-1 text-left text-faint hover:text-text" onClick={() => setOpen(open === i ? null : i)}>
            <ChevronRight size={12} className={open === i ? 'rotate-90' : ''} /> {s.phase === 'draft' ? 'Черновой ответ' : 'Замечания (критика)'} · {s.content.length} симв.
          </button>
          {open === i && <div className="px-3 pb-2 text-[12.5px] text-muted"><Markdown text={s.content} /></div>}
        </div>
      ))}
    </div>
    </>
  );
}
