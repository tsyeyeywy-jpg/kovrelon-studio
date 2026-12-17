import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Upload, Film, Music, Trash2, Play, Pause, ChevronLeft, ChevronRight, Scissors, Sparkles, FileAudio, Download, Search, Save, X, AlertTriangle, Columns2, RefreshCw } from 'lucide-react';
import { api, frameUrl, streamUrl, uploadMedia, type AnalyzeParams, type Job, type MediaDetail, type MediaRow, type Segment } from '../lib/api';
import { useApp } from '../store';
import { bytes, clock } from '../lib/format';
import { Markdown } from '../components/Markdown';
import { confirmDialog } from '../components/Dialogs';

type Tab = 'analyze' | 'transcript' | 'reports' | 'compare';
type Tools = Awaited<ReturnType<typeof api.mediaTools>>;

export default function MediaPage() {
  const toast = useApp((s) => s.toast);
  const [list, setList] = useState<MediaRow[]>([]);
  const [sel, setSel] = useState<string | null>(null);
  const [tools, setTools] = useState<Tools | null>(null);
  const [up, setUp] = useState<{ name: string; p: number; ac: AbortController } | null>(null);
  const [drag, setDrag] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const refresh = useCallback(() => api.mediaList().then((r) => setList(r.media)).catch((e) => toast('error', e.message)), [toast]);
  useEffect(() => {
    void refresh();
    api.mediaTools().then(setTools).catch(() => {});
  }, [refresh]);

  const upload = async (f: File) => {
    const ac = new AbortController();
    setUp({ name: f.name, p: 0, ac });
    try {
      const m = await uploadMedia(f, (p) => setUp((u) => u && { ...u, p }), ac.signal);
      await refresh();
      setSel(m.id);
    } catch (e) {
      toast('error', `${f.name}: ${(e as Error).message}`);
    } finally {
      setUp(null);
    }
  };

  return (
    <div className="flex min-w-0 flex-1 bg-bg">
      <aside
        className={`flex w-64 shrink-0 flex-col border-r border-line bg-panel ${drag ? 'ring-2 ring-inset ring-accent' : ''}`}
        onDragOver={(e) => (e.preventDefault(), setDrag(true))}
        onDragLeave={() => setDrag(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDrag(false);
          const f = e.dataTransfer.files[0];
          if (f) void upload(f);
        }}
      >
        <div className="flex items-center gap-2 border-b border-line px-3 py-3">
          <h1 className="flex-1 text-sm font-semibold">Медиа</h1>
          <input ref={fileRef} type="file" hidden accept=".mp4,.webm,.mov,.mkv,.avi,.m4v,.mp3,.wav,.ogg,.flac,.m4a,.opus,.aac" onChange={(e) => (e.target.files?.[0] && upload(e.target.files[0]), (e.target.value = ''))} />
          <button className="btn btn-primary" onClick={() => fileRef.current?.click()} disabled={!!up || !tools?.ffmpeg}><Upload size={13} /> Загрузить</button>
        </div>
        {tools && !tools.ffmpeg && (
          <div className="m-2 rounded-lg border border-warn/40 bg-warn/10 p-2.5 text-xs text-warn">
            FFmpeg не найден. Установите: <code>winget install Gyan.FFmpeg</code> или укажите путь в Настройках → Медиа.
          </div>
        )}
        {up && (
          <div className="m-2 rounded-lg border border-line p-2 text-xs">
            <div className="mb-1 flex items-center gap-2"><span className="flex-1 truncate">{up.name}</span><button className="text-faint hover:text-danger" onClick={() => up.ac.abort()} aria-label="Отменить"><X size={12} /></button></div>
            <Bar p={up.p} />
          </div>
        )}
        <div className="flex-1 overflow-y-auto p-1.5">
          {list.length === 0 && !up && <div className="p-4 text-center text-xs text-faint">Перетащите видео или аудио сюда. Файлы остаются на этом компьютере.</div>}
          {list.map((m) => (
            <button key={m.id} onClick={() => setSel(m.id)} className={`mb-0.5 flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs ${sel === m.id ? 'bg-hover text-text' : 'text-muted hover:bg-hover'}`}>
              {m.kind === 'video' ? <Film size={14} className="shrink-0" /> : <Music size={14} className="shrink-0" />}
              <span className="min-w-0 flex-1">
                <span className="block truncate">{m.originalName}</span>
                <span className="text-[10.5px] text-faint">{clock(m.info.duration, 0)} · {bytes(m.size)}{m.info.video ? ` · ${m.info.video.width}×${m.info.video.height}` : ''}</span>
              </span>
            </button>
          ))}
        </div>
      </aside>
      {sel ? <MediaWorkspace key={sel} id={sel} tools={tools} onDeleted={() => (setSel(null), refresh())} /> : <div className="grid flex-1 place-items-center text-sm text-faint">Выберите или загрузите файл</div>}
    </div>
  );
}

