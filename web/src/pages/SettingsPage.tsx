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
  { id: 'rtx4050-6gb', label: 'RTX 4050 Laptop · 6 ГБ' },
  { id: 'rtx3060-12gb', label: 'RTX 3060 · 12 ГБ' },
  { id: 'gpu-16gb', label: 'GPU 16 ГБ' },
  { id: 'gpu-24gb', label: 'GPU 24 ГБ' },
  { id: 'cpu-only', label: 'Только CPU' },
  { id: 'custom', label: 'Свой объём VRAM' },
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
          <Field label={t('settings.ollama')} hint={`Сейчас используется: ${settings?.effectiveOllamaUrl}. Kovrelon не меняет настройки самой Ollama.`}>
            <input className="input" value={s.ollamaUrl ?? ''} placeholder="http://127.0.0.1:11434" onChange={(e) => setS({ ...s, ollamaUrl: e.target.value })} />
          </Field>
          <Field label={t('settings.defaultModel')}>
            <select className="input" value={s.defaultModel ?? ''} onChange={(e) => setS({ ...s, defaultModel: e.target.value || null })}>
              <option value="">—</option>
              {models.filter((m) => m.profile?.capabilities.includes('completion')).map((m) => <option key={m.name}>{m.name}</option>)}
            </select>
          </Field>
          <Field label={t('settings.keepAlive')} hint="Сколько модель остаётся в памяти после ответа: 5m, 30s, 1h, 0 — выгружать сразу, -1 — навсегда.">
            <input className="input" value={String(s.keepAlive)} onChange={(e) => setS({ ...s, keepAlive: /^-?\d+$/.test(e.target.value) ? Number(e.target.value) : e.target.value })} />
          </Field>
        </div>
        <div className="card space-y-4 p-5">
          <Field label={t('settings.lang')}>
            <select className="input" value={s.language} onChange={(e) => setS({ ...s, language: e.target.value as Settings['language'] })}>
              <option value="ru">Русский</option><option value="uk">Українська</option><option value="en">English</option>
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
            <span><span className="text-sm">{t('settings.lowRes')}</span><br /><span className="text-xs text-faint">Отключает анимации и фоновый опрос статуса — меньше конкуренции с играми и инференсом.</span></span>
          </label>
          <Field label={t('settings.poll')}>
            <input type="number" min={0} max={600} className="input w-32" value={s.statusPollSeconds} onChange={(e) => setS({ ...s, statusPollSeconds: Math.max(0, Math.min(600, Number(e.target.value) || 0)) })} />
          </Field>
        </div>
        <div className="card space-y-4 p-5">
          <Field label="Оборудование (для подсказок по контексту и памяти)" hint="Это стартовая точка, а не замер: фактическое размещение модели видно в строке статуса после загрузки (GPU %).">
            <div className="flex gap-2">
              <select className="input" value={s.hardwarePreset ?? 'rtx3060-12gb'} onChange={(e) => setS({ ...s, hardwarePreset: e.target.value as Settings['hardwarePreset'] })}>
                {HW.map((h) => <option key={h.id} value={h.id}>{h.label}</option>)}
              </select>
              {s.hardwarePreset === 'custom' && <input type="number" min={0} max={256} className="input w-28" value={s.customVramGb ?? 8} onChange={(e) => setS({ ...s, customVramGb: Number(e.target.value) })} aria-label="VRAM, ГБ" />}
              <button
                className="btn shrink-0"
                title="Спросить nvidia-smi, сколько видеопамяти у карты. Пресет только выбирается в списке; сохраняется кнопкой «Сохранить»."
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
                Определить
              </button>
            </div>
          </Field>
        </div>
        <div className="card space-y-4 p-5">
          <div className="text-sm font-medium">Медиа и документы</div>
          <p className="-mt-2 text-xs text-faint">Пустое поле — искать программу в PATH. Пути проверяются на этом компьютере; файлы никуда не отправляются.</p>
          {(
            [
              ['ffmpegPath', 'FFmpeg (ffmpeg.exe)', 'C:\\ffmpeg\\bin\\ffmpeg.exe'],
              ['ffprobePath', 'FFprobe (ffprobe.exe)', 'C:\\ffmpeg\\bin\\ffprobe.exe'],
              ['whisperPath', 'whisper.cpp (whisper-cli.exe)', 'D:\\Kovrelon\\tools\\whisper\\whisper-cli.exe'],
              ['whisperModel', 'Модель whisper (ggml-*.bin)', 'D:\\Kovrelon\\tools\\whisper\\ggml-small.bin'],
              ['tesseractPath', 'Tesseract OCR (tesseract.exe)', 'C:\\Program Files\\Tesseract-OCR\\tesseract.exe'],
              ['nvidiaSmiPath', 'nvidia-smi (мониторинг GPU)', 'C:\\Windows\\System32\\nvidia-smi.exe'],
            ] as const
          ).map(([k, label, ph]) => (
            <Field key={k} label={label}>
              <input className="input" value={s[k] ?? ''} placeholder={ph} onChange={(e) => setS({ ...s, [k]: e.target.value })} />
            </Field>
          ))}
          <label className="flex items-start gap-3">
            <input type="checkbox" className="mt-1" checked={!!s.pauseBackground} onChange={(e) => setS({ ...s, pauseBackground: e.target.checked })} />
            <span><span className="text-sm">Приостановить фоновые задачи</span><br /><span className="text-xs text-faint">Перекодирование, анализ и транскрипция ждут в очереди — например, пока идёт игра или бенчмарк.</span></span>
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
          <div className="text-sm font-medium">Резервная копия настроек</div>
          <p className="text-xs text-faint">Экспорт содержит настройки приложения, свои пресеты и настройки моделей. Чаты, файлы и токены в него не входят.</p>
          <div className="flex flex-wrap gap-2">
            <a className="btn" href="/api/settings/export">Экспорт в JSON</a>
            <label className="btn cursor-pointer">
              Импорт…
              <input type="file" accept=".json,application/json" hidden onChange={async (e) => {
                const f = e.target.files?.[0];
                e.target.value = '';
                if (!f) return;
                try {
                  const r = await api.importSettings(JSON.parse(await f.text()));
                  toast('ok', `Импортировано: ${r.applied.join(', ') || 'ничего'}`);
                  await useApp.getState().init();
                } catch (err) {
                  toast('error', (err as Error).message);
                }
              }} />
            </label>
            <button className="btn" onClick={async () => {
              if (!(await confirmDialog({ title: 'Сбросить настройки приложения?', body: 'Адрес Ollama, тема, язык и другие параметры вернутся к значениям по умолчанию. Чаты и модели не затрагиваются.', danger: true, okLabel: 'Сбросить' }))) return;
              await api.resetSettings('app');
              await useApp.getState().init();
              toast('ok', 'Настройки сброшены');
            }}>Восстановить умолчания</button>
            <button className="btn" onClick={async () => {
              if (!(await confirmDialog({ title: 'Сбросить настройки всех моделей?', body: 'Удаляются умолчания моделей (temperature, num_ctx, уровень рассуждения…). Сами модели не удаляются.', danger: true, okLabel: 'Сбросить' }))) return;
              await api.resetSettings('models');
              await useApp.getState().refreshModels();
              toast('ok', 'Настройки моделей сброшены');
            }}>Сбросить пресеты моделей</button>
          </div>
        </div>
        </Sec>
        <div className="sticky bottom-0 -mx-1 flex justify-end bg-gradient-to-t from-bg via-bg/90 to-transparent px-1 pb-1 pt-4"><button className="btn btn-primary" onClick={save}>{t('settings.save')}</button></div>
    </SettingsLayout>
  );
}

