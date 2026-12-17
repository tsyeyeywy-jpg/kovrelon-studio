import { useEffect, useMemo, useState } from 'react';
import { ChevronDown, Cpu, RefreshCw, Search } from 'lucide-react';
import { useApp } from '../../store';
import { api, type ModelEntry } from '../../lib/api';
import { bytes } from '../../lib/format';
import { CapBadges } from '../CapBadges';
import { Popover } from './Popover';

const GiB = 1024 ** 3;

/**
 * Rough memory need of a model: weights (file size) + ~10% and ~0.5 GiB of
 * runtime buffers. The KV cache for the context comes on top; it is shown in
 * the model settings panel for the selected context size.
 */
export function estimateNeed(m: ModelEntry) {
  return m.size * 1.1 + 0.5 * GiB;
}
export function fitLabel(need: number, vram: number | null): { text: string; cls: string } {
  if (!vram) return { text: 'VRAM неизвестна', cls: 'text-faint' };
  if (need <= vram * 0.9) return { text: 'в VRAM', cls: 'text-ok' };
  if (need <= vram) return { text: 'впритык', cls: 'text-warn' };
  return { text: 'частично CPU', cls: 'text-danger' };
}

/** VRAM of the first GPU: measured (nvidia-smi) when possible, else the hardware preset from settings. */
export function useVram(active: boolean) {
  const settings = useApp((s) => s.settings);
  const [measured, setMeasured] = useState<{ total: number; used: number | null; name: string } | null>(null);
  useEffect(() => {
    if (!active) return;
    let alive = true;
    api.monitorSnapshot().then((s) => {
      const g = s.gpus[0];
      if (alive && g?.memTotalMiB) setMeasured({ total: g.memTotalMiB * 1024 * 1024, used: g.memUsedMiB != null ? g.memUsedMiB * 1024 * 1024 : null, name: g.name });
    }, () => {});
    return () => void (alive = false);
  }, [active]);
  const PRESET_GB: Record<string, number> = { 'rtx4050-6gb': 6, 'rtx3060-12gb': 12, 'gpu-16gb': 16, 'gpu-24gb': 24, 'cpu-only': 0 };
  const preset = PRESET_GB[settings?.hardwarePreset ?? ''];
  if (measured) return { vram: measured.total, used: measured.used, source: `измерено: ${measured.name}` };
  if (preset) return { vram: preset * GiB, used: null, source: 'по пресету оборудования в настройках' };
  return { vram: null, used: null, source: 'видеопамять не определена' };
}

/** Compact model selector in the composer (Phase 92). */
export function ModelMenu() {
  const current = useApp((s) => s.current);
  const models = useApp((s) => s.models);
  const refresh = useApp((s) => s.refreshModels);
  const update = useApp((s) => s.updateConversation);
  const newConversation = useApp((s) => s.newConversation);
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const hw = useVram(open);
  const value = current?.model ?? null;
  const cur = models.find((m) => m.name === value);
  const list = useMemo(() => {
    const f = q.trim().toLowerCase();
    return models
      .filter((m) => !f || `${m.name} ${m.family ?? ''} ${m.parameterSize ?? ''} ${m.quantization ?? ''}`.toLowerCase().includes(f))
      .sort((a, b) => Number(!!b.loaded) - Number(!!a.loaded) || a.name.localeCompare(b.name));
  }, [models, q]);
  const pick = async (name: string) => {
    setOpen(false);
    if (!current) {
      const c = await newConversation();
      await update(c.id, { model: name });
    } else await update(current.id, { model: name });
  };
  const short = value ? value.replace(/:latest$/, '') : 'Выберите модель';
  return (
    <Popover
      open={open}
      onOpenChange={(v) => (setOpen(v), v && void refresh(true))}
      width={520}
      label="Выбор модели"
      title={cur ? `${cur.name} · ${cur.parameterSize ?? '?'} · ${cur.quantization ?? '?'} · ${bytes(cur.size)}` : value ? `${value} — не установлена` : 'Модель не выбрана'}
      trigger={<><Cpu size={14} className={cur ? 'text-accent' : 'text-danger'} /><span className="max-w-[9rem] truncate sm:max-w-[14rem]">{short}</span>{value && !cur && <span className="text-danger">!</span>}<ChevronDown size={12} className="text-faint" /></>}
    >
      <div className="flex items-center gap-2 p-1.5">
        <div className="relative flex-1">
          <Search size={13} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-faint" />
          <input autoFocus className="input pl-8" placeholder="Поиск по имени, семейству, размеру…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Поиск модели" />
        </div>
        <button className="icon-btn" onClick={() => void refresh()} title="Обновить список"><RefreshCw size={14} /></button>
      </div>
      <div className="px-2 pb-1 text-[11px] text-faint">Память: {hw.source}{hw.vram ? ` · ${bytes(hw.vram)}` : ''}{hw.used != null ? `, занято ${bytes(hw.used)}` : ''}. Требования — оценка: веса + ~10% и буферы, без KV-кэша контекста.</div>
      <div role="listbox" aria-label="Установленные модели" className="max-h-[50vh] overflow-y-auto">
        {list.length === 0 && <div className="px-3 py-6 text-center text-sm text-muted">{models.length ? 'Ничего не найдено' : 'Нет установленных моделей. Скачайте модель в разделе «Модели».'}</div>}
        {list.map((m) => {
          const chat = !m.profile || m.profile.capabilities.includes('completion');
          const need = estimateNeed(m);
          const fit = fitLabel(need, hw.vram);
          return (
            <button
              key={m.name}
              role="option"
              aria-selected={m.name === value}
              disabled={!chat}
              onClick={() => void pick(m.name)}
              title={chat ? undefined : 'Embedding-модель: не для чата'}
              className={`flex w-full items-center gap-3 rounded-lg px-2.5 py-2 text-left transition-colors hover:bg-hover disabled:opacity-40 ${m.name === value ? 'bg-accent/12 ring-1 ring-accent/40' : ''}`}
            >
              <span className={`h-2 w-2 shrink-0 rounded-full ${m.loaded ? 'bg-ok shadow-[0_0_6px] shadow-ok' : 'bg-line'}`} title={m.loaded ? `Загружена: GPU ${m.loaded.gpuPercent}%` : 'Не загружена'} />
              <span className="min-w-0 flex-1">
                <span className="flex items-center gap-2">
                  <span className="truncate text-[13px] font-medium text-text">{m.name}</span>
                  {m.profile && <CapBadges caps={m.profile.capabilities.filter((c) => c !== 'completion')} />}
                </span>
                <span className="block truncate text-[11px] text-faint">
                  {[m.family, m.parameterSize, m.quantization, bytes(m.size)].filter(Boolean).join(' · ')}
                  {m.profile?.contextLength ? ` · контекст до ${Math.round(m.profile.contextLength / 1024)}k` : ''}
                  {m.loaded ? ` · загружена, GPU ${m.loaded.gpuPercent}%` : ''}
                </span>
              </span>
              <span className="shrink-0 text-right text-[11px]">
                <span className="block tabular-nums text-muted">≈ {bytes(need)}</span>
                <span className={`block ${fit.cls}`}>{fit.text}</span>
              </span>
            </button>
          );
        })}
      </div>
    </Popover>
  );
}
