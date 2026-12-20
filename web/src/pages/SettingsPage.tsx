import { AiProviders } from '../components/settings/AiProviders';
import { ComputerSettings } from '../components/computer/ComputerSettings';
import { EducationSettingsCard } from '../components/education/EducationSettings';
import { WebSettings } from '../components/research/WebSettings';
import { Search } from 'lucide-react';
import { createContext, useContext, useEffect, useState, useRef, useCallback } from 'react';
import { useApp } from '../store';
import { useT } from '../lib/i18n';
import { api, type BackupInfo, type EduStatus, type ReleaseInfo, type RouteTask, type Settings, type ThemePreset, type TuningInfo } from '../lib/api';
import { desktop } from '../lib/desktop';
import { bytes, relTime } from '../lib/format';
import { confirmDialog } from '../components/Dialogs';

const HW: { id: NonNullable<Settings['hardwarePreset']>; label: string }[] = [
  { id: 'rtx4050-6gb', label: 'RTX 4050 Laptop 6 GB' },
  { id: 'rtx3060-12gb', label: 'RTX 3060 12 GB' },
  { id: 'gpu-16gb', label: 'GPU 16 GB' },
  { id: 'gpu-24gb', label: 'GPU 24 GB' },
  { id: 'cpu-only', label: 'CPU only' },
  { id: 'custom', label: 'Your VRAM volume' },
];

const ACCENTS = ['#8b5cf6', '#22d3ee', '#6366f1', '#ec4899', '#10b981', '#f59e0b'];