function Bar({ p }: { p: number }) {
  return (
    <div className="h-1.5 overflow-hidden rounded bg-line">
      {p < 0 ? <div className="h-full w-1/3 animate-pulse bg-accent" /> : <div className="h-full bg-accent transition-[width]" style={{ width: `${Math.round(p * 100)}%` }} />}
    </div>
  );
}

function MediaWorkspace({ id, tools, onDeleted }: { id: string; tools: Tools | null; onDeleted: () => void }) {
  const toast = useApp((s) => s.toast);
  const [d, setD] = useState<MediaDetail | null>(null);
  const [t, setT] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [range, setRange] = useState<{ a: number | null; b: number | null }>({ a: null, b: null });
  const [tab, setTab] = useState<Tab>('analyze');
  const vref = useRef<HTMLVideoElement & HTMLAudioElement>(null);

  const load = useCallback(() => api.media(id).then(setD).catch((e) => toast('error', e.message)), [id, toast]);
  useEffect(() => void load(), [load]);
  // Poll while any job for this file is active; reload details when one finishes.
  const active = d?.jobs.some((j) => j.status === 'queued' || j.status === 'running');
  useEffect(() => {
    if (!active) return;
    const h = setInterval(load, 1000);
    return () => clearInterval(h);
  }, [active, load]);
  const prevDone = useRef(new Set<string>());
  useEffect(() => {
    for (const j of d?.jobs ?? []) {
      if (j.status === 'done' && !prevDone.current.has(j.id) && prevDone.current.size + 1 > 0) {
        if (j.kind === 'clip' && j.result?.clip) toast('ok', `Фрагмент готов: ${j.result.clip}`);
      }
      if (j.status === 'error' && !prevDone.current.has(j.id)) toast('error', `${j.title}: ${j.error}`);
      if (j.status !== 'queued' && j.status !== 'running') prevDone.current.add(j.id);
    }
  }, [d?.jobs, toast]);

  if (!d) return <div className="flex-1" />;
  const m = d.media;
  const dur = m.info.duration;
  const fps = m.info.video?.containerFps ?? 30;
  const playable = m.info.browserPlayable || d.hasPreview;
  const seek = (s: number) => {
    const v = vref.current;
    const c = Math.max(0, Math.min(dur, s));
    if (v) v.currentTime = c;
    setT(c);
  };
  const del = async () => {
    if (await confirmDialog({ title: `Удалить «${m.originalName}»?`, body: 'Будут удалены файл, кадры, транскрипт и отчёты анализа.', danger: true, okLabel: 'Удалить' })) {
      await api.deleteMedia(m.id);
      onDeleted();
    }
  };
  const startJob = async (p: Promise<Job>) => {
    try {
      await p;
      await load();
    } catch (e) {
      const err = e as Error & { hint?: string };
      toast('error', err.hint ? `${err.message} ${err.hint}` : err.message);
    }
  };

  return (
    <div className="flex min-w-0 flex-1 flex-col overflow-y-auto">
      <div className="flex items-center gap-2 border-b border-line px-4 py-2.5">
        <div className="min-w-0 flex-1">
          <div className="truncate text-sm font-medium">{m.originalName}</div>
          <div className="text-[11px] text-faint">
            {m.fileName.split(".").pop()?.toUpperCase()} · {clock(dur)} · {bytes(m.size)}
            {m.info.video && ` · ${m.info.video.codec} ${m.info.video.width}×${m.info.video.height}`}
            {m.info.video?.containerFps ? ` · ${m.info.video.containerFps.toFixed(2)} к/с контейнера (это не FPS игры)` : ''}
            {m.info.audio && ` · ${m.info.audio.codec} ${m.info.audio.sampleRate} Гц ${m.info.audio.channels}ch`}
          </div>
        </div>
        <button className="icon-btn" onClick={del} title="Удалить"><Trash2 size={15} /></button>
      </div>

      <div className="mx-auto w-full max-w-5xl p-4">
        {/* Player */}
        <div className="overflow-hidden rounded-xl border border-line bg-black">
          {m.kind === 'video' ? (
            playable ? (
              <video
                ref={vref}
                src={streamUrl(m.id, !m.info.browserPlayable)}
                className="mx-auto max-h-[44vh] w-full"
                preload="metadata"
                onTimeUpdate={(e) => setT(e.currentTarget.currentTime)}
                onPlay={() => setPlaying(true)}
                onPause={() => setPlaying(false)}
                onClick={(e) => (e.currentTarget.paused ? e.currentTarget.play() : e.currentTarget.pause())}
              />
            ) : (
              <div className="relative">
                <img src={frameUrl(m.id, t, 960)} alt="Кадр" className="mx-auto max-h-[44vh]" />
                <div className="absolute inset-x-0 bottom-0 flex items-center justify-center gap-3 bg-black/70 p-3 text-xs text-white">
                  Браузер не воспроизводит {m.fileName.split('.').pop()?.toUpperCase()} напрямую.
                  <button className="btn btn-primary" onClick={() => startJob(api.makePreview(m.id))} disabled={d.jobs.some((j) => j.kind === 'preview' && j.status === 'running')}>
                    Создать MP4-превью
                  </button>
                </div>
              </div>
            )
          ) : (
            <div className="p-4">
              <audio ref={vref} src={streamUrl(m.id)} className="w-full" controls onTimeUpdate={(e) => setT(e.currentTarget.currentTime)} onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)} />
            </div>
          )}
        </div>

        {/* Transport */}
        <div className="mt-2 flex flex-wrap items-center gap-1.5 text-xs">
          {playable && (
            <button className="icon-btn" onClick={() => (vref.current?.paused ? vref.current.play() : vref.current?.pause())} aria-label={playing ? 'Пауза' : 'Воспроизвести'}>
              {playing ? <Pause size={15} /> : <Play size={15} />}
            </button>
          )}
          {m.kind === 'video' && (
            <>
              <button className="icon-btn" onClick={() => seek(t - 1 / fps)} title="Кадр назад (по частоте контейнера)"><ChevronLeft size={15} /></button>
              <button className="icon-btn" onClick={() => seek(t + 1 / fps)} title="Кадр вперёд"><ChevronRight size={15} /></button>
            </>
          )}
          <span className="tabular-nums text-muted">{clock(t, 2)} / {clock(dur, 2)}</span>
          <div className="mx-2 h-4 w-px bg-line" />
          <button className="btn" onClick={() => setRange((r) => ({ ...r, a: t }))}>Начало: {range.a == null ? '—' : clock(range.a)}</button>
          <button className="btn" onClick={() => setRange((r) => ({ ...r, b: t }))}>Конец: {range.b == null ? '—' : clock(range.b)}</button>
          {(range.a != null || range.b != null) && <button className="icon-btn" onClick={() => setRange({ a: null, b: null })} aria-label="Сбросить диапазон"><X size={13} /></button>}
          <button
            className="btn"
            disabled={range.a == null || range.b == null || range.b <= range.a}
            onClick={() => startJob(api.clip(m.id, range.a!, range.b!))}
            title="Вырезать фрагмент без перекодирования, если возможно"
          >
            <Scissors size={13} /> Вырезать
          </button>
          <div className="flex-1" />
          {m.info.audio && (
            <button className="btn" onClick={() => startJob(api.extractAudio(m.id))} title="Извлечь WAV 16 кГц моно"><FileAudio size={13} /> Аудио WAV</button>
          )}
          {d.hasAudio && <a className="btn" href={`/api/media/${m.id}/audio.wav`}><Download size={13} /> WAV</a>}
        </div>

        {m.kind === 'video' && <Thumbs id={m.id} dur={dur} t={t} range={range} onSeek={seek} />}
        {m.info.audio && <Waveform id={m.id} dur={dur} t={t} range={range} onSeek={seek} />}

        <Jobs jobs={d.jobs} mediaId={m.id} onChange={load} />

        <div className="mt-4 flex gap-1 border-b border-line">
          {(
            [
              ['analyze', 'Анализ ИИ'],
              ['transcript', `Транскрипт${d.transcript ? ` (${d.transcript.length})` : ''}`],
              ['reports', `Отчёты (${d.analyses.length})`],
              ...(m.kind === 'video' ? [['compare', 'Сравнение кадров']] : []),
            ] as [Tab, string][]
          ).map(([k, label]) => (
            <button key={k} onClick={() => setTab(k)} className={`-mb-px border-b-2 px-3 py-2 text-xs ${tab === k ? 'border-accent text-text' : 'border-transparent text-muted hover:text-text'}`}>{label}</button>
          ))}
        </div>
        <div className="py-4">
          {tab === 'analyze' && <AnalyzeForm d={d} range={range} onStart={(p) => startJob(api.analyze(m.id, p)).then(() => setTab('reports'))} />}
          {tab === 'transcript' && <Transcript d={d} tools={tools} t={t} onSeek={seek} onStart={() => startJob(api.transcribe(m.id))} onSaved={load} />}
          {tab === 'reports' && <Reports d={d} onSeek={seek} />}
          {tab === 'compare' && <Compare id={m.id} dur={dur} t={t} />}
        </div>
      </div>
    </div>
  );
}

