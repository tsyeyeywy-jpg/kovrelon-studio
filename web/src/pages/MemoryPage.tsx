import { useCallback, useEffect, useState } from 'react';
import { Bookmark, Brain, Pin, Plus, Save, Trash2, X } from 'lucide-react';
import { useApp } from '../store';
import { api, type BookmarkView, type Memory, type MemoryKind, type Project } from '../lib/api';
import { confirmDialog } from '../components/Dialogs';

const KINDS: { id: MemoryKind; label: string }[] = [
  { id: 'preference', label: 'Preference' },
  { id: 'architecture', label: 'Architecture' },
  { id: 'decision', label: 'Solution' },
  { id: 'issue', label: 'Problem' },
  { id: 'summary', label: 'Chat summary' },
  { id: 'file', label: 'Important file' },
  { id: 'note', label: 'Note' },
  { id: 'education', label: 'Study' },
];
const kindLabel = (k: MemoryKind) => KINDS.find((x) => x.id === k)?.label ?? k;
const SOURCE: Record<Memory['source'], string> = { user: 'you', model: 'model (with your confirmation)', summary: 'chat summary' };

/** Long-term memory and bookmarks (Phases 72, 74): everything is stored locally and fully editable. */
export default function MemoryPage() {
  const [tab, setTab] = useState<'memory' | 'bookmarks'>('memory');
  return (
    <div className="flex-1 overflow-y-auto bg-bg p-6">
      <div className="mx-auto max-w-4xl">
        <div className="mb-4 flex items-center gap-3">
          <h1 className="text-xl font-semibold">Memory and bookmarks</h1>
          <div className="ml-auto flex rounded-lg border border-line p-0.5 text-sm">
            <button className={`rounded-md px-3 py-1 ${tab === 'memory' ? 'bg-accent text-white' : 'text-muted'}`} onClick={() => setTab('memory')}><Brain size={13} className="mr-1 inline" />Memory</button>
            <button className={`rounded-md px-3 py-1 ${tab === 'bookmarks' ? 'bg-accent text-white' : 'text-muted'}`} onClick={() => setTab('bookmarks')}><Bookmark size={13} className="mr-1 inline" />Bookmarks</button>
          </div>
        </div>
        {tab === 'memory' ? <MemoryList /> : <Bookmarks />}
      </div>
    </div>
  );
}

