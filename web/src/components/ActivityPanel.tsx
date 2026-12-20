import { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, Clock, FileText, History, Layers, RotateCcw, Undo2, X, XCircle } from 'lucide-react';
import { useApp } from '../store';
import { api, wsOfConversation, type Checkpoint, type Conversation, type TimelineEvent } from '../lib/api';
import { relTime } from '../lib/format';
import { confirmDialog } from './Dialogs';
import { DiffText } from './AgentPanel';

const ms = (v?: number) => (v == null ? '' : v < 1000 ? `${v} ms` : `${(v / 1000).toFixed(1)} with`);
const KIND: Record<string, string> = { request: 'Request', tool: 'Tool', computer: 'Computer', answer: 'Answer', sources: 'Sources' };

/**
 * Chat activity (Phases 98, 100, 109): what really happened in this chat (stored tool calls, files,
 * stages, errors), the checkpoints of AI file changes with diff and rollback, and the context summary.
 * Nothing here is simulated: every line comes from the saved messages and file history.
 */
export function ActivityPanel({ conv, onClose }: { conv: Conversation; onClose: () => void }) {
  const [tab, setTab] = useState<'timeline' | 'checkpoints' | 'context'>('timeline');
  return (
    <div className="fixed inset-0 z-[55] flex justify-end bg-black/40" onClick={onClose}>
      <div className="flex h-full w-full max-w-xl flex-col border-l border-line bg-panel shadow-2xl" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Chat actions">
        <div className="flex items-center gap-2 border-b border-line px-4 py-2.5">
          <History size={16} className="text-accent" />
          <b className="text-sm">Chat actions</b>
          <div className="ml-3 flex rounded-lg border border-line p-0.5 text-xs">
            {([['timeline', 'Timeline'], ['checkpoints', 'File changes'], ['context', 'Context']] as const).map(([k, l]) => (
              <button key={k} className={`rounded-md px-2.5 py-1 ${tab === k ? 'bg-accent text-white' : 'text-muted'}`} onClick={() => setTab(k)}>{l}</button>
            ))}
          </div>
          <button className="icon-btn ml-auto" onClick={onClose} aria-label="Close"><X size={16} /></button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto p-4 text-sm">
          {tab === 'timeline' && <Timeline conv={conv} />}
          {tab === 'checkpoints' && <Checkpoints conv={conv} />}
          {tab === 'context' && <ContextInfo conv={conv} />}
        </div>
      </div>
    </div>
  );
}

function Timeline({ conv }: { conv: Conversation }) {
  const lang = useApp((s) => s.settings?.language ?? 'en');
  const streaming = useApp((s) => s.stream?.conversationId === conv.id);
  const [t, setT] = useState<Awaited<ReturnType<typeof api.timeline>> | null>(null);
  useEffect(() => {
    const load = () => void api.timeline(conv.id).then(setT).catch(() => {});
    load();
    if (!streaming) return;
    const h = setInterval(load, 2000);
    return () => clearInterval(h);
  }, [conv.id, streaming]);
  if (!t) return <div className="text-faint">Loading…</div>;
  const icon = (e: TimelineEvent) =>
    ['error', 'invalid', 'interrupted'].includes(e.status) ? <XCircle size={14} className="text-danger" /> : e.status === 'rejected' || e.status === 'stopped' ? <AlertTriangle size={14} className="text-warn" /> : e.status === 'running' || e.status === 'streaming' || e.status === 'awaiting_approval' ? <Clock size={14} className="text-cyan" /> : <CheckCircle2 size={14} className="text-ok" />;
  return (
    <>
      <div className="mb-3 flex flex-wrap gap-3 text-xs text-muted">
        <span>Tool calls: <b className="text-text">{t.summary.tools}</b></span>
        <span>With error: <b className={t.summary.failed ? 'text-danger' : 'text-text'}>{t.summary.failed}</b></span>
        <span>Files changed: <b className="text-text">{t.summary.files.length}</b></span>
      </div>
      {!t.events.length && <div className="text-faint">Nothing has happened in this chat yet.</div>}
      <ol className="relative space-y-2 border-l border-line-soft pl-4">
        {t.events.map((e, i) => (
          <li key={i} className="relative">
            <span className="absolute -left-[23px] top-0.5 rounded-full bg-panel">{icon(e)}</span>
            <div className="flex flex-wrap items-baseline gap-x-2 text-xs">
              <span className="text-faint">{KIND[e.kind] ?? (e.kind.startsWith('stage:') ? 'Stage' : e.kind)}</span>
              <b className="font-mono text-text">{e.title}</b>
              <span className="text-muted">{e.status}</span>
              {e.model && <span className="font-mono text-faint">{e.model}</span>}
              {e.ms != null && <span className="text-faint">{ms(e.ms)}</span>}
              {e.kind === 'request' && <span className="text-faint">{relTime(e.at, lang)}</span>}
            </div>
            {e.files?.length ? <div className="mt-0.5 flex flex-wrap gap-1">{e.files.map((f) => <span key={f} className="chip font-mono text-[10.5px]"><FileText size={10} /> {f}</span>)}</div> : null}
            {e.detail && <div className="mt-0.5 line-clamp-3 whitespace-pre-wrap text-xs text-faint">{e.detail}</div>}
          </li>
        ))}
      </ol>
    </>
  );
}

