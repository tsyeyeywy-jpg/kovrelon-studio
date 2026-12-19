import type { ModelProfile } from '../ollama/capabilities.js';

export interface HardwarePreset {
  id: string;
  label: string;
  vramGb: number; // 0 = CPU only
  recommendedCtx: number;
  models: string; // what fits, in plain words
  note: string;
}

/**
 * Starting points, not measurements. Real placement is visible after loading
 * a model (Ollama /api/ps → size_vram), which the status bar shows.
 */
export const HARDWARE_PRESETS: HardwarePreset[] = [
  { id: 'rtx4050-6gb', label: 'RTX 4050 Laptop · 6 ГБ', vramGb: 6, recommendedCtx: 8192, models: 'до ~4B (Q4) целиком в VRAM: qwen3:4b, gemma3:4b, qwen2.5-coder:3b', note: '7–8B в Q4 частично уйдут на CPU и будут заметно медленнее. Ноутбук может снижать частоты GPU от нагрева — замеряйте на питании от сети.' },
  { id: 'rtx3060-12gb', label: 'RTX 3060 · 12 ГБ', vramGb: 12, recommendedCtx: 16384, models: 'до ~12B (Q4): qwen3:8b, gemma3:12b, qwen2.5-coder:7b', note: '14B в Q4 помещается только с небольшим контекстом.' },
  { id: 'gpu-16gb', label: 'GPU 16 ГБ', vramGb: 16, recommendedCtx: 16384, models: 'до ~14B (Q4) с запасом под контекст', note: '' },
  { id: 'gpu-24gb', label: 'GPU 24 ГБ', vramGb: 24, recommendedCtx: 32768, models: 'до ~27–32B (Q4): gemma3:27b, qwen3:32b', note: '' },
  { id: 'cpu-only', label: 'Только CPU', vramGb: 0, recommendedCtx: 4096, models: 'малые модели 1–4B', note: 'Без GPU генерация в разы медленнее; большой контекст сильно замедляет обработку промпта.' },
];

export const CONTEXT_STEPS = [4096, 8192, 16384, 32768] as const;

export interface ContextEstimate {
  ctx: number;
  kvBytes: number | null;
  totalBytes: number | null;
  fit: 'gpu' | 'tight' | 'spill' | 'unknown' | 'cpu';
  exceedsModel: boolean;
  note: string;
}

const GB = 1024 ** 3;

/** f16 KV cache: 2 (K and V) × layers × kv_heads × head_dim × ctx × 2 bytes. An upper bound for sliding-window models. */
export function kvCacheBytes(profile: Pick<ModelProfile, 'kv'>, ctx: number, bytesPerElem = 2): number | null {
  const kv = profile.kv;
  if (!kv) return null;
  return 2 * kv.layers * kv.kvHeads * kv.headDim * ctx * bytesPerElem;
}

export function estimateContext(profile: ModelProfile, modelBytes: number | null, ctx: number, preset: HardwarePreset): ContextEstimate {
  const kvBytes = kvCacheBytes(profile, ctx);
  const exceedsModel = !!profile.contextLength && ctx > profile.contextLength;
  const overhead = 0.6 * GB; // compute graph + runtime buffers, rough
  const totalBytes = kvBytes != null && modelBytes ? modelBytes + kvBytes + overhead : null;
  let fit: ContextEstimate['fit'] = 'unknown';
  let note = '';
  if (preset.vramGb === 0) {
    fit = 'cpu';
    note = 'Работа на CPU: память — системная RAM.';
  } else if (totalBytes != null) {
    const usable = (preset.vramGb - 0.5) * GB; // Windows desktop + driver reserve
    fit = totalBytes <= usable * 0.95 ? 'gpu' : totalBytes <= usable * 1.1 ? 'tight' : 'spill';
    note =
      fit === 'gpu'
        ? 'Должно поместиться в VRAM.'
        : fit === 'tight'
          ? 'На грани: часть слоёв может уйти на CPU. Закройте игры и браузер с аппаратным ускорением.'
          : 'Не помещается в VRAM: Ollama разместит часть модели на CPU — генерация станет заметно медленнее.';
  } else note = 'Нет данных о геометрии внимания модели — оценка невозможна.';
  if (exceedsModel) note += ` Больше максимума модели (${profile.contextLength}) — будет уменьшено.`;
  return { ctx, kvBytes, totalBytes, fit, exceedsModel, note };
}

export const CONTEXT_TRADEOFFS =
  'Больший контекст позволяет держать в памяти длинную переписку и документы, но KV-кэш растёт линейно с num_ctx: больше VRAM, медленнее обработка промпта. Оценка KV-кэша рассчитана для f16 и является верхней границей для моделей со скользящим окном внимания (например Gemma 3).';
