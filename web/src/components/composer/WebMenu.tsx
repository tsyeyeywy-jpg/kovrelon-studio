import { BookOpenCheck, ExternalLink, Globe, GlobeLock, Search, Settings2, Sparkles, Telescope } from 'lucide-react';
import { useApp } from '../../store';
import { api, type ConvOptions } from '../../lib/api';
import { desktop } from '../../lib/desktop';
import { confirmDialog } from '../Dialogs';
import { MenuItem, Popover } from './Popover';

type WebMode = NonNullable<ConvOptions['webMode']>;
const MODES: { id: WebMode; icon: typeof Globe; title: string; text: string }[] = [
  { id: 'off', icon: GlobeLock, title: 'Веб-поиск выключен', text: 'Ответ только из знаний модели и ваших файлов.' },
  {
    id: 'auto',
    icon: Sparkles,
    title: 'Автоматический поиск',
    text: 'Ищет, только если вопрос требует свежих или внешних сведений (уровень «Быстро»).',
  },
  { id: 'google', icon: Search, title: 'Веб-поиск', text: 'Искать по тексту текущего сообщения, читать страницы и проверять ссылки.' },
  { id: 'deep', icon: Telescope, title: 'Глубокое исследование', text: 'Три запроса, чтение до пяти страниц и ответ со ссылками.' },
  {
    id: 'docs',
    icon: BookOpenCheck,
    title: 'Техническая документация',
    text: 'Официальные источники: Microsoft Learn, NVIDIA, Khronos, MDN, Ollama и др. Проверка имён API.',
  },
];
const PROVIDER_NAME: Record<string, string> = {
  google: 'Google',
  serpapi: 'Google (SerpApi)',
  brave: 'Brave',
  tavily: 'Tavily',
  searxng: 'SearXNG',
  duckduckgo: 'DuckDuckGo',
};

/** Phase 137: the globe in the composer. Shows the provider that will really be used. */
export function WebMenu({ draft }: { draft: string }) {
  const { current, updateConversation, settings, setView, toast, saveSettings } = useApp();
  if (!current) return null;
  const o = current.options;
  const mode: WebMode = o.webMode ?? (o.web ? 'auto' : 'off');
  const netOn = !!settings?.network?.web;
  const configured = settings?.research?.provider ?? 'searxng';
  const provider = configured === 'google' && !settings?.research?.googleCx ? 'searxng' : configured;
  const set = async (m: WebMode) => {
    if (m !== 'off' && !netOn) {
      if (
        !settings ||
        !(await confirmDialog({
          title: 'Разрешить веб-поиск?',
          body: 'Текст вопроса попадёт во внешние поисковики. Не включайте в него приватные данные. При первом поиске uvx может скачать и запустить SearXNG и резервный free-search-mcp. В других чатах поиск включается отдельно.',
          okLabel: 'Разрешить',
        }))
      )
        return;
      try {
        await saveSettings({
          network: { github: true, modelLibrary: true, ...settings.network, web: true },
          ...(settings.research ? { research: { ...settings.research, provider: 'searxng' } } : {}),
        });
      } catch (e) {
        toast('error', (e as Error).message);
        return;
      }
    }
    return updateConversation(current.id, { options: { ...o, webMode: m, web: m !== 'off' || undefined, researchLevel: undefined } });
  };
  const Icon = MODES.find((m) => m.id === mode)?.icon ?? Globe;
  const on = mode !== 'off';
  return (
    <div className="flex items-center gap-0.5">
      <button
        type="button"
        role="switch"
        aria-label="Веб-поиск"
        aria-checked={on && netOn}
        title={on && netOn ? 'Отключить поиск в этом чате' : 'Искать в интернете по тексту каждого вопроса'}
        onClick={() => void set(on && netOn ? 'off' : 'google')}
        className={`flex h-4 w-7 shrink-0 items-center rounded-full p-0.5 transition-colors ${on && netOn ? 'bg-cyan' : 'bg-white/15'}`}
      >
        <span className={`size-3 rounded-full transition-transform ${on && netOn ? 'translate-x-3 bg-slate-950' : 'bg-white/70'}`} />
      </button>
      <Popover
        title={
          on
            ? `Веб-поиск: ${MODES.find((m) => m.id === mode)?.title} · ${PROVIDER_NAME[provider]}${netOn ? '' : ' (выключен в настройках)'}`
            : 'Веб-поиск выключен'
        }
        label="Веб-поиск"
        width={360}
        trigger={
          <>
            <Icon size={15} className={on ? (netOn ? 'text-cyan' : 'text-warn') : ''} />
            <span className={on ? 'text-cyan' : 'hidden sm:inline'}>
              {mode === 'deep' ? 'Исследование' : mode === 'docs' ? 'Документация' : 'Веб-поиск'}
            </span>
            {on && <span className="size-1.5 rounded-full bg-cyan" />}
          </>
        }
      >
        {(close) => (
          <div>
            <div className="pop-head">Веб-поиск · провайдер: {PROVIDER_NAME[provider]}</div>
            {!netOn && (
              <div className="mx-2 mb-1 rounded-lg bg-warn/10 px-2.5 py-1.5 text-[11.5px] text-warn">
                Выберите режим, чтобы разрешить локальный поиск без API-ключей.
              </div>
            )}
            {MODES.map((m) => (
              <MenuItem key={m.id} active={mode === m.id} onClick={() => (set(m.id), close())}>
                <m.icon size={15} className="mt-0.5 shrink-0 text-muted" />
                <span>
                  <span className="block text-[13px]">{m.title}</span>
                  <span className="text-[11.5px] text-faint">{m.text}</span>
                </span>
              </MenuItem>
            ))}
            <div className="mt-1 flex flex-wrap gap-1 border-t border-line-soft px-1.5 pt-1.5">
              <button
                className="btn btn-ghost h-7 text-xs"
                disabled={!draft.trim()}
                title="Откроет google.com в вашем браузере. Kovrelon эту страницу не читает."
                onClick={async () => {
                  const { url } = await api.researchGoogleUrl(draft.trim());
                  desktop() ? void desktop()!.openExternal(url) : window.open(url, '_blank', 'noopener');
                  close();
                }}
              >
                <ExternalLink size={12} /> Google в браузере
              </button>
              <button
                className="btn btn-ghost h-7 text-xs"
                onClick={() => {
                  location.hash = '#settings-web';
                  setView('settings');
                  close();
                }}
              >
                <Settings2 size={12} /> Настройки провайдера
              </button>
            </div>
            {netOn && (
              <div className="px-2.5 py-2 text-[11px] text-faint">
                В поисковики отправится текст текущего вопроса. Не вставляйте пароли и данные проекта.
              </div>
            )}
          </div>
        )}
      </Popover>
    </div>
  );
}