export default function SettingsPage() {
  const t = useT();
  const { settings, saveSettings, toast, models } = useApp();
  const [s, setS] = useState<Settings | null>(settings);
  // Appearance saves independently. Preserve unsaved fields on this page.
  const previous = useRef(settings);
  useEffect(() => {
    const old = previous.current;
    previous.current = settings;
    setS((draft) => {
      if (!draft || !settings || !old) return settings;
      const changes = Object.entries(draft).filter(([k, v]) =>
        !['theme', 'themePreset', 'accent', 'uiScale'].includes(k) && v !== old[k as keyof Settings]);
      return { ...settings, ...Object.fromEntries(changes) };
    });
  }, [settings]);
  const appearance = (patch: Partial<Settings>) => {
    setS((draft) => draft && { ...draft, ...patch });
    void saveSettings(patch).catch((e) => toast('error', e.message));
  };
  if (!s) return null;
  const save = async () => {
    try {
      await saveSettings({ ollamaUrl: s.ollamaUrl || undefined, language: s.language, keepAlive: s.keepAlive, lowResourceMode: s.lowResourceMode, statusPollSeconds: s.statusPollSeconds, defaultModel: s.defaultModel, ffmpegPath: s.ffmpegPath ?? '', ffprobePath: s.ffprobePath ?? '', whisperPath: s.whisperPath ?? '', whisperModel: s.whisperModel ?? '', tesseractPath: s.tesseractPath ?? '', nvidiaSmiPath: s.nvidiaSmiPath ?? '', pauseBackground: !!s.pauseBackground, hardwarePreset: s.hardwarePreset, customVramGb: s.customVramGb, routing: s.routing, network: s.network, verifyIncludeDirs: s.verifyIncludeDirs, backupEveryHours: s.backupEveryHours, backupKeep: s.backupKeep, voice: s.voice, updateChannel: s.updateChannel, updateRepo: s.updateRepo });
      toast('ok', t('settings.saved'));
    } catch (e) {
      toast('error', (e as Error).message);
    }
  };
  return (
    <SettingsLayout>
        <Sec id="general">
        <div className="card space-y-4 p-5">
          <Field label={t('settings.ollama')} hint={`Currently in use: ${settings?.effectiveOllamaUrl}. Kovrelon does not change the settings of Ollama itself.`}>
            <input className="input" value={s.ollamaUrl ?? ''} placeholder="http://127.0.0.1:11434" onChange={(e) => setS({ ...s, ollamaUrl: e.target.value })} />
          </Field>
          <Field label={t('settings.defaultModel')}>
            <select className="input" value={s.defaultModel ?? ''} onChange={(e) => setS({ ...s, defaultModel: e.target.value || null })}>
              <option value="">—</option>
              {models.filter((m) => m.profile?.capabilities.includes('completion')).map((m) => <option key={m.name}>{m.name}</option>)}
            </select>
          </Field>
          <Field label={t('settings.keepAlive')} hint="How long the model remains in memory after the answer: 5m, 30s, 1h, 0 - unload immediately, -1 - forever.">
            <input className="input" value={String(s.keepAlive)} onChange={(e) => setS({ ...s, keepAlive: /^-?\d+$/.test(e.target.value) ? Number(e.target.value) : e.target.value })} />
          </Field>
        </div>
        <div className="card space-y-4 p-5">
          <Field label={t('settings.lang')}>
            <select className="input" value={s.language} onChange={(e) => setS({ ...s, language: e.target.value as Settings['language'] })}>
              <option value="ru">Russian</option><option value="uk">Ukrainian</option><option value="en">English</option>
            </select>
          </Field>
          <Field label={t('settings.theme')}>
            <div className="flex gap-2">
              {(['dark', 'light'] as const).map((th) => <button key={th} className={`btn ${s.theme === th ? 'btn-primary' : ''}`} onClick={() => appearance({ theme: th })}>{t(th === 'dark' ? 'settings.dark' : 'settings.light')}</button>)}
            </div>
          </Field>
          <Field label={t('settings.accent')}>
            <div className="flex items-center gap-2">
              {ACCENTS.map((a) => <button key={a} aria-label={a} onClick={() => appearance({ accent: a })} className={`h-7 w-7 rounded-full border-2 ${s.accent === a ? 'border-text' : 'border-transparent'}`} style={{ background: a }} />)}
              <input type="color" value={s.accent} onChange={(e) => appearance({ accent: e.target.value })} className="h-7 w-10 cursor-pointer bg-transparent" />
            </div>
          </Field>
        </div>
        <div className="card space-y-4 p-5">
          <label className="flex items-start gap-3">
            <input type="checkbox" className="mt-1" checked={s.lowResourceMode} onChange={(e) => setS({ ...s, lowResourceMode: e.target.checked })} />
            <span><span className="text-sm">{t('settings.lowRes')}</span><br /><span className="text-xs text-faint">Disables animations and background status polling - less competition with games and inference.</span></span>
          </label>
          <Field label={t('settings.poll')}>
            <input type="number" min={0} max={600} className="input w-32" value={s.statusPollSeconds} onChange={(e) => setS({ ...s, statusPollSeconds: Math.max(0, Math.min(600, Number(e.target.value) || 0)) })} />
          </Field>
        </div>
        <div className="card space-y-4 p-5">
          <Field label="Equipment (for context and memory cues)" hint="This is a starting point, not a stop: the actual placement of the model is visible in the status bar after loading (GPU %).">
            <div className="flex gap-2">
              <select className="input" value={s.hardwarePreset ?? 'rtx3060-12gb'} onChange={(e) => setS({ ...s, hardwarePreset: e.target.value as Settings['hardwarePreset'] })}>
                {HW.map((h) => <option key={h.id} value={h.id}>{h.label}</option>)}
              </select>
              {s.hardwarePreset === 'custom' && <input type="number" min={0} max={256} className="input w-28" value={s.customVramGb ?? 8} onChange={(e) => setS({ ...s, customVramGb: Number(e.target.value) })} aria-label="VRAM, GB" />}
              <button
                className="btn shrink-0"
                title="Ask nvidia-smi how much video memory the card has. The preset is only selected from the list; saved with the “Save” button."
                onClick={async () => {
                  try {
                    const r = await api.monitorSnapshot();
                    setS({ ...s, hardwarePreset: r.suggestion.preset as Settings['hardwarePreset'] });
                    toast(r.gpus.length ? 'info' : 'error', `${r.suggestion.reason}${r.gpuError ? ` (${r.gpuError})` : ''}`);
                  } catch (e) {
                    toast('error', (e as Error).message);
                  }
                }}
              >
                Define
              </button>
            </div>
          </Field>
        </div>
        <div className="card space-y-4 p-5">
          <div className="text-sm font-medium">Media and documents</div>
          <p className="-mt-2 text-xs text-faint">Empty field - search for the program in PATH. Paths are checked on this computer; the files are not sent anywhere.</p>
          {(
            [
              ['ffmpegPath', 'FFmpeg (ffmpeg.exe)', 'C:\\ffmpeg\\bin\\ffmpeg.exe'],
              ['ffprobePath', 'FFprobe (ffprobe.exe)', 'C:\\ffmpeg\\bin\\ffprobe.exe'],
              ['whisperPath', 'whisper.cpp (whisper-cli.exe)', 'D:\\Kovrelon\\tools\\whisper\\whisper-cli.exe'],
              ['whisperModel', 'Model whisper (ggml-*.bin)', 'D:\\Kovrelon\\tools\\whisper\\ggml-small.bin'],
              ['tesseractPath', 'Tesseract OCR (tesseract.exe)', 'C:\\Program Files\\Tesseract-OCR\\tesseract.exe'],
              ['nvidiaSmiPath', 'nvidia-smi (GPU monitoring)', 'C:\\Windows\\System32\\nvidia-smi.exe'],
            ] as const
          ).map(([k, label, ph]) => (
            <Field key={k} label={label}>
              <input className="input" value={s[k] ?? ''} placeholder={ph} onChange={(e) => setS({ ...s, [k]: e.target.value })} />
            </Field>
          ))}
          <label className="flex items-start gap-3">
            <input type="checkbox" className="mt-1" checked={!!s.pauseBackground} onChange={(e) => setS({ ...s, pauseBackground: e.target.checked })} />
            <span><span className="text-sm">Suspend background tasks</span><br /><span className="text-xs text-faint">Transcoding, analysis and transcription wait in line - for example, while a game or benchmark is running.</span></span>
          </label>
        </div>
        </Sec>
        <Sec id="appearance"><AppearanceCard s={s} setS={appearance} /></Sec>
        <Sec id="models"><ContextEngineCard /><RoutingCard s={s} setS={setS} /><TuningCard /></Sec>
        <Sec id="providers"><AiProviders /></Sec>
        <Sec id="verify"><VerifyCard s={s} setS={setS} /></Sec>
        <Sec id="computer"><ComputerUseCard s={s} setS={setS} /></Sec>
        <Sec id="web"><WebSearchCard /></Sec>
        <Sec id="voice"><VoiceCard s={s} setS={setS} /></Sec>
        <Sec id="education"><EducationSettingsSection /></Sec>
        <Sec id="network"><NetworkCard s={s} setS={setS} /></Sec>
        <Sec id="backup"><BackupsCard s={s} setS={setS} /></Sec>
        <Sec id="updates"><UpdatesCard s={s} setS={setS} /></Sec>
        <Sec id="data">
        <div className="card space-y-3 p-5">
          <div className="text-sm font-medium">Settings backup</div>
          <p className="text-xs text-faint">The export contains application settings, your presets and model settings. Chats, files and tokens are not included.</p>
          <div className="flex flex-wrap gap-2">
            <a className="btn" href="/api/settings/export">Export to JSON</a>
            <label className="btn cursor-pointer">
              Import…
              <input type="file" accept=".json,application/json" hidden onChange={async (e) => {
                const f = e.target.files?.[0];
                e.target.value = '';
                if (!f) return;
                try {
                  const r = await api.importSettings(JSON.parse(await f.text()));
                  toast('ok', `Imported: ${r.applied.join(', ') || 'nothing'}`);
                  await useApp.getState().init();
                } catch (err) {
                  toast('error', (err as Error).message);
                }
              }} />
            </label>
            <button className="btn" onClick={async () => {
              if (!(await confirmDialog({ title: 'Reset application settings?', body: 'The Ollama address, theme, language and other settings will return to their default values. Chats and models are not affected.', danger: true, okLabel: 'Reset' }))) return;
              await api.resetSettings('app');
              await useApp.getState().init();
              toast('ok', 'Settings reset');
            }}>Restore defaults</button>
            <button className="btn" onClick={async () => {
              if (!(await confirmDialog({ title: 'Reset all models?', body: 'Model defaults are removed (temperature, num_ctx, reasoning level...). The models themselves are not deleted.', danger: true, okLabel: 'Reset' }))) return;
              await api.resetSettings('models');
              await useApp.getState().refreshModels();
              toast('ok', 'Model settings have been reset');
            }}>Reset model presets</button>
          </div>
        </div>
        </Sec>
        <div className="sticky bottom-0 -mx-1 flex justify-end bg-gradient-to-t from-bg via-bg/90 to-transparent px-1 pb-1 pt-4"><button className="btn btn-primary" onClick={save}>{t('settings.save')}</button></div>
    </SettingsLayout>
  );
}

