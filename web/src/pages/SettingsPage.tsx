import { useEffect, useState } from 'react';
import { useApp } from '../store';
import { useT } from '../lib/i18n';
import { api, type BackupInfo, type RouteTask, type Settings, type ThemePreset } from '../lib/api';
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
  useEffect(() => setS(settings), [settings]);
  if (!s) return null;
  const save = async () => {
    try {
      await saveSettings({ ollamaUrl: s.ollamaUrl || undefined, language: s.language, theme: s.theme, accent: s.accent, keepAlive: s.keepAlive, lowResourceMode: s.lowResourceMode, statusPollSeconds: s.statusPollSeconds, defaultModel: s.defaultModel, ffmpegPath: s.ffmpegPath ?? '', ffprobePath: s.ffprobePath ?? '', whisperPath: s.whisperPath ?? '', whisperModel: s.whisperModel ?? '', tesseractPath: s.tesseractPath ?? '', nvidiaSmiPath: s.nvidiaSmiPath ?? '', pauseBackground: !!s.pauseBackground, hardwarePreset: s.hardwarePreset, customVramGb: s.customVramGb, themePreset: s.themePreset, uiScale: s.uiScale, routing: s.routing, network: s.network, verifyIncludeDirs: s.verifyIncludeDirs, backupEveryHours: s.backupEveryHours, backupKeep: s.backupKeep, computerUse: s.computerUse });
      toast('ok', t('settings.saved'));
    } catch (e) {
      toast('error', (e as Error).message);
    }
  };
  return (
    <div className="flex-1 overflow-y-auto bg-bg p-6">
      <div className="mx-auto max-w-2xl space-y-4">
        <h1 className="text-xl font-semibold">{t('settings.title')}</h1>
        <div className="card space-y-4 p-5">
          <Field label={t('settings.ollama')} hint={`Сейчас используется: ${settings?.effectiveOllamaUrl}. Nexus не меняет настройки самой Ollama.`}>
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
              {(['dark', 'light'] as const).map((th) => <button key={th} className={`btn ${s.theme === th ? 'btn-primary' : ''}`} onClick={() => setS({ ...s, theme: th })}>{t(th === 'dark' ? 'settings.dark' : 'settings.light')}</button>)}
            </div>
          </Field>
          <Field label={t('settings.accent')}>
            <div className="flex items-center gap-2">
              {ACCENTS.map((a) => <button key={a} aria-label={a} onClick={() => setS({ ...s, accent: a })} className={`h-7 w-7 rounded-full border-2 ${s.accent === a ? 'border-text' : 'border-transparent'}`} style={{ background: a }} />)}
              <input type="color" value={s.accent} onChange={(e) => setS({ ...s, accent: e.target.value })} className="h-7 w-10 cursor-pointer bg-transparent" />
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
              ['whisperPath', 'whisper.cpp (whisper-cli.exe)', 'D:\\NexusAI\\tools\\whisper\\whisper-cli.exe'],
              ['whisperModel', 'Модель whisper (ggml-*.bin)', 'D:\\NexusAI\\tools\\whisper\\ggml-small.bin'],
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
        <AppearanceCard s={s} setS={setS} />
        <RoutingCard s={s} setS={setS} />
        <VerifyCard s={s} setS={setS} />
        <ComputerUseCard s={s} setS={setS} />
        <NetworkCard s={s} setS={setS} />
        <BackupsCard s={s} setS={setS} />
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
        <button className="btn btn-primary" onClick={save}>{t('settings.save')}</button>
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
  { id: 'nexus', label: 'Nexus', swatch: ['#0a0b0e', '#8b5cf6'] },
  { id: 'graphite', label: 'Графит', swatch: ['#0e0e10', '#9aa0b2'] },
  { id: 'midnight', label: 'Полночь', swatch: ['#070b14', '#6366f1'] },
  { id: 'aurora', label: 'Аврора', swatch: ['#071012', '#2dd4bf'] },
  { id: 'paper', label: 'Бумага (светлая)', swatch: ['#f6f3ec', '#8b5cf6'] },
];