function Thumbs({ id, dur, t, range, onSeek }: { id: string; dur: number; t: number; range: { a: number | null; b: number | null }; onSeek: (s: number) => void }) {
  const n = 12;
  const times = useMemo(() => Array.from({ length: n }, (_, i) => (dur * (i + 0.5)) / n), [dur]);
  return (
    <div className="relative mt-3 flex h-14 overflow-hidden rounded-lg border border-line bg-raised" onClick={(e) => {
      const r = e.currentTarget.getBoundingClientRect();
      onSeek(((e.clientX - r.left) / r.width) * dur);
    }}>
      {times.map((s) => <img key={s} src={frameUrl(id, s, 160)} alt="" loading="lazy" className="h-full min-w-0 flex-1 object-cover opacity-80" draggable={false} />)}
      <RangeOverlay dur={dur} t={t} range={range} />
    </div>
  );
}

function RangeOverlay({ dur, t, range }: { dur: number; t: number; range: { a: number | null; b: number | null } }) {
  const pct = (s: number) => `${(s / dur) * 100}%`;
  return (
    <>
      {range.a != null && range.b != null && range.b > range.a && <div className="pointer-events-none absolute inset-y-0 bg-accent/25 ring-1 ring-accent" style={{ left: pct(range.a), width: pct(range.b - range.a) }} />}
      <div className="pointer-events-none absolute inset-y-0 w-0.5 bg-white shadow" style={{ left: pct(t) }} />
    </>
  );
}

