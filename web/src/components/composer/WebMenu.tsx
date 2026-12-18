import { BookOpenCheck, ExternalLink, Globe, GlobeLock, Search, Settings2, Sparkles, Telescope } from 'lucide-react';
import { useApp } from '../../store';
import { api, type ConvOptions } from '../../lib/api';
import { desktop } from '../../lib/desktop';
import { MenuItem, Popover } from './Popover';

type WebMode = NonNullable<ConvOptions['webMode']>;
const MODES: { id: WebMode; icon: typeof Globe; title: string; text: string }[] = [
  { id: 'off', icon: GlobeLock, title: 'Веб-поиск выключен', text: 'Ответ только из знаний модели и ваших файлов.' },
  { id: 'auto', icon: Sparkles, title: 'Автоматический поиск', text: 'Ищет, только если вопрос требует свежих или внешних сведений (уровень «Быстро»).' },
  { id: 'google', icon: Search, title: 'Поиск', text: 'Всегда искать у выбранного провайдера и читать несколько источников.' },
  { id: 'deep', icon: Telescope, title: 'Глубокое исследование', text: 'Подзадачи, несколько раундов поиска, сверка противоречий, отчёт с цитатами.' },
  { id: 'docs', icon: BookOpenCheck, title: 'Техническая документация', text: 'Официальные источники: Microsoft Learn, NVIDIA, Khronos, MDN, Ollama и др. Проверка имён API.' },
];
const PROVIDER_NAME: Record<string, string> = { google: 'Google', google_cse: 'Google CSE', serpapi: 'Google (SerpApi)', brave: 'Brave', searxng: 'SearXNG', duckduckgo: 'DuckDuckGo' };

/** Phase 137: the globe in the composer. Shows the provider that will really be used. */
export function WebMenu({ draft }: { draft: string }) {
  const { current, updateConversation, settings, setView, toast } = useApp();
  if (!current) return null;
  const o = current.options;
  const mode: WebMode = o.webMode ?? (o.web ? 'auto' : 'off');
  const netOn = !!settings?.network?.web;
  const provider = settings?.research?.provider ?? 'google';
  const set = (m: WebMode) => updateConversation(current.id, { options: { ...o, webMode: m, web: m !== 'off' || undefined, researchLevel: undefined } });
  const Icon = MODES.find((m) => m.id === mode)?.icon ?? Globe;
  const on = mode !== 'off';
  return (
    <Popover
      title={on ? `Веб-поиск: ${MODES.find((m) => m.id === mode)?.title} · ${PROVIDER_NAME[provider]}${netOn ? '' : ' (выключен в настройках)'}` : 'Веб-поиск выключен'}
      label="Веб-поиск"
      width={360}
      trigger={<><Icon size={15} className={on ? (netOn ? 'text-cyan' : 'text-warn') : ''} />{on && <span className="hidden text-[11.5px] 2xl:inline">{mode === 'deep' ? 'Исследование' : mode === 'docs' ? 'Документация' : PROVIDER_NAME[provider]}</span>}</>}
    >
      {(close) => (
        <div>
          <div className="pop-head">Веб-поиск · провайдер: {PROVIDER_NAME[provider]}</div>
          {!netOn && <div className="mx-2 mb-1 rounded-lg bg-warn/10 px-2.5 py-1.5 text-[11.5px] text-warn">Веб-поиск запрещён в настройках: пока не разрешите, запросы никуда не уходят.</div>}
          {MODES.map((m) => (
            <MenuItem key={m.id} active={mode === m.id} onClick={() => (set(m.id), close())}>
              <m.icon size={15} className="mt-0.5 shrink-0 text-muted" />
              <span><span className="block text-[13px]">{m.title}</span><span className="text-[11.5px] text-faint">{m.text}</span></span>
            </MenuItem>
          ))}
          <div className="mt-1 flex flex-wrap gap-1 border-t border-line-soft px-1.5 pt-1.5">
            <button className="btn btn-ghost h-7 text-xs" disabled={!draft.trim()} title="Откроет google.com в вашем браузере. Nexus эту страницу не читает." onClick={async () => { const { url } = await api.researchGoogleUrl(draft.trim()); desktop() ? void desktop()!.openExternal(url) : window.open(url, '_blank', 'noopener'); close(); }}><ExternalLink size={12} /> Google в браузере</button>
            <button className="btn btn-ghost h-7 text-xs" onClick={() => { location.hash = '#settings-web'; setView('settings'); close(); }}><Settings2 size={12} /> Настройки провайдера</button>
          </div>
          {mode !== 'off' && provider === 'google_cse' && <div className="px-2.5 pb-1 pt-1.5 text-[11px] text-faint">Google Custom Search API закрыт для новых клиентов и работает до 1 января 2027 г. Для новых ключей выберите «Google Search через Gemini API».</div>}
          {void toast}
        </div>
      )}
    </Popover>
  );
}
