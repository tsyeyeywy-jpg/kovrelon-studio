import { useState } from 'react';
import { Bell, MessageSquare, PanelRight, Plus, Settings, X, Eye } from 'lucide-react';
import { useApp } from '../../store';
import { desktop, isDesktop } from '../../lib/desktop';
import { relTime } from '../../lib/format';
import { GhIcon } from '../icons';

const VIEW_TITLES: Record<string, string> = { models: 'Models', settings: 'Settings', diagnostics: 'Diagnostics', projects: 'Projects', images: 'Images', media: 'Media', github: 'GitHub', perf: 'Performance Lab', skills: 'Skills', memory: 'Memory', knowledge: 'Knowledge Base', arena: 'Model Arena', prompts: 'Prompt Library', computer: 'Computer Use',mcp:'MCP servers',plugins:'Plugins','cu-history':'Action history', education: 'Study' };

/**
 * 0.9 top bar (concept): chat tabs on the left, GitHub / preview / notifications / settings /
 * inspector on the right. In the desktop app it is also the window's drag area; the OS window
 * buttons are drawn over its right end (titleBarOverlay), so that space is left free.
 */
export function TopBar() {
  const { tabs, conversations, currentId, view, openConversation, closeTab, newConversation, setView, panels, togglePanel, notices, unread, readNotices, preview, closePreview } = useApp();
  const [bell, setBell] = useState(false);
  const mock = useApp((s) => s.status?.mock);
  const desk = isDesktop();
  const drag = desk ? ({ WebkitAppRegion: 'drag' } as React.CSSProperties) : undefined;
  const noDrag = desk ? ({ WebkitAppRegion: 'no-drag' } as React.CSSProperties) : undefined;
  const titleOf = (id: string) => conversations.find((c) => c.id === id)?.title ?? 'Chat';
  return (
    <header className="studio-top relative flex h-[56px] shrink-0 select-none items-center gap-1.5 border-b border-line-soft px-3" style={drag} onDoubleClick={(e) => e.target === e.currentTarget && void desktop()?.toggleFullscreen()}>
      <div className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto side-scroll" role="tablist" aria-label="Open chats" style={noDrag}>
        {view !== 'chat' && (
          <div className="tab" aria-selected="true" role="tab">
            <span className="truncate font-medium">{VIEW_TITLES[view] ?? view}</span>
            <button className="tab-x icon-btn h-5 w-5" title="Return to chat" onClick={() => setView('chat')}><X size={12} /></button>
          </div>
        )}
        {view === 'chat' && tabs.length === 0 && <div className="tab" role="tab" aria-selected="true"><MessageSquare size={15}/>New chat</div>}
        {tabs.map((id) => (
          <div key={id} className="tab" role="tab" aria-selected={view === 'chat' && id === currentId} onClick={() => void openConversation(id)} onAuxClick={(e) => e.button === 1 && closeTab(id)} title={titleOf(id)}>
            <MessageSquare size={14} className="shrink-0" />
            <span className="truncate">{titleOf(id)}</span>
            <button className="tab-x icon-btn h-5 w-5" aria-label="Close tab" onClick={(e) => (e.stopPropagation(), closeTab(id))}><X size={12} /></button>
          </div>
        ))}
        <button className="top-icon ml-1 h-8 w-8 border border-line-soft" title="New chat (Ctrl+Shift+O)" onClick={() => void newConversation()}><Plus size={16} /></button>
      </div>
      <div className="flex shrink-0 items-center gap-0.5" style={noDrag}>
        {mock && (
          <span className="badge badge-warn mr-1.5" role="alert" title="A simulation test server responds to Ollama: the answers, current/s and model sizes are not real. Enter your real address in Settings.">
            ⚠ MOCK
          </span>
        )}
        <button className="top-icon" title="GitHub" aria-pressed={view === 'github'} onClick={() => setView('github')}><GhIcon size={18} /></button>
        <button className="top-icon" title={preview ? 'Close preview' : 'Artifact Preview: Open a file from a response or workspace'} aria-pressed={!!preview} disabled={!preview} onClick={closePreview}><Eye size={18} /></button>
        <div className="relative">
          <button className="top-icon" title="Notifications" aria-expanded={bell} onClick={() => (setBell(!bell), readNotices())}>
            <Bell size={18} />
            {unread > 0 && <span className="dot" />}
          </button>
          {bell && (
            <div className="pop-panel absolute right-0 top-10 z-40 w-80" onMouseLeave={() => setBell(false)} style={{ transformOrigin: 'top right' }}>
              <div className="pop-head">Notifications</div>
              <div className="max-h-80 overflow-y-auto">
                {notices.length === 0 && <div className="px-3 py-4 text-sm text-faint">Nothing yet</div>}
                {notices.map((n) => (
                  <div key={n.id} className="rounded-lg px-3 py-2 text-[12.5px] hover:bg-hover">
                    <div className={n.kind === 'error' ? 'text-danger' : n.kind === 'ok' ? 'text-ok' : ''}>{n.text}</div>
                    <div className="mt-0.5 text-[11px] text-faint">{relTime(n.at, 'ru')}</div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
        <button className="top-icon" title="Settings" aria-pressed={view === 'settings'} onClick={() => setView('settings')}><Settings size={18} /></button>
        {view === 'chat' && <button className="top-icon" title="Inspector: model, parameters, equipment, project (Ctrl+])" aria-pressed={panels.right} onClick={() => togglePanel('right')}><PanelRight size={18} /></button>}
      </div>
      {desk && <div className="w-[138px] shrink-0" aria-hidden />}
    </header>
  );
}