function Waveform({ id, dur, t, range, onSeek }: { id: string; dur: number; t: number; range: { a: number | null; b: number | null }; onSeek: (s: number) => void }) {
  const [peaks, setPeaks] = useState<number[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const cv = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    api.waveform(id).then((r) => setPeaks(r.peaks), (e) => setErr((e as Error).message));
  }, [id]);
  useEffect(() => {
    const c = cv.current;
    if (!c || !peaks) return;
    const w = (c.width = c.clientWidth * devicePixelRatio);
    const h = (c.height = c.clientHeight * devicePixelRatio);
    const g = c.getContext('2d')!;
    g.clearRect(0, 0, w, h);
    g.fillStyle = getComputedStyle(c).color;
    const step = w / peaks.length;
    for (let i = 0; i < peaks.length; i++) {
      const v = Math.max(1, peaks[i]! * h * 0.95);
      g.fillRect(i * step, (h - v) / 2, Math.max(1, step - 0.5), v);
    }
  }, [peaks]);
  if (err) return <div className="mt-2 text-xs text-faint">Волна недоступна: {err}</div>;
  return (
    <div className="relative mt-2 h-14 overflow-hidden rounded-lg border border-line bg-raised text-accent/70" onClick={(e) => {
      const r = e.currentTarget.getBoundingClientRect();
      onSeek(((e.clientX - r.left) / r.width) * dur);
    }}>
      {!peaks && <div className="absolute inset-0 animate-pulse bg-line/30" />}
      <canvas ref={cv} className="h-full w-full" aria-label="Звуковая волна" />
      <RangeOverlay dur={dur} t={t} range={range} />
    </div>
  );
}

