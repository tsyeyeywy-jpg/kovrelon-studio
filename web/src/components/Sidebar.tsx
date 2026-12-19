import { useEffect, useMemo, useState } from 'react';
import { Cable, Blocks, History, Puzzle, MessageSquare, FolderGit2, Boxes, Image, Gauge, Settings, Stethoscope, Plus, Search, Archive, MoreHorizontal, Pin, Folder, Trash2, Pencil, Download, ArchiveRestore, Brain, BookOpen, Swords, Library, MousePointerClick, ChevronDown, ChevronRight, PanelLeftClose, PanelLeftOpen, GitBranch, CheckCircle2, RefreshCw, ExternalLink, FileCode2, FolderOpen, FileText, Clapperboard, MoreVertical, GraduationCap } from 'lucide-react';
import { useApp, type View } from '../store';
import { useT, type TKey } from '../lib/i18n';
import { relTime } from '../lib/format';
import { api, wsOfConversation, type Conversation, type TreeEntry } from '../lib/api';
import { Logo } from './Logo';
import { GhIcon } from './icons';
import { confirmDialog, promptDialog } from './Dialogs';

type Icon = typeof MessageSquare;
/** Phase 127: main sections in a logical order; less frequent tools are under «Ещё». */
const MAIN: { view: View; icon: Icon; key?: TKey; label?: string }[] = [
  { view:'computer',icon:MousePointerClick,label:'Computer User' },
  { view: 'chat', icon: MessageSquare, key: 'nav.chats' },
  { view: 'projects', icon: FolderGit2, key: 'nav.projects' },
  { view: 'models', icon: Boxes, key: 'nav.models' },
  { view:'mcp',icon:Cable,label:'MCP-серверы' },
  { view:'plugins',icon:Blocks,label:'Плагины' },
  { view:'cu-history',icon:History,label:'История действий' },
  { view: 'education', icon: GraduationCap, label: 'Учёба и тесты' },
  { view: 'skills', icon: Puzzle, key: 'nav.skills' },
  { view:'settings',icon:Settings,key:'nav.settings' },
];
const MORE: { view: View; icon: Icon; key?: TKey; label?: string }[] = [
  { view: 'github', icon: GitBranch, key: 'nav.github' },
  { view: 'perf', icon: Gauge, key: 'nav.perf' },
  { view: 'memory', icon: Brain, key: 'nav.memory' },
  { view: 'knowledge', icon: BookOpen, key: 'nav.knowledge' },
  { view: 'arena', icon: Swords, key: 'nav.arena' },
  { view: 'prompts', icon: Library, key: 'nav.prompts' },
  { view: 'diagnostics', icon: Stethoscope, key: 'nav.diagnostics' },
  { view: 'images', icon: Image, label: 'Изображения' },
  { view: 'media', icon: Clapperboard, key: 'nav.media' },
];

/**
 * 0.9 sidebar (concept: logo, navigation, recent chats, current workspace with its file tree,
 * git status at the bottom). Collapses to an icon rail (Ctrl+[).
 */
