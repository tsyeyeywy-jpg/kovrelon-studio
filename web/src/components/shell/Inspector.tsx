import { useEffect, useState } from 'react';
import { AlertTriangle, ChevronDown, ChevronRight, Cpu, ExternalLink, GitBranch, Layers, Monitor, Power, SlidersHorizontal, X, CheckCircle2 } from 'lucide-react';
import { useApp } from '../../store';
import { api, subscribe, type MonitorSample, type ConvOptions } from '../../lib/api';
import { desktop } from '../../lib/desktop';
import { bytes } from '../../lib/format';
import { DiagnosticsDrawer } from '../DiagnosticsDrawer';

/**
 * 0.9 inspector — the optional right panel of the concept (Model, Generation settings, Hardware,
 * Project & Git). It is closed by default and toggled from the top bar (Ctrl+]); every number is
 * live data from Ollama, the OS and nvidia-smi, nothing is decorative.
 */
export function Inspector({ onClose }: { onClose(): void }) {
  const [tab, setTab] = useState<'overview' | 'diag'>('overview');
  return (
    <aside className="flex w-[340px] shrink-0 flex-col gap-3 overflow-y-auto border-l border-line-soft bg-panel/40 p-3 side-scroll" aria-label="Инспектор">
      <div className="flex items-center gap-1">
        <button className="tab h-8" aria-selected={tab === 'overview'} onClick={() => setTab('overview')}>Обзор</button>
        <button className="tab h-8" aria-selected={tab === 'diag'} onClick={() => setTab('diag')}>Диагностика ответа</button>
        <div className="flex-1" />
        <button className="icon-btn" onClick={onClose} aria-label="Закрыть инспектор"><X size={15} /></button>
      </div>
      {tab === 'overview' ? (
        <>
          <ModelCard />
          <GenerationCard />
          <HardwareCard />
          <ProjectCard />
        </>
      ) : (
        <div className="relative min-h-[60vh]"><DiagnosticsDrawer onClose={() => setTab('overview')} embedded /></div>
      )}
    </aside>
  );
}

function Card({ icon: I, title, right, children }: { icon: typeof Cpu; title: string; right?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className="surface p-4">
      <div className="mb-3 flex items-center gap-2.5 text-[15px] font-semibold"><I size={17} className="text-muted" /> {title}<div className="flex-1" />{right}</div>
      {children}
    </section>
  );
}
const Row = ({ label, children }: { label: string; children: React.ReactNode }) => (
  <div className="mb-2.5 grid grid-cols-[96px_1fr] items-center gap-2 text-[13px]"><span className="text-muted">{label}</span><div className="min-w-0">{children}</div></div>
);