function Jobs({ jobs, onChange }: { jobs: Job[]; mediaId: string; onChange: () => void }) {
  const recent = jobs.filter((j) => j.status === 'queued' || j.status === 'running' || Date.now() - (j.finishedAt ?? 0) < 15_000);
  if (!recent.length) return null;
  return (
    <div className="mt-3 space-y-2">
      {recent.map((j) => (
        <div key={j.id} className="rounded-lg border border-line bg-panel p-2.5 text-xs">
          <div className="mb-1.5 flex items-center gap-2">
            <span className="flex-1 truncate">{j.title}</span>
            <span className={j.status === 'error' ? 'text-danger' : j.status === 'done' ? 'text-ok' : 'text-faint'}>
              {{ queued: 'в очереди', running: j.progress >= 0 ? `${Math.round(j.progress * 100)}%` : 'выполняется', done: 'готово', error: 'ошибка', cancelled: 'отменено' }[j.status]}
            </span>
            {(j.status === 'queued' || j.status === 'running') && <button className="text-faint hover:text-danger" onClick={() => api.cancelJob(j.id).then(onChange)} aria-label="Отменить"><X size={12} /></button>}
          </div>
          {(j.status === 'queued' || j.status === 'running') && <Bar p={j.status === 'queued' ? 0 : j.progress} />}
          {j.message && <div className="mt-1 text-faint">{j.message}</div>}
          {j.error && <div className="mt-1 text-danger">{j.error}</div>}
        </div>
      ))}
    </div>
  );
}