export function Sidebar() {
  const t = useT();
  const view = useApp((s) => s.view);
  const setView = useApp((s) => s.setView);
  const expanded = useApp((s) => s.panels.left);
  const togglePanel = useApp((s) => s.togglePanel);
  const [more, setMore] = useState(() => MORE.some((m) => m.view === view));
  const label = (n: { key?: TKey; label?: string }) => n.label ?? t(n.key!);

  if (!expanded)
    return (
      <nav className="flex w-[64px] shrink-0 flex-col items-center gap-1 border-r border-line-soft bg-panel/60 py-3" aria-label="Main">
        <button className="mb-2" onClick={() => togglePanel('left')} title="Развернуть панель (Ctrl+[)"><Logo size={30} /></button>
        <div className="side-scroll flex min-h-0 w-full flex-1 flex-col items-center gap-1 overflow-y-auto px-2">
          {[...MAIN.filter(n=>n.view!=='settings'),...MORE].map((n) => (
            <button key={n.view} className="top-icon h-10 w-10" aria-current={view === n.view ? 'page' : undefined} aria-pressed={view === n.view} title={label(n)} onClick={() => setView(n.view)}>
              <n.icon size={19} strokeWidth={1.75} />
            </button>
          ))}
        </div>
        <button className="top-icon h-10 w-10" aria-pressed={view === 'settings'} title={t('nav.settings')} onClick={() => setView('settings')}><Settings size={19} strokeWidth={1.75} /></button>
        <button className="top-icon h-10 w-10" title="Развернуть панель (Ctrl+[)" onClick={() => togglePanel('left')}><PanelLeftOpen size={18} /></button>
      </nav>
    );

  return (
    <aside className="studio-sidebar flex w-[258px] shrink-0 flex-col border-r border-line-soft bg-panel/55 backdrop-blur-sm" aria-label="Main">
      <div className="flex h-[60px] shrink-0 items-center gap-2.5 px-4">
        <Logo size={30} />
        <div className="min-w-0 flex-1 truncate text-[17px] font-semibold tracking-tight">Kovrelon Studio</div>
        <button className="icon-btn" title="Свернуть в иконки (Ctrl+[)" onClick={() => togglePanel('left')}><PanelLeftClose size={16} /></button>
      </div>
      <div className="side-scroll flex min-h-0 flex-1 flex-col overflow-y-auto px-3 pb-2">
        <div className="studio-side-tools">
          <button className="studio-new" onClick={()=>void useApp.getState().newConversation()}><Plus size={17}/>{t('chat.new')}</button>
          <button aria-label="Команды и поиск" title="Команды и поиск · Ctrl K" onClick={()=>useApp.getState().setPalette(true)}><Search size={16}/></button>
        </div>
        <nav className="flex flex-col gap-0.5" aria-label="Разделы">
          {MAIN.map((n) => (
            <button key={n.view} className="nav-item" aria-current={view === n.view ? 'page' : undefined} onClick={() => setView(n.view)}>
              <n.icon size={18} strokeWidth={1.75} /> {label(n)}
            </button>
          ))}
          <button className="nav-item text-[13px]" onClick={() => setMore(!more)} aria-expanded={more}>
            <MoreVertical size={16} strokeWidth={1.75} /> Ещё инструменты {more ? <ChevronDown size={14} className="ml-auto" /> : <ChevronRight size={14} className="ml-auto" />}
          </button>
          {more && MORE.map((n) => (
            <button key={n.view} className="nav-item h-9 pl-6 text-[13px]" aria-current={view === n.view ? 'page' : undefined} onClick={() => setView(n.view)}>
              <n.icon size={16} strokeWidth={1.75} /> {label(n)}
            </button>
          ))}
        </nav>
        <div className="my-3 border-t border-line-soft" />
        <RecentChats />
        <WorkspaceCard />
      </div>
      <GitFooter />
    </aside>
  );
}