/** Phase 127: categories on the left, search across all sections. */
const CATS: { id: string; title: string; words: string }[] = [
  { id: 'general', title: 'Basics', words: 'ollama address default model keep alive language theme paths ffmpeg whisper tesseract nvidia-smi performance poll' },
  { id: 'appearance', title: 'Appearance', words: 'theme color scale preset design' },
  { id: 'models', title: 'Models and routing', words: 'routing task model auto-tuning vram profile' },
  { id: 'providers', title: 'AI providers', words: 'provider openai anthropic gemini grok key ollama local cloud your server privacy limit' },
  { id: 'verify', title: 'Code review', words: 'compiler headers sdk directx msvc' },
  { id: 'computer', title: 'Computer Use', words: 'computer windows screen monitor applications management pictures esc' },
  { id: 'web', title: 'Web search', words: 'google brave tavily serpapi searxng duckduckgo key research sources history' },
  { id: 'voice', title: 'Voice', words: 'voice whisper dubbing' },
  { id: 'education', title: 'Study', words: 'study education classroom quiz google oauth' },
  { id: 'network', title: 'Network and privacy', words: 'github network downloading models internet privacy' },
  { id: 'backup', title: 'Backups', words: 'backups restore sqlite' },
  { id: 'updates', title: 'Updates', words: 'updates releases installer' },
  { id: 'data', title: 'Import and reset', words: 'import export reset default' },
];
function EducationSettingsSection() {
  const [st, setSt] = useState<EduStatus | null>(null);
  const load = useCallback(() => { void api.educationStatus().then(setSt).catch(() => {}); }, []);
  useEffect(() => { load(); }, [load]);
  return <EducationSettingsCard st={st} onChange={load} />;
}
const SettingsCtx = createContext<{ cat: string; q: string }>({ cat: 'general', q: '' });
function Sec({ id, children }: { id: string; children: React.ReactNode }) {
  const { cat, q } = useContext(SettingsCtx);
  const c = CATS.find((x) => x.id === id)!;
  const hit = q ? `${c.title} ${c.words}`.toLowerCase().includes(q.toLowerCase()) : cat === id;
  if (!hit) return null;
  return <section className="space-y-4" aria-label={c.title}>{q && <div className="label pt-2">{c.title}</div>}{children}</section>;
}
function SettingsLayout({ children }: { children: React.ReactNode }) {
  const [cat, setCat] = useState(() => (location.hash.startsWith('#settings-') ? location.hash.slice(10) : 'general'));
  const [q, setQ] = useState('');
  return (
    <div className="flex min-h-0 flex-1">
      <nav className="side-scroll w-[230px] shrink-0 space-y-0.5 overflow-y-auto border-r border-line-soft p-3" aria-label="Setting categories">
        <div className="relative mb-3">
          <Search size={13} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-faint" />
          <input className="input h-9 pl-8" placeholder="Search settings" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search settings" />
        </div>
        {CATS.map((c) => <button key={c.id} className="nav-item h-9 text-[13px]" aria-current={!q && cat === c.id ? 'page' : undefined} onClick={() => (setQ(''), setCat(c.id))}>{c.title}</button>)}
      </nav>
      <div className="min-w-0 flex-1 overflow-y-auto p-6">
        <div className="mx-auto max-w-3xl space-y-4">
          <h1 className="text-xl font-semibold">{q ? `Search: "${q}»` : CATS.find((c) => c.id === cat)?.title}</h1>
          <SettingsCtx.Provider value={{ cat, q }}>{children}</SettingsCtx.Provider>
        </div>
      </div>
    </div>
  );
}

function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <div>
      <div className="label mb-1.5">{label}</div>
      {children}
      {hint && <div className="mt-1 text-xs text-faint">{hint}</div>}
    </div>
  );
}

type CardProps = { s: Settings; setS: (s: Settings) => void };

const PRESETS: { id: ThemePreset; label: string; swatch: [string, string] }[] = [
  { id: 'nexus', label: 'Kovrelon', swatch: ['#0a0b0e', '#8b5cf6'] },
  { id: 'graphite', label: 'Graphite', swatch: ['#0e0e10', '#9aa0b2'] },
  { id: 'midnight', label: 'Midnight', swatch: ['#070b14', '#6366f1'] },
  { id: 'aurora', label: 'Aurora', swatch: ['#071012', '#2dd4bf'] },
  { id: 'paper', label: 'Paper (light)', swatch: ['#f6f3ec', '#8b5cf6'] },
];

