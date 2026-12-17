import { useEffect, useMemo, useState } from 'react';
import { Puzzle, MessageSquare, FolderGit2, Boxes, Image, Clapperboard, Gauge, Settings, Stethoscope, GitBranch, Plus, Search, Archive, MoreHorizontal, Pin, Folder, Trash2, Pencil, Download, ArchiveRestore, Brain, BookOpen, Swords, Library } from 'lucide-react';
import { useApp, type View } from '../store';
import { useT, type TKey } from '../lib/i18n';
import { relTime } from '../lib/format';
import type { Conversation } from '../lib/api';
import { Logo } from './Logo';
import { confirmDialog, promptDialog } from './Dialogs';

const NAV: { view: View; icon: typeof MessageSquare; key: TKey; soon?: string }[] = [
  { view: 'chat', icon: MessageSquare, key: 'nav.chats' },
  { view: 'projects', icon: FolderGit2, key: 'nav.projects' },
  { view: 'models', icon: Boxes, key: 'nav.models' },
  { view: 'images', icon: Image, key: 'nav.images' },
  { view: 'media', icon: Clapperboard, key: 'nav.media' },
  { view: 'github', icon: GitBranch, key: 'nav.github' },
  { view: 'perf', icon: Gauge, key: 'nav.perf' },
  { view: 'memory', icon: Brain, key: 'nav.memory' },
  { view: 'knowledge', icon: BookOpen, key: 'nav.knowledge' },
  { view: 'arena', icon: Swords, key: 'nav.arena' },
  { view: 'prompts', icon: Library, key: 'nav.prompts' },
  { view: 'skills', icon: Puzzle, key: 'nav.skills' },
];

export function NavRail() {
  const t = useT();
  const view = useApp((s) => s.view);
  const setView = useApp((s) => s.setView);
  const Item = ({ v, icon: Icon, label, soon }: { v: View; icon: typeof MessageSquare; label: string; soon?: string }) => (
    <button
      onClick={() => setView(v)}
      className={`group relative flex w-full shrink-0 flex-col items-center gap-1 rounded-lg py-1.5 text-[10.5px] ${view === v ? 'bg-hover text-text' : 'text-faint hover:text-text'}`}
      title={soon ? `${label} — ${soon}` : label}
      aria-current={view === v ? 'page' : undefined}
    >
      {view === v && <span className="absolute left-0 top-2 bottom-2 w-0.5 rounded bg-accent" />}
      <Icon size={18} strokeWidth={1.75} />
      <span className="leading-none">{label}</span>
      {soon && <span className="absolute right-1.5 top-1.5 h-1.5 w-1.5 rounded-full bg-line" />}
    </button>
  );
  return (
    <nav className="flex min-h-0 w-[72px] shrink-0 flex-col items-center border-r border-line bg-panel px-1.5 py-3" aria-label="Main">
      <div className="mb-3 shrink-0"><Logo size={28} /></div>
      {/* 0.8: 14 sections — the main list scrolls on short windows, Diagnostics/Settings stay pinned. */}
      <div className="nav-scroll flex min-h-0 w-full flex-1 flex-col items-center gap-1 overflow-y-auto">
        {NAV.map((n) => <Item key={n.view} v={n.view} icon={n.icon} label={t(n.key)} soon={n.soon} />)}
      </div>
      <div className="mt-1 flex w-full shrink-0 flex-col gap-1 border-t border-line-soft pt-1">
        <Item v="diagnostics" icon={Stethoscope} label={t('nav.diagnostics')} />
        <Item v="settings" icon={Settings} label={t('nav.settings')} />
      </div>
    </nav>
  );
}

export function ConversationList({ width }: { width: number }) {
  const t = useT();
  const { conversations, currentId, search, showArchived, setSearch, setShowArchived, openConversation, newConversation, settings } = useApp();
  const [q, setQ] = useState(search);
  useEffect(() => {
    const h = setTimeout(() => q !== search && setSearch(q), 250);
    return () => clearTimeout(h);
  }, [q, search, setSearch]);

  const groups = useMemo(() => {
    const m = new Map<string, Conversation[]>();
    for (const c of conversations) {
      const k = c.pinned ? '📌' : c.folder ?? '';
      m.set(k, [...(m.get(k) ?? []), c]);
    }
    return [...m.entries()].sort(([a], [b]) => (a === '📌' ? -1 : b === '📌' ? 1 : a === '' ? 1 : b === '' ? -1 : a.localeCompare(b)));
  }, [conversations]);

  return (
    <aside style={{ width }} className="flex shrink-0 flex-col border-r border-line bg-panel" aria-label={t('nav.chats')}>
      <div className="flex items-center gap-2 px-3 pt-3">
        <div className="flex-1 font-semibold tracking-tight">
          Nexus <span className="grad-text">AI Studio</span>
        </div>
        <button className="icon-btn" title={`${t('chat.new')} (Ctrl+Shift+O)`} onClick={() => newConversation()} aria-label={t('chat.new')}><Plus size={16} /></button>
      </div>
      <div className="px-3 py-2">
        <div className="relative">
          <Search size={14} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-faint" />
          <input className="input pl-8" placeholder={t('chat.search')} value={q} onChange={(e) => setQ(e.target.value)} aria-label={t('chat.search')} />
        </div>
      </div>
      <div className="flex-1 overflow-y-auto px-2 pb-2">
        {conversations.length === 0 && <div className="px-2 py-6 text-center text-sm text-faint">{t('chat.empty')}</div>}
        {groups.map(([folder, list]) => (
          <div key={folder} className="mb-1">
            {folder && <div className="label flex items-center gap-1 px-2 pb-1 pt-2">{folder === '📌' ? <Pin size={11} /> : <Folder size={11} />}{folder === '📌' ? t('chat.pin') : folder}</div>}
            {list.map((c) => <ConvRow key={c.id} c={c} active={c.id === currentId} onOpen={() => openConversation(c.id)} lang={settings?.language ?? 'ru'} />)}
          </div>
        ))}
      </div>
      <button className={`flex items-center gap-2 border-t border-line px-4 py-2.5 text-sm ${showArchived ? 'text-accent' : 'text-muted hover:text-text'}`} onClick={() => setShowArchived(!showArchived)}>
        <Archive size={14} /> {t('chat.archived')}
      </button>
    </aside>
  );
}