function RecentChats() {
  const t = useT();
  const { conversations, currentId, search, showArchived, setSearch, setShowArchived, openConversation, newConversation, settings, current } = useApp();
  const [q, setQ] = useState(search);
  const [all, setAll] = useState(false);
  useEffect(() => {
    const h = setTimeout(() => q !== search && setSearch(q), 250);
    return () => clearTimeout(h);
  }, [q, search, setSearch]);
  const groups = useMemo(() => {
    const m = new Map<string, Conversation[]>();
    for (const c of all || q ? conversations : conversations.slice(0, current?.projectId ? 4 : 8)) {
      const k = c.pinned ? '📌' : c.folder ?? '';
      m.set(k, [...(m.get(k) ?? []), c]);
    }
    return [...m.entries()].sort(([a], [b]) => (a === '📌' ? -1 : b === '📌' ? 1 : a === '' ? 1 : b === '' ? -1 : a.localeCompare(b)));
  }, [conversations, all, q]);
  return (
    <section aria-label={t('nav.chats')} className="mb-3">
      <div className="mb-1.5 flex items-center gap-1 pr-1">
        <span className="side-label flex-1">{showArchived ? t('chat.archived') : 'Недавние чаты'}</span>
        <button className="icon-btn h-6 w-6" title={showArchived ? 'Показать текущие' : t('chat.archived')} onClick={() => setShowArchived(!showArchived)} aria-pressed={showArchived}><Archive size={13} /></button>
        <button className="icon-btn h-6 w-6" title={`${t('chat.new')} (Ctrl+Shift+O)`} onClick={() => newConversation()} aria-label={t('chat.new')}><Plus size={14} /></button>
      </div>
      <div className="relative mb-1 px-0.5">
        <Search size={13} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-faint" />
        <input className="input h-8 border-line-soft bg-transparent pl-8 text-[12.5px]" placeholder={t('chat.search')} value={q} onChange={(e) => setQ(e.target.value)} aria-label={t('chat.search')} />
      </div>
      {conversations.length === 0 && <div className="px-3 py-3 text-[12.5px] text-faint">{t('chat.empty')}</div>}
      {groups.map(([folder, list]) => (
        <div key={folder}>
          {folder && <div className="side-label flex items-center gap-1 pb-0.5 pt-1.5">{folder === '📌' ? <Pin size={10} /> : <Folder size={10} />}{folder === '📌' ? t('chat.pin') : folder}</div>}
          {list.map((c) => <ConvRow key={c.id} c={c} active={c.id === currentId} onOpen={() => openConversation(c.id)} lang={settings?.language ?? 'ru'} />)}
        </div>
      ))}
      {!q && conversations.length > (current?.projectId ? 4 : 8) && (
        <button className="w-full px-3 py-1 text-left text-[12px] text-faint hover:text-text" onClick={() => setAll(!all)}>{all ? 'Свернуть' : `Все чаты (${conversations.length})`}</button>
      )}
    </section>
  );
}

const FILE_ICON = (p: string) => (/\.(py|ts|tsx|js|jsx|cpp|c|h|hpp|cs|rs|go|java|lua|hlsl|glsl)$/i.test(p) ? FileCode2 : FileText);