function AppearanceCard({ s, setS }: { s: Settings; setS: (patch: Partial<Settings>) => void }) {
  const scale = s.uiScale ?? 1;
  return (
    <div className="card space-y-4 p-5">
      <div className="text-sm font-medium">Registration</div>
      <Field label="Set of flowers" hint="Changes the background and panels. “Paper” is a light option; the rest are dark. Changes are saved immediately.">
        <div className="flex flex-wrap gap-2">
          {PRESETS.map((p) => (
            <button key={p.id} className={`btn ${(s.themePreset ?? 'nexus') === p.id ? 'btn-primary' : ''}`} aria-pressed={(s.themePreset ?? 'nexus') === p.id} onClick={() => setS({ themePreset: p.id })}>
              <span className="inline-block h-3 w-3 rounded-full border border-line" style={{ background: `linear-gradient(135deg, ${p.swatch[0]} 50%, ${p.swatch[1]} 50%)` }} />
              {p.label}
            </button>
          ))}
        </div>
      </Field>
      <Field label={`Interface scale: ${Math.round(scale * 100)}%`} hint="For 2K and 4K monitors with Windows 100% scale, 125–150% is convenient.">
        <div className="flex items-center gap-2">
          <input type="range" className="slider flex-1" min={0.75} max={2} step={0.05} value={scale} onChange={(e) => setS({ uiScale: Number(e.target.value) })} aria-label="Interface scale" />
          {[1, 1.25, 1.5].map((v) => <button key={v} className={`btn text-xs ${scale === v ? 'btn-primary' : ''}`} onClick={() => setS({ uiScale: v })}>{v * 100}%</button>)}
        </div>
      </Field>
    </div>
  );
}

const TASKS: { id: RouteTask; label: string; hint: string }[] = [
  { id: 'general', label: 'Regular chat', hint: 'Chat and Media modes' },
  { id: 'code', label: 'Code', hint: 'Code and Build modes' },
  { id: 'plan', label: 'Planning', hint: 'Plan mode' },
  { id: 'review', label: 'Review', hint: 'Review and Optimization modes' },
  { id: 'vision', label: 'Images', hint: 'Vision mode or message with picture' },
  { id: 'verify', label: 'Code review', hint: '"Check code" button' },
];

function RoutingCard({ s, setS }: CardProps) {
  const models = useApp((st) => st.models);
  const r = s.routing ?? { enabled: false, unloadOthers: false, models: {} };
  const set = (patch: Partial<typeof r>) => setS({ ...s, routing: { ...r, ...patch } });
  const chatModels = models.filter((m) => m.profile?.capabilities.includes('completion'));
  return (
    <div className="card space-y-4 p-5">
      <div className="text-sm font-medium">Selecting a model by task</div>
      <label className="flex items-start gap-2">
        <input type="checkbox" className="mt-1" checked={r.enabled} onChange={(e) => set({ enabled: e.target.checked })} />
        <span><span className="text-sm">Select model by mode</span><br /><span className="text-xs text-faint">If a model is specified for a problem, it provides the answer in this mode. If it is not in Ollama, the chat model remains, and a note appears in the response.</span></span>
      </label>
      {r.enabled && (
        <>
          <div className="grid gap-3 sm:grid-cols-2">
            {TASKS.map((t) => (
              <Field key={t.id} label={t.label} hint={t.hint}>
                <select className="input" value={r.models[t.id] ?? ''} onChange={(e) => set({ models: { ...r.models, [t.id]: e.target.value || undefined } })}>
                  <option value="">chat model</option>
                  {chatModels.map((m) => <option key={m.name}>{m.name}</option>)}
                </select>
              </Field>
            ))}
          </div>
          <label className="flex items-start gap-2">
            <input type="checkbox" className="mt-1" checked={r.unloadOthers} onChange={(e) => set({ unloadOthers: e.target.checked })} />
            <span><span className="text-sm">Unload other models when switching</span><br /><span className="text-xs text-faint">Frees up video memory (6 GB useful), but the next model change will take time to load.</span></span>
          </label>
        </>
      )}
    </div>
  );
}

function VerifyCard({ s, setS }: CardProps) {
  const [caps, setCaps] = useState<Awaited<ReturnType<typeof api.verifyCapabilities>> | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const load = () => api.verifyCapabilities().then((c) => (setCaps(c), setErr(null))).catch((e) => setErr((e as Error).message));
  useEffect(() => void load(), []);
  const dirs = (s.verifyIncludeDirs ?? []).join('\n');
  return (
    <div className="card space-y-4 p-5">
      <div className="text-sm font-medium">Code review</div>
      <p className="text-xs text-faint">The code from the answers is only checked by the compiler for syntax (without running). Found tools:</p>
      {err && <p className="text-xs text-danger">{err}</p>}
      {caps && (
        <div className="flex flex-wrap gap-1.5">
          {Object.entries(caps.tools).map(([k, v]) => <span key={k} className={`chip text-[11px] ${v ? 'text-ok' : 'text-faint'}`} title={v ?? 'not found'}>{k}: {v ? 'yes' : 'no'}</span>)}
        </div>
      )}
      {caps && <p className="text-xs text-muted">{caps.sdk ? `DirectX headers: ${caps.sdk.source}${caps.sdk.version ? ` ${caps.sdk.version}` : ''}, ${caps.sdk.interfaces} interfaces from ${caps.sdk.headers.length} files.` : 'Windows SDK headers not found: checking DirectX methods produces only hypotheses.'}</p>}
      <Field label="Additional title folders" hint="One per line, for example C:\Program Files (x86)\Windows Kits\10\Include\10.0.22621.0\um. Only .h files are read.">
        <textarea className="input min-h-[64px] font-mono text-xs" value={dirs} onChange={(e) => setS({ ...s, verifyIncludeDirs: e.target.value.split(/\r?\n/).map((x) => x.trim()).filter(Boolean) })} />
      </Field>
      <button className="btn text-xs" onClick={load}>Check again</button>
    </div>
  );
}