function AppearanceCard({ s, setS }: CardProps) {
  const scale = s.uiScale ?? 1;
  return (
    <div className="card space-y-4 p-5">
      <div className="text-sm font-medium">Оформление</div>
      <Field label="Набор цветов" hint="Меняет фон и панели. «Бумага» — светлый вариант; остальные — тёмные. Применяется после «Сохранить».">
        <div className="flex flex-wrap gap-2">
          {PRESETS.map((p) => (
            <button key={p.id} className={`btn ${(s.themePreset ?? 'nexus') === p.id ? 'btn-primary' : ''}`} aria-pressed={(s.themePreset ?? 'nexus') === p.id} onClick={() => setS({ ...s, themePreset: p.id })}>
              <span className="inline-block h-3 w-3 rounded-full border border-line" style={{ background: `linear-gradient(135deg, ${p.swatch[0]} 50%, ${p.swatch[1]} 50%)` }} />
              {p.label}
            </button>
          ))}
        </div>
      </Field>
      <Field label={`Масштаб интерфейса: ${Math.round(scale * 100)}%`} hint="Для 2K и 4K мониторов с масштабом Windows 100% удобно 125–150%.">
        <div className="flex items-center gap-2">
          <input type="range" className="slider flex-1" min={0.75} max={2} step={0.05} value={scale} onChange={(e) => setS({ ...s, uiScale: Number(e.target.value) })} aria-label="Масштаб интерфейса" />
          {[1, 1.25, 1.5].map((v) => <button key={v} className={`btn text-xs ${scale === v ? 'btn-primary' : ''}`} onClick={() => setS({ ...s, uiScale: v })}>{v * 100}%</button>)}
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

function ComputerUseCard({ s, setS }: CardProps) {
  const { toast, saveSettings } = useApp();
  const cu = s.computerUse ?? { enabled: false, confirm: 'task' as const };
  const [st, setSt] = useState<Awaited<ReturnType<typeof api.cuStatus>> | null>(null);
  const [check, setCheck] = useState<Awaited<ReturnType<typeof api.cuCheck>> | null>(null);
  const [busy, setBusy] = useState(false);
  const load = () => api.cuStatus().then(setSt).catch(() => setSt(null));
  useEffect(() => void load(), []);
  const avail = st?.chat?.available ?? st?.available;
  // The switch is applied at once (not only on «Сохранить»): it decides whether the next answer may offer computer tools.
  const apply = async (next: typeof cu) => {
    setS({ ...s, computerUse: next });
    try {
      await saveSettings({ computerUse: next });
      toast('ok', next.enabled ? 'Computer Use в чате включён' : 'Computer Use выключен');
    } catch (e) {
      toast('error', (e as Error).message);
    }
  };
  const test = async () => {
    setBusy(true);
    try {
      setCheck(await api.cuCheck());
    } catch (e) {
      setCheck({ ok: false, ms: 0, windows: 0, reason: (e as Error).message });
    } finally {
      setBusy(false);
    }
  };
  const forget = async (conversationId?: string) => {
    await api.cuRevoke(conversationId).catch((e) => toast('error', (e as Error).message));
    void load();
  };
  const chats = st?.chat?.chats ?? [];
  return (
    <div className="card space-y-3 p-5" id="settings-computer-use">
      <div className="flex items-center justify-between gap-2">
        <div className="text-sm font-medium">Computer Use в чате</div>
        <span className={`rounded-full px-2 py-0.5 text-[11px] ${avail?.ok ? 'bg-emerald-500/15 text-emerald-400' : 'bg-amber-500/15 text-amber-400'}`}>{avail ? (avail.ok ? 'доступен в этой системе' : 'недоступен') : '…'}</span>
      </div>
      <p className="text-xs text-faint">Когда включено, ИИ в обычном чате может проверить подключение к компьютеру, попросить доступ к конкретному окну и управлять им: клики, ввод текста, клавиши, прокрутка. Каждое окно вы разрешаете отдельно, поля паролей и системные сочетания клавиш заблокированы. Экстренная остановка: Ctrl+Shift+F12 (в приложении) или кнопка «Стоп» в чате.</p>
      {avail && !avail.ok && <p className="text-xs text-amber-400">{avail.reason}</p>}
      <label className="flex items-start gap-2">
        <input type="checkbox" className="mt-1" checked={cu.enabled} onChange={(e) => void apply({ ...cu, enabled: e.target.checked })} />
        <span><span className="text-sm">Разрешить ИИ управлять компьютером из чата</span><br /><span className="text-xs text-faint">Нужна модель с инструментами (tools). Если у модели их нет, Nexus переводит её на текстовые вызовы — маленькие модели справляются с этим хуже.</span></span>
      </label>
      <Field label="Подтверждения">
        <select className="input" value={cu.confirm} disabled={!cu.enabled} onChange={(e) => void apply({ ...cu, confirm: e.target.value as 'task' | 'assist' })}>
          <option value="task">Спрашивать только опасные действия (удалить, отправить, оплатить, запуск командной строки)</option>
          <option value="assist">Спрашивать перед каждым действием</option>
        </select>
      </Field>
      <div className="flex flex-wrap items-center gap-2">
        <button className="btn" disabled={busy} onClick={() => void test()}>{busy ? 'Проверяю…' : 'Проверить подключение'}</button>
        {check && (check.ok
          ? <span className="text-xs text-emerald-400">Подключение работает: помощник запустился за {check.ms} мс, видно окон: {check.windows}. Снимки не делались.</span>
          : <span className="text-xs text-red-400">Не работает: {check.reason}</span>)}
      </div>
      {chats.length > 0 && (
        <div className="space-y-1">
          <div className="text-xs text-faint">Разрешённые окна (до перезапуска Nexus):</div>
          {chats.map((c) => (
            <div key={c.conversationId} className="flex items-center justify-between gap-2 rounded-md bg-panel px-2 py-1 text-xs">
              <span className="truncate">{c.windows.join(', ')}</span>
              <button className="btn btn-ghost h-6 px-2 text-xs" onClick={() => void forget(c.conversationId)}>Забыть</button>
            </div>
          ))}
          <button className="btn btn-ghost h-7 text-xs" onClick={() => void forget()}>Забыть все</button>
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
    await api.restoreBackup(b.name).then(() => toast('ok', 'Восстановление выполнится при следующем запуске Nexus')).catch((e) => toast('error', (e as Error).message));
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
          <span className="flex-1">Восстановление ждёт перезапуска Nexus.</span>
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
