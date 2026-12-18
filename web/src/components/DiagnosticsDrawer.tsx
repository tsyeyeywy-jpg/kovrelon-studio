import { useEffect, useState } from 'react';
import { Cpu, Gauge, HardDrive, Power, X, Activity } from 'lucide-react';
import { useApp, selectCurrentModel } from '../store';
import { useT } from '../lib/i18n';
import { bytes, compact, promptTokPerSec, sec, tokPerSec } from '../lib/format';
import { api, type GpuSample } from '../lib/api';
import { CapBadges } from './CapBadges';
import { Collapsible } from './Collapsible';

/** Live GPU sample from nvidia-smi while the drawer is open (every 3 s). Null when not measurable. */
export function useGpuLive(active: boolean, everyMs = 3000) {
  const [gpu, setGpu] = useState<{ g: GpuSample | null; error: string | null } | null>(null);
  useEffect(() => {
    if (!active) return;
    let alive = true;
    const tick = () => api.monitorSnapshot().then((s) => alive && setGpu({ g: s.gpus[0] ?? null, error: s.gpuError }), (e) => alive && setGpu({ g: null, error: (e as Error).message }));
    void tick();
    const h = setInterval(() => document.visibilityState === 'visible' && void tick(), everyMs);
    return () => ((alive = false), clearInterval(h));
  }, [active, everyMs]);
  return gpu;
}

/**
 * Optional diagnostics drawer (Ctrl+]): detailed telemetry that used to live in
 * the permanent right panel. Only measured values are shown.
 */
export function DiagnosticsDrawer({ onClose, embedded }: { onClose: () => void; embedded?: boolean }) {
  const t = useT();
  const { messages, status, current, refreshStatus, refreshModels, toast, setView } = useApp();
  const model = useApp(selectCurrentModel);
  const gpu = useGpuLive(true);
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === 'Escape' && !document.querySelector('[role=dialog]') && onClose();
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [onClose]);
  const lastA = [...messages].reverse().find((m) => m.role === 'assistant' && m.metrics);
  const m = lastA?.metrics;
  return (
    <aside className={embedded ? 'flex flex-col gap-3 text-[13px]' : 'drawer absolute bottom-0 right-0 top-0 z-30 flex w-[min(340px,92vw)] flex-col gap-3 overflow-y-auto border-l border-line bg-panel/95 p-3 text-[13px] shadow-2xl backdrop-blur'} style={embedded ? undefined : { animation: 'drawer-in .16s ease-out' }} aria-label="Диагностика чата">
      <div className={embedded ? 'hidden' : 'flex items-center gap-2'}>
        <Activity size={15} className="text-accent" />
        <span className="flex-1 font-semibold">Диагностика</span>
        <button className="icon-btn" onClick={onClose} title="Закрыть (Esc)"><X size={15} /></button>
      </div>
      <Collapsible id="model" icon={Cpu} title={t('right.model')}>
        {model ? (
          <>
            <div className="truncate font-medium">{model.name}</div>
            <div className="mt-1 text-xs text-faint">{[model.family, model.parameterSize, model.quantization, bytes(model.size)].filter(Boolean).join(' · ')}</div>
            <div className="mt-2"><CapBadges caps={model.profile?.capabilities ?? []} labels /></div>
            {model.profile?.contextLength && <div className="mt-1 text-xs text-faint">Макс. контекст модели: {compact(model.profile.contextLength)}</div>}
          </>
        ) : <div className="text-faint">{current?.model ? `${current.model} — не установлена` : t('chat.noModel')}</div>}
      </Collapsible>

      <Collapsible id="last" icon={Gauge} title={t('right.last')}>
        {m ? (
          <>
            <Row k="Генерация" v={tokPerSec(m) ? `${tokPerSec(m)!.toFixed(1)} ${t('tokps')}` : '—'} />
            <Row k="Обработка промпта" v={promptTokPerSec(m) ? `${promptTokPerSec(m)!.toFixed(0)} ${t('tokps')}` : '—'} />
            <Row k="До первого токена" v={m.ttft_ms != null ? `${(m.ttft_ms / 1000).toFixed(2)} с` : '—'} />
            <Row k="Загрузка модели" v={sec(m.load_duration)} />
            <Row k="Токены промпта / ответа" v={`${m.prompt_eval_count ?? '—'} / ${m.eval_count ?? '—'}`} />
            <Row k="Всего" v={sec(m.total_duration)} />
            <div className="mt-1 text-[11px] text-faint">Измерено Ollama; время до первого токена — Kovrelon.</div>
          </>
        ) : <div className="text-xs text-faint">Нет данных — отправьте сообщение.</div>}
      </Collapsible>

      <Collapsible id="gpu" icon={Gauge} title="GPU сейчас">
        {gpu?.g ? (
          <>
            <div className="truncate text-xs">{gpu.g.name}</div>
            <Row k="Загрузка GPU" v={gpu.g.utilPct != null ? `${gpu.g.utilPct}%` : '—'} />
            <Row k="VRAM" v={gpu.g.memUsedMiB != null && gpu.g.memTotalMiB ? `${(gpu.g.memUsedMiB / 1024).toFixed(1)} / ${(gpu.g.memTotalMiB / 1024).toFixed(1)} ГБ` : '—'} />
            <Row k="Температура" v={gpu.g.tempC != null ? `${gpu.g.tempC} °C` : '—'} />
            <div className="mt-1 text-[11px] text-faint">nvidia-smi, обновление раз в 3 с, пока панель открыта.</div>
          </>
        ) : <div className="text-xs text-faint">{gpu ? `Не измеряется: ${gpu.error ?? 'GPU NVIDIA не найден'}` : 'Измерение…'}</div>}
      </Collapsible>

      <Collapsible id="loaded" icon={HardDrive} title={t('right.loaded')}>
        {status?.loaded?.length ? status.loaded.map((l) => {
          const g = l.size ? Math.round(((l.size_vram ?? 0) / l.size) * 100) : 0;
          return (
            <div key={l.name} className="mb-2">
              <div className="flex items-center justify-between">
                <span className="truncate">{l.name}</span>
                <button className="icon-btn" title={t('models.unload')} onClick={async () => { try { await api.unload(l.name); await Promise.all([refreshStatus(), refreshModels()]); } catch (e) { toast('error', (e as Error).message); } }}><Power size={13} /></button>
              </div>
              <div className="text-[11px] text-faint">{bytes(l.size)} · GPU {g}% / CPU {100 - g}%{l.context_length ? ` · ctx ${compact(l.context_length)}` : ''}</div>
            </div>
          );
        }) : <div className="text-xs text-faint">Нет загруженных моделей.</div>}
        <div className="text-[11px] text-faint">{t('right.placement')}.</div>
      </Collapsible>
      <button className="btn btn-ghost justify-center" onClick={() => setView('perf')}>Подробнее в Performance Lab</button>
    </aside>
  );
}

const Row = ({ k, v }: { k: string; v: string }) => (
  <div className="flex justify-between py-0.5 text-xs"><span className="text-muted">{k}</span><span className="tabular-nums">{v}</span></div>
);
