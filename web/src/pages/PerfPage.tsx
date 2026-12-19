import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Activity, Cpu, Gauge, Play, Trash2, Upload, AlertTriangle, ChevronDown, ChevronRight, GitCompare, X, Info } from 'lucide-react';
import { api, subscribe, type BenchRecord, type CompareItem, type FrameStats, type Job, type MonitorSample, type PerfDetail, type PerfSession, type StutterOpts } from '../lib/api';
import { useApp } from '../store';
import { confirmDialog } from '../components/Dialogs';
import { ChartCard, Histogram, LineChart, SERIES, Tile } from '../components/charts';

type Tab = 'monitor' | 'bench' | 'frames';
const fmt = (v: number | null | undefined, d = 1) => (v === null || v === undefined || !Number.isFinite(v) ? '—' : v.toFixed(d));

export default function PerfPage() {
  const [tab, setTab] = useState<Tab>('frames');
  return (
    <div className="flex-1 overflow-y-auto bg-bg p-6">
      <div className="mx-auto max-w-6xl space-y-4">
        <div className="flex items-end gap-6">
          <h1 className="text-xl font-semibold">Performance Lab</h1>
          <div className="flex border-b border-line">
            {(
              [
                ['frames', 'Frametime', Gauge],
                ['bench', 'Бенчмарки моделей', Cpu],
                ['monitor', 'Мониторинг', Activity],
              ] as const
            ).map(([k, label, Icon]) => (
              <button key={k} onClick={() => setTab(k)} className={`-mb-px inline-flex items-center gap-1.5 border-b-2 px-3 py-2 text-xs ${tab === k ? 'border-accent text-text' : 'border-transparent text-muted hover:text-text'}`}>
                <Icon size={13} />
                {label}
              </button>
            ))}
          </div>
        </div>
        {tab === 'monitor' && <MonitorTab />}
        {tab === 'bench' && <BenchTab />}
        {tab === 'frames' && <FramesTab />}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- monitor
function MonitorTab() {
  const [samples, setSamples] = useState<MonitorSample[]>([]);
  const [lost, setLost] = useState(false);
  const [gi, setGi] = useState(0);
  const settings = useApp((s) => s.settings);
  const saveSettings = useApp((s) => s.saveSettings);
  const [suggest, setSuggest] = useState<{ preset: string; reason: string } | null>(null);
  useEffect(() => {
    const close = subscribe(
      '/api/monitor/stream',
      (s: MonitorSample) => (setLost(false), setSamples((p) => [...p.slice(-299), s])),
      () => setLost(true),
      'sample',
    );
    api.monitorSnapshot().then((r) => setSuggest(r.suggestion)).catch(() => {});
    return close;
  }, []);
  const last = samples.at(-1);
  const g = last?.gpus[gi];
  const now = last?.t ?? Date.now();
  const ser = (pick: (s: MonitorSample) => number | null | undefined, name: string) => [
    { name, color: SERIES[0]!, points: samples.flatMap((s) => { const v = pick(s); return v === null || v === undefined ? [] : [[(s.t - now) / 1000, v] as [number, number]]; }) },
  ];
  const secFmt = (v: number) => `${Math.round(v)} с`;
  return (
    <div className="space-y-3">
      <p className="flex items-start gap-1.5 text-xs text-faint">
        <Info size={13} className="mt-0.5 shrink-0" />
        Замеры идут только пока открыта эта вкладка: nvidia-smi запускается по запросу и останавливается, когда вы уходите. Ничего не меняется в настройках драйвера или Ollama.
      </p>
      {lost && <div className="rounded-md border border-warn/40 bg-warn/10 px-3 py-2 text-xs text-warn">Связь с сервером Kovrelon прервалась, переподключаюсь…</div>}
      {last?.gpuError && (
        <div className="flex items-start gap-2 rounded-md border border-warn/40 bg-warn/10 px-3 py-2 text-xs text-warn">
          <AlertTriangle size={14} className="mt-0.5 shrink-0" />
          <span>GPU: {last.gpuError}</span>
        </div>
      )}
      {(last?.gpus.length ?? 0) > 1 && (
        <select className="input w-auto" value={gi} onChange={(e) => setGi(Number(e.target.value))}>
          {last!.gpus.map((x, i) => <option key={x.index} value={i}>GPU {x.index}: {x.name}</option>)}
        </select>
      )}
      {g && (
        <div className="text-xs text-muted">
          {g.name}
          {g.driver && ` · драйвер ${g.driver}`}
          {suggest && settings && (
            <span className="ml-2">
              · подходящий пресет: <b className="text-text">{suggest.preset}</b>
              {settings.hardwarePreset !== suggest.preset ? (
                <button className="ml-2 text-accent hover:underline" onClick={() => saveSettings({ hardwarePreset: suggest.preset as never })}>выбрать его</button>
              ) : (
                ' (уже выбран)'
              )}
            </span>
          )}
        </div>
      )}
      <div className="grid grid-cols-2 gap-2 md:grid-cols-4 lg:grid-cols-7">
        <Tile label="Загрузка GPU" value={g ? `${fmt(g.utilPct, 0)}%` : '—'} />
        <Tile label="Видеопамять" value={g?.memUsedMiB != null ? `${fmt(g.memUsedMiB / 1024, 2)} ГБ` : '—'} sub={g?.memTotalMiB ? `из ${fmt(g.memTotalMiB / 1024, 1)} ГБ` : undefined} />
        <Tile label="Температура" value={g ? `${fmt(g.tempC, 0)} °C` : '—'} />
        <Tile label="Мощность" value={g?.powerW != null ? `${fmt(g.powerW, 0)} Вт` : '—'} sub={g?.powerLimitW ? `лимит ${fmt(g.powerLimitW, 0)} Вт` : undefined} />
        <Tile label="Частоты" value={g?.smClockMHz != null ? `${g.smClockMHz} МГц` : '—'} sub={g?.memClockMHz != null ? `память ${g.memClockMHz} МГц` : undefined} />
        <Tile label="CPU" value={`${fmt(last?.cpuPct, 0)}%`} />
        <Tile label="RAM" value={last ? `${fmt(last.ramUsedGiB, 1)} ГБ` : '—'} sub={last ? `из ${fmt(last.ramTotalGiB, 0)} ГБ` : undefined} />
      </div>
      <div className="grid gap-3 md:grid-cols-2">
        <ChartCard title="Загрузка GPU, %"><LineChart label="Загрузка GPU" series={ser((s) => s.gpus[gi]?.utilPct, 'GPU')} yMin={0} yMax={100} xFmt={secFmt} yFmt={(v) => `${v}`} /></ChartCard>
        <ChartCard title="Видеопамять, ГБ">
          <LineChart
            label="Видеопамять"
            series={ser((s) => (s.gpus[gi]?.memUsedMiB != null ? s.gpus[gi]!.memUsedMiB! / 1024 : null), 'VRAM')}
            yMin={0}
            refs={g?.memTotalMiB ? [{ y: g.memTotalMiB / 1024, label: `всего ${fmt(g.memTotalMiB / 1024, 1)} ГБ` }] : []}
            xFmt={secFmt}
            yFmt={(v) => `${v}`}
          />
        </ChartCard>
        <ChartCard title="Температура GPU, °C"><LineChart label="Температура" series={ser((s) => s.gpus[gi]?.tempC, 'Темп.')} xFmt={secFmt} yFmt={(v) => `${v}`} /></ChartCard>
        <ChartCard title="Загрузка CPU, %"><LineChart label="CPU" series={ser((s) => s.cpuPct, 'CPU')} yMin={0} yMax={100} xFmt={secFmt} yFmt={(v) => `${v}`} /></ChartCard>
      </div>
      <div className="card p-3">
        <div className="mb-2 text-xs font-medium">Модели в памяти Ollama</div>
        {!last?.ollama ? (
          <div className="text-xs text-faint">Ollama не ответила на /api/ps</div>
        ) : !last.ollama.length ? (
          <div className="text-xs text-faint">Ни одна модель сейчас не загружена</div>
        ) : (
          <table className="w-full text-xs">
            <thead className="text-left text-faint"><tr><th className="py-1 font-normal">Модель</th><th className="font-normal">В памяти</th><th className="font-normal">Из них VRAM</th><th className="font-normal">На GPU</th><th className="font-normal">Контекст</th></tr></thead>
            <tbody>
              {last.ollama.map((m) => (
                <tr key={m.name} className="border-t border-line-soft">
                  <td className="py-1 font-mono">{m.name}</td>
                  <td>{fmt(m.sizeGiB, 2)} ГБ</td>
                  <td>{fmt(m.vramGiB, 2)} ГБ</td>
                  <td className={m.gpuPct < 100 ? 'text-warn' : ''}>{m.gpuPct}%{m.gpuPct < 100 && ' (часть в RAM)'}</td>
                  <td>{m.contextLength ?? '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- benchmarks
const PROMPTS = [
  ['short', 'Короткий ответ'],
  ['code', 'Код C++'],
  ['long', 'Длинный промпт (обработка контекста)'],
] as const;

function BenchTab() {
  const toast = useApp((s) => s.toast);
  const models = useApp((s) => s.models).filter((m) => !m.profile || m.profile.capabilities.includes('completion'));
  const [list, setList] = useState<BenchRecord[]>([]);
  const [f, setF] = useState({ model: '', prompt: 'short' as BenchRecord['settings']['prompt'], numCtx: 4096, numPredict: 256, runs: 3, warmup: true });
  const [job, setJob] = useState<Job | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const load = useCallback(() => api.benchList().then(setList).catch((e) => toast('error', e.message)), [toast]);
  useEffect(() => void load(), [load]);
  useEffect(() => {
    if (!f.model && models[0]) setF((x) => ({ ...x, model: models[0]!.name }));
  }, [models, f.model]);
  useEffect(() => {
    if (!job || ['done', 'error', 'cancelled'].includes(job.status)) return;
    const t = setTimeout(async () => {
      try {
        const j = await api.job(job.id);
        setJob(j);
        if (j.status === 'done') load();
        if (j.status === 'error') toast('error', `Бенчмарк: ${j.error}`);
      } catch (e) {
        toast('error', (e as Error).message);
      }
    }, 600);
    return () => clearTimeout(t);
  }, [job, load, toast]);
  const running = job && !['done', 'error', 'cancelled'].includes(job.status);
  const maxGen = Math.max(1, ...list.map((b) => b.result.median.genTps ?? 0));

  return (
    <div className="space-y-3">
      <div className="card space-y-3 p-4">
        <div className="grid grid-cols-2 gap-3 md:grid-cols-6">
          <label className="col-span-2 text-xs text-muted">Модель
            <select className="input mt-1" value={f.model} onChange={(e) => setF({ ...f, model: e.target.value })}>
              {models.map((m) => <option key={m.name} value={m.name}>{m.name}</option>)}
            </select>
          </label>
          <label className="col-span-2 text-xs text-muted">Задание
            <select className="input mt-1" value={f.prompt} onChange={(e) => setF({ ...f, prompt: e.target.value as typeof f.prompt })}>
              {PROMPTS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
            </select>
          </label>
          <label className="text-xs text-muted">Контекст (num_ctx)
            <select className="input mt-1" value={f.numCtx} onChange={(e) => setF({ ...f, numCtx: Number(e.target.value) })}>
              {[2048, 4096, 8192, 16384, 32768].map((n) => <option key={n} value={n}>{n}</option>)}
            </select>
          </label>
          <label className="text-xs text-muted">Прогонов
            <select className="input mt-1" value={f.runs} onChange={(e) => setF({ ...f, runs: Number(e.target.value) })}>
              {[1, 2, 3, 4, 5].map((n) => <option key={n} value={n}>{n}</option>)}
            </select>
          </label>
        </div>
        <div className="flex flex-wrap items-center gap-4 text-xs text-muted">
          <label className="inline-flex items-center gap-1.5">Макс. токенов ответа
            <input type="number" className="input w-24" min={16} max={4096} value={f.numPredict} onChange={(e) => setF({ ...f, numPredict: Number(e.target.value) })} />
          </label>
          <label className="inline-flex items-center gap-1.5">
            <input type="checkbox" checked={f.warmup} onChange={(e) => setF({ ...f, warmup: e.target.checked })} />
            Прогрев (загрузка модели не попадает в замер)
          </label>
          <button
            className="btn btn-primary ml-auto"
            disabled={!f.model || !!running}
            onClick={async () => {
              try {
                const r = await api.benchStart(f);
                setJob(r.job);
                if (r.paused) toast('info', 'Фоновые задачи на паузе (Настройки → Медиа). Бенчмарк ждёт в очереди.');
              } catch (e) {
                toast('error', (e as Error).message);
              }
            }}
          >
            <Play size={13} /> Запустить
          </button>
        </div>
        {job && (
          <div className="flex items-center gap-2 text-xs">
            <div className="h-1.5 flex-1 overflow-hidden rounded bg-line"><div className="h-full bg-accent transition-all" style={{ width: `${Math.max(2, job.progress * 100)}%` }} /></div>
            <span className="text-muted">{job.message}</span>
            {running && <button className="text-faint hover:text-danger" onClick={() => api.cancelJob(job.id).then(() => api.job(job.id).then(setJob))} title="Отменить"><X size={13} /></button>}
          </div>
        )}
        <p className="text-[11px] text-faint">
          Скорость берётся из счётчиков самой Ollama (eval_count / eval_duration), время до первого токена измеряется по часам. Температура 0 и фиксированный seed. Это замер на вашем компьютере в текущий момент: закройте игры и другие GPU-задачи, иначе цифры будут ниже.
        </p>
      </div>

      <div className="card overflow-x-auto p-0">
        <table className="w-full text-xs">
          <thead className="text-left text-faint">
            <tr className="border-b border-line">
              <th className="w-6" />
              <th className="py-2 font-normal">Модель</th>
              <th className="font-normal">Задание · ctx</th>
              <th className="w-48 font-normal">Генерация, ток/с</th>
              <th className="font-normal">Промпт, ток/с</th>
              <th className="font-normal">До 1-го токена</th>
              <th className="font-normal">Загрузка</th>
              <th className="font-normal">Пик VRAM</th>
              <th className="font-normal">На GPU</th>
              <th className="font-normal">Когда</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {!list.length && <tr><td colSpan={11} className="p-4 text-center text-faint">Замеров пока нет</td></tr>}
            {list.map((b) => {
              const r = b.result;
              const isOpen = open === b.id;
              return [
                <tr key={b.id} className="cursor-pointer border-t border-line-soft hover:bg-hover" onClick={() => setOpen(isOpen ? null : b.id)}>
                  <td className="pl-2 text-faint">{isOpen ? <ChevronDown size={13} /> : <ChevronRight size={13} />}</td>
                  <td className="py-1.5 font-mono">
                    {b.model}
                    {b.mock && <span className="ml-1.5 rounded bg-warn/15 px-1 text-[10px] text-warn" title="Тестовый сервер-имитация: цифры не настоящие">MOCK</span>}
                  </td>
                  <td className="text-muted">{PROMPTS.find((p) => p[0] === b.settings.prompt)?.[1]} · {b.settings.numCtx}</td>
                  <td>
                    <div className="flex items-center gap-2">
                      <div className="h-2 flex-1 rounded-sm bg-line-soft"><div className="h-2 rounded-sm" style={{ width: `${((r.median.genTps ?? 0) / maxGen) * 100}%`, background: SERIES[0] }} /></div>
                      <span className="w-12 pr-3 text-right font-semibold tabular-nums">{fmt(r.median.genTps)}</span>
                    </div>
                  </td>
                  <td className="tabular-nums">{fmt(r.median.promptTps, 0)}</td>
                  <td className="tabular-nums">{r.median.ttftMs != null ? `${Math.round(r.median.ttftMs)} мс` : '—'}</td>
                  <td className="tabular-nums" title="Холодная загрузка модели в память (если модель не была загружена)">{r.coldLoadMs != null ? `${(r.coldLoadMs / 1000).toFixed(1)} с` : r.wasLoaded ? 'уже была' : '—'}</td>
                  <td className="tabular-nums">{r.peak.vramMiB != null ? `${(r.peak.vramMiB / 1024).toFixed(2)} ГБ` : '—'}</td>
                  <td className={`tabular-nums ${r.offload && r.offload.gpuPct < 100 ? 'text-warn' : ''}`}>{r.offload ? `${r.offload.gpuPct}%` : '—'}</td>
                  <td className="text-faint">{new Date(b.createdAt).toLocaleString()}</td>
                  <td className="pr-2">
                    <button
                      className="text-faint hover:text-danger"
                      title="Удалить замер"
                      onClick={async (e) => {
                        e.stopPropagation();
                        if (await confirmDialog({ title: 'Удалить замер?', danger: true })) api.benchDelete(b.id).then(load);
                      }}
                    >
                      <Trash2 size={13} />
                    </button>
                  </td>
                </tr>,
                isOpen && (
                  <tr key={`${b.id}-d`} className="bg-raised">
                    <td />
                    <td colSpan={10} className="space-y-2 py-2 pr-3">
                      <div className="text-muted">
                        {r.gpuName ?? 'GPU не определён'} · Ollama {b.ollamaVersion ?? '?'} · рассуждение: {r.think === null ? 'нет у модели' : String(r.think)} · num_predict {b.settings.numPredict}
                        {r.peak.tempC != null && ` · пик ${r.peak.tempC} °C`}
                        {r.peak.powerW != null && ` · пик ${Math.round(r.peak.powerW)} Вт`}
                      </div>
                      <table className="text-[11px]">
                        <thead className="text-faint"><tr><th className="pr-4 text-left font-normal">Прогон</th><th className="pr-4 font-normal">Генерация</th><th className="pr-4 font-normal">Промпт</th><th className="pr-4 font-normal">До 1-го токена</th><th className="pr-4 font-normal">Токенов</th><th className="pr-4 font-normal">Всего</th><th className="font-normal">Остановка</th></tr></thead>
                        <tbody className="font-mono">
                          {r.runs.map((x, i) => (
                            <tr key={i}><td className="pr-4">#{i + 1}</td><td className="pr-4 text-right">{fmt(x.genTps)} ток/с</td><td className="pr-4 text-right">{fmt(x.promptTps, 0)} ток/с ({x.promptTokens})</td><td className="pr-4 text-right">{x.ttftMs ?? '—'} мс</td><td className="pr-4 text-right">{x.genTokens}</td><td className="pr-4 text-right">{(x.wallMs / 1000).toFixed(2)} с</td><td>{x.doneReason ?? '—'}</td></tr>
                          ))}
                        </tbody>
                      </table>
                      {r.notes.map((n) => <div key={n} className="flex items-start gap-1.5 text-warn"><AlertTriangle size={12} className="mt-0.5 shrink-0" />{n}</div>)}
                    </td>
                  </tr>
                ),
              ];
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- frametime
const METRICS: { key: keyof FrameStats; label: string; hint: string; unit: string; d: number }[] = [
  { key: 'avgFps', label: 'Средний FPS', hint: 'кадры ÷ общее время', unit: '', d: 1 },
  { key: 'low1Fps', label: '1% low', hint: '1000 ÷ среднее худших 1% кадров', unit: 'FPS', d: 1 },
  { key: 'low01Fps', label: '0.1% low', hint: '1000 ÷ среднее худших 0.1% кадров', unit: 'FPS', d: 1 },
  { key: 'p99Fps', label: 'FPS по P99', hint: '1000 ÷ 99-й перцентиль времени кадра (другое распространённое определение «1% low»)', unit: 'FPS', d: 1 },
  { key: 'medianMs', label: 'Медиана кадра', hint: '50-й перцентиль', unit: 'мс', d: 2 },
  { key: 'p95Ms', label: 'P95 кадра', hint: '95-й перцентиль', unit: 'мс', d: 2 },
  { key: 'p99Ms', label: 'P99 кадра', hint: '99-й перцентиль', unit: 'мс', d: 2 },
  { key: 'p999Ms', label: 'P99.9 кадра', hint: '99.9-й перцентиль', unit: 'мс', d: 2 },
  { key: 'maxMs', label: 'Худший кадр', hint: 'максимум', unit: 'мс', d: 2 },
  { key: 'stdevMs', label: 'Разброс (σ)', hint: 'стандартное отклонение времени кадра', unit: 'мс', d: 2 },
  { key: 'stuttersPerMin', label: 'Фризов в минуту', hint: 'кадр дольше порога относительно медианы предыдущих кадров', unit: '', d: 2 },
];

function FramesTab() {
  const toast = useApp((s) => s.toast);
  const [list, setList] = useState<PerfSession[]>([]);
  const [sel, setSel] = useState<string | null>(null);
  const [checked, setChecked] = useState<string[]>([]);
  const [compare, setCompare] = useState(false);
  const [unit, setUnit] = useState('auto');
  const [column, setColumn] = useState('');
  const [so, setSo] = useState<StutterOpts>({});
  const [busy, setBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const load = useCallback(() => api.perfSessions().then((l) => (setList(l), l)).catch((e) => (toast('error', e.message), [] as PerfSession[])), [toast]);
  useEffect(() => {
    load().then((l) => setSel((s) => s ?? l[0]?.id ?? null));
  }, [load]);

  const upload = async (files: FileList | null) => {
    if (!files?.length) return;
    setBusy(true);
    let lastId: string | null = null;
    for (const file of Array.from(files)) {
      try {
        const r = await api.perfUpload(file, file.name, { unit, column: column.trim() || undefined });
        lastId = r.id;
        for (const n of r.meta.notes) if (/автоматически/.test(n)) toast('info', `${file.name}: ${n}`);
      } catch (e) {
        toast('error', `${file.name}: ${(e as Error).message}`);
      }
    }
    setBusy(false);
    if (fileRef.current) fileRef.current.value = '';
    await load();
    if (lastId) (setSel(lastId), setCompare(false));
  };

  return (
    <div className="grid gap-3 lg:grid-cols-[280px_1fr]">
      <div className="space-y-3">
        <div className="card space-y-2 p-3">
          <button className="btn btn-primary w-full justify-center" disabled={busy} onClick={() => fileRef.current?.click()}>
            <Upload size={13} /> {busy ? 'Анализ…' : 'Загрузить лог кадров'}
          </button>
          <input ref={fileRef} type="file" multiple accept=".csv,.txt,.log,.tsv,.json" className="hidden" onChange={(e) => upload(e.target.files)} />
          <div className="grid grid-cols-2 gap-2 text-[11px] text-muted">
            <label>Единицы
              <select className="input mt-0.5" value={unit} onChange={(e) => setUnit(e.target.value)}>
                <option value="auto">авто</option><option value="ms">мс</option><option value="s">секунды</option><option value="us">мкс</option>
              </select>
            </label>
            <label>Колонка
              <input className="input mt-0.5" placeholder="авто" value={column} onChange={(e) => setColumn(e.target.value)} />
            </label>
          </div>
          <p className="text-[11px] leading-snug text-faint">PresentMon / CapFrameX / OCAT (MsBetweenPresents), MangoHud, или свой CSV из CognacEngine с колонкой frametime / ft / ms / dt либо отметками времени. FPS считается только из реального времени кадров.</p>
        </div>
        <div className="card p-1">
          {!list.length && <div className="p-3 text-xs text-faint">Записей пока нет</div>}
          {list.map((s) => (
            <div key={s.id} className={`group flex items-center gap-2 rounded-md px-2 py-1.5 text-xs ${sel === s.id && !compare ? 'bg-hover' : 'hover:bg-hover'}`}>
              <input
                type="checkbox"
                aria-label={`Сравнить ${s.name}`}
                checked={checked.includes(s.id)}
                onChange={(e) => setChecked((c) => (e.target.checked ? [...c, s.id].slice(-4) : c.filter((x) => x !== s.id)))}
              />
              <button className="min-w-0 flex-1 text-left" onClick={() => (setSel(s.id), setCompare(false))}>
                <div className="truncate font-medium">{s.name}</div>
                <div className="text-[11px] text-faint">{s.stats.avgFps.toFixed(1)} FPS · 1% {s.stats.low1Fps.toFixed(1)} · {s.stats.durationS.toFixed(0)} с</div>
              </button>
              {checked.indexOf(s.id) >= 0 && <span className="h-0.5 w-3 rounded" style={{ background: SERIES[checked.indexOf(s.id)] }} title="Цвет на графиках сравнения" />}
            </div>
          ))}
        </div>
        <button className="btn w-full justify-center" disabled={checked.length < 2} onClick={() => setCompare(true)}>
          <GitCompare size={13} /> Сравнить отмеченные ({checked.length})
        </button>
        <div className="card space-y-1.5 p-3 text-[11px] text-muted">
          <div className="font-medium text-text">Порог фриза</div>
          <label className="flex items-center justify-between gap-2">Во сколько раз дольше медианы
            <input type="number" step={0.1} min={1.1} max={10} className="input w-16" value={so.factor ?? 2} onChange={(e) => setSo({ ...so, factor: Number(e.target.value) })} />
          </label>
          <label className="flex items-center justify-between gap-2">И не меньше чем на, мс
            <input type="number" step={1} min={0} max={1000} className="input w-16" value={so.minExcessMs ?? 4} onChange={(e) => setSo({ ...so, minExcessMs: Number(e.target.value) })} />
          </label>
          <div className="text-faint">Медиана берётся по 60 предыдущим кадрам.</div>
        </div>
      </div>
      <div className="min-w-0">
        {compare && checked.length >= 2 ? <CompareView ids={checked} so={so} /> : sel ? <SessionView id={sel} so={so} onChanged={load} onDeleted={() => (setSel(null), setChecked((c) => c.filter((x) => x !== sel)), load())} /> : <div className="card p-6 text-center text-sm text-faint">Загрузите лог кадров (CSV), чтобы увидеть FPS, 1% low и фризы.</div>}
      </div>
    </div>
  );
}

function SessionView({ id, so, onChanged, onDeleted }: { id: string; so: StutterOpts; onChanged(): void; onDeleted(): void }) {
  const toast = useApp((s) => s.toast);
  const [d, setD] = useState<PerfDetail | null>(null);
  const [notes, setNotes] = useState('');
  useEffect(() => {
    let live = true;
    api.perfSession(id, so).then((x) => live && (setD(x), setNotes(x.notes))).catch((e) => toast('error', e.message));
    return () => void (live = false);
  }, [id, so, toast]);
  if (!d) return <div className="card p-6 text-center text-xs text-faint">Загрузка…</div>;
  const s = d.stats;
  return (
    <div className={`space-y-3 ${d.id !== id ? 'opacity-60' : ''}`}>
      <div className="flex items-center gap-2">
        <input
          className="min-w-0 flex-1 bg-transparent text-lg font-semibold outline-none"
          defaultValue={d.name}
          key={d.id}
          aria-label="Название записи"
          onBlur={(e) => e.target.value.trim() && e.target.value !== d.name && api.perfUpdate(d.id, { name: e.target.value.trim() }).then(onChanged)}
        />
        <button
          className="btn"
          onClick={async () => {
            if (await confirmDialog({ title: `Удалить «${d.name}»?`, body: 'Запись и сохранённые времена кадров будут удалены.', danger: true })) api.perfDelete(d.id).then(onDeleted);
          }}
        >
          <Trash2 size={13} />
        </button>
      </div>
      <div className="text-[11px] text-faint">
        {d.meta.originalName} · формат {d.meta.format}{d.meta.column && `, колонка «${d.meta.column}»`} · единицы {d.meta.unit}{d.meta.unitDetected && ' (определены автоматически)'} · {s.frames.toLocaleString()} кадров за {s.durationS.toFixed(1)} с
        {d.meta.notes.map((n) => <div key={n}>• {n}</div>)}
      </div>
      <div className="grid grid-cols-2 gap-2 md:grid-cols-5">
        <Tile label="Средний FPS" value={s.avgFps.toFixed(1)} sub={`кадр ${s.avgFrametimeMs.toFixed(2)} мс`} title="кадры ÷ общее время" />
        <Tile label="1% low" value={s.low1Fps.toFixed(1)} sub={`по P99: ${s.p99Fps.toFixed(1)}`} title="1000 ÷ среднее худших 1% кадров; ниже — по 99-му перцентилю" />
        <Tile label="0.1% low" value={s.low01Fps.toFixed(1)} sub={`по P99.9: ${s.p999Fps.toFixed(1)}`} />
        <Tile label="P99 кадра" value={`${s.p99Ms.toFixed(1)} мс`} sub={`худший ${s.maxMs.toFixed(1)} мс`} />
        <Tile label="Фризы" value={s.stutters} sub={`${s.stuttersPerMin.toFixed(2)} в минуту`} title={`кадр в ${s.stutterOptions.factor}× дольше медианы и минимум на ${s.stutterOptions.minExcessMs} мс`} />
      </div>
      <ChartCard
        title="Время кадра"
        sub="полоса — минимум и максимум в каждом отрезке, чтобы пики не терялись"
        table={{ head: ['t, с', 'мин, мс', 'макс, мс'], rows: d.envelope.map(([t, lo, hi]) => [t, lo, hi]) }}
      >
        <LineChart
          label="Время кадра"
          strokeWidth={1.25}
          series={[{ name: d.name, color: SERIES[0]!, points: d.envelope.map(([t, , hi]) => [t, hi]), band: d.envelope }]}
          refs={[{ y: s.p99Ms, label: `P99 ${s.p99Ms.toFixed(1)} мс` }]}
          xFmt={(v) => `${v.toFixed(0)} с`}
          yFmt={(v) => `${v}`}
        />
      </ChartCard>
      <div className="grid gap-3 md:grid-cols-2">
        <ChartCard title="FPS по секундам" table={{ head: ['секунда', 'кадров'], rows: d.fps }}>
          <LineChart label="FPS по секундам" series={[{ name: d.name, color: SERIES[0]!, points: d.fps }]} refs={[{ y: s.avgFps, label: `среднее ${s.avgFps.toFixed(0)}` }]} xFmt={(v) => `${v.toFixed(0)} с`} yFmt={(v) => `${v}`} />
        </ChartCard>
        <ChartCard title="Распределение времени кадра" table={{ head: ['от, мс', 'до, мс', 'кадров'], rows: d.histogram.map((b) => [b.fromMs, b.toMs, b.count]) }}>
          <Histogram label="Распределение времени кадра" bins={d.histogram} />
        </ChartCard>
      </div>
      <div className="grid gap-3 md:grid-cols-2">
        <div className="card p-3">
          <div className="mb-1 text-xs font-medium">Все метрики</div>
          <table className="w-full text-xs">
            <tbody>
              {METRICS.map((m) => (
                <tr key={m.key} className="border-t border-line-soft" title={m.hint}>
                  <td className="py-1 text-muted">{m.label}<div className="text-[10px] text-faint">{m.hint}</div></td>
                  <td className="whitespace-nowrap pl-3 text-right font-semibold tabular-nums">{(s[m.key] as number).toFixed(m.d)} {m.unit}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="card p-3">
          <div className="mb-1 text-xs font-medium">Самые долгие фризы</div>
          {!s.topStutters.length ? (
            <div className="text-xs text-faint">Фризов не найдено при текущем пороге</div>
          ) : (
            <table className="w-full text-xs">
              <thead className="text-left text-faint"><tr><th className="font-normal">Время</th><th className="font-normal">Кадр</th><th className="text-right font-normal">Длительность</th><th className="text-right font-normal">Обычно</th></tr></thead>
              <tbody className="tabular-nums">
                {s.topStutters.map((x) => (
                  <tr key={x.index} className="border-t border-line-soft"><td className="py-0.5">{x.atS.toFixed(2)} с</td><td>#{x.index}</td><td className="text-right font-semibold">{x.ms.toFixed(1)} мс</td><td className="text-right text-muted">{x.baselineMs.toFixed(1)} мс</td></tr>
                ))}
              </tbody>
            </table>
          )}
          <div className="mt-3 text-xs font-medium">Заметки</div>
          <textarea className="input mt-1 h-20" placeholder="Сборка, настройки графики, что меняли…" value={notes} onChange={(e) => setNotes(e.target.value)} onBlur={() => notes !== d.notes && api.perfUpdate(d.id, { notes }).then(onChanged)} />
        </div>
      </div>
    </div>
  );
}

function Delta({ v }: { v: CompareItem['vsBase'][number] }) {
  if (v.deltaPct === null) return <span className="text-faint">—</span>;
  if (v.better === null) return <span className="text-muted">0%</span>;
  return (
    <span className={v.better ? 'text-ok' : 'text-danger'}>
      {v.better ? '▲' : '▼'} {v.deltaPct > 0 ? '+' : ''}{v.deltaPct.toFixed(1)}% <span className="text-[10px]">{v.better ? 'лучше' : 'хуже'}</span>
    </span>
  );
}

function CompareView({ ids, so }: { ids: string[]; so: StutterOpts }) {
  const toast = useApp((s) => s.toast);
  const [d, setD] = useState<{ items: CompareItem[] } | null>(null);
  const key = ids.join(',');
  useEffect(() => {
    api.perfCompare(ids, so).then(setD).catch((e) => toast('error', e.message));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, so, toast]);
  const series = useMemo(() => d?.items.map((it, i) => ({ name: it.name, color: SERIES[i]! })) ?? [], [d]);
  if (!d) return <div className="card p-6 text-center text-xs text-faint">Загрузка…</div>;
  const base = d.items[0]!;
  return (
    <div className="space-y-3">
      <div className="text-lg font-semibold">Сравнение</div>
      <div className="text-[11px] text-faint">База — «{base.name}» (отмечена первой). Проценты — изменение относительно базы; «лучше» учитывает направление: для FPS больше — лучше, для времени кадра и фризов меньше — лучше.</div>
      <div className="card overflow-x-auto p-3">
        <table className="w-full text-xs">
          <thead className="text-left text-faint">
            <tr>
              <th className="py-1 font-normal">Метрика</th>
              {d.items.map((it, i) => (
                <th key={it.id} className="font-normal">
                  <span className="inline-flex items-center gap-1.5"><span className="inline-block h-0.5 w-3 rounded" style={{ background: SERIES[i] }} /><span className="text-text">{it.name}</span></span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {METRICS.map((m) => (
              <tr key={m.key} className="border-t border-line-soft">
                <td className="py-1 text-muted" title={m.hint}>{m.label}</td>
                {d.items.map((it, i) => (
                  <td key={it.id} className="tabular-nums">
                    <span className="font-semibold">{(it.stats[m.key] as number).toFixed(m.d)}</span> <span className="text-faint">{m.unit}</span>
                    {i > 0 && <div className="text-[11px]"><Delta v={it.vsBase.find((x) => x.key === m.key)!} /></div>}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <ChartCard title="FPS по секундам">
        <LineChart label="FPS по секундам, сравнение" series={d.items.map((it, i) => ({ ...series[i]!, points: it.fps }))} xFmt={(v) => `${v.toFixed(0)} с`} yFmt={(v) => `${v}`} />
      </ChartCard>
      <div className="grid gap-3 md:grid-cols-2">
        <ChartCard title="Время кадра (максимум по отрезкам)">
          <LineChart label="Время кадра, сравнение" strokeWidth={1.25} series={d.items.map((it, i) => ({ ...series[i]!, points: it.envelope.map(([t, , hi]) => [t, hi] as [number, number]) }))} xFmt={(v) => `${v.toFixed(0)} с`} yFmt={(v) => `${v}`} />
        </ChartCard>
        <ChartCard title="Распределение времени кадра, % кадров">
          <LineChart
            label="Распределение, сравнение"
            series={d.items.map((it, i) => {
              const total = it.histogram.reduce((a, b) => a + b.count, 0) || 1;
              return { ...series[i]!, points: it.histogram.map((b) => [(b.fromMs + b.toMs) / 2, (b.count / total) * 100] as [number, number]) };
            })}
            xFmt={(v) => `${v.toFixed(1)} мс`}
            yFmt={(v) => `${Math.round(v * 10) / 10}%`}
          />
        </ChartCard>
      </div>
    </div>
  );
}