function AnalyzeForm({ d, range, onStart }: { d: MediaDetail; range: { a: number | null; b: number | null }; onStart: (p: AnalyzeParams) => void }) {
  const models = useApp((s) => s.models);
  const vision = models.filter((m) => m.profile?.capabilities.includes('vision'));
  const [p, setP] = useState<AnalyzeParams>({ model: vision[0]?.name ?? '', mode: 'balanced', sceneDetect: true, gameplay: false, includeTranscript: !!d.transcript, intervalSec: 5 });
  useEffect(() => {
    if (!p.model && vision[0]) setP((x) => ({ ...x, model: vision[0]!.name }));
  }, [vision, p.model]);
  if (d.media.kind !== 'video') return <div className="text-sm text-muted">Для аудио доступна транскрипция (вкладка «Транскрипт»). Модели Ollama сейчас не принимают звук напрямую.</div>;
  const set = <K extends keyof AnalyzeParams>(k: K, v: AnalyzeParams[K]) => setP((x) => ({ ...x, [k]: v }));
  const useRange = range.a != null && range.b != null && range.b > range.a;
  const frameCount = { quick: 6, balanced: 12, detailed: 24, interval: Math.min(64, Math.ceil(((useRange ? range.b! - range.a! : d.media.info.duration) || 1) / (p.intervalSec || 5))), manual: 0 }[p.mode];
  return (
    <div className="space-y-3 text-sm">
      <div className="rounded-lg border border-line-soft bg-panel p-3 text-xs text-muted">
        Как это работает: из видео извлекаются отдельные кадры, vision-модель описывает каждый, затем составляется сводка. Это <b>не</b> непрерывный просмотр видео: события между кадрами могут быть пропущены. Звук учитывается только через транскрипт.
      </div>
      {!vision.length && (
        <div className="flex items-center gap-2 rounded-lg border border-warn/40 bg-warn/10 p-3 text-xs text-warn">
          <AlertTriangle size={14} /> Нет моделей с поддержкой изображений. Например: <code>ollama pull gemma3:4b</code> или <code>qwen2.5vl:7b</code>.
        </div>
      )}
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3">
        <label className="block text-xs text-muted">Модель (vision)
          <select className="input mt-1 w-full" value={p.model} onChange={(e) => set('model', e.target.value)}>
            {vision.map((m) => <option key={m.name}>{m.name}</option>)}
          </select>
        </label>
        <label className="block text-xs text-muted">Режим
          <select className="input mt-1 w-full" value={p.mode} onChange={(e) => set('mode', e.target.value as AnalyzeParams['mode'])}>
            <option value="quick">Быстрый (6 кадров)</option>
            <option value="balanced">Сбалансированный (12)</option>
            <option value="detailed">Подробный (24)</option>
            <option value="interval">Каждые N секунд</option>
          </select>
        </label>
        {p.mode === 'interval' && (
          <label className="block text-xs text-muted">Интервал, с
            <input type="number" min={0.2} step={0.5} className="input mt-1 w-full" value={p.intervalSec} onChange={(e) => set('intervalSec', Number(e.target.value))} />
          </label>
        )}
      </div>
      <div className="flex flex-wrap gap-4 text-xs">
        <label className="flex items-center gap-1.5"><input type="checkbox" checked={!!p.sceneDetect} onChange={(e) => set('sceneDetect', e.target.checked)} /> Добавить кадры на сменах сцен</label>
        <label className="flex items-center gap-1.5"><input type="checkbox" checked={!!p.gameplay} onChange={(e) => set('gameplay', e.target.checked)} /> Геймплей / рендер (артефакты, UI, освещение)</label>
        <label className={`flex items-center gap-1.5 ${d.transcript ? '' : 'opacity-50'}`} title={d.transcript ? '' : 'Сначала создайте транскрипт'}>
          <input type="checkbox" disabled={!d.transcript} checked={!!p.includeTranscript && !!d.transcript} onChange={(e) => set('includeTranscript', e.target.checked)} /> Учитывать транскрипт
        </label>
      </div>
      <label className="block text-xs text-muted">На что обратить внимание (необязательно)
        <textarea className="input mt-1 w-full" rows={2} maxLength={2000} value={p.prompt ?? ''} onChange={(e) => set('prompt', e.target.value)} placeholder="Например: мерцание теней, z-fighting, читаемость HUD" />
      </label>
      <div className="flex items-center gap-3">
        <button className="btn btn-primary" disabled={!p.model} onClick={() => onStart({ ...p, ...(useRange ? { start: range.a!, end: range.b! } : {}) })}>
          <Sparkles size={13} /> Запустить анализ
        </button>
        <span className="text-xs text-faint">
          ≈ {frameCount}{p.sceneDetect ? '+' : ''} кадров {useRange ? `в диапазоне ${clock(range.a!)}–${clock(range.b!)}` : 'по всему видео'}. Время зависит от модели и GPU.
        </span>
      </div>
      {p.gameplay && <div className="text-[11px] text-faint">FPS игры по видео не оценивается: частота кадров контейнера отражает запись, а не производительность. Для FPS используйте Performance Lab с логами frametime.</div>}
    </div>
  );
}