/** Phase 127: categories on the left, search across all sections. */
const CATS: { id: string; title: string; words: string }[] = [
  { id: 'general', title: 'Основное', words: 'ollama адрес модель по умолчанию keep alive язык тема пути ffmpeg whisper tesseract nvidia-smi производительность опрос' },
  { id: 'appearance', title: 'Внешний вид', words: 'тема цвет масштаб пресет оформление' },
  { id: 'models', title: 'Модели и маршрутизация', words: 'маршрутизация модель задачи автонастройка vram профиль' },
  { id: 'providers', title: 'AI провайдеры', words: 'провайдер openai anthropic gemini grok ключ ollama локальные облачные свой сервер приватность лимит' },
  { id: 'verify', title: 'Проверка кода', words: 'компилятор заголовки sdk directx msvc' },
  { id: 'computer', title: 'Computer Use', words: 'компьютер окна экран монитор приложения управление снимки esc' },
  { id: 'web', title: 'Веб-поиск', words: 'google brave tavily serpapi searxng duckduckgo ключ исследование источники история' },
  { id: 'voice', title: 'Голос', words: 'голос whisper озвучивание' },
  { id: 'education', title: 'Учёба', words: 'учёба education classroom квиз google oauth' },
  { id: 'network', title: 'Сеть и приватность', words: 'сеть github загрузка моделей интернет приватность' },
  { id: 'backup', title: 'Резервные копии', words: 'резервные копии восстановление sqlite' },
  { id: 'updates', title: 'Обновления', words: 'обновления релизы установщик' },
  { id: 'data', title: 'Импорт и сброс', words: 'импорт экспорт сброс умолчания' },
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
      <nav className="side-scroll w-[230px] shrink-0 space-y-0.5 overflow-y-auto border-r border-line-soft p-3" aria-label="Категории настроек">
        <div className="relative mb-3">
          <Search size={13} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-faint" />
          <input className="input h-9 pl-8" placeholder="Поиск настроек" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Поиск настроек" />
        </div>
        {CATS.map((c) => <button key={c.id} className="nav-item h-9 text-[13px]" aria-current={!q && cat === c.id ? 'page' : undefined} onClick={() => (setQ(''), setCat(c.id))}>{c.title}</button>)}
      </nav>
      <div className="min-w-0 flex-1 overflow-y-auto p-6">
        <div className="mx-auto max-w-3xl space-y-4">
          <h1 className="text-xl font-semibold">{q ? `Поиск: «${q}»` : CATS.find((c) => c.id === cat)?.title}</h1>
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
  { id: 'graphite', label: 'Графит', swatch: ['#0e0e10', '#9aa0b2'] },
  { id: 'midnight', label: 'Полночь', swatch: ['#070b14', '#6366f1'] },
  { id: 'aurora', label: 'Аврора', swatch: ['#071012', '#2dd4bf'] },
  { id: 'paper', label: 'Бумага (светлая)', swatch: ['#f6f3ec', '#8b5cf6'] },
];

