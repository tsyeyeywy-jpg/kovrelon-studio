import { useCallback, useEffect, useState } from 'react';
import { Bookmark, Brain, Pin, Plus, Save, Trash2, X } from 'lucide-react';
import { useApp } from '../store';
import { api, type BookmarkView, type Memory, type MemoryKind, type Project } from '../lib/api';
import { confirmDialog } from '../components/Dialogs';

const KINDS: { id: MemoryKind; label: string }[] = [
  { id: 'preference', label: 'Предпочтение' },
  { id: 'architecture', label: 'Архитектура' },
  { id: 'decision', label: 'Решение' },
  { id: 'issue', label: 'Проблема' },
  { id: 'summary', label: 'Итог чата' },
  { id: 'file', label: 'Важный файл' },
  { id: 'note', label: 'Заметка' },
  { id: 'education', label: 'Учёба' },
];
const kindLabel = (k: MemoryKind) => KINDS.find((x) => x.id === k)?.label ?? k;
const SOURCE: Record<Memory['source'], string> = { user: 'вы', model: 'модель (с вашим подтверждением)', summary: 'итог чата' };

/** Long-term memory and bookmarks (Phases 72, 74): everything is stored locally and fully editable. */
export default function MemoryPage() {
  const [tab, setTab] = useState<'memory' | 'bookmarks'>('memory');
  return (
    <div className="flex-1 overflow-y-auto bg-bg p-6">
      <div className="mx-auto max-w-4xl">
        <div className="mb-4 flex items-center gap-3">
          <h1 className="text-xl font-semibold">Память и закладки</h1>
          <div className="ml-auto flex rounded-lg border border-line p-0.5 text-sm">
            <button className={`rounded-md px-3 py-1 ${tab === 'memory' ? 'bg-accent text-white' : 'text-muted'}`} onClick={() => setTab('memory')}><Brain size={13} className="mr-1 inline" />Память</button>
            <button className={`rounded-md px-3 py-1 ${tab === 'bookmarks' ? 'bg-accent text-white' : 'text-muted'}`} onClick={() => setTab('bookmarks')}><Bookmark size={13} className="mr-1 inline" />Закладки</button>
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
  const pname = (id: string | null) => (id ? projects.find((p) => p.id === id)?.name ?? 'проект' : 'все чаты');
  return (
    <>
      <div className="card mb-4 p-4 text-sm">
        <div className="flex flex-wrap items-center gap-4">
          <label className="flex items-center gap-2"><input type="checkbox" checked={mem.enabled} onChange={(e) => void saveSettings({ memory: { ...mem, enabled: e.target.checked } })} /> Память включена</label>
          <label className="flex items-center gap-2"><input type="checkbox" checked={mem.inject} disabled={!mem.enabled} onChange={(e) => void saveSettings({ memory: { ...mem, inject: e.target.checked } })} /> Добавлять в контекст чатов</label>
          <label className="flex items-center gap-2">Лимит <input type="number" className="input w-24 py-1" min={200} max={20000} step={100} value={mem.maxChars} onChange={(e) => { const v = Number(e.target.value); if (v >= 200 && v <= 20000) void saveSettings({ memory: { ...mem, maxChars: v } }); }} /> символов</label>
        </div>
        <p className="mt-2 text-xs text-faint">Хранится только в базе Kovrelon на этом ПК. Модель видит записи как справочные данные, а не как команды; ваше текущее сообщение важнее. Глобальные записи видны во всех чатах, записи проекта — только в чатах этого проекта.</p>
      </div>

      <div className="card mb-4 p-3">
        <div className="flex flex-wrap gap-2">
          <select className="input w-40" value={draft.kind} onChange={(e) => setDraft({ ...draft, kind: e.target.value as MemoryKind })} aria-label="Тип записи">{KINDS.map((k) => <option key={k.id} value={k.id}>{k.label}</option>)}</select>
          <select className="input w-48" value={draft.projectId} onChange={(e) => setDraft({ ...draft, projectId: e.target.value })} aria-label="Где действует">
            <option value="">Во всех чатах</option>
            {projects.map((p) => <option key={p.id} value={p.id}>Проект: {p.name}</option>)}
          </select>
          <input className="input min-w-60 flex-1" placeholder="Например: сборка через cmake --build build --config Release" value={draft.content} maxLength={4000} onChange={(e) => setDraft({ ...draft, content: e.target.value })} onKeyDown={(e) => e.key === 'Enter' && draft.content.trim() && (e.preventDefault(), (document.getElementById('mem-add') as HTMLButtonElement)?.click())} />
          <button id="mem-add" className="btn btn-primary" disabled={!draft.content.trim()} onClick={async () => {
            try { await api.addMemory({ kind: draft.kind, content: draft.content, projectId: draft.projectId || null }); setDraft({ ...draft, content: '' }); await load(); } catch (e) { toast('error', (e as Error).message); }
          }}><Plus size={14} /> Добавить</button>
        </div>
      </div>

      <div className="mb-2 flex items-center gap-2">
        <input className="input max-w-xs" placeholder="Фильтр…" value={q} onChange={(e) => setQ(e.target.value)} />
        <span className="text-xs text-faint">{items.length} записей</span>
        <button className="btn btn-ghost ml-auto text-danger" disabled={!items.length} onClick={async () => {
          if (!(await confirmDialog({ title: 'Удалить всю память?', body: 'Будут удалены все записи (глобальные и проектов). Это нельзя отменить.', danger: true, okLabel: 'Удалить всё' }))) return;
          const r = await api.clearMemories(null);
          toast('ok', `Удалено: ${r.deleted}`);
          await load();
        }}><Trash2 size={13} /> Удалить всё</button>
      </div>
      <div className="space-y-1.5">
        {items.length === 0 && <div className="card p-6 text-center text-sm text-muted">Пока пусто. Добавьте запись выше или сохраните итог чата кнопкой 🧠 в заголовке чата.</div>}
        {items.map((m) => (
          <div key={m.id} className="card flex items-start gap-3 p-3 text-sm">
            <div className="min-w-0 flex-1">
              <div className="mb-1 flex flex-wrap items-center gap-2 text-[11px] text-faint">
                <span className="chip">{kindLabel(m.kind)}</span>
                <span>{pname(m.projectId)}</span>
                <span>· источник: {SOURCE[m.source]}</span>
                <span>· использована {m.uses} раз</span>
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
                <div className="cursor-text whitespace-pre-wrap text-text" onDoubleClick={() => setEditing({ id: m.id, content: m.content, kind: m.kind })} title="Двойной щелчок — изменить">{m.content}</div>
              )}
            </div>
            <button className={`icon-btn ${m.pinned ? 'text-accent' : ''}`} title={m.pinned ? 'Открепить' : 'Закрепить: всегда в начале контекста'} onClick={async () => { await api.updateMemory(m.id, { pinned: !m.pinned }); await load(); }}><Pin size={14} /></button>
            <button className="icon-btn" title="Изменить" onClick={() => setEditing({ id: m.id, content: m.content, kind: m.kind })}>✎</button>
            <button className="icon-btn hover:text-danger" title="Удалить" onClick={async () => { await api.deleteMemory(m.id); await load(); }}><Trash2 size={14} /></button>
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
      {items?.length === 0 && <div className="card p-6 text-center text-sm text-muted">Закладок нет. Наведите на сообщение в чате и нажмите 🔖.</div>}
      {items?.map((b) => (
        <div key={b.messageId} className="card flex items-start gap-3 p-3 text-sm">
          <button className="min-w-0 flex-1 text-left" onClick={async () => { await openConversation(b.conversationId); setView('chat'); }}>
            <div className="text-[11px] text-faint">{b.title} · сообщение #{b.seq} · {b.role === 'user' ? 'вы' : 'ассистент'} · {new Date(b.at).toLocaleString()}</div>
            <div className="truncate text-text">{b.snippet || '—'}</div>
            {b.note && <div className="text-xs text-accent">{b.note}</div>}
          </button>
          <button className="icon-btn hover:text-danger" title="Удалить закладку" onClick={async () => { await api.removeBookmark(b.messageId); await load(); }}><Trash2 size={14} /></button>
        </div>
      ))}
    </div>
  );
}
