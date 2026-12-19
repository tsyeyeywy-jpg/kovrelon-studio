import { useState } from 'react';
import { Bell, MessageSquare, PanelRight, Plus, Settings, X, Eye } from 'lucide-react';
import { useApp } from '../../store';
import { desktop, isDesktop } from '../../lib/desktop';
import { relTime } from '../../lib/format';
import { GhIcon } from '../icons';

const VIEW_TITLES: Record<string, string> = { models: 'Модели', settings: 'Настройки', diagnostics: 'Диагностика', projects: 'Проекты', images: 'Изображения', media: 'Медиа', github: 'GitHub', perf: 'Performance Lab', skills: 'Навыки', memory: 'Память', knowledge: 'База знаний', arena: 'Арена моделей', prompts: 'Библиотека промптов', computer: 'Computer User',mcp:'MCP-серверы',plugins:'Плагины','cu-history':'История действий', education: 'Учёба' };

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
  const titleOf = (id: string) => conversations.find((c) => c.id === id)?.title ?? 'Чат';
  return (
    <header className="studio-top relative flex h-[56px] shrink-0 select-none items-center gap-1.5 border-b border-line-soft px-3" style={drag} onDoubleClick={(e) => e.target === e.currentTarget && void desktop()?.toggleFullscreen()}>
      <div className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto side-scroll" role="tablist" aria-label="Открытые чаты" style={noDrag}>
        {view !== 'chat' && (
          <div className="tab" aria-selected="true" role="tab">
            <span className="truncate font-medium">{VIEW_TITLES[view] ?? view}</span>
            <button className="tab-x icon-btn h-5 w-5" title="Вернуться в чат" onClick={() => setView('chat')}><X size={12} /></button>
          </div>
        )}
        {view === 'chat' && tabs.length === 0 && <div className="tab" role="tab" aria-selected="true"><MessageSquare size={15}/>Новый чат</div>}
        {tabs.map((id) => (
          <div key={id} className="tab" role="tab" aria-selected={view === 'chat' && id === currentId} onClick={() => void openConversation(id)} onAuxClick={(e) => e.button === 1 && closeTab(id)} title={titleOf(id)}>
            <MessageSquare size={14} className="shrink-0" />
            <span className="truncate">{titleOf(id)}</span>
            <button className="tab-x icon-btn h-5 w-5" aria-label="Закрыть вкладку" onClick={(e) => (e.stopPropagation(), closeTab(id))}><X size={12} /></button>
          </div>
        ))}
        <button className="top-icon ml-1 h-8 w-8 border border-line-soft" title="Новый чат (Ctrl+Shift+O)" onClick={() => void newConversation()}><Plus size={16} /></button>
      </div>
      <div className="flex shrink-0 items-center gap-0.5" style={noDrag}>
        {mock && (
          <span className="badge badge-warn mr-1.5" role="alert" title="По адресу Ollama отвечает тестовый сервер-имитация: ответы, ток/с и размеры моделей не настоящие. Укажите реальный адрес в Настройках.">
            ⚠ MOCK
          </span>
        )}
        <button className="top-icon" title="GitHub" aria-pressed={view === 'github'} onClick={() => setView('github')}><GhIcon size={18} /></button>
        <button className="top-icon" title={preview ? 'Закрыть предпросмотр' : 'Предпросмотр артефактов: откройте файл из ответа или рабочей области'} aria-pressed={!!preview} disabled={!preview} onClick={closePreview}><Eye size={18} /></button>
        <div className="relative">
          <button className="top-icon" title="Уведомления" aria-expanded={bell} onClick={() => (setBell(!bell), readNotices())}>
            <Bell size={18} />
            {unread > 0 && <span className="dot" />}
          </button>
          {bell && (
            <div className="pop-panel absolute right-0 top-10 z-40 w-80" onMouseLeave={() => setBell(false)} style={{ transformOrigin: 'top right' }}>
              <div className="pop-head">Уведомления</div>
              <div className="max-h-80 overflow-y-auto">
                {notices.length === 0 && <div className="px-3 py-4 text-sm text-faint">Пока ничего</div>}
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
        <button className="top-icon" title="Настройки" aria-pressed={view === 'settings'} onClick={() => setView('settings')}><Settings size={18} /></button>
        {view === 'chat' && <button className="top-icon" title="Инспектор: модель, параметры, оборудование, проект (Ctrl+])" aria-pressed={panels.right} onClick={() => togglePanel('right')}><PanelRight size={18} /></button>}
      </div>
      {desk && <div className="w-[138px] shrink-0" aria-hidden />}
    </header>
  );
}
