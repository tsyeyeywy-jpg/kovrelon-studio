import { lazy, Suspense, useEffect, useMemo, useState } from 'react';
import { X, Search } from 'lucide-react';
import { useApp, type View } from './store';
import { useT } from './lib/i18n';
import { Sidebar } from './components/Sidebar';
import { TopBar } from './components/shell/TopBar';
import { Inspector } from './components/shell/Inspector';
import { ChatView } from './components/ChatView';
import { bytes } from './lib/format';
import { api, type SearchResult } from './lib/api';
import { DialogHost } from './components/Dialogs';
import { PreviewPane } from './components/PreviewPane';

const ModelsPage = lazy(() => import('./pages/ModelsPage'));
const SettingsPage = lazy(() => import('./pages/SettingsPage'));
const DiagnosticsPage = lazy(() => import('./pages/DiagnosticsPage'));
const ImagesPage = lazy(() => import('./pages/ImagesPage'));
const MediaPage = lazy(() => import('./pages/MediaPage'));
const ProjectsPage = lazy(() => import('./pages/ProjectsPage'));
const GitPage = lazy(() => import('./pages/GitPage'));
const PerfPage = lazy(() => import('./pages/PerfPage'));
const SkillsPage = lazy(() => import('./pages/SkillsPage'));
const MemoryPage = lazy(() => import('./pages/MemoryPage'));
const KnowledgePage = lazy(() => import('./pages/KnowledgePage'));
const ArenaPage = lazy(() => import('./pages/ArenaPage'));
const PromptsPage = lazy(() => import('./pages/PromptsPage'));
const ExtensionsPage=lazy(()=>import('./pages/ExtensionsPage'));
const ComputerHistory=lazy(()=>import('./pages/ComputerHistory'));
const ComputerPage = lazy(() => import('./pages/ComputerPage'));
const EducationPage = lazy(() => import('./pages/EducationPage'));