function ModelCard() {
  const { current, models, status, updateConversation, noteModelUsed, refreshStatus, toast } = useApp();
  const chatModels = models.filter((m) => !m.profile || m.profile.capabilities.includes('completion'));
  const entry = models.find((m) => m.name === current?.model);
  const loaded = status?.loaded?.find((l) => l.name === current?.model);
  const [gpu, setGpu] = useState<{ totalMiB: number; usedMiB: number } | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let alive = true;
    api.monitorSnapshot().then((x) => {
      const g = x.gpus[0];
      if (alive) setGpu(g?.memTotalMiB != null && g.memUsedMiB != null ? { totalMiB: g.memTotalMiB, usedMiB: g.memUsedMiB } : null);
    }).catch(() => alive && setGpu(null));
    return () => {
      alive = false;
    };
  }, [current?.model, loaded?.size_vram]);
  // Free VRAM for this model: what is free now plus what the model itself already occupies.
  const freeBytes = gpu ? Math.max(0, (gpu.totalMiB - gpu.usedMiB) * 1024 * 1024) + (loaded?.size_vram ?? 0) : null;
  const tooBig = entry && freeBytes !== null && entry.size > freeBytes;
  const unload = async () => {
    if (!current?.model) return;
    setBusy(true);
    try {
      await api.unload(current.model);
      await refreshStatus();
      toast('ok', `Модель ${current.model} выгружена из памяти`);
    } catch (e) {
      toast('error', (e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card icon={Layers} title="Модель">
      <Row label="Провайдер"><div className="input flex h-9 items-center">Ollama (локально)</div></Row>
      <Row label="Модель">
        <select className="input h-9" value={current?.model ?? ''} disabled={!current} onChange={(e) => current && (noteModelUsed(e.target.value), updateConversation(current.id, { model: e.target.value }))}>
          {!current?.model && <option value="">—</option>}
          {chatModels.map((m) => <option key={m.name} value={m.name}>{m.name}</option>)}
        </select>
      </Row>
      <div className="flex items-center gap-2 text-[12.5px] text-muted">
        <span className={`h-2.5 w-2.5 rounded-full ${status?.connected ? 'bg-ok' : 'bg-danger'}`} />
        {status?.connected ? 'Готово' : 'Нет связи'} · <span className="truncate">{status?.url || '—'}</span>
        {status?.url && desktop() && <button className="icon-btn ml-auto h-6 w-6" title="Открыть адрес Ollama" onClick={() => void desktop()!.openExternal(status.url)}><ExternalLink size={13} /></button>}
      </div>
      <div className="mt-3 flex items-center gap-2 text-[12.5px]">
        <span className="min-w-0 flex-1 truncate text-muted">
          {entry ? `Размер: ${bytes(entry.size)}` : 'Размер: —'}
          {loaded ? ` · в памяти, GPU ${loaded.size ? Math.round(((loaded.size_vram ?? 0) / loaded.size) * 100) : 0}%` : ' · не загружена'}
        </span>
        <button className="btn h-8 px-2.5 text-xs" disabled={!loaded || busy} onClick={() => void unload()} title={loaded ? 'Освободить RAM и VRAM (keep_alive 0)' : 'Модель сейчас не в памяти'}>
          <Power size={12} /> {busy ? 'Выгружаю…' : 'Выгрузить модель'}
        </button>
      </div>
      {tooBig && (
        <div className="mt-2 flex items-start gap-1.5 rounded-lg border border-warn/40 bg-warn/10 px-2.5 py-2 text-[12px] text-warn" role="alert">
          <AlertTriangle size={13} className="mt-0.5 shrink-0" />
          <span>Модель ({bytes(entry!.size)}) больше свободной VRAM ({bytes(freeBytes!)}): часть слоёв уйдёт на CPU, генерация замедлится. Выгрузите другие модели или выберите квантование меньше.</span>
        </div>
      )}
      {status?.mock && <div className="mt-2 text-[11.5px] text-warn">MOCK-сервер: ответы и размеры не настоящие</div>}
    </Card>
  );
}

function Slider({ label, k, min, max, step, opts, set, fallback }: { label: string; k: 'temperature' | 'top_p'; min: number; max: number; step: number; opts: ConvOptions; set(p: Partial<ConvOptions>): void; fallback: number }) {
  const v = (opts[k] as number | undefined) ?? fallback;
  const auto = opts[k] === undefined;
  return (
    <div className="mb-3 grid grid-cols-[96px_1fr_54px] items-center gap-2 text-[13px]" title={auto ? 'Не задано: используется значение модели' : undefined}>
      <span className="text-muted">{label}</span>
      <input type="range" className="slider" min={min} max={max} step={step} value={v} onChange={(e) => set({ [k]: Number(e.target.value) })} aria-label={label} />
      <input className={`input h-8 px-1.5 text-center ${auto ? 'text-faint' : ''}`} value={v} onChange={(e) => { const n = Number(e.target.value); if (!Number.isNaN(n)) set({ [k]: Math.min(max, Math.max(min, n)) }); }} aria-label={`${label}, значение`} />
    </div>
  );
}

function GenerationCard() {
  const { current, updateConversation } = useApp();
  const [adv, setAdv] = useState(false);
  if (!current) return null;
  const o = current.options;
  const set = (p: Partial<ConvOptions>) => updateConversation(current.id, { options: { ...o, ...p } });
  return (
    <Card icon={SlidersHorizontal} title="Параметры генерации">
      <Slider label="Temperature" k="temperature" min={0} max={2} step={0.05} opts={o} set={set} fallback={0.8} />
      <Slider label="Top P" k="top_p" min={0} max={1} step={0.01} opts={o} set={set} fallback={0.9} />
      <Row label="Макс. токены"><input className="input h-9" type="number" min={-1} max={32768} placeholder="без лимита" value={o.num_predict ?? ''} onChange={(e) => set({ num_predict: e.target.value === '' ? undefined : Number(e.target.value) })} /></Row>
      <button className="flex items-center gap-1.5 text-[13px] text-muted hover:text-text" onClick={() => setAdv(!adv)} aria-expanded={adv}>{adv ? <ChevronDown size={14} /> : <ChevronRight size={14} />} Дополнительно</button>
      {adv && (
        <div className="mt-3">
          <Row label="Top K"><input className="input h-8" type="number" min={0} max={200} placeholder="авто" value={o.top_k ?? ''} onChange={(e) => set({ top_k: e.target.value === '' ? undefined : Number(e.target.value) })} /></Row>
          <Row label="Повторы"><input className="input h-8" type="number" step={0.01} min={0.5} max={2} placeholder="авто" value={o.repeat_penalty ?? ''} onChange={(e) => set({ repeat_penalty: e.target.value === '' ? undefined : Number(e.target.value) })} /></Row>
          <Row label="Контекст"><input className="input h-8" type="number" min={512} step={512} placeholder="авто" value={o.num_ctx ?? ''} onChange={(e) => set({ num_ctx: e.target.value === '' ? undefined : Number(e.target.value) })} /></Row>
          <button className="btn btn-ghost h-7 px-2 text-xs" onClick={() => set({ temperature: undefined, top_p: undefined, top_k: undefined, num_predict: undefined, repeat_penalty: undefined, num_ctx: undefined })}>Сбросить к значениям модели</button>
        </div>
      )}
    </Card>
  );
}

function Meter({ label, name, pct, text }: { label: string; name: string; pct: number | null; text?: string }) {
  return (
    <div className="mb-3 grid grid-cols-[52px_1fr_42px] items-center gap-2 text-[12.5px]">
      <span className="text-muted">{label}</span>
      <div className="min-w-0">
        <div className="mb-1 truncate text-[12px]" title={name}>{name}</div>
        <div className="meter"><span style={{ width: `${Math.max(0, Math.min(100, pct ?? 0))}%` }} /></div>
      </div>
      <span className="text-right tabular-nums text-muted">{pct === null ? '—' : `${Math.round(pct)}%`}{text}</span>
    </div>
  );
}

function HardwareCard() {
  const status = useApp((s) => s.status);
  const [snap, setSnap] = useState<Awaited<ReturnType<typeof api.monitorSnapshot>> & { cpu?: { model: string | null; threads: number }; ram?: { totalBytes: number; freeBytes: number } } | null>(null);
  const [s, setS] = useState<MonitorSample | null>(null);
  useEffect(() => {
    void api.monitorSnapshot().then((x) => setSnap(x as never)).catch(() => {});
    // Live samples only while the inspector is open; the server stops nvidia-smi when nobody listens.
    return subscribe('/api/monitor/stream', (d) => setS(d as MonitorSample), undefined, 'sample');
  }, []);
  const gpu = s?.gpus[0] ?? snap?.gpus[0];
  const vramPct = gpu?.memUsedMiB != null && gpu.memTotalMiB ? (gpu.memUsedMiB / gpu.memTotalMiB) * 100 : null;
  const ramPct = s ? (s.ramUsedGiB / s.ramTotalGiB) * 100 : snap?.ram ? ((snap.ram.totalBytes - snap.ram.freeBytes) / snap.ram.totalBytes) * 100 : null;
  return (
    <Card icon={Monitor} title="Оборудование" right={status?.connected ? <span className="badge badge-ok">Работает</span> : <span className="badge">Нет связи</span>}>
      <Meter label="GPU" name={gpu ? gpu.name + (gpu.memTotalMiB ? ` (${Math.round(gpu.memTotalMiB / 1024)} GB)` : '') : snap?.gpuError ? 'nvidia-smi недоступен' : '—'} pct={gpu?.utilPct ?? null} />
      <Meter label="VRAM" name={gpu?.memUsedMiB != null && gpu.memTotalMiB ? `${(gpu.memUsedMiB / 1024).toFixed(1)} / ${(gpu.memTotalMiB / 1024).toFixed(1)} GB` : '—'} pct={vramPct} />
      <Meter label="CPU" name={snap?.cpu?.model ? `${snap.cpu.model} (${snap.cpu.threads} потоков)` : '—'} pct={s?.cpuPct ?? null} />
      <Meter label="RAM" name={s ? `${s.ramUsedGiB.toFixed(1)} / ${s.ramTotalGiB.toFixed(1)} GB` : snap?.ram ? `${bytes(snap.ram.totalBytes - snap.ram.freeBytes)} / ${bytes(snap.ram.totalBytes)}` : '—'} pct={ramPct} />
      {snap?.gpuError && <div className="text-[11.5px] text-faint">GPU: {snap.gpuError}</div>}
    </Card>
  );
}

function ProjectCard() {
  const { current, setView, openInProject } = useApp();
  const [g, setG] = useState<Awaited<ReturnType<typeof api.gitStatus>> | null>(null);
  const [name, setName] = useState('');
  const pid = current?.projectId ?? null;
  useEffect(() => {
    if (!pid) return setG(null);
    api.gitStatus(pid).then(setG).catch(() => setG(null));
    api.projects().then((r) => setName(r.projects.find((p) => p.id === pid)?.name ?? '')).catch(() => {});
  }, [pid, current?.updatedAt]);
  return (
    <Card icon={GitBranch} title="Проект и Git">
      {!pid ? (
        <div className="text-[12.5px] text-muted">Чат работает в своей папке. Подключите проект в меню рабочей области композера.</div>
      ) : (
        <>
          <Row label="Репозиторий"><div className="flex items-center gap-2"><span className="truncate">{name || '—'}</span><button className="icon-btn ml-auto h-6 w-6" title="Открыть проект" onClick={() => openInProject({ projectId: pid })}><ExternalLink size={13} /></button></div></Row>
          {g?.repo ? (
            <>
              <Row label="Ветка"><button className="input flex h-9 items-center justify-between" onClick={() => setView('github')}>{g.branch ?? '—'} <ChevronDown size={14} className="text-faint" /></button></Row>
              <div className="flex items-center gap-2 text-[12.5px] text-muted">
                {g.files.length ? <span className="text-warn">● изменений: {g.files.length}</span> : <><CheckCircle2 size={14} className="text-ok" /> Актуально</>} · {g.ahead} впереди, {g.behind} позади
              </div>
            </>
          ) : (
            <div className="text-[12.5px] text-muted">Папка проекта — не git-репозиторий.</div>
          )}
        </>
      )}
    </Card>
  );
}
