import { BookOpenCheck, ExternalLink, Globe, GlobeLock, Search, Settings2, Sparkles, Telescope } from 'lucide-react';
import { useApp } from '../../store';
import { api, type ConvOptions } from '../../lib/api';
import { desktop } from '../../lib/desktop';
import { confirmDialog } from '../Dialogs';
import { MenuItem, Popover } from './Popover';

type WebMode = NonNullable<ConvOptions['webMode']>;
const MODES: { id: WebMode; icon: typeof Globe; title: string; text: string }[] = [
  { id: 'off', icon: GlobeLock, title: 'Web search is disabled', text: 'The answer is based only on knowledge of the model and your files.' },
  {
    id: 'auto',
    icon: Sparkles,
    title: 'Automatic search',
    text: 'Searches only if the question requires recent or external information (Quick level).',
  },
  { id: 'google', icon: Search, title: 'Web search', text: 'Search the text of the current message, read pages and check links.' },
  { id: 'deep', icon: Telescope, title: 'Deep Research', text: 'Three requests, reading up to five pages and responding with links.' },
  {
    id: 'docs',
    icon: BookOpenCheck,
    title: 'Technical documentation',
    text: 'Official sources: Microsoft Learn, NVIDIA, Khronos, MDN, Ollama, etc. API name checking.',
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
          title: 'Allow web search?',
          body: 'The text of the question will be included in external search engines. Do not include private data. On the first search, uvx can download and launch SearXNG and the backup free-search-mcp. In other chats, search is enabled separately.',
          okLabel: 'Allow',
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
        aria-label="Web search"
        aria-checked={on && netOn}
        title={on && netOn ? 'Disable search in this chat' : 'Search the Internet for the text of each question'}
        onClick={() => void set(on && netOn ? 'off' : 'google')}
        className={`flex h-4 w-7 shrink-0 items-center rounded-full p-0.5 transition-colors ${on && netOn ? 'bg-cyan' : 'bg-white/15'}`}
      >
        <span className={`size-3 rounded-full transition-transform ${on && netOn ? 'translate-x-3 bg-slate-950' : 'bg-white/70'}`} />
      </button>
      <Popover
        title={
          on
            ? `Web search: ${MODES.find((m) => m.id === mode)?.title} · ${PROVIDER_NAME[provider]}${netOn ? '' : ' (disabled in settings)'}`
            : 'Web search is disabled'
        }
        label="Web search"
        width={360}
        trigger={
          <>
            <Icon size={15} className={on ? (netOn ? 'text-cyan' : 'text-warn') : ''} />
            <span className={on ? 'text-cyan' : 'hidden sm:inline'}>
              {mode === 'deep' ? 'Research' : mode === 'docs' ? 'Documentation' : 'Web search'}
            </span>
            {on && <span className="size-1.5 rounded-full bg-cyan" />}
          </>
        }
      >
        {(close) => (
          <div>
            <div className="pop-head">Web search provider: {PROVIDER_NAME[provider]}</div>
            {!netOn && (
              <div className="mx-2 mb-1 rounded-lg bg-warn/10 px-2.5 py-1.5 text-[11.5px] text-warn">
                Select a mode to allow local search without API keys.</div>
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
                title="Opens google.com in your browser. Kovrelon does not read this page."
                onClick={async () => {
                  const { url } = await api.researchGoogleUrl(draft.trim());
                  desktop() ? void desktop()!.openExternal(url) : window.open(url, '_blank', 'noopener');
                  close();
                }}
              >
                <ExternalLink size={12} /> Google in the browser
              </button>
              <button
                className="btn btn-ghost h-7 text-xs"
                onClick={() => {
                  location.hash = '#settings-web';
                  setView('settings');
                  close();
                }}
              >
                <Settings2 size={12} /> Provider settings
              </button>
            </div>
            {netOn && (
              <div className="px-2.5 py-2 text-[11px] text-faint">
                The text of the current question will be sent to search engines. Do not insert passwords or project data.
              </div>
            )}
          </div>
        )}
      </Popover>
    </div>
  );
}
