import { useEffect, useRef, useState } from 'react';
import { Brain, ChevronRight, ListChecks, ArrowDownToLine, EyeOff } from 'lucide-react';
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
export function WorkflowBlock({ m, phaseLabel }: { m: Message; phaseLabel?: string }) {
  const [open, setOpen] = useState<number | null>(null);
  const steps = m.workflow ?? [];
  if (!steps.length && !phaseLabel) return null;
  return (
    <div className="mb-2 rounded-lg border border-line-soft bg-raised/30 text-xs">
      <div className="flex items-center gap-1.5 px-3 py-1.5 text-muted">
        <ListChecks size={13} className="text-cyan" /> Проверка приложением Nexus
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
  );
}