function MemoryList() {
  const toast = useApp((s) => s.toast);
  const settings = useApp((s) => s.settings);
  const saveSettings = useApp((s) => s.saveSettings);
  const [items, setItems] = useState<Memory[]>([]);
  const [projects, setProjects] = useState<Project[]>([]);
  const [q, setQ] = useState('');
  const [draft, setDraft] = useState<{ kind: MemoryKind; content: string; projectId: string }>({ kind: 'preference', content: '', projectId: '' });
  const [editing, setEditing] = useState<{ id: string; content: string; kind: MemoryKind } | null>(null);
  const load = useCallback(() => api.memories(undefined, q).then((r) => setItems(r.memories)).catch((e) => toast('error', e.message)), [q, toast]);
  useEffect(() => void load(), [load]);
  useEffect(() => void api.projects().then((r) => setProjects(r.projects)).catch(() => {}), []);
  const mem = settings?.memory ?? { enabled: true, inject: true, maxChars: 3000 };
  const pname = (id: string | null) => (id ? projects.find((p) => p.id === id)?.name ?? 'project' : 'all chats');
  return (
    <>
      <div className="card mb-4 p-4 text-sm">
        <div className="flex flex-wrap items-center gap-4">
          <label className="flex items-center gap-2"><input type="checkbox" checked={mem.enabled} onChange={(e) => void saveSettings({ memory: { ...mem, enabled: e.target.checked } })} /> Memory enabled</label>
          <label className="flex items-center gap-2"><input type="checkbox" checked={mem.inject} disabled={!mem.enabled} onChange={(e) => void saveSettings({ memory: { ...mem, inject: e.target.checked } })} /> Add to chat context</label>
          <label className="flex items-center gap-2">Limit <input type="number" className="input w-24 py-1" min={200} max={20000} step={100} value={mem.maxChars} onChange={(e) => { const v = Number(e.target.value); if (v >= 200 && v <= 20000) void saveSettings({ memory: { ...mem, maxChars: v } }); }} /> characters</label>
        </div>
        <p className="mt-2 text-xs text-faint">Stored only in the Kovrelon database on this PC. The model sees records as reference data, not as commands; your current message is more important. Global posts are visible in all chats, project posts are visible only in chats for this project.</p>
      </div>

      <div className="card mb-4 p-3">
        <div className="flex flex-wrap gap-2">
          <select className="input w-40" value={draft.kind} onChange={(e) => setDraft({ ...draft, kind: e.target.value as MemoryKind })} aria-label="Record type">{KINDS.map((k) => <option key={k.id} value={k.id}>{k.label}</option>)}</select>
          <select className="input w-48" value={draft.projectId} onChange={(e) => setDraft({ ...draft, projectId: e.target.value })} aria-label="Where it works">
            <option value="">In all chats</option>
            {projects.map((p) => <option key={p.id} value={p.id}>Project: {p.name}</option>)}
          </select>
          <input className="input min-w-60 flex-1" placeholder="For example: build via cmake --build build --config Release" value={draft.content} maxLength={4000} onChange={(e) => setDraft({ ...draft, content: e.target.value })} onKeyDown={(e) => e.key === 'Enter' && draft.content.trim() && (e.preventDefault(), (document.getElementById('mem-add') as HTMLButtonElement)?.click())} />
          <button id="mem-add" className="btn btn-primary" disabled={!draft.content.trim()} onClick={async () => {
            try { await api.addMemory({ kind: draft.kind, content: draft.content, projectId: draft.projectId || null }); setDraft({ ...draft, content: '' }); await load(); } catch (e) { toast('error', (e as Error).message); }
          }}><Plus size={14} /> Add</button>
        </div>
      </div>

      <div className="mb-2 flex items-center gap-2">
        <input className="input max-w-xs" placeholder="Filter…" value={q} onChange={(e) => setQ(e.target.value)} />
        <span className="text-xs text-faint">{items.length} records</span>
        <button className="btn btn-ghost ml-auto text-danger" disabled={!items.length} onClick={async () => {
          if (!(await confirmDialog({ title: 'Delete all memory?', body: 'All entries (global and project) will be deleted. This cannot be undone.', danger: true, okLabel: 'Delete everything' }))) return;
          const r = await api.clearMemories(null);
          toast('ok', `Deleted: ${r.deleted}`);
          await load();
        }}><Trash2 size={13} /> Delete everything</button>
      </div>
      <div className="space-y-1.5">
        {items.length === 0 && <div className="card p-6 text-center text-sm text-muted">Empty for now. Add an entry above or save the chat summary using the 🧠 button in the chat header.</div>}
        {items.map((m) => (
          <div key={m.id} className="card flex items-start gap-3 p-3 text-sm">
            <div className="min-w-0 flex-1">
              <div className="mb-1 flex flex-wrap items-center gap-2 text-[11px] text-faint">
                <span className="chip">{kindLabel(m.kind)}</span>
                <span>{pname(m.projectId)}</span>
                <span>· source: {SOURCE[m.source]}</span>
                <span>· used {m.uses} times</span>
                <span>· {new Date(m.updatedAt).toLocaleString()}</span>
              </div>
              {editing?.id === m.id ? (
                <div className="flex gap-2">
                  <select className="input w-36" value={editing.kind} onChange={(e) => setEditing({ ...editing, kind: e.target.value as MemoryKind })}>{KINDS.map((k) => <option key={k.id} value={k.id}>{k.label}</option>)}</select>
                  <textarea className="input min-h-16 flex-1" value={editing.content} maxLength={4000} onChange={(e) => setEditing({ ...editing, content: e.target.value })} />
                  <div className="flex flex-col gap-1">
                    <button className="btn btn-primary" disabled={!editing.content.trim()} onClick={async () => { await api.updateMemory(m.id, { content: editing.content, kind: editing.kind }); setEditing(null); await load(); }}><Save size={13} /></button>
                    <button className="btn" onClick={() => setEditing(null)}><X size={13} /></button>
                  </div>
                </div>
              ) : (
                <div className="cursor-text whitespace-pre-wrap text-text" onDoubleClick={() => setEditing({ id: m.id, content: m.content, kind: m.kind })} title="Double click - change">{m.content}</div>
              )}
            </div>
            <button className={`icon-btn ${m.pinned ? 'text-accent' : ''}`} title={m.pinned ? 'Unpin' : 'Pin: always at the beginning of the context'} onClick={async () => { await api.updateMemory(m.id, { pinned: !m.pinned }); await load(); }}><Pin size={14} /></button>
            <button className="icon-btn" title="Edit" onClick={() => setEditing({ id: m.id, content: m.content, kind: m.kind })}>✎</button>
            <button className="icon-btn hover:text-danger" title="Delete" onClick={async () => { await api.deleteMemory(m.id); await load(); }}><Trash2 size={14} /></button>
          </div>
        ))}
      </div>
    </>
  );
}

function Bookmarks() {
  const openConversation = useApp((s) => s.openConversation);
  const setView = useApp((s) => s.setView);
  const toast = useApp((s) => s.toast);
  const [items, setItems] = useState<BookmarkView[] | null>(null);
  const load = useCallback(() => api.bookmarks().then((r) => setItems(r.bookmarks)).catch((e) => toast('error', e.message)), [toast]);
  useEffect(() => void load(), [load]);
  return (
    <div className="space-y-1.5">
      {items?.length === 0 && <div className="card p-6 text-center text-sm text-muted">There are no bookmarks. Hover over a chat message and press 🔖.</div>}
      {items?.map((b) => (
        <div key={b.messageId} className="card flex items-start gap-3 p-3 text-sm">
          <button className="min-w-0 flex-1 text-left" onClick={async () => { await openConversation(b.conversationId); setView('chat'); }}>
            <div className="text-[11px] text-faint">{b.title} · message #{b.seq} · {b.role === 'user' ? 'you' : 'assistant'} · {new Date(b.at).toLocaleString()}</div>
            <div className="truncate text-text">{b.snippet || '—'}</div>
            {b.note && <div className="text-xs text-accent">{b.note}</div>}
          </button>
          <button className="icon-btn hover:text-danger" title="Delete bookmark" onClick={async () => { await api.removeBookmark(b.messageId); await load(); }}><Trash2 size={14} /></button>
        </div>
      ))}
    </div>
  );
}
