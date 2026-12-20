import { useState } from 'react';
import { Check, ChevronDown, Circle, CircleAlert, ListChecks, Loader2 } from 'lucide-react';
import type { ToolStep } from '../lib/api';

type Item = { title: string; status: 'pending' | 'active' | 'done' | 'failed'; note?: string };

export function planFromTools(tools: ToolStep[], streaming: boolean): Item[] {
  const items: Item[] = [];
  for (const t of tools) {
    if (t.status !== 'ok') continue;
    if (t.name === 'task_plan' && !items.length && Array.isArray(t.args.steps)) {
      for (const title of t.args.steps.slice(0, 12)) if (typeof title === 'string' && title.trim()) items.push({ title, status: 'pending' });
    }
    if (t.name === 'task_step_done') {
      const i = typeof t.args.step === 'number' ? t.args.step - 1 : items.findIndex(x => x.status === 'pending');
      const item = items[i];
      if (item) {
        item.status = 'done';
        if (typeof t.args.note === 'string') item.note = t.args.note;
      }
    }
    if (t.name === 'task_done') {
      const failed = /не удалось|невозможно|не выполнен|не получилось|нужен вход|отклон|ошибк|failed|unable/i.test(String(t.args.summary));
      if (failed) {
        const current = items.find(x => x.status === 'pending');
        if (current) current.status = 'failed';
      } else for (const item of items) item.status = 'done';
      return items;
    }
  }
  const current = items.find(x => x.status === 'pending');
  if (current && streaming) current.status = 'active';
  return items;
}

// Only convert a clearly headed list. Preserve surrounding prose and code verbatim.
export function splitPlan(text: string) {
  const match = /^(?:#{1,4}\s+)?(?:\*\*)?(?:план(?: работы| действий| выполнения)?|plan|план дій):?(?:\*\*)?:?[ \t]*\r?\n(?:[ \t]*\r?\n)?((?:[ \t]*(?:\d{1,2}[.)]|[-*•])[ \t]+[^\n]+(?:\n|$)){2,})/im.exec(text);
  if (!match || text.slice(0, match.index).split('~~~').length % 2 === 0 || text.slice(0, match.index).split(String.fromCharCode(96).repeat(3)).length % 2 === 0) return null;
  const items: Item[] = match[1]!.trim().split('\n').map(line => {
    const body = line.trim().replace(/^(?:\d+[.)]|[-*•])\s+/, '');
    return { title: body.replace(/^\[[ xX]\]\s*/, '').replace(/\*\*/g, ''), status: /^\[[xX]\]/.test(body) ? 'done' : 'pending' };
  });
  return { items, before: text.slice(0, match.index), after: text.slice(match.index + match[0].length) };
}

export function TaskPlan({ items }: { items: Item[] }) {
  const [open, setOpen] = useState(true);
  if (!items.length) return null;
  const done = items.filter(x => x.status === 'done').length;
  const active = items.find(x => x.status === 'active');
  return <section aria-label="Task plan" className="my-3 overflow-hidden rounded-xl border border-line-soft bg-raised/30 text-[13px]">
    <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="flex w-full items-center gap-2 px-3 py-2.5 text-left hover:bg-raised">
      <ListChecks size={17} className="shrink-0 text-cyan" /><span className="font-medium">Plan</span>
      <span aria-live="polite" className="shrink-0 tabular-nums text-muted">{done} from {items.length}</span>
      <span className="min-w-0 flex-1 truncate text-muted">{!open && active?.title}</span>
      <span className="flex w-16 gap-0.5" aria-hidden>{items.map((x,i) => <span key={i} className={'h-1 flex-1 rounded-full ' + (x.status === 'done' ? 'bg-ok' : x.status === 'active' ? 'bg-cyan' : 'bg-faint/30')} />)}</span>
      <ChevronDown size={15} className={'text-muted transition-transform ' + (open ? '' : '-rotate-90')} />
    </button>
    {open && <ol className="space-y-0.5 border-t border-line-soft p-1.5">{items.map(({ title, status, note }, i) =>
      <li key={i} aria-current={status === 'active' ? 'step' : undefined} className={'flex items-start gap-2 rounded-lg px-2 py-1.5 ' + (status === 'active' ? 'bg-cyan/10 text-text' : 'text-muted')}>
        <span className="mt-0.5 shrink-0">{status === 'done' ? <Check size={15} className="text-ok"/> : status === 'active' ? <Loader2 size={15} className="animate-spin text-cyan"/> : status === 'failed' ? <CircleAlert size={15} className="text-danger"/> : <Circle size={14} className="text-faint"/>}</span>
        <div className="min-w-0 break-words"><span className={status === 'done' ? 'text-faint line-through' : ''}>{title}</span>{note && <div className="mt-0.5 text-xs text-faint">{note}</div>}</div>
      </li>)}</ol>}
  </section>;
}
