import { memo, useMemo, useState } from 'react';
import { RotateCcw, Pencil, AlertTriangle, Wrench, User, Sparkles, GitFork, FileDown, ShieldCheck, Bookmark, Volume2 } from 'lucide-react';
import { speak } from './composer/BoostMenu';
import { VerifyPanel } from './VerifyPanel';
import type { VerifyReport } from '../lib/api';
import type { Message } from '../lib/api';
import { api, uploadUrl, wsOfConversation } from '../lib/api';
import { useApp } from '../store';
import { useT } from '../lib/i18n';
import { bytes, tokPerSec, sec } from '../lib/format';
import { Markdown, CopyButton, CodeActions, Citations, type CiteSource } from './Markdown';
import { StepsView } from './ToolSteps';
import { SaveCodeDialog } from './SaveCodeDialog';
import { ImageViewer } from './ImageViewer';
import { DocChip, DocViewer } from './DocViewer';
import { ThinkingBlock, WorkflowBlock } from './ThinkingBlock';

export const MessageItem = memo(function MessageItem({ m, isLast, streaming }: { m: Message; isLast: boolean; streaming: boolean }) {
  const t = useT();
  // Narrow selectors: a streaming token must not re-render every message.
  const regenerate = useApp((s) => s.regenerate);
  const send = useApp((s) => s.send);
  const [vr, setVr] = useState<{ report: VerifyReport | null; loading: boolean; error: string | null }>({ report: null, loading: false, error: null });
  const bookmarked = useApp((s) => !!s.settings?.bookmarks?.some((b) => b.messageId === m.id));
  const toggleBookmark = useApp((s) => s.toggleBookmark);
  const editAndResend = useApp((s) => s.editAndResend);
  const fork = useApp((s) => s.fork);
  const busy = useApp((s) => !!s.stream || s.splitting);
  const oversized = useApp(s => s.oversizedId === m.id);
  const sendParts = useApp(s => s.sendParts);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(m.content);
  const phase = useApp((s) => (streaming ? s.stream?.phase : undefined));
  const [img, setImg] = useState<Message['attachments'][number] | null>(null);
  const [doc, setDoc] = useState<Message['attachments'][number] | null>(null);
  const isUser = m.role === 'user';
  const tps = tokPerSec(m.metrics);
  const conv = useApp((s) => (s.current?.id === m.conversationId ? s.current : null));
  const ws = useMemo(() => (conv ? wsOfConversation(conv) : null), [conv?.id, conv?.projectId]);
  const [saveCode, setSaveCode] = useState<{ code: string; lang: string } | null>(null);
  const codeActions = useMemo(() => (ws && !isUser ? { save: (code: string, lang: string) => setSaveCode({ code, lang }) } : null), [ws, isUser]);
  const hasSteps = !isUser && !!m.steps?.length;
  // Phase 138: [n] in the answer link to the web sources that were really read.
  const cites = useMemo(() => {
    const src = (m.workflow ?? []).filter((w) => w.phase === 'sources').flatMap((w) => w.sources ?? []).filter((x) => x.kind === 'web' && x.fetched && x.n);
    return src.length ? new Map<number, CiteSource>(src.map((x) => [x.n!, { n: x.n!, title: x.title, url: x.url, site: x.site, published: x.published, fetched: x.fetched }])) : null;
  }, [m.workflow]);
  const time = new Date(m.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

  return (
    <div className="group mx-auto w-full max-w-[920px] px-3 py-1.5 sm:px-4">
      <div className={`msg-card flex gap-3.5 px-4 py-3.5 ${isUser ? 'msg-card-user' : ''}`}>
        <div className="avatar" style={isUser ? { background: 'var(--hover)', color: 'var(--muted)' } : { background: 'linear-gradient(145deg, var(--accent-strong), var(--accent-soft))', color: 'white', boxShadow: '0 6px 18px -8px var(--accent)' }}>
          {isUser ? <User size={17} /> : <Sparkles size={17} />}
        </div>
        <div className="min-w-0 flex-1">
          <div className="mb-1.5 flex flex-wrap items-center gap-x-2 text-[13px]">
            <span className="font-semibold text-text">{isUser ? 'you' : 'Kovrelon'}</span>
            {!isUser && m.model && <span className="text-muted">{m.model}</span>}
            <span className="text-[12px] text-faint">{time}</span>
            {isUser && !editing && (
              <span className="ml-auto flex gap-0.5 opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100">
                <CopyButton text={m.content} />
                <button className="icon-btn" title={t('chat.edit')} onClick={() => setEditing(true)} disabled={busy}><Pencil size={14} /></button>
                <button className="icon-btn" title="Branch dialogue from here (new chat before this message)" onClick={() => fork(m.seq)} disabled={busy}><GitFork size={14} /></button>
              </span>
            )}
            {m.status === 'stopped' && <span className="chip">{t('status.stopped')}</span>}
            {m.status === 'interrupted' && <span className="chip text-warn">{t('status.interrupted')}</span>}
            {m.status === 'error' && <span className="chip text-danger">{t('status.error')}</span>}
          </div>

          {m.attachments.length > 0 && (
            <div className="mb-2 flex flex-wrap gap-2">
              {m.attachments.map((a) =>
                a.kind === 'document' ? (
                  <DocChip key={a.id} att={a} onOpen={() => setDoc(a)} />
                ) : (
                <button key={a.id} onClick={() => setImg(a)} className="overflow-hidden rounded-lg border border-line" title={`${a.originalName} · ${a.width}×${a.height}`}>
                  <img src={uploadUrl(a.id)} alt={a.originalName ?? ''} loading="lazy" className="max-h-48 max-w-xs object-contain" />
                </button>
                ),
              )}
            </div>
          )}

          {!isUser && <WorkflowBlock m={m} phaseLabel={streaming && phase && phase.phase !== 'draft' ? phase.label : undefined} />}
          {m.thinking && <ThinkingBlock thinking={m.thinking} active={streaming && !m.content} thinkingMs={m.metrics?.thinking_ms} />}

          {editing ? (
            <div>
              <textarea className="input min-h-24 font-[inherit]" value={draft} onChange={(e) => setDraft(e.target.value)} autoFocus />
              <div className="mt-2 flex gap-2">
                <button className="btn btn-primary" disabled={!draft.trim() || busy} onClick={() => (setEditing(false), editAndResend(m.id, draft))}>{t('chat.save')}</button>
                <button className="btn" disabled={!draft.trim() || busy} onClick={() => (setEditing(false), editAndResend(m.id, draft, true))} title="The original branch will remain unchanged"><GitFork size={13} /> In a new thread</button>
                <button className="btn" onClick={() => (setEditing(false), setDraft(m.content))}>{t('chat.cancel')}</button>
              </div>
              <div className="mt-1 text-[11px] text-faint">"Save" will delete the messages below in this chat. “In a new thread” will create a copy of the dialogue, and this one will remain as it was.</div>
            </div>
          ) : isUser ? (
            <div className="whitespace-pre-wrap break-words text-[14.5px] leading-relaxed">{m.content}</div>
          ) : hasSteps ? (
            <CodeActions.Provider value={codeActions}>
              <Citations.Provider value={cites}><StepsView m={m} streaming={streaming} ws={ws} /></Citations.Provider>
            </CodeActions.Provider>
          ) : m.content ? (
            <CodeActions.Provider value={codeActions}>
              <Citations.Provider value={cites}><Markdown text={m.content} streaming={streaming} /></Citations.Provider>
            </CodeActions.Provider>
          ) : streaming ? (
            <div className="caret text-faint">{m.thinking ? '' : 'The model is loading/thinking...'}</div>
          ) : null}

          {oversized && isUser && isLast && m.content.length > 2 && (
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <button className="btn btn-primary" disabled={busy} onClick={() => void sendParts(m)}>Break into pieces</button>
              <span className="text-xs text-muted">The parts will be sent one by one in a new thread. The original will remain here.</span>
            </div>
          )}
          {!hasSteps && m.toolCalls && m.toolCalls.length > 0 && (
            <div className="mt-2 space-y-1">
              {m.toolCalls.map((tc, i) => (
                <div key={i} className="rounded-md border border-line bg-raised px-3 py-1.5 font-mono text-xs">
                  <Wrench size={12} className="mr-1 inline text-amber-400" /> The model requested a tool <b>{tc.function.name}</b>but it was not executed (tools in this answer were disabled)
                  <div className="truncate text-faint">{JSON.stringify(tc.function.arguments)}</div>
                </div>
              ))}
            </div>
          )}

          {!streaming && m.metrics?.stop_reason === 1 ? (
            <div className="mt-2 flex items-start gap-2 rounded-md border border-warn/40 bg-warn/10 px-3 py-2 text-xs text-warn">
              <AlertTriangle size={14} className="mt-px shrink-0" />
              Generation stopped: the same long fragment was repeated. The already written text is saved.
            </div>
          ) : null}

          {!streaming && m.metrics?.hit_num_predict ? (
            <div className="mt-2 flex items-start gap-2 rounded-md border border-warn/40 bg-warn/10 px-3 py-2 text-xs text-warn">
              <AlertTriangle size={14} className="mt-px shrink-0" />
              {m.content.trim()
                ? `The answer is truncated: the num_predict limit has been reached (${m.metrics.eval_count} current). Increase num_predict or select a reasoning level higher than "Low".`
                : `Limit num_predict (${m.metrics.eval_count} current) spent on reasoning - no answer. Increase num_predict or turn off reasoning.`}
            </div>
          ) : null}

          {m.error && (
            <div className="mt-2 flex items-start gap-2 rounded-md border border-danger/30 bg-danger/10 px-3 py-2 text-xs text-danger">
              <AlertTriangle size={14} className="mt-px shrink-0" /> <span className="min-w-0 flex-1">{m.error}</span>
              {isLast && !streaming && !busy && (
                <span className="flex shrink-0 gap-1">
                  {m.status === 'interrupted' && <button className="btn h-6 px-2 text-xs" onClick={() => void send('The response was terminated due to an error. Continue exactly where you left off, without repeating what you have already written.', [])}>Continue</button>}
                  <button className="btn h-6 px-2 text-xs" onClick={() => regenerate()}>Repeat</button>
                </span>
              )}
            </div>
          )}

          <VerifyPanel {...vr} />
          {!streaming && !editing && !isUser && (
            <div className="mt-1.5 flex items-center gap-0.5 opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100">
              <CopyButton text={m.content} />
              {!isUser && m.content && typeof window !== 'undefined' && 'speechSynthesis' in window && (
                <button className="icon-btn" title="Voice (system voice; press again to stop)" aria-label="Voice" onClick={() => (window.speechSynthesis.speaking ? window.speechSynthesis.cancel() : speak(m.content, useApp.getState().settings?.voice))}><Volume2 size={14} /></button>
              )}
              {isUser && <button className="icon-btn" title={t('chat.edit')} onClick={() => setEditing(true)} disabled={busy}><Pencil size={14} /></button>}
              {!isUser && isLast && <button className="icon-btn" title={t('chat.regenerate')} onClick={() => regenerate()} disabled={busy}><RotateCcw size={14} /></button>}
              <button className="icon-btn" title="Branch dialogue from here (new chat before this message)" onClick={() => fork(m.seq)} disabled={busy}><GitFork size={14} /></button>
              {!isUser && /```/.test(m.content + JSON.stringify(m.steps ?? '')) && (
                <button className={`icon-btn ${vr.report ? 'text-accent' : ''}`} title="Check code: compiler syntax and API names using SDK headers (code does not run)" disabled={vr.loading} onClick={async () => {
                  setVr({ report: null, loading: true, error: null });
                  try { setVr({ report: await api.verifyMessage(m.id), loading: false, error: null }); } catch (e) { setVr({ report: null, loading: false, error: (e as Error).message }); }
                }}><ShieldCheck size={14} /></button>
              )}
              <button className={`icon-btn ${bookmarked ? 'text-warn' : ''}`} title={bookmarked ? 'Remove bookmark' : 'Add to bookmarks'} aria-pressed={bookmarked} onClick={() => void toggleBookmark(m)}><Bookmark size={14} className={bookmarked ? 'fill-current' : ''} /></button>
              <button className="icon-btn" title="Download message .md" onClick={() => downloadText(`message-${m.seq}.md`, (m.thinking ? `<details><summary>Discussions</summary>\n\n${m.thinking}\n\n</details>\n\n` : '') + m.content)}><FileDown size={14} /></button>
              {m.metrics && (
                <span className="ml-2 text-[11px] text-faint" title={`prompt: ${m.metrics.prompt_eval_count ?? '—'} current, ${sec(m.metrics.prompt_eval_duration)} · loading ${sec(m.metrics.load_duration)} · total ${sec(m.metrics.total_duration)}`}>
                  {m.metrics.eval_count} current · {tps ? `${tps.toFixed(1)} ${t('tokps')}` : '—'} · {sec(m.metrics.total_duration)}
                </span>
              )}
            </div>
          )}
        </div>
      </div>
      {doc && <DocViewer att={doc} onClose={() => setDoc(null)} />}
      {saveCode && ws && <SaveCodeDialog ws={ws} code={saveCode.code} lang={saveCode.lang} onClose={() => setSaveCode(null)} />}
      {img && <ImageViewer src={uploadUrl(img.id)} name={img.originalName ?? undefined} meta={`${img.width}×${img.height} · ${bytes(img.size)} · sha256 ${img.sha256.slice(0, 12)}…`} onClose={() => setImg(null)} />}
    </div>
  );
});

function downloadText(name: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/markdown;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