/** Current workspace of the chat (its own folder or a project) with a small live file tree. */
function WorkspaceCard() {
  const current = useApp((s) => s.current);
  const view = useApp((s) => s.view);
  const openInProject = useApp((s) => s.openInProject);
  const openPreview = useApp((s) => s.openPreview);
  const [entries, setEntries] = useState<TreeEntry[] | null>(null);
  const [name, setName] = useState<string>('');
  const [open, setOpen] = useState<Set<string>>(new Set());
  const ws = current ? wsOfConversation(current) : null;
  const key = ws ? `${ws.kind}:${ws.id}` : '';
  useEffect(() => {
    if (!ws || view !== 'chat') return setEntries(null);
    let alive = true;
    api.wsInfo(ws).then((i) => alive && setName(i.name)).catch(() => alive && setName(''));
    api.wsTree(ws, '.', 3).then((r) => alive && setEntries(r.entries)).catch(() => alive && setEntries([]));
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, view, current?.updatedAt]);
  if (!ws || entries === null) return null;
  const rows = entries.filter((e) => {
    const parts = e.path.split('/');
    if (parts.length === 1) return true;
    for (let i = 1; i < parts.length; i++) if (!open.has(parts.slice(0, i).join('/'))) return false;
    return true;
  });
  return (
    <section aria-label="Текущая рабочая область">
      <div className="side-label mb-1.5">Текущая рабочая область</div>
      <div className="surface-flat mb-2 flex items-center gap-2.5 px-3 py-2.5">
        <FolderOpen size={20} className="text-accent-soft" style={{ color: 'var(--accent-soft)' }} />
        <div className="min-w-0 flex-1">
          <div className="truncate text-[13px] font-medium">{ws.kind === 'project' ? name || 'Проект' : 'Папка чата'}</div>
          <div className="text-[11px] text-faint">{ws.kind === 'project' ? 'проект' : 'файлы этого чата'}</div>
        </div>
        {ws.kind === 'project' && <button className="icon-btn h-7 w-7" title="Открыть в проектах" onClick={() => openInProject({ projectId: ws.id })}><ExternalLink size={13} /></button>}
      </div>
      {rows.length === 0 ? (
        <div className="px-3 pb-2 text-[12px] text-faint">Файлов пока нет — ИИ создаст их здесь.</div>
      ) : (
        <div className="pb-2">
          {rows.slice(0, 120).map((e) => {
            const depth = e.path.split('/').length - 1;
            const base = (e.relativePath ?? e.path).split('/').pop()!;
            const isOpen = open.has(e.path);
            const I = e.type === 'dir' ? (isOpen ? ChevronDown : ChevronRight) : FILE_ICON(e.path);
            return (
              <button
                key={e.path}
                className="flex h-7 w-full items-center gap-1.5 rounded-md pr-2 text-left text-[12.5px] text-muted hover:bg-hover hover:text-text"
                style={{ paddingLeft: 10 + depth * 14 }}
                title={e.rootName ? `[${e.rootName}] ${e.relativePath}` : e.path}
                onClick={() => (e.type === 'dir' ? setOpen((o) => (o.has(e.path) ? (o.delete(e.path), new Set(o)) : new Set(o.add(e.path)))) : openPreview({ ws, path: e.path }))}
              >
                <I size={13} className="shrink-0 opacity-80" />
                {e.type === 'dir' && <Folder size={13} className="shrink-0 opacity-70" />}
                <span className="truncate">{!depth && e.rootName && `[${e.rootName}] `}{base}</span>
              </button>
            );
          })}
        </div>
      )}
    </section>
  );
}

type GitSt = Awaited<ReturnType<typeof api.gitStatus>>;
/** Git of the current project: branch, ahead/behind, changes (real `git status`). */
function GitFooter() {
  const current = useApp((s) => s.current);
  const setView = useApp((s) => s.setView);
  const [g, setG] = useState<GitSt | null>(null);
  const pid = current?.projectId ?? null;
  const load = () => (pid ? api.gitStatus(pid).then(setG).catch(() => setG(null)) : setG(null));
  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pid, current?.updatedAt]);
  if (!pid || !g?.repo) return null;
  const changes = g.files.length;
  return (
    <div className="mx-3 mb-3 border-t border-line-soft pt-2.5">
      <div className="mb-1.5 flex items-center gap-2 px-1 text-[12.5px] text-muted"><GitBranch size={14} /> Git</div>
      <button className="input mb-2 flex h-8 items-center gap-2 text-left text-[12.5px]" onClick={() => setView('github')} title="Ветки и коммиты">
        <GitBranch size={13} className="text-faint" /> <span className="flex-1 truncate">{g.branch ?? (g.detached ? 'detached HEAD' : '—')}</span> <ChevronDown size={13} className="text-faint" />
      </button>
      <div className="flex items-center gap-2 px-1 text-[12px]">
        {changes ? <span className="text-warn">● {changes} изм.</span> : <><CheckCircle2 size={13} className="text-ok" /><span className="text-muted">{g.upstream ? 'Актуально' : 'Нет upstream'}</span></>}
        <span className="text-faint">↑{g.ahead} ↓{g.behind}</span>
        <div className="flex-1" />
        <button className="icon-btn h-6 w-6" title="Обновить" onClick={() => void load()}><RefreshCw size={12} /></button>
        <button className="icon-btn h-6 w-6" title="Открыть Git" onClick={() => setView('github')}><GhIcon size={12} /></button>
      </div>
    </div>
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