function AppearanceCard({ s, setS }: { s: Settings; setS: (patch: Partial<Settings>) => void }) {
  const scale = s.uiScale ?? 1;
  return (
    <div className="card space-y-4 p-5">
      <div className="text-sm font-medium">Оформление</div>
      <Field label="Набор цветов" hint="Меняет фон и панели. «Бумага» — светлый вариант; остальные — тёмные. Изменения сохраняются сразу.">
        <div className="flex flex-wrap gap-2">
          {PRESETS.map((p) => (
            <button key={p.id} className={`btn ${(s.themePreset ?? 'nexus') === p.id ? 'btn-primary' : ''}`} aria-pressed={(s.themePreset ?? 'nexus') === p.id} onClick={() => setS({ themePreset: p.id })}>
              <span className="inline-block h-3 w-3 rounded-full border border-line" style={{ background: `linear-gradient(135deg, ${p.swatch[0]} 50%, ${p.swatch[1]} 50%)` }} />
              {p.label}
            </button>
          ))}
        </div>
      </Field>
      <Field label={`Масштаб интерфейса: ${Math.round(scale * 100)}%`} hint="Для 2K и 4K мониторов с масштабом Windows 100% удобно 125–150%.">
        <div className="flex items-center gap-2">
          <input type="range" className="slider flex-1" min={0.75} max={2} step={0.05} value={scale} onChange={(e) => setS({ uiScale: Number(e.target.value) })} aria-label="Масштаб интерфейса" />
          {[1, 1.25, 1.5].map((v) => <button key={v} className={`btn text-xs ${scale === v ? 'btn-primary' : ''}`} onClick={() => setS({ uiScale: v })}>{v * 100}%</button>)}
        </div>
      </Field>
    </div>
  );
}

const TASKS: { id: RouteTask; label: string; hint: string }[] = [
  { id: 'general', label: 'Обычный чат', hint: 'режимы Chat и Media' },
  { id: 'code', label: 'Код', hint: 'режимы Code и Build' },
  { id: 'plan', label: 'Планирование', hint: 'режим Plan' },
  { id: 'review', label: 'Ревью', hint: 'режимы Review и Optimization' },
  { id: 'vision', label: 'Изображения', hint: 'режим Vision или сообщение с картинкой' },
  { id: 'verify', label: 'Проверка кода', hint: 'кнопка «Проверить код»' },
];