function ComputerUseCard(_: CardProps) {
  return (
    <div className="card space-y-3 p-5" id="settings-computer-use">
      <div className="text-sm font-medium">Computer Use</div>
      <ComputerSettings />
    </div>
  );
}

function WebSearchCard() {
  return (
    <div className="card space-y-3 p-5" id="settings-web">
      <div className="text-sm font-medium">Web Search and Research</div>
      <WebSettings />
    </div>
  );
}

/** Context Engine (1.0): adaptive context, VRAM/RAM placement, smart tools, recovery. Saves immediately. */
function ContextEngineCard() {
  const { settings, saveSettings, toast } = useApp();
  const ce = settings?.contextEngine;
  if (!ce) return null;
  const set = (patch: Partial<NonNullable<Settings['contextEngine']>>) => void saveSettings({ contextEngine: { ...ce, ...patch } }).catch((e) => toast('error', (e as Error).message));
  const num = (v: string, lo: number, hi: number, d: number) => Math.min(hi, Math.max(lo, Number.isFinite(Number(v)) ? Math.round(Number(v)) : d));
  return (
    <div className="card space-y-3 p-5" id="settings-context">
      <div className="text-sm font-medium">Context engine</div>
      <p className="text-xs text-faint">Kovrelon itself selects the size of the context and placement of the model between the GPU and RAM according to the measured memory, compresses the old history, continues dangling responses and recovers from a runner failure. Details for each response are in the context ring next to the submit button.</p>
      <label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={ce.enabled} onChange={(e) => set({ enabled: e.target.checked })} /> Enabled (disabling returns the previous scheme with a context ceiling)</label>
      <label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={ce.smartTools} onChange={(e) => set({ smartTools: e.target.checked })} /> Smart selection of tools: in a regular chat, transfer only the necessary groups</label>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Default profile" hint="For a model without its own profile (its own profile is set in the context ring).">
          <select className="input" value={ce.defaultProfile} onChange={(e) => set({ defaultProfile: e.target.value as typeof ce.defaultProfile })}>
            <option value="auto">Auto</option><option value="eco">Eco</option><option value="fast">Fast</option><option value="balanced">Balanced</option><option value="deep">Deep Reasoning</option><option value="long">Long Context</option>
          </select>
        </Field>
        <Field label="Auto compression when filling, %" hint="When a story takes up this amount of context, the old part is compressed into a summary.">
          <input className="input" type="number" min={50} max={95} value={ce.autoCompactPercent} onChange={(e) => set({ autoCompactPercent: num(e.target.value, 50, 95, 80) })} />
        </Field>
        <Field label="Auto-continue dangling response, once" hint="0 - disabled.">
          <input className="input" type="number" min={0} max={5} value={ce.autoContinue} onChange={(e) => set({ autoContinue: num(e.target.value, 0, 5, 3) })} />
        </Field>
        <Field label="Replays after runner crash" hint="Each repetition is with a more secure configuration; Tool actions already performed are not repeated.">
          <input className="input" type="number" min={0} max={3} value={ce.maxRecoveries} onChange={(e) => set({ maxRecoveries: num(e.target.value, 0, 3, 2) })} />
        </Field>
        <Field label="Free VRAM reserve, MiB" hint="Leaves free for driver, desktop and CUDA kernels.">
          <input className="input" type="number" min={256} max={8192} step={128} value={ce.vramReserveMb} onChange={(e) => set({ vramReserveMb: num(e.target.value, 256, 8192, 1024) })} />
        </Field>
        <Field label="Free RAM reserve, MiB">
          <input className="input" type="number" min={512} max={32768} step={256} value={ce.ramReserveMb} onChange={(e) => set({ ramReserveMb: num(e.target.value, 512, 32768, 3072) })} />
        </Field>
        <Field label="KV cache on Ollama server" hint="What is specified in OLLAMA_KV_CACHE_TYPE. Kovrelon does not change the Ollama variables - it only takes them into account in the assessment.">
          <select className="input" value={ce.kvCacheType} onChange={(e) => set({ kvCacheType: e.target.value as typeof ce.kvCacheType })}><option value="f16">f16 (default)</option><option value="q8_0">q8_0</option><option value="q4_0">q4_0</option></select>
        </Field>
        <Field label="Flash Attention on Ollama server" hint="What is set in OLLAMA_FLASH_ATTENTION. “Unknown” is an estimate with a margin. Kovrelon does not include it.">
          <select className="input" value={ce.flashAttention} onChange={(e) => set({ flashAttention: e.target.value as typeof ce.flashAttention })}><option value="unknown">Unknown</option><option value="on">Enabled</option><option value="off">Off</option></select>
        </Field>
      </div>
    </div>
  );
}