function ConvRow({ c, active, onOpen, lang }: { c: Conversation; active: boolean; onOpen(): void; lang: string }) {
  const t = useT();
  const { updateConversation, deleteConversation, folders } = useApp();
  const [menu, setMenu] = useState(false);
  const [editing, setEditing] = useState(false);
  const [title, setTitle] = useState(c.title);
  return (
    <div className={`group relative flex items-center rounded-md ${active ? 'bg-hover' : 'hover:bg-hover/60'}`}>
      {editing ? (
        <input
          autoFocus
          className="input m-1"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          onBlur={() => (setEditing(false), title.trim() && title !== c.title && updateConversation(c.id, { title: title.trim() }))}
          onKeyDown={(e) => {
            if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
            if (e.key === 'Escape') (setTitle(c.title), setEditing(false));
          }}
        />
      ) : (
        <button className="min-w-0 flex-1 px-2.5 py-2 text-left" onClick={onOpen} onDoubleClick={() => setEditing(true)}>
          <div className={`truncate text-[13px] ${active ? 'text-text' : 'text-muted'}`}>{c.title}</div>
          {c.parentId && <span className="mr-1 text-[10px] text-cyan" title="Ветка другого диалога">⑂</span>}{c.snippet ? <div className="truncate text-[11px] text-faint">…{c.snippet}…</div> : <div className="truncate text-[11px] text-faint">{c.model ?? '—'} · {relTime(c.updatedAt, lang)}</div>}
        </button>
      )}
      <button className="icon-btn mr-1 opacity-0 group-hover:opacity-100 focus:opacity-100" onClick={() => setMenu(!menu)} aria-label="menu"><MoreHorizontal size={14} /></button>
      {menu && (
        <div className="absolute right-1 top-9 z-20 w-48 rounded-lg border border-line bg-panel py-1 shadow-xl" onMouseLeave={() => setMenu(false)}>
          <MenuItem icon={Pencil} label={t('chat.rename')} onClick={() => (setMenu(false), setEditing(true))} />
          <MenuItem icon={Pin} label={c.pinned ? t('chat.unpin') : t('chat.pin')} onClick={() => (setMenu(false), updateConversation(c.id, { pinned: !c.pinned }))} />
          <MenuItem
            icon={Folder}
            label={t('chat.folder')}
            onClick={async () => {
              setMenu(false);
              const f = await promptDialog({ title: t('chat.folder'), body: `Существующие папки: ${folders.join(', ') || '—'}. Оставьте пустым, чтобы убрать из папки.`, defaultValue: c.folder ?? '', okLabel: t('settings.save') });
              if (f !== null) updateConversation(c.id, { folder: f.trim() || null });
            }}
          />
          <MenuItem icon={Download} label={`${t('chat.export')} .md`} onClick={() => (setMenu(false), window.open(`/api/conversations/${c.id}/export?format=md`))} />
          <MenuItem icon={Download} label={`${t('chat.export')} .json`} onClick={() => (setMenu(false), window.open(`/api/conversations/${c.id}/export?format=json`))} />
          <MenuItem icon={c.archived ? ArchiveRestore : Archive} label={c.archived ? t('chat.unarchive') : t('chat.archive')} onClick={() => (setMenu(false), updateConversation(c.id, { archived: !c.archived }))} />
          <MenuItem icon={Trash2} label={t('chat.delete')} danger onClick={async () => { setMenu(false); if (await confirmDialog({ title: `${t('chat.delete')}: «${c.title}»?`, body: 'Чат, его сообщения и вложения будут удалены без возможности восстановления.', danger: true, okLabel: t('chat.delete') })) deleteConversation(c.id); }} />
        </div>
      )}
    </div>
  );
}

function MenuItem({ icon: Icon, label, onClick, danger }: { icon: typeof Pin; label: string; onClick(): void; danger?: boolean }) {
  return (
    <button className={`flex w-full items-center gap-2 px-3 py-1.5 text-left text-[13px] hover:bg-hover ${danger ? 'text-danger' : ''}`} onClick={onClick}>
      <Icon size={13} /> {label}
    </button>
  );
}