function RoutingCard({ s, setS }: CardProps) {
  const models = useApp((st) => st.models);
  const r = s.routing ?? { enabled: false, unloadOthers: false, models: {} };
  const set = (patch: Partial<typeof r>) => setS({ ...s, routing: { ...r, ...patch } });
  const chatModels = models.filter((m) => m.profile?.capabilities.includes('completion'));
  return (
    <div className="card space-y-4 p-5">
      <div className="text-sm font-medium">Выбор модели по задаче</div>
      <label className="flex items-start gap-2">
        <input type="checkbox" className="mt-1" checked={r.enabled} onChange={(e) => set({ enabled: e.target.checked })} />
        <span><span className="text-sm">Подбирать модель по режиму</span><br /><span className="text-xs text-faint">Если для задачи указана модель, ответ в этом режиме даёт она. Если её нет в Ollama, остаётся модель чата, а в ответе появляется пометка.</span></span>
      </label>
      {r.enabled && (
        <>
          <div className="grid gap-3 sm:grid-cols-2">
            {TASKS.map((t) => (
              <Field key={t.id} label={t.label} hint={t.hint}>
                <select className="input" value={r.models[t.id] ?? ''} onChange={(e) => set({ models: { ...r.models, [t.id]: e.target.value || undefined } })}>
                  <option value="">модель чата</option>
                  {chatModels.map((m) => <option key={m.name}>{m.name}</option>)}
                </select>
              </Field>
            ))}
          </div>
          <label className="flex items-start gap-2">
            <input type="checkbox" className="mt-1" checked={r.unloadOthers} onChange={(e) => set({ unloadOthers: e.target.checked })} />
            <span><span className="text-sm">Выгружать другие модели при переключении</span><br /><span className="text-xs text-faint">Освобождает видеопамять (полезно на 6 ГБ), но следующая смена модели займёт время на загрузку.</span></span>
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
      <div className="text-sm font-medium">Проверка кода</div>
      <p className="text-xs text-faint">Код из ответов только проверяется компилятором на синтаксис (без запуска). Найденные инструменты:</p>
      {err && <p className="text-xs text-danger">{err}</p>}
      {caps && (
        <div className="flex flex-wrap gap-1.5">
          {Object.entries(caps.tools).map(([k, v]) => <span key={k} className={`chip text-[11px] ${v ? 'text-ok' : 'text-faint'}`} title={v ?? 'не найден'}>{k}: {v ? 'есть' : 'нет'}</span>)}
        </div>
      )}
      {caps && <p className="text-xs text-muted">{caps.sdk ? `Заголовки DirectX: ${caps.sdk.source}${caps.sdk.version ? ` ${caps.sdk.version}` : ''}, ${caps.sdk.interfaces} интерфейсов из ${caps.sdk.headers.length} файлов.` : 'Заголовки Windows SDK не найдены: проверка DirectX-методов выдаёт только гипотезы.'}</p>}
      <Field label="Дополнительные папки заголовков" hint="По одной на строку, например C:\Program Files (x86)\Windows Kits\10\Include\10.0.22621.0\um. Читаются только .h файлы.">
        <textarea className="input min-h-[64px] font-mono text-xs" value={dirs} onChange={(e) => setS({ ...s, verifyIncludeDirs: e.target.value.split(/\r?\n/).map((x) => x.trim()).filter(Boolean) })} />
      </Field>
      <button className="btn text-xs" onClick={load}>Проверить снова</button>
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
      <div className="text-sm font-medium">Веб-поиск и исследования</div>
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
      <div className="text-sm font-medium">Движок контекста</div>
      <p className="text-xs text-faint">Kovrelon сам подбирает размер контекста и размещение модели между GPU и RAM по измеренной памяти, сжимает старую историю, продолжает оборванные ответы и восстанавливается после сбоя раннера. Подробности по каждому ответу — в кольце контекста рядом с кнопкой отправки.</p>
      <label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={ce.enabled} onChange={(e) => set({ enabled: e.target.checked })} /> Включён (выключение возвращает прежнюю схему с потолком контекста)</label>
      <label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={ce.smartTools} onChange={(e) => set({ smartTools: e.target.checked })} /> Умный выбор инструментов: в обычном чате передавать только нужные группы</label>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Профиль по умолчанию" hint="Для модели без своего профиля (свой профиль задаётся в кольце контекста).">
          <select className="input" value={ce.defaultProfile} onChange={(e) => set({ defaultProfile: e.target.value as typeof ce.defaultProfile })}>
            <option value="auto">Auto</option><option value="eco">Eco</option><option value="fast">Fast</option><option value="balanced">Balanced</option><option value="deep">Deep Reasoning</option><option value="long">Long Context</option>
          </select>
        </Field>
        <Field label="Автосжатие при заполнении, %" hint="Когда история занимает эту долю контекста, старая часть сжимается в краткое содержание.">
          <input className="input" type="number" min={50} max={95} value={ce.autoCompactPercent} onChange={(e) => set({ autoCompactPercent: num(e.target.value, 50, 95, 80) })} />
        </Field>
        <Field label="Автопродолжение оборванного ответа, раз" hint="0 — выключено.">
          <input className="input" type="number" min={0} max={5} value={ce.autoContinue} onChange={(e) => set({ autoContinue: num(e.target.value, 0, 5, 3) })} />
        </Field>
        <Field label="Повторов после сбоя раннера" hint="Каждый повтор — с более безопасной конфигурацией; уже выполненные действия инструментов не повторяются.">
          <input className="input" type="number" min={0} max={3} value={ce.maxRecoveries} onChange={(e) => set({ maxRecoveries: num(e.target.value, 0, 3, 2) })} />
        </Field>
        <Field label="Запас свободной VRAM, МиБ" hint="Оставляется свободным для драйвера, рабочего стола и ядер CUDA.">
          <input className="input" type="number" min={256} max={8192} step={128} value={ce.vramReserveMb} onChange={(e) => set({ vramReserveMb: num(e.target.value, 256, 8192, 1024) })} />
        </Field>
        <Field label="Запас свободной RAM, МиБ">
          <input className="input" type="number" min={512} max={32768} step={256} value={ce.ramReserveMb} onChange={(e) => set({ ramReserveMb: num(e.target.value, 512, 32768, 3072) })} />
        </Field>
        <Field label="KV-кэш на сервере Ollama" hint="Что задано в OLLAMA_KV_CACHE_TYPE. Kovrelon не меняет переменные Ollama — только учитывает их в оценке.">
          <select className="input" value={ce.kvCacheType} onChange={(e) => set({ kvCacheType: e.target.value as typeof ce.kvCacheType })}><option value="f16">f16 (по умолчанию)</option><option value="q8_0">q8_0</option><option value="q4_0">q4_0</option></select>
        </Field>
        <Field label="Flash Attention на сервере Ollama" hint="Что задано в OLLAMA_FLASH_ATTENTION. «Неизвестно» — оценка с запасом. Kovrelon его не включает.">
          <select className="input" value={ce.flashAttention} onChange={(e) => set({ flashAttention: e.target.value as typeof ce.flashAttention })}><option value="unknown">Неизвестно</option><option value="on">Включён</option><option value="off">Выключен</option></select>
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
      toast('ok', b.profile ? `Профиль «${t?.profiles[b.profile]?.label}» применён` : `${b.model}: контекст по умолчанию ${b.numCtx}`);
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
      <div className="flex items-center justify-between"><div className="text-sm font-medium">Автонастройка под железо</div><button className="btn btn-ghost h-7 text-xs" onClick={() => void load()}>Обновить</button></div>
      {!t ? <div className="text-xs text-faint">Измеряю…</div> : (
        <>
          <div className="grid gap-2 text-xs text-muted sm:grid-cols-3">
            <div className="rounded-md border border-line-soft p-2">GPU: <b className="text-text">{g ? g.name : 'не найден'}</b>{g?.memTotalMiB ? <div>VRAM {g.memUsedMiB ?? '?'} / {g.memTotalMiB} МиБ</div> : null}{g?.tempC != null && <div>{g.tempC} °C · загрузка {g.utilPct ?? '?'}%</div>}</div>
            <div className="rounded-md border border-line-soft p-2">ОЗУ: <b className="text-text">{(t.measured.ram.free / 1024 ** 3).toFixed(1)} / {(t.measured.ram.total / 1024 ** 3).toFixed(1)} ГБ</b> свободно</div>
            <div className="rounded-md border border-line-soft p-2">Загружено в Ollama: {t.measured.loaded.length ? t.measured.loaded.map((l) => <div key={l.name} className="font-mono text-text">{l.name} · {l.sizeVram != null && l.size ? `${Math.round((100 * l.sizeVram) / l.size)}% в VRAM` : '?'}</div>) : <b className="text-text">ничего</b>}</div>
          </div>
          {t.warnings.map((w) => <div key={w} className="text-xs text-warn">⚠ {w}</div>)}
          <div className="flex flex-wrap gap-2">
            {Object.entries(t.profiles).map(([k, p]) => (
              <button key={k} disabled={busy} className={`btn ${t.profile === k ? 'btn-primary' : ''}`} title={`keep_alive ${p.keepAlive}, контекст до ${p.maxCtx}${p.lowResourceMode ? ', щадящий режим, фоновые задачи на паузе' : ''}`} onClick={() => void apply({ profile: k })}>{p.label}</button>
            ))}
            <button className="btn" disabled={busy || !t.measured.loaded.length} onClick={() => void api.tuningUnload().then((r) => (toast('ok', r.unloaded.length ? `Выгружено: ${r.unloaded.join(', ')}` : 'Нечего выгружать'), load()))}>Выгрузить модели из памяти</button>
          </div>
          {t.recommendations.length > 0 && (
            <table className="w-full text-xs">
              <thead className="text-faint"><tr><th className="text-left">Модель</th><th>Сейчас</th><th>Рекомендуется</th><th className="text-left">Оценка</th><th /></tr></thead>
              <tbody>
                {t.recommendations.map((r) => (
                  <tr key={r.model} className="text-muted">
                    <td className="font-mono text-text">{r.model}</td>
                    <td className="text-center">{r.current ?? 'по умолч.'}</td>
                    <td className="text-center text-text">{r.recommended ?? '—'}</td>
                    <td className={r.fit === 'gpu' ? 'text-ok' : r.fit === 'spill' ? 'text-warn' : ''}>{r.note}</td>
                    <td>{r.recommended && r.recommended !== r.current && <button className="btn btn-ghost h-6 px-2 text-xs" disabled={busy} onClick={() => void apply({ model: r.model, numCtx: r.recommended! })}>Применить</button>}</td>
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
  const v = s.voice ?? { ttsVoice: '', rate: 1, autoSpeak: false, language: 'ru' };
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
      <div className="text-sm font-medium">Голосовой режим</div>
      <p className="text-xs text-faint">Кнопка с микрофоном в поле ввода записывает звук только пока она активна (удерживайте или нажмите дважды) — без вашего нажатия микрофон не включается. Распознавание локальное: whisper.cpp на этом ПК, запись удаляется сразу после распознавания.</p>
      <div className={`text-xs ${stt?.ready ? 'text-ok' : 'text-warn'}`}>{!stt ? '…' : stt.ready ? 'Распознавание речи готово.' : `Распознавание не настроено: ${[!stt.ffmpeg && 'ffmpeg', !stt.whisper && 'whisper.cpp', !stt.model && 'модель whisper (.bin)'].filter(Boolean).join(', ')} — укажите пути выше в «Инструменты».`}</div>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Язык распознавания">
          <select className="input" value={v.language} onChange={(e) => setS({ ...s, voice: { ...v, language: e.target.value } })}>
            <option value="ru">Русский</option><option value="uk">Українська</option><option value="en">English</option><option value="auto">Определять автоматически</option>
          </select>
        </Field>
        <Field label="Голос озвучки" hint={voices.length ? `Голосов в системе: ${voices.length}` : 'Голоса системы недоступны в этом окне'}>
          <select className="input" value={v.ttsVoice} onChange={(e) => setS({ ...s, voice: { ...v, ttsVoice: e.target.value } })}>
            <option value="">По языку (системный)</option>
            {voices.map((x) => <option key={x.name} value={x.name}>{x.name} · {x.lang}{x.localService ? '' : ' (онлайн)'}</option>)}
          </select>
        </Field>
        <Field label={`Скорость речи: ${v.rate.toFixed(1)}×`}>
          <input type="range" min={0.5} max={2} step={0.1} value={v.rate} onChange={(e) => setS({ ...s, voice: { ...v, rate: Number(e.target.value) } })} />
        </Field>
        <label className="flex items-center gap-2 self-end text-sm"><input type="checkbox" checked={v.autoSpeak} onChange={(e) => setS({ ...s, voice: { ...v, autoSpeak: e.target.checked } })} /> Озвучивать ответы автоматически</label>
        <Field label="Режим панели">
          <select className="input" value={v.mode ?? 'dictate'} onChange={(e) => setS({ ...s, voice: { ...v, mode: e.target.value as 'dictate' | 'talk' | 'command' } })}>
            <option value="dictate">Диктовка в поле</option>
            <option value="talk">Разговор: ответ вслух</option>
            <option value="command">Команда в чат</option>
          </select>
        </Field>
        <Field label={`Тишина до конца фразы: ${v.silenceMs ?? 1400} мс`}>
          <input type="range" min={400} max={4000} step={100} value={v.silenceMs ?? 1400} onChange={(e) => setS({ ...s, voice: { ...v, silenceMs: Number(e.target.value) } })} />
        </Field>
        <label className="flex items-center gap-2 self-end text-sm"><input type="checkbox" checked={!!v.wake} onChange={(e) => setS({ ...s, voice: { ...v, wake: e.target.checked } })} /> Ждать слово «Коврелон» (только пока открыта панель)</label>
      </div>
      <div className="flex gap-2">
        <button className="btn" onClick={() => void import('../components/composer/BoostMenu').then((m) => m.speak('Проверка голоса Kovrelon Studio.', v))}>Проверить голос</button>
        <button className="btn btn-ghost" onClick={() => window.speechSynthesis?.cancel()}>Остановить</button>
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
    if (!(await confirmDialog({ title: `Скачать ${asset}?`, body: `Релиз ${rel.name}. Перед скачиванием будет сделана резервная копия базы. Файл сохранится, только если его SHA-256 совпадёт с опубликованной суммой. Установщик не подписан цифровой подписью — Windows SmartScreen может показать предупреждение.`, okLabel: 'Скачать' }))) return;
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
      <div className="text-sm font-medium">Обновления</div>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Канал">
          <select className="input" value={s.updateChannel ?? 'beta'} onChange={(e) => setS({ ...s, updateChannel: e.target.value as 'stable' | 'beta' })}>
            <option value="stable">Стабильный (без пре-релизов)</option><option value="beta">Бета (включая пре-релизы)</option>
          </select>
        </Field>
        <Field label="Репозиторий релизов">
          <input className="input font-mono" value={s.updateRepo ?? ''} onChange={(e) => setS({ ...s, updateRepo: e.target.value })} />
        </Field>
      </div>
      {!enabled && <p className="text-xs text-warn">Проверка выключена: включите «Проверка обновлений» в разделе «Сеть» и сохраните.</p>}
      <div className="flex flex-wrap items-center gap-2">
        <button className="btn" disabled={!enabled || busy === 'check'} onClick={() => void check()}>{busy === 'check' ? 'Проверяю…' : 'Проверить сейчас'}</button>
        {r && <span className="text-xs text-muted">Установлено {r.current}. {r.latest ? (r.newer ? <b className="text-ok">Доступна {r.latest.name}</b> : `Последняя: ${r.latest.name} — обновление не нужно`) : 'Релизов нет'}</span>}
        {err && <span className="text-xs text-danger">{err}</span>}
      </div>
      {r?.latest && r.newer && (
        <div className="space-y-2 rounded-md border border-line-soft p-3 text-xs">
          <div className="max-h-40 overflow-auto whitespace-pre-wrap text-muted">{r.latest.notes || 'Без описания'}</div>
          {r.latest.assets.filter((a) => /\.(exe|zip)$/i.test(a.name)).map((a) => (
            <div key={a.id} className="flex items-center gap-2">
              <span className="min-w-0 flex-1 truncate font-mono">{a.name}</span>
              <span className="text-faint">{(a.size / 1024 ** 2).toFixed(1)} МБ · {a.digest ? 'есть SHA-256' : 'сумма из SHA256SUMS'}</span>
              <button className="btn btn-ghost h-6 px-2 text-xs" disabled={!!busy} onClick={() => void download(r.latest!, a.name)}>{busy === a.name ? 'Скачиваю…' : 'Скачать и проверить'}</button>
            </div>
          ))}
        </div>
      )}
      {got && (
        <div className="rounded-md border border-ok/40 bg-ok/10 p-2 text-xs">
          Скачано и проверено (SHA-256 {got.sha256.slice(0, 16)}…): <span className="font-mono">{got.path}</span>. Резервная копия базы: {got.backup}.
          {d?.runInstaller ? <button className="btn btn-primary ml-2 h-6 px-2 text-xs" onClick={() => void d.runInstaller!(got.path)}>Запустить установщик</button> : <span> Закройте Kovrelon и запустите файл вручную.</span>}
          <div className="mt-1 text-faint">Если установка не удалась: запустите установщик прошлой версии и восстановите базу из резервной копии (раздел выше).</div>
        </div>
      )}
    </div>
  );
}

function NetworkCard({ s, setS }: CardProps) {
  const n = s.network ?? { github: true, modelLibrary: true };
  return (
    <div className="card space-y-3 p-5">
      <div className="text-sm font-medium">Сеть</div>
      <p className="text-xs text-faint">Чаты, память и индекс всегда остаются на этом компьютере. Здесь можно выключить и те немногие функции, что ходят в интернет.</p>
      <label className="flex items-start gap-2">
        <input type="checkbox" className="mt-1" checked={n.github} onChange={(e) => setS({ ...s, network: { ...n, github: e.target.checked } })} />
        <span><span className="text-sm">GitHub</span><br /><span className="text-xs text-faint">Вход, список репозиториев, задачи, pull request, git push и clone.</span></span>
      </label>
      <label className="flex items-start gap-2">
        <input type="checkbox" className="mt-1" checked={n.modelLibrary} onChange={(e) => setS({ ...s, network: { ...n, modelLibrary: e.target.checked } })} />
        <span><span className="text-sm">Загрузка моделей</span><br /><span className="text-xs text-faint">Скачивание моделей через Ollama из библиотеки ollama.com.</span></span>
      </label>
      <label className="flex items-start gap-2">
        <input type="checkbox" className="mt-1" checked={!!n.web} onChange={(e) => setS({ ...s, network: { ...n, web: e.target.checked } })} />
        <span><span className="text-sm">Веб-поиск и исследования</span><br /><span className="text-xs text-faint">Провайдер, ключи и уровни — в разделе «Веб-поиск». Поисковые запросы уходят выбранному провайдеру.</span></span>
      </label>
      <label className="flex items-start gap-2">
        <input type="checkbox" className="mt-1" checked={!!n.updates} onChange={(e) => setS({ ...s, network: { ...n, updates: e.target.checked } })} />
        <span><span className="text-sm">Проверка обновлений</span><br /><span className="text-xs text-faint">Запрос списка релизов на GitHub (раздел «Обновления» ниже). Для приватного репозитория используется ваш вход в GitHub — токен не покидает сервер Kovrelon.</span></span>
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
      toast('ok', `Копия создана: ${b.name} (${bytes(b.bytes)})`);
      void load();
    } catch (e) {
      toast('error', (e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const restore = async (b: BackupInfo) => {
    if (!(await confirmDialog({ title: 'Восстановить из копии?', body: `При следующем запуске все чаты, память и настройки будут заменены содержимым ${b.name}. Текущая база сохранится в папке копий как «pre-restore».`, danger: true, okLabel: 'Восстановить при перезапуске' }))) return;
    await api.restoreBackup(b.name).then(() => toast('ok', 'Восстановление выполнится при следующем запуске Kovrelon')).catch((e) => toast('error', (e as Error).message));
    void load();
  };
  const remove = async (b: BackupInfo) => {
    if (!(await confirmDialog({ title: 'Удалить копию?', body: b.name, danger: true, okLabel: 'Удалить' }))) return;
    await api.deleteBackup(b.name).catch((e) => toast('error', (e as Error).message));
    void load();
  };
  return (
    <div className="card space-y-3 p-5">
      <div className="text-sm font-medium">Резервные копии базы</div>
      <p className="text-xs text-faint">Копия базы (чаты, память, индекс, настройки) в папке {st?.dir ?? 'data/backups'}. Токены GitHub хранятся отдельно и в копию не входят.</p>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Автоматически каждые, часов" hint="0 — выключено">
          <input className="input" type="number" min={0} max={720} value={s.backupEveryHours ?? 24} onChange={(e) => setS({ ...s, backupEveryHours: Math.max(0, Math.round(Number(e.target.value) || 0)) })} />
        </Field>
        <Field label="Хранить последних копий">
          <input className="input" type="number" min={1} max={60} value={s.backupKeep ?? 7} onChange={(e) => setS({ ...s, backupKeep: Math.min(60, Math.max(1, Math.round(Number(e.target.value) || 1))) })} />
        </Field>
      </div>
      {st?.restorePending && (
        <div className="flex items-center gap-2 rounded-md border border-warn/40 bg-warn/10 px-3 py-2 text-xs">
          <span className="flex-1">Восстановление ждёт перезапуска Kovrelon.</span>
          <button className="btn text-xs" onClick={() => api.cancelRestore().then(load)}>Отменить</button>
        </div>
      )}
      <button className="btn" onClick={make} disabled={busy || st?.enabled === false}>{busy ? 'Создаю…' : 'Создать копию сейчас'}</button>
      {st && st.backups.length > 0 && (
        <div className="divide-y divide-line-soft rounded-md border border-line">
          {st.backups.map((b) => (
            <div key={b.name} className="flex items-center gap-2 px-3 py-2 text-xs">
              <span className="chip text-[10.5px]">{b.kind === 'auto' ? 'авто' : b.kind === 'manual' ? 'вручную' : 'до восстановления'}</span>
              <span className="min-w-0 flex-1 truncate" title={b.name}>{relTime(b.createdAt, s.language)} · {bytes(b.bytes)}</span>
              <button className="btn text-xs" onClick={() => restore(b)}>Восстановить</button>
              <button className="icon-btn" onClick={() => remove(b)} title="Удалить копию">✕</button>
            </div>
          ))}
        </div>
      )}
      {st && st.backups.length === 0 && <p className="text-xs text-faint">Копий пока нет.</p>}
    </div>
  );
}