function TuningCard() {
  const { toast, refreshModels } = useApp();
  const [t, setT] = useState<TuningInfo | null>(null);
  const [busy, setBusy] = useState(false);
  const load = () => api.tuning().then(setT).catch((e) => toast('error', (e as Error).message));
  useEffect(() => void load(), []);
  const apply = async (b: { profile?: string; model?: string; numCtx?: number }) => {
    setBusy(true);
    try {
      await api.tuningApply(b);
      toast('ok', b.profile ? `Profile «${t?.profiles[b.profile]?.label}» applied` : `${b.model}: default context ${b.numCtx}`);
      useApp.setState({ settings: await api.settings() });
      void refreshModels(true);
      void load();
    } catch (e) {
      toast('error', (e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const g = t?.measured.gpu;
  return (
    <div className="card space-y-3 p-5" id="settings-tuning">
      <div className="flex items-center justify-between"><div className="text-sm font-medium">Auto-tuning for hardware</div><button className="btn btn-ghost h-7 text-xs" onClick={() => void load()}>Update</button></div>
      {!t ? <div className="text-xs text-faint">Measuring...</div> : (
        <>
          <div className="grid gap-2 text-xs text-muted sm:grid-cols-3">
            <div className="rounded-md border border-line-soft p-2">GPU: <b className="text-text">{g ? g.name : 'not found'}</b>{g?.memTotalMiB ? <div>VRAM {g.memUsedMiB ?? '?'} / {g.memTotalMiB} MiB</div> : null}{g?.tempC != null && <div>{g.tempC} °C · loading {g.utilPct ?? '?'}%</div>}</div>
            <div className="rounded-md border border-line-soft p-2">RAM: <b className="text-text">{(t.measured.ram.free / 1024 ** 3).toFixed(1)} / {(t.measured.ram.total / 1024 ** 3).toFixed(1)} GB</b> free</div>
            <div className="rounded-md border border-line-soft p-2">Uploaded to Ollama: {t.measured.loaded.length ? t.measured.loaded.map((l) => <div key={l.name} className="font-mono text-text">{l.name} · {l.sizeVram != null && l.size ? `${Math.round((100 * l.sizeVram) / l.size)}% in VRAM` : '?'}</div>) : <b className="text-text">nothing</b>}</div>
          </div>
          {t.warnings.map((w) => <div key={w} className="text-xs text-warn">⚠ {w}</div>)}
          <div className="flex flex-wrap gap-2">
            {Object.entries(t.profiles).map(([k, p]) => (
              <button key={k} disabled={busy} className={`btn ${t.profile === k ? 'btn-primary' : ''}`} title={`keep_alive ${p.keepAlive}, context before ${p.maxCtx}${p.lowResourceMode ? ', gentle mode, background tasks on pause' : ''}`} onClick={() => void apply({ profile: k })}>{p.label}</button>
            ))}
            <button className="btn" disabled={busy || !t.measured.loaded.length} onClick={() => void api.tuningUnload().then((r) => (toast('ok', r.unloaded.length ? `Uploaded: ${r.unloaded.join(', ')}` : 'Nothing to upload'), load()))}>Unload models from memory</button>
          </div>
          {t.recommendations.length > 0 && (
            <table className="w-full text-xs">
              <thead className="text-faint"><tr><th className="text-left">Model</th><th>Now</th><th>Recommended</th><th className="text-left">Evaluation</th><th /></tr></thead>
              <tbody>
                {t.recommendations.map((r) => (
                  <tr key={r.model} className="text-muted">
                    <td className="font-mono text-text">{r.model}</td>
                    <td className="text-center">{r.current ?? 'by default'}</td>
                    <td className="text-center text-text">{r.recommended ?? '—'}</td>
                    <td className={r.fit === 'gpu' ? 'text-ok' : r.fit === 'spill' ? 'text-warn' : ''}>{r.note}</td>
                    <td>{r.recommended && r.recommended !== r.current && <button className="btn btn-ghost h-6 px-2 text-xs" disabled={busy} onClick={() => void apply({ model: r.model, numCtx: r.recommended! })}>Apply</button>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          <p className="text-xs text-faint">{t.note}</p>
        </>
      )}
    </div>
  );
}

/** Phase 105: voice mode. Speech recognition runs locally (whisper.cpp); speech output uses the voices of the OS. */
function VoiceCard({ s, setS }: CardProps) {
  const v = s.voice ?? { ttsVoice: '', rate: 1, autoSpeak: false, language: 'en' };
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([]);
  const [stt, setStt] = useState<Awaited<ReturnType<typeof api.voiceStatus>>['stt'] | null>(null);
  useEffect(() => {
    const syn = window.speechSynthesis;
    const upd = () => setVoices(syn?.getVoices() ?? []);
    upd();
    syn?.addEventListener?.('voiceschanged', upd);
    void api.voiceStatus().then((r) => setStt(r.stt)).catch(() => {});
    return () => syn?.removeEventListener?.('voiceschanged', upd);
  }, []);
  return (
    <div className="card space-y-3 p-5" id="settings-voice">
      <div className="text-sm font-medium">Voice mode</div>
      <p className="text-xs text-faint">The button with a microphone in the input field records sound only while it is active (hold or press twice) - the microphone will not turn on unless you press it. Local recognition: whisper.cpp on this PC, the entry is deleted immediately after recognition.</p>
      <div className={`text-xs ${stt?.ready ? 'text-ok' : 'text-warn'}`}>{!stt ? '…' : stt.ready ? 'Speech recognition is ready.' : `Recognition is not configured: ${[!stt.ffmpeg && 'ffmpeg', !stt.whisper && 'whisper.cpp', !stt.model && 'model whisper (.bin)'].filter(Boolean).join(', ')} - specify the paths above in “Tools”.`}</div>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Recognition language">
          <select className="input" value={v.language} onChange={(e) => setS({ ...s, voice: { ...v, language: e.target.value } })}>
            <option value="ru">Russian</option><option value="uk">Ukrainian</option><option value="en">English</option><option value="auto">Detect automatically</option>
          </select>
        </Field>
        <Field label="Voice acting" hint={voices.length ? `Votes in the system: ${voices.length}` : 'System voices are not available in this window'}>
          <select className="input" value={v.ttsVoice} onChange={(e) => setS({ ...s, voice: { ...v, ttsVoice: e.target.value } })}>
            <option value="">By language (system)</option>
            {voices.map((x) => <option key={x.name} value={x.name}>{x.name} · {x.lang}{x.localService ? '' : ' (online)'}</option>)}
          </select>
        </Field>
        <Field label={`Speech speed: ${v.rate.toFixed(1)}×`}>
          <input type="range" min={0.5} max={2} step={0.1} value={v.rate} onChange={(e) => setS({ ...s, voice: { ...v, rate: Number(e.target.value) } })} />
        </Field>
        <label className="flex items-center gap-2 self-end text-sm"><input type="checkbox" checked={v.autoSpeak} onChange={(e) => setS({ ...s, voice: { ...v, autoSpeak: e.target.checked } })} /> Speak answers automatically</label>
        <Field label="Panel Mode">
          <select className="input" value={v.mode ?? 'dictate'} onChange={(e) => setS({ ...s, voice: { ...v, mode: e.target.value as 'dictate' | 'talk' | 'command' } })}>
            <option value="dictate">Dictation in the field</option>
            <option value="talk">Conversation: answer out loud</option>
            <option value="command">Chat command</option>
          </select>
        </Field>
        <Field label={`Silence until the end of the sentence: ${v.silenceMs ?? 1400} ms`}>
          <input type="range" min={400} max={4000} step={100} value={v.silenceMs ?? 1400} onChange={(e) => setS({ ...s, voice: { ...v, silenceMs: Number(e.target.value) } })} />
        </Field>
        <label className="flex items-center gap-2 self-end text-sm"><input type="checkbox" checked={!!v.wake} onChange={(e) => setS({ ...s, voice: { ...v, wake: e.target.checked } })} /> Wait for the word “Carpet” (only while the panel is open)</label>
      </div>
      <div className="flex gap-2">
        <button className="btn" onClick={() => void import('../components/composer/BoostMenu').then((m) => m.speak('Kovrelon Studio voice check.', v))}>Check your voice</button>
        <button className="btn btn-ghost" onClick={() => window.speechSynthesis?.cancel()}>Stop</button>
      </div>
    </div>
  );
}

/** Phase 110: updates from GitHub Releases, verified by SHA-256, with a database backup first. */
function UpdatesCard({ s, setS }: CardProps) {
  const toast = useApp((st) => st.toast);
  const [r, setR] = useState<Awaited<ReturnType<typeof api.updatesCheck>> | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [got, setGot] = useState<Awaited<ReturnType<typeof api.updatesDownload>> | null>(null);
  const enabled = !!s.network?.updates;
  const check = async () => {
    setBusy('check');
    setErr(null);
    try {
      setR(await api.updatesCheck());
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(null);
    }
  };
  const download = async (rel: ReleaseInfo, asset: string) => {
    if (!(await confirmDialog({ title: `Download ${asset}?`, body: `Release ${rel.name}. A backup copy of the database will be made before downloading. The file will only be saved if its SHA-256 matches the published amount. The installer is not digitally signed - Windows SmartScreen may display a warning.`, okLabel: 'Download' }))) return;
    setBusy(asset);
    try {
      setGot(await api.updatesDownload(rel.tag, asset));
    } catch (e) {
      toast('error', (e as Error).message);
    } finally {
      setBusy(null);
    }
  };
  const d = desktop();
  return (
    <div className="card space-y-3 p-5" id="settings-updates">
      <div className="text-sm font-medium">Updates</div>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Channel">
          <select className="input" value={s.updateChannel ?? 'beta'} onChange={(e) => setS({ ...s, updateChannel: e.target.value as 'stable' | 'beta' })}>
            <option value="stable">Stable (no pre-releases)</option><option value="beta">Beta (including pre-releases)</option>
          </select>
        </Field>
        <Field label="Release repository">
          <input className="input font-mono" value={s.updateRepo ?? ''} onChange={(e) => setS({ ...s, updateRepo: e.target.value })} />
        </Field>
      </div>
      {!enabled && <p className="text-xs text-warn">Checking is disabled: enable “Check for updates” in the “Network” section and save.</p>}
      <div className="flex flex-wrap items-center gap-2">
        <button className="btn" disabled={!enabled || busy === 'check'} onClick={() => void check()}>{busy === 'check' ? 'I\'m checking...' : 'Check now'}</button>
        {r && <span className="text-xs text-muted">Installed {r.current}. {r.latest ? (r.newer ? <b className="text-ok">Available {r.latest.name}</b> : `Latest: ${r.latest.name} - no update needed`) : 'No releases'}</span>}
        {err && <span className="text-xs text-danger">{err}</span>}
      </div>
      {r?.latest && r.newer && (
        <div className="space-y-2 rounded-md border border-line-soft p-3 text-xs">
          <div className="max-h-40 overflow-auto whitespace-pre-wrap text-muted">{r.latest.notes || 'No description'}</div>
          {r.latest.assets.filter((a) => /\.(exe|zip)$/i.test(a.name)).map((a) => (
            <div key={a.id} className="flex items-center gap-2">
              <span className="min-w-0 flex-1 truncate font-mono">{a.name}</span>
              <span className="text-faint">{(a.size / 1024 ** 2).toFixed(1)} MB · {a.digest ? 'there is SHA-256' : 'sum from SHA256SUMS'}</span>
              <button className="btn btn-ghost h-6 px-2 text-xs" disabled={!!busy} onClick={() => void download(r.latest!, a.name)}>{busy === a.name ? 'Downloading...' : 'Download and check'}</button>
            </div>
          ))}
        </div>
      )}
      {got && (
        <div className="rounded-md border border-ok/40 bg-ok/10 p-2 text-xs">
          Downloaded and verified (SHA-256{got.sha256.slice(0, 16)}…): <span className="font-mono">{got.path}</span>. Database backup: {got.backup}.
          {d?.runInstaller ? <button className="btn btn-primary ml-2 h-6 px-2 text-xs" onClick={() => void d.runInstaller!(got.path)}>Run installer</button> : <span> Close Kovrelon and run the file manually.</span>}
          <div className="mt-1 text-faint">If the installation was unsuccessful: run the installer of the previous version and restore the database from the backup copy (section above).</div>
        </div>
      )}
    </div>
  );
}

function NetworkCard({ s, setS }: CardProps) {
  const n = s.network ?? { github: true, modelLibrary: true };
  return (
    <div className="card space-y-3 p-5">
      <div className="text-sm font-medium">Network</div>
      <p className="text-xs text-faint">Chats, memory and index always remain on this computer. Here you can turn off those few functions that go to the Internet.</p>
      <label className="flex items-start gap-2">
        <input type="checkbox" className="mt-1" checked={n.github} onChange={(e) => setS({ ...s, network: { ...n, github: e.target.checked } })} />
        <span><span className="text-sm">GitHub</span><br /><span className="text-xs text-faint">Login, list of repositories, tasks, pull request, git push and clone.</span></span>
      </label>
      <label className="flex items-start gap-2">
        <input type="checkbox" className="mt-1" checked={n.modelLibrary} onChange={(e) => setS({ ...s, network: { ...n, modelLibrary: e.target.checked } })} />
        <span><span className="text-sm">Loading Models</span><br /><span className="text-xs text-faint">Downloading models via Ollama from the ollama.com library.</span></span>
      </label>
      <label className="flex items-start gap-2">
        <input type="checkbox" className="mt-1" checked={!!n.web} onChange={(e) => setS({ ...s, network: { ...n, web: e.target.checked } })} />
        <span><span className="text-sm">Web Search and Research</span><br /><span className="text-xs text-faint">Provider, keys and levels are in the “Web Search” section. Search queries are sent to the selected provider.</span></span>
      </label>
      <label className="flex items-start gap-2">
        <input type="checkbox" className="mt-1" checked={!!n.updates} onChange={(e) => setS({ ...s, network: { ...n, updates: e.target.checked } })} />
        <span><span className="text-sm">Checking for updates</span><br /><span className="text-xs text-faint">Request a list of releases on GitHub (Updates section below). For a private repository, your GitHub login is used - the token does not leave the Kovrelon server.</span></span>
      </label>
    </div>
  );
}

function BackupsCard({ s, setS }: CardProps) {
  const toast = useApp((st) => st.toast);
  const [st, setSt] = useState<Awaited<ReturnType<typeof api.backups>> | null>(null);
  const [busy, setBusy] = useState(false);
  const load = () => api.backups().then(setSt).catch((e) => toast('error', (e as Error).message));
  useEffect(() => void load(), []);
  const make = async () => {
    setBusy(true);
    try {
      const b = await api.createBackup();
      toast('ok', `Copy created: ${b.name} (${bytes(b.bytes)})`);
      void load();
    } catch (e) {
      toast('error', (e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const restore = async (b: BackupInfo) => {
    if (!(await confirmDialog({ title: 'Restore from a copy?', body: `The next time you launch, all chats, memory and settings will be replaced with the content ${b.name}. The current database will be saved in the copies folder as “pre-restore”.`, danger: true, okLabel: 'Restore on restart' }))) return;
    await api.restoreBackup(b.name).then(() => toast('ok', 'The restoration will be performed the next time you start Kovrelon')).catch((e) => toast('error', (e as Error).message));
    void load();
  };
  const remove = async (b: BackupInfo) => {
    if (!(await confirmDialog({ title: 'Delete the copy?', body: b.name, danger: true, okLabel: 'Delete' }))) return;
    await api.deleteBackup(b.name).catch((e) => toast('error', (e as Error).message));
    void load();
  };
  return (
    <div className="card space-y-3 p-5">
      <div className="text-sm font-medium">Database backups</div>
      <p className="text-xs text-faint">A copy of the database (chat rooms, memory, index, settings) in a folder {st?.dir ?? 'data/backups'}. GitHub tokens are stored separately and are not included in the copy.</p>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Automatically every, hours" hint="0 - disabled">
          <input className="input" type="number" min={0} max={720} value={s.backupEveryHours ?? 24} onChange={(e) => setS({ ...s, backupEveryHours: Math.max(0, Math.round(Number(e.target.value) || 0)) })} />
        </Field>
        <Field label="Keep the latest copies">
          <input className="input" type="number" min={1} max={60} value={s.backupKeep ?? 7} onChange={(e) => setS({ ...s, backupKeep: Math.min(60, Math.max(1, Math.round(Number(e.target.value) || 1))) })} />
        </Field>
      </div>
      {st?.restorePending && (
        <div className="flex items-center gap-2 rounded-md border border-warn/40 bg-warn/10 px-3 py-2 text-xs">
          <span className="flex-1">Recovery awaits Kovrelon restart.</span>
          <button className="btn text-xs" onClick={() => api.cancelRestore().then(load)}>Cancel</button>
        </div>
      )}
      <button className="btn" onClick={make} disabled={busy || st?.enabled === false}>{busy ? 'I create...' : 'Create a copy now'}</button>
      {st && st.backups.length > 0 && (
        <div className="divide-y divide-line-soft rounded-md border border-line">
          {st.backups.map((b) => (
            <div key={b.name} className="flex items-center gap-2 px-3 py-2 text-xs">
              <span className="chip text-[10.5px]">{b.kind === 'auto' ? 'auto' : b.kind === 'manual' ? 'manually' : 'until recovery'}</span>
              <span className="min-w-0 flex-1 truncate" title={b.name}>{relTime(b.createdAt, s.language)} · {bytes(b.bytes)}</span>
              <button className="btn text-xs" onClick={() => restore(b)}>Restore</button>
              <button className="icon-btn" onClick={() => remove(b)} title="Delete copy">✕</button>
            </div>
          ))}
        </div>
      )}
      {st && st.backups.length === 0 && <p className="text-xs text-faint">No copies yet.</p>}
    </div>
  );
}