function Checkpoints({ conv }: { conv: Conversation }) {
  const toast = useApp((s) => s.toast);
  const lang = useApp((s) => s.settings?.language ?? 'en');
  const ws = wsOfConversation(conv);
  const [list, setList] = useState<Checkpoint[] | null>(null);
  const [diff, setDiff] = useState<{ cid: string; path: string; text: string; binary: boolean } | null>(null);
  const load = useCallback(() => void api.checkpoints(ws).then((r) => setList(r.checkpoints)).catch((e) => toast('error', e.message)), [ws.kind, ws.id, toast]);
  useEffect(load, [load]);
  const show = async (cid: string, path: string) => {
    if (diff?.cid === cid && diff.path === path) return setDiff(null);
    try {
      const d = await api.checkpointDiff(ws, cid, path);
      setDiff({ cid, path, text: d.diff || '(the file has not changed)', binary: d.binary });
    } catch (e) {
      toast('error', (e as Error).message);
    }
  };
  const rollback = async (cp: Checkpoint, path?: string) => {
    const files = path ? [path] : cp.files.map((f) => f.path);
    const ok = await confirmDialog({
      title: path ? 'Roll back this file?' : 'Roll back all changes from this step?',
      body: `The files will return to the state before the AI response"${cp.label}»: ${files.join(', ')}. AI-generated files will be deleted. The current state will be saved in history - the rollback can also be canceled.`,
      danger: true,
      okLabel: 'Rollback',
    });
    if (!ok) return;
    try {
      const r = await api.rollback(ws, cp.id, path);
      toast('ok', `Restored: ${r.restored.length}, deleted: ${r.deleted.length}${r.missing.length ? `, no saved version: ${r.missing.join(', ')}` : ''}`);
      setDiff(null);
      load();
    } catch (e) {
      toast('error', (e as Error).message);
    }
  };
  if (!list) return <div className="text-faint">Loading…</div>;
  return (
    <>
      <p className="mb-3 text-xs text-faint">Every AI response that changed files in {ws.kind === 'project' ? 'project' : 'chat folder'}, is a separate control point. Diff compares the state before the response with the file now. Rollback is done only by your button.</p>
      {!list.length && <div className="text-faint">The AI hasn't changed any files here yet.</div>}
      <div className="space-y-2">
        {list.map((cp) => (
          <div key={cp.id} className="rounded-lg border border-line-soft p-2.5">
            <div className="flex items-center gap-2 text-xs">
              <Layers size={13} className="text-accent" />
              <b className="min-w-0 flex-1 truncate text-text" title={cp.label}>{cp.label}</b>
              <span className="text-faint">{relTime(cp.createdAt, lang)}</span>
              {cp.rolledBackAt ? <span className="chip text-warn">pumped out</span> : null}
              <button className="btn btn-ghost h-6 px-2 text-xs" onClick={() => void rollback(cp)}><RotateCcw size={12} /> Undo step</button>
            </div>
            <div className="mt-1.5 space-y-1">
              {cp.files.map((f) => (
                <div key={f.path}>
                  <div className="flex items-center gap-2 text-xs">
                    <button className="min-w-0 flex-1 truncate text-left font-mono text-muted hover:text-text" onClick={() => void show(cp.id, f.path)}>{f.path}</button>
                    <span className={f.existedBefore ? 'text-faint' : 'text-ok'}>{f.existedBefore ? 'changed' : 'created'}</span>
                    <button className="icon-btn" title="Roll back only this file" onClick={() => void rollback(cp, f.path)}><Undo2 size={12} /></button>
                  </div>
                  {diff?.cid === cp.id && diff.path === f.path && (diff.binary ? <div className="text-xs text-faint">Binary file - diff is not shown.</div> : <DiffText diff={diff.text} max={360} />)}
                </div>
              ))}
            </div>
          </div>
        ))}
      </div>
    </>
  );
}

function ContextInfo({ conv }: { conv: Conversation }) {
  const toast = useApp((s) => s.toast);
  const lang = useApp((s) => s.settings?.language ?? 'en');
  const [s, setS] = useState<Awaited<ReturnType<typeof api.summary>>['summary'] | undefined>(undefined);
  const load = useCallback(() => void api.summary(conv.id).then((r) => setS(r.summary)).catch(() => setS(null)), [conv.id]);
  useEffect(load, [load]);
  return (
    <>
      <p className="mb-3 text-xs text-faint">When a conversation no longer fits into the context of the model, Kovrelon asks the chat model to compress the oldest messages into a summary and substitutes it instead. This is written about every time in the notes to the answer. The messages themselves are not deleted.</p>
      {s === undefined ? (
        <div className="text-faint">Loading…</div>
      ) : s === null ? (
        <div className="text-faint">There is no summary: the entire conversation is placed in context.</div>
      ) : (
        <div className="space-y-2">
          <div className="text-xs text-muted">Condensed first messages: <b className="text-text">{s.upto}</b> model {s.model} · {relTime(s.createdAt, lang)}</div>
          <pre className="whitespace-pre-wrap rounded-md border border-line-soft bg-black/20 p-2 font-sans text-xs text-muted">{s.text}</pre>
          <button className="btn" onClick={() => void api.clearSummary(conv.id).then(() => (toast('ok', 'Summary reset: will be recomposed at next reply'), load()))}>Reset and Recompose</button>
        </div>
      )}
    </>
  );
}
