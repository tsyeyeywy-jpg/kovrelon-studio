import { Logo } from './components/Logo';
import { desktop, isDesktop } from './lib/desktop';
import { lazy, Suspense, useEffect, useMemo, useState } from 'react';
import { X, Search } from 'lucide-react';
import { useApp, type View } from './store';
import { useT } from './lib/i18n';
import { NavRail, ConversationList } from './components/Sidebar';
import { ChatView } from './components/ChatView';
import { DiagnosticsDrawer } from './components/DiagnosticsDrawer';
import { bytes } from './lib/format';
import { api, type SearchResult } from './lib/api';
import { DialogHost } from './components/Dialogs';
import { Resizer, usePanelWidth } from './components/Resizer';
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

  const mock = useApp((s) => s.status?.mock);
  const [leftW, setLeftW] = usePanelWidth('left', 256, 200, 440);
  // Responsive: collapse the chat list on narrow windows (once, on first render).
  useEffect(() => {
    if (window.innerWidth < 860 && useApp.getState().panels.left) togglePanel('left');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (
    <div className="flex h-full flex-col">
      <DesktopTitleBar />
      {mock && (
        <div className="shrink-0 bg-warn/15 px-4 py-1.5 text-center text-xs text-warn" role="alert">
          ⚠ MOCK-режим: по адресу Ollama отвечает тестовый сервер-имитация. Ответы, ток/с и размеры моделей <b>не настоящие</b>. Укажите реальный адрес в Настройках.
        </div>
      )}
      <div className="flex min-h-0 flex-1">
        <NavRail />
        {view === 'chat' && panels.left && (
          <>
            <ConversationList width={leftW} />
            <Resizer side="left" width={leftW} setWidth={setLeftW} label="Ширина списка чатов" />
          </>
        )}
        <Suspense fallback={<div className="flex-1" />}>
          {view === 'chat' && (
            <div className="relative flex min-w-0 flex-1">
              <ChatView />
              {panels.right && <DiagnosticsDrawer onClose={() => togglePanel('right')} />}
            </div>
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
        </Suspense>
      </div>
      <StatusBar />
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
  const { status, current, stream, setView } = useApp();
  const loaded = status?.loaded ?? [];
  return (
    <footer className="flex h-7 shrink-0 items-center gap-4 border-t border-line bg-panel px-3 text-[11.5px] text-muted">
      <button className="flex items-center gap-1.5" onClick={() => setView('diagnostics')} title={status?.error?.hint ?? status?.url}>
        <span className={`h-2 w-2 rounded-full ${status?.connected ? 'bg-ok' : 'bg-danger'}`} />
        {status?.connected ? `${t('conn.ok')} ${status.version}${status.mock ? ' · MOCK' : ' · реальный инференс'}` : t('conn.bad')}
      </button>
      {current?.model && <span>Модель: {current.model}</span>}
      {loaded.length > 0 && <span>В памяти: {loaded.map((l) => `${l.name} (${bytes(l.size)}, GPU ${l.size ? Math.round(((l.size_vram ?? 0) / l.size) * 100) : 0}%)`).join(', ')}</span>}
      {stream && <span className="text-accent">● генерация…</span>}
      <span className="ml-auto text-faint">Ctrl+K — команды · 127.0.0.1 · данные локально</span>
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
    const h = setTimeout(() => api.search(term).then(setFound).catch(() => setFound(null)), 220);
    return () => clearTimeout(h);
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
      { label: 'Панель диагностики чата', hint: 'Ctrl+]', run: () => togglePanel('right') },
      ...conversations.slice(0, 50).map((c) => ({ label: `💬 ${c.title}`, hint: c.model ?? '', run: () => openConversation(c.id) })),
    ];
    const local = base.filter((c) => c.label.toLowerCase().includes(q.toLowerCase()));
    if (!found) return local;
    const seen = new Set(local.map((c) => c.label));
    const extra = [
      ...found.messages.map((m) => ({ label: `🔎 ${m.snippet}`, hint: m.title, run: () => openConversation(m.conversationId) })),
      ...found.projects.map((p) => ({ label: `📁 ${p.name}`, hint: p.root, run: () => openInProject({ projectId: p.id }) })),
      ...found.symbols.map((s) => ({ label: `ƒ ${s.name}`, hint: `${s.project ?? ''} ${s.path}:${s.line}`, run: () => s.projectId && openInProject({ projectId: s.projectId, path: s.path, line: s.line }) })),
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

/** Title strip for the desktop window (the OS window buttons are drawn over its right end). */
function DesktopTitleBar() {
  const view = useApp((s) => s.view);
  const title = useApp((s) => (s.view === 'chat' ? s.current?.title : null));
  if (!isDesktop()) return null;
  return (
    <div className="flex h-8 shrink-0 select-none items-center gap-2 border-b border-line-soft bg-bg pl-3 pr-[150px] text-[12px] text-muted" style={{ WebkitAppRegion: 'drag' } as React.CSSProperties} onDoubleClick={() => void desktop()?.toggleFullscreen()}>
      <Logo size={16} />
      <span className="font-medium text-text">Nexus <span className="grad-text">AI Studio</span></span>
      <span className="text-faint">·</span>
      <span className="truncate">{title || VIEW_TITLES[view] || view}</span>
    </div>
  );
}
const VIEW_TITLES: Record<string, string> = { chat: 'Чат', models: 'Модели', settings: 'Настройки', diagnostics: 'Диагностика', projects: 'Проекты', images: 'Изображения', media: 'Медиа', github: 'GitHub', perf: 'Performance Lab', skills: 'Навыки', memory: 'Память', knowledge: 'База знаний', arena: 'Арена моделей', prompts: 'Библиотека промптов' };