export function App() {
  const { init, view, panels, togglePanel, newConversation, stop, stream, refreshStatus, settings, paletteOpen, setPalette } = useApp();
  useEffect(() => void init(), [init]);

  // Status polling (disabled in low-resource mode or when interval is 0).
  useEffect(() => {
    const sec = settings?.lowResourceMode ? 0 : settings?.statusPollSeconds ?? 10;
    if (!sec) return;
    const h = setInterval(() => document.visibilityState === 'visible' && refreshStatus(), sec * 1000);
    return () => clearInterval(h);
  }, [settings?.lowResourceMode, settings?.statusPollSeconds, refreshStatus]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const mod = e.ctrlKey || e.metaKey;
      if (mod && e.key.toLowerCase() === 'k') (e.preventDefault(), setPalette(true));
      else if (mod && e.shiftKey && e.key.toLowerCase() === 'o') (e.preventDefault(), newConversation());
      else if (mod && e.key === '[') (e.preventDefault(), togglePanel('left'));
      else if (mod && e.key === ']') (e.preventDefault(), togglePanel('right'));
      else if (e.key === 'Escape' && stream && !document.querySelector('[role=dialog]')) stop();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [newConversation, togglePanel, stop, stream, setPalette]);

  // Responsive: collapse the sidebar to the icon rail on narrow windows (once, on first render).
  useEffect(() => {
    if (window.innerWidth < 1100 && useApp.getState().panels.left) togglePanel('left');
    if (window.innerWidth < 1280 && useApp.getState().panels.right) togglePanel('right');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (
    <div className="app-bg flex h-full">
      <Sidebar />
      <div className="flex min-w-0 flex-1 flex-col">
        <TopBar />
        <div className="flex min-h-0 flex-1">
          <Suspense fallback={<div className="flex-1" />}>
            {view === 'chat' && (
              <>
                <ChatView />
                {panels.right && <Inspector onClose={() => togglePanel('right')} />}
              </>
            )}
            {view === 'models' && <ModelsPage />}
            {view === 'settings' && <SettingsPage />}
            {view === 'diagnostics' && <DiagnosticsPage />}
            {view === 'images' && <ImagesPage />}
            {view === 'media' && <MediaPage />}
            {view === 'projects' && <ProjectsPage />}
            {view === 'github' && <GitPage />}
            {view === 'perf' && <PerfPage />}
            {view === 'skills' && <SkillsPage />}
            {view === 'memory' && <MemoryPage />}
            {view === 'knowledge' && <KnowledgePage />}
            {view === 'arena' && <ArenaPage />}
            {view === 'prompts' && <PromptsPage />}
            {(view==='mcp'||view==='plugins')&&<ExtensionsPage key={view} kind={view}/>}
            {view==='cu-history'&&<ComputerHistory/>}
            {view === 'computer' && <ComputerPage />}
            {view === 'education' && <EducationPage />}
          </Suspense>
        </div>
        <StatusBar />
      </div>
      <Toasts />
      <DialogHost />
      {paletteOpen && <CommandPalette onClose={() => setPalette(false)} />}
      <PreviewHost />
    </div>
  );
}

function PreviewHost() {
  const preview = useApp((s) => s.preview);
  const close = useApp((s) => s.closePreview);
  return preview ? <PreviewPane key={`${preview.ws.id}:${preview.path}`} target={preview} onClose={close} /> : null;
}

function StatusBar() {
  const t = useT();
  const { status, current, stream, setView, messages } = useApp();
  const loaded = status?.loaded ?? [];
  const lm = loaded.find((l) => l.name === current?.model) ?? loaded[0];
  const lastCtx = [...messages].reverse().find((m) => m.metrics?.num_ctx)?.metrics?.num_ctx;
  return (
    <footer className="flex h-8 shrink-0 items-center gap-5 border-t border-line-soft px-4 text-[12px] text-muted">
      <button className="flex items-center gap-1.5 hover:text-text" onClick={() => setView('diagnostics')} title={status?.error?.hint ?? status?.url}>
        <span className={`h-2 w-2 rounded-full ${status?.connected ? 'bg-ok' : 'bg-danger'}`} />
        {status?.connected ? `Ollama: ${status.mock ? 'MOCK' : 'готова'} ${status.version ?? ''}` : t('conn.bad')}
      </button>
      {current?.model && <span>Модель: {current.model}</span>}
      {lastCtx ? <span>Контекст: {Number(lastCtx).toLocaleString('ru-RU')}</span> : null}
      {lm && <span title={`${lm.name}: ${bytes(lm.size)}`}>VRAM: {bytes(lm.size_vram ?? 0)} · GPU {lm.size ? Math.round(((lm.size_vram ?? 0) / lm.size) * 100) : 0}%</span>}
      {stream && <span className="text-accent-soft" style={{ color: 'var(--accent-soft)' }}>● генерация…</span>}
      <span className="ml-auto text-faint">Ctrl+K — команды · данные локально</span>
    </footer>
  );
}

function Toasts() {
  const { toasts, dismissToast } = useApp();
  return (
    <div className="pointer-events-none fixed right-4 top-28 z-50 flex w-[min(24rem,calc(100vw-2rem))] flex-col gap-2" aria-live="polite">
      {toasts.map((t) => (
        <div key={t.id} className={`pointer-events-auto card flex gap-2 p-3 text-sm shadow-xl ${t.kind === 'error' ? 'border-danger/50' : t.kind === 'ok' ? 'border-ok/40' : ''}`}>
          <div className="min-w-0 flex-1">
            <div className={t.kind === 'error' ? 'text-danger' : ''}>{t.text}</div>
            {t.hint && <div className="mt-1 text-xs text-muted">{t.hint}</div>}
          </div>
          <button className="icon-btn" onClick={() => dismissToast(t.id)} aria-label="close"><X size={14} /></button>
        </div>
      ))}
    </div>
  );
}

function CommandPalette({ onClose }: { onClose(): void }) {
  const t = useT();
  const { conversations, openConversation, newConversation, setView, saveSettings, settings, stop, togglePanel, openInProject } = useApp();
  const [q, setQ] = useState('');
  const [i, setI] = useState(0);
  /** Phase 74: global search across chats, projects, indexed symbols and memory (local SQLite). */
  const [found, setFound] = useState<SearchResult | null>(null);
  useEffect(() => {
    const term = q.trim();
    if (term.length < 2) return setFound(null);
    const controller = new AbortController();
    const h = setTimeout(() => api.search(term, controller.signal).then(setFound).catch(() => {
      if (!controller.signal.aborted) setFound(null);
    }), 220);
    return () => { controller.abort(); clearTimeout(h); };
  }, [q]);
  const cmds = useMemo(() => {
    const base = [
      { label: t('chat.new'), hint: 'Ctrl+Shift+O', run: () => newConversation() },
      { label: t('nav.models'), run: () => setView('models') },
      { label: t('nav.images'), run: () => setView('images') },
      { label: t('nav.settings'), run: () => setView('settings') },
      { label: t('nav.diagnostics'), run: () => setView('diagnostics') },
      { label: 'Переключить тему', run: () => saveSettings({ theme: settings?.theme === 'dark' ? 'light' : 'dark' }) },
      { label: 'Режим низкого потребления', run: () => saveSettings({ lowResourceMode: !settings?.lowResourceMode }) },
      { label: 'Остановить генерацию', hint: 'Esc', run: () => stop() },
      { label: 'Скрыть/показать список чатов', hint: 'Ctrl+[', run: () => togglePanel('left') },
      { label: 'Инспектор (модель, параметры, оборудование)', hint: 'Ctrl+]', run: () => togglePanel('right') },
      { label: 'Computer Use', run: () => setView('computer') },
      { label: 'Учёба', run: () => setView('education') },
      ...conversations.slice(0, 50).map((c) => ({ label: `💬 ${c.title}`, hint: c.model ?? '', run: () => openConversation(c.id) })),
    ];
    const local = base.filter((c) => c.label.toLowerCase().includes(q.toLowerCase()));
    if (!found) return local;
    const seen = new Set(local.map((c) => c.label));
    const extra = [
      ...found.messages.map((m) => ({ label: `🔎 ${m.snippet}`, hint: m.title, run: () => openConversation(m.conversationId) })),
      ...found.projects.map((p) => ({ label: `📁 ${p.name}`, hint: p.root, run: () => openInProject({ projectId: p.id }) })),
      ...found.files.map((f) => ({ label: `[${f.rootName}] ${f.relativePath}${f.line ? ':' + f.line : ''}`, hint: `${f.project} · ${f.text}`, run: () => openInProject({ projectId: f.projectId, path: `${f.rootId}:${f.relativePath}`, line: f.line }) })),
      ...found.symbols.map((s) => ({ label: `ƒ ${s.name}`, hint: `${s.project ?? ''} [${s.rootName}] ${s.relativePath}:${s.line}`, run: () => s.projectId && openInProject({ projectId: s.projectId, path: s.path, line: s.line }) })),
      ...found.memories.map((m) => ({ label: `🧠 ${m.content}`, hint: 'память', run: () => setView('memory') })),
      ...found.conversations.map((c) => ({ label: `💬 ${c.title}`, hint: c.model ?? '', run: () => openConversation(c.id) })),
    ].filter((c) => !seen.has(c.label));
    return [...local, ...extra];
  }, [q, found, conversations, t, newConversation, setView, saveSettings, settings, stop, togglePanel, openConversation, openInProject]);
  const exec = (k: number) => {
    cmds[k]?.run();
    onClose();
  };
  return (
    <div className="fixed inset-0 z-50 bg-black/50 pt-[15vh]" onClick={onClose}>
      <div className="card mx-auto w-full max-w-xl overflow-hidden shadow-2xl" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="command palette">
        <div className="flex items-center gap-2 border-b border-line px-3">
          <Search size={15} className="text-faint" />
          <input
            autoFocus
            className="w-full bg-transparent py-3 text-sm outline-none"
            placeholder={t('palette.ph')}
            value={q}
            onChange={(e) => (setQ(e.target.value), setI(0))}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown') (e.preventDefault(), setI((x) => Math.min(cmds.length - 1, x + 1)));
              if (e.key === 'ArrowUp') (e.preventDefault(), setI((x) => Math.max(0, x - 1)));
              if (e.key === 'Enter') exec(i);
              if (e.key === 'Escape') onClose();
            }}
          />
        </div>
        <div className="max-h-80 overflow-y-auto py-1">
          {cmds.map((c, k) => (
            <button key={k} onMouseEnter={() => setI(k)} onClick={() => exec(k)} className={`flex w-full items-center px-4 py-2 text-left text-sm ${k === i ? 'bg-hover' : ''}`}>
              <span className="flex-1 truncate">{c.label}</span>
              {c.hint && <span className="text-xs text-faint">{c.hint}</span>}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