function Transcript({ d, tools, t, onSeek, onStart, onSaved }: { d: MediaDetail; tools: Tools | null; t: number; onSeek: (s: number) => void; onStart: () => void; onSaved: () => void }) {
  const toast = useApp((s) => s.toast);
  const [segs, setSegs] = useState<Segment[]>(d.transcript ?? []);
  const [dirty, setDirty] = useState(false);
  const [q, setQ] = useState('');
  useEffect(() => {
    if (!dirty) setSegs(d.transcript ?? []);
  }, [d.transcript, dirty]);
  const ready = tools?.whisper && tools?.whisperModel;
  const running = d.jobs.some((j) => j.kind === 'transcribe' && (j.status === 'running' || j.status === 'queued'));
  const shown = q ? segs.map((s, i) => [s, i] as const).filter(([s]) => s.text.toLowerCase().includes(q.toLowerCase())) : segs.map((s, i) => [s, i] as const);
  const save = async () => {
    await api.saveTranscript(d.media.id, segs);
    setDirty(false);
    toast('ok', 'Транскрипт сохранён');
    onSaved();
  };
  return (
    <div className="space-y-3 text-sm">
      {!ready && (
        <div className="rounded-lg border border-line-soft bg-panel p-3 text-xs text-muted">
          Локальное распознавание речи не настроено. Установите <b>whisper.cpp</b> (whisper-cli.exe) и модель ggml (например <code>ggml-small.bin</code>), затем укажите пути в Настройках → Медиа. Аудио никуда не отправляется.
        </div>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <button className="btn btn-primary" onClick={onStart} disabled={!ready || running}><RefreshCw size={13} /> {segs.length ? 'Распознать заново' : 'Создать транскрипт'}</button>
        {segs.length > 0 && (
          <>
            <div className="relative">
              <Search size={13} className="absolute left-2.5 top-2 text-faint" />
              <input className="input w-56 pl-8" placeholder="Поиск по тексту" value={q} onChange={(e) => setQ(e.target.value)} />
            </div>
            <button className="btn" disabled={!dirty} onClick={save}><Save size={13} /> Сохранить</button>
            <div className="flex-1" />
            {(['srt', 'vtt', 'txt'] as const).map((f) => <a key={f} className="btn" href={`/api/media/${d.media.id}/transcript.${f}`}><Download size={13} /> {f.toUpperCase()}</a>)}
          </>
        )}
      </div>
      <div className="max-h-[420px] space-y-1 overflow-y-auto">
        {shown.map(([s, i]) => (
          <div key={i} className={`flex gap-2 rounded-md px-2 py-1 ${t >= s.start && t < s.end ? 'bg-accent/10' : ''}`}>
            <button className="shrink-0 pt-1 font-mono text-[11px] text-accent hover:underline" onClick={() => onSeek(s.start)}>{clock(s.start)}</button>
            <textarea
              className="min-h-0 flex-1 resize-none bg-transparent text-[13px] outline-none focus:bg-raised"
              rows={1}
              value={s.text}
              onChange={(e) => {
                const v = e.target.value;
                setSegs((x) => x.map((y, k) => (k === i ? { ...y, text: v } : y)));
                setDirty(true);
              }}
            />
          </div>
        ))}
      </div>
    </div>
  );
}

function Reports({ d, onSeek }: { d: MediaDetail; onSeek: (s: number) => void }) {
  const newest = d.analyses[0]?.id ?? null;
  const [open, setOpen] = useState<string | null>(newest);
  useEffect(() => setOpen(newest), [newest]);
  if (!d.analyses.length) return <div className="text-sm text-faint">Отчётов пока нет.</div>;
  return (
    <div className="space-y-2">
      {d.analyses.map((a) => (
        <div key={a.id} className="rounded-lg border border-line bg-panel">
          <button className="flex w-full items-center gap-2 px-3 py-2 text-left text-xs" onClick={() => setOpen(open === a.id ? null : a.id)}>
            <Sparkles size={13} className="text-accent" />
            <span className="flex-1">{new Date(a.createdAt).toLocaleString()} · {a.model} · {String(a.params.mode)} · {a.observations.length} наблюдений</span>
            <a className="text-faint hover:text-text" href={`data:text/markdown;charset=utf-8,${encodeURIComponent(a.report)}`} download={`analysis-${a.id.slice(0, 8)}.md`} onClick={(e) => e.stopPropagation()}><Download size={13} /></a>
          </button>
          {open === a.id && (
            <div className="border-t border-line-soft p-3">
              <div className="prose-sm mb-3 text-[13px]"><Markdown text={a.report} /></div>
              <div className="grid grid-cols-2 gap-2 md:grid-cols-3">
                {a.observations.map((o, i) => (
                  <button key={i} className="rounded-md border border-line-soft p-1.5 text-left text-[11.5px] hover:border-accent/50" onClick={() => onSeek(o.t)}>
                    {o.frame && <img src={`/api/media/${d.media.id}/frames/${o.frame}`} alt="" loading="lazy" className="mb-1 w-full rounded" />}
                    <span className="font-mono text-accent">{clock(o.t)}</span> <span className="text-muted">{o.text}</span>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      ))}
    </div>
  );
}

function Compare({ id, dur, t }: { id: string; dur: number; t: number }) {
  const [a, setA] = useState(Math.min(dur * 0.25, dur));
  const [b, setB] = useState(Math.min(dur * 0.75, dur));
  const [split, setSplit] = useState<'side' | 'slider'>('side');
  const [pos, setPos] = useState(50);
  const Pick = ({ v, set, label }: { v: number; set: (n: number) => void; label: string }) => (
    <div className="flex items-center gap-2 text-xs">
      <span className="w-4 font-semibold">{label}</span>
      <input type="range" min={0} max={dur} step={0.01} value={v} onChange={(e) => set(Number(e.target.value))} className="flex-1" />
      <span className="w-20 tabular-nums">{clock(v, 2)}</span>
      <button className="btn" onClick={() => set(t)}>= текущий</button>
    </div>
  );
  return (
    <div className="space-y-3">
      <Pick v={a} set={setA} label="A" />
      <Pick v={b} set={setB} label="B" />
      <div className="flex gap-1 text-xs">
        <button className={`btn ${split === 'side' ? 'btn-primary' : ''}`} onClick={() => setSplit('side')}><Columns2 size={13} /> Рядом</button>
        <button className={`btn ${split === 'slider' ? 'btn-primary' : ''}`} onClick={() => setSplit('slider')}>Шторка</button>
      </div>
      {split === 'side' ? (
        <div className="grid grid-cols-2 gap-2">
          <img src={frameUrl(id, a, 960)} alt="A" className="w-full rounded-lg border border-line" />
          <img src={frameUrl(id, b, 960)} alt="B" className="w-full rounded-lg border border-line" />
        </div>
      ) : (
        <div className="relative select-none overflow-hidden rounded-lg border border-line" onMouseMove={(e) => e.buttons === 1 && setPos(((e.clientX - e.currentTarget.getBoundingClientRect().left) / e.currentTarget.clientWidth) * 100)}>
          <img src={frameUrl(id, b, 1280)} alt="B" className="block w-full" draggable={false} />
          <img src={frameUrl(id, a, 1280)} alt="A" className="absolute inset-0 block w-full" style={{ clipPath: `inset(0 ${100 - pos}% 0 0)` }} draggable={false} />
          <div className="absolute inset-y-0 w-0.5 bg-white" style={{ left: `${pos}%` }} />
        </div>
      )}
    </div>
  );
}
