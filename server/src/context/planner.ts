import type { ShowResponse } from '../ollama/types.js';

/**
 * Context Engine — memory planner.
 *
 * For every context size it answers: does the model accept it, how big is the KV cache, does
 * weights + KV + compute buffers fit the free VRAM, and if not, how many layers to keep on the GPU
 * (Ollama option `num_gpu`) so that a safety reserve of VRAM stays free and the rest goes to RAM.
 *
 * Why `num_gpu` and not a hard 2048 cap: on RTX 3060 12 GB, gemma4:26b (18 GB) crashed when Ollama's
 * automatic placement filled the card to ~126 MiB free and the CUDA Flash Attention kernel then
 * failed to initialise at n_ctx 8192 (`shared object initialization failed`, 0xc0000409). Keeping
 * VRAM headroom by placing fewer layers on the GPU attacks that cause directly; context size is
 * then limited by real RAM/VRAM numbers, not by the weight/VRAM ratio alone.
 *
 * Everything here is an estimate from /api/show geometry, nvidia-smi and the OS memory counters.
 * The Context Inspector shows the estimate next to what Ollama reports after loading (/api/ps).
 */

export const CTX_STEPS = [2048, 4096, 8192, 16384, 32768, 65536, 131072] as const;
export type CtxChoice = (typeof CTX_STEPS)[number] | 'auto';

const MiB = 1024 * 1024;
const GiB = 1024 * MiB;

export type KvCacheType = 'f16' | 'q8_0' | 'q4_0';
/** Bytes per KV element (q8_0/q4_0 blocks include their scale). */
export const KV_BYTES: Record<KvCacheType, number> = { f16: 2, q8_0: 34 / 32, q4_0: 18 / 32 };

export interface Geometry {
  layers: number;
  /** Per layer KV heads (some GGUFs store an array). */
  kvHeads: number[];
  keyDim: number;
  valueDim: number;
  embd: number;
  heads: number;
  /** Sliding-window attention: window size and which layers are local (true) vs. global. */
  slidingWindow?: number;
  localLayers?: boolean[];
  /** How the local/global layout was learned. */
  swaSource?: 'gguf' | 'family' | 'none';
}

const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);

/** Attention geometry from /api/show model_info. Null when the GGUF does not describe it. */
export function geometryFromShow(show: Pick<ShowResponse, 'model_info' | 'details'>): Geometry | null {
  const info = show.model_info ?? {};
  const arch = typeof info['general.architecture'] === 'string' ? (info['general.architecture'] as string) : undefined;
  if (!arch) return null;
  const k = (s: string) => info[`${arch}.${s}`];
  const layers = num(k('block_count'));
  const heads = num(k('attention.head_count')) ?? (Array.isArray(k('attention.head_count')) ? Math.max(...(k('attention.head_count') as number[])) : undefined);
  const embd = num(k('embedding_length'));
  if (!layers || !heads || !embd) return null;
  const rawKv = k('attention.head_count_kv');
  const kvHeads = Array.isArray(rawKv) ? (rawKv as unknown[]).map((x) => num(x) ?? heads) : Array.from({ length: layers }, () => num(rawKv) ?? heads);
  while (kvHeads.length < layers) kvHeads.push(kvHeads.at(-1) ?? heads);
  const keyDim = num(k('attention.key_length')) ?? Math.round(embd / heads);
  const valueDim = num(k('attention.value_length')) ?? keyDim;
  const g: Geometry = { layers, kvHeads: kvHeads.slice(0, layers), keyDim, valueDim, embd, heads, swaSource: 'none' };
  const window = num(k('attention.sliding_window'));
  if (window && window > 0) {
    g.slidingWindow = window;
    const pattern = k('attention.sliding_window_pattern');
    if (Array.isArray(pattern) && pattern.length) {
      g.localLayers = Array.from({ length: layers }, (_, i) => !!pattern[i % pattern.length]);
      g.swaSource = 'gguf';
    } else if (num(pattern)) {
      const n = num(pattern)!;
      g.localLayers = Array.from({ length: layers }, (_, i) => (i + 1) % n !== 0);
      g.swaSource = 'gguf';
    } else {
      // llama.cpp hard-codes the layout for these families when the GGUF has no pattern.
      const fam = `${arch} ${show.details?.family ?? ''}`.toLowerCase();
      const every = /gemma3|gemma4/.test(fam) ? 6 : /gemma2/.test(fam) ? 2 : 0;
      if (every) {
        g.localLayers = Array.from({ length: layers }, (_, i) => (i + 1) % every !== 0);
        g.swaSource = 'family';
      }
    }
  }
  return g;
}

/**
 * KV cache size for `ctx` tokens. Sliding-window layers cache at most the window; global layers
 * cache the whole context. Without a known layout every layer is counted as global (upper bound).
 */
export function kvBytes(g: Geometry, ctx: number, type: KvCacheType = 'f16'): number {
  let elems = 0;
  for (let i = 0; i < g.layers; i++) {
    const local = g.slidingWindow && g.localLayers?.[i];
    const cells = local ? Math.min(ctx, g.slidingWindow!) : ctx;
    elems += (g.kvHeads[i] ?? g.heads) * (g.keyDim + g.valueDim) * cells;
  }
  return Math.ceil(elems * KV_BYTES[type]);
}

/**
 * Compute buffers of llama.cpp for one batch. Without Flash Attention the KQ matrix of one layer
 * (ctx × batch × heads × 4 bytes) dominates; with it the buffer is small. "unknown" is treated as
 * off: stability first.
 */
export function computeBytes(g: Geometry | null, ctx: number, numBatch: number, flash: 'on' | 'off' | 'unknown'): number {
  const embd = g?.embd ?? 4096;
  const heads = g?.heads ?? 32;
  const base = 320 * MiB + ctx * embd * 2 * 0.25;
  const kq = flash === 'on' ? 0 : ctx * numBatch * heads * 4;
  return Math.ceil(base + kq);
}

export interface HardwareSnapshot {
  /** nvidia-smi; null when not measured (no NVIDIA GPU or no nvidia-smi). */
  vramTotal: number | null;
  vramFree: number | null;
  ramTotal: number;
  ramFree: number;
  /** VRAM that loaded Ollama models hold now and would release for this model (same model or models that get unloaded). */
  vramReclaimable: number;
}

export interface PlanInput {
  model: string;
  modelBytes: number | null;
  contextLength?: number;
  geometry: Geometry | null;
  hw: HardwareSnapshot;
  kvType: KvCacheType;
  flash: 'on' | 'off' | 'unknown';
  numBatch: number;
  /** VRAM kept free on purpose (driver, desktop, CUDA kernels). */
  vramReserve: number;
  /** RAM kept free for Windows and other programs. */
  ramReserve: number;
  /** Past crashes of this model: context and the GPU layers it had (null = Ollama's automatic placement). */
  crashes?: { ctx: number; numGpu: number | null }[];
}

export type StepFit = 'gpu' | 'hybrid' | 'cpu' | 'unknown';

export interface StepPlan {
  ctx: number;
  available: boolean;
  /** Why it is unavailable, or what to expect. Russian, shown in the UI. */
  reason: string;
  fit: StepFit;
  kvBytes: number | null;
  computeBytes: number;
  /** Ollama `num_gpu` to send; null = let Ollama place layers (everything fits). */
  numGpu: number | null;
  /** Estimated share of layers on the GPU, 0–100; null when unknown. */
  gpuShare: number | null;
  /** Estimated RAM for the CPU part. */
  cpuBytes: number;
  /** A crash was recorded for this size; the plan keeps more VRAM free than the crashed run. */
  crashAdjusted: boolean;
  /** Unavailable only because memory cannot be estimated: allowed when the user types this size explicitly. */
  soft?: boolean;
}

const gb = (b: number) => `${(b / GiB).toFixed(1)} ГБ`;

/** Plan every supported context size for one model on this machine. */
export function planSteps(p: PlanInput): StepPlan[] {
  return CTX_STEPS.map((ctx) => planOne(p, ctx));
}

export function planOne(p: PlanInput, ctx: number): StepPlan {
  const cb = computeBytes(p.geometry, ctx, p.numBatch, p.flash);
  const kv = p.geometry ? kvBytes(p.geometry, ctx, p.kvType) : null;
  const base: StepPlan = { ctx, available: false, reason: '', fit: 'unknown', kvBytes: kv, computeBytes: cb, numGpu: null, gpuShare: null, cpuBytes: 0, crashAdjusted: false };
  if (p.contextLength && ctx > p.contextLength) return { ...base, reason: `Больше максимума модели (${p.contextLength}).` };
  const weights = p.modelBytes ?? 0;
  const kvEff = kv ?? 0;
  const ramUsable = Math.max(0, p.hw.ramFree - p.ramReserve);

  if (!p.modelBytes) return { ...base, available: ctx <= 8192, soft: ctx > 8192, reason: ctx <= 8192 ? 'Размер модели неизвестен: доступно до 8192.' : 'Размер модели неизвестен: больший контекст не проверить.' };
  if (kv === null && ctx > 8192) return { ...base, soft: true, reason: 'Геометрия внимания модели неизвестна (нет в /api/show): KV-кэш не посчитать, больше 8192 автоматически не предлагается.' };

  // No measured GPU: everything is planned in RAM (Ollama may still use a GPU it finds).
  if (p.hw.vramTotal === null || p.hw.vramFree === null) {
    const need = weights + kvEff + cb;
    if (need > ramUsable)
      return { ...base, fit: 'cpu', cpuBytes: need, reason: `VRAM не измерена; в RAM нужно ≈${gb(need)}, свободно ${gb(p.hw.ramFree)} (запас ${gb(p.ramReserve)}).` };
    return { ...base, available: true, fit: 'unknown', cpuBytes: need, reason: `VRAM не измерена (nvidia-smi). Размещение выберет Ollama; оценка памяти ≈${gb(need)}.` };
  }

  const layers = p.geometry?.layers ?? 0;
  const usable = p.hw.vramFree + p.hw.vramReclaimable - p.vramReserve;
  if (weights + kvEff + cb <= usable && !crashAt(p, ctx)) {
    return { ...base, available: true, fit: 'gpu', numGpu: null, gpuShare: 100, reason: `Целиком в VRAM: веса ${gb(weights)} + KV ${gb(kvEff)} + буферы ${gb(cb)}; останется ≥${gb(p.vramReserve)} свободно.` };
  }
  if (!layers) {
    const need = weights + kvEff + cb;
    return { ...base, available: ctx <= 4096 && need <= usable + ramUsable, soft: ctx > 4096 && need <= usable + ramUsable, fit: 'hybrid', reason: 'Модель не помещается в VRAM, а число слоёв неизвестно: Kovrelon не может оставить запас VRAM, поэтому выше 4096 не предлагает.' };
  }
  // Hybrid: keep `n` layers (+ their KV) on the GPU so that the reserve stays free.
  const perLayer = weights / layers + kvEff / layers;
  let n = Math.floor((usable - cb) / perLayer);
  n = Math.max(0, Math.min(layers, n));
  let crashAdjusted = false;
  const crash = crashAt(p, ctx);
  if (crash) {
    const crashedN = crash.numGpu ?? layers;
    const safer = Math.floor(crashedN * 0.8);
    if (n >= crashedN) {
      n = Math.max(0, safer);
      crashAdjusted = true;
    }
  }
  const cpuBytes = Math.max(0, weights + kvEff - n * perLayer);
  if (cpuBytes > ramUsable)
    return { ...base, fit: 'hybrid', numGpu: n, gpuShare: Math.round((n / layers) * 100), cpuBytes, crashAdjusted, reason: `Не хватает RAM: на CPU уйдёт ≈${gb(cpuBytes)}, свободно ${gb(p.hw.ramFree)} (запас ${gb(p.ramReserve)}).` };
  const share = Math.round((n / layers) * 100);
  const fit: StepFit = n === 0 ? 'cpu' : 'hybrid';
  const slow = share < 50 ? ' Генерация будет заметно медленнее.' : '';
  return {
    ...base,
    available: true,
    fit,
    numGpu: n,
    gpuShare: share,
    cpuBytes,
    crashAdjusted,
    reason: `${n} из ${layers} слоёв на GPU (≈${share}%), ≈${gb(cpuBytes)} в RAM; KV ${gb(kvEff)}; запас VRAM ${gb(p.vramReserve)}.${crashAdjusted ? ' Раньше на этом размере был сбой — слоёв на GPU меньше, чем тогда.' : ''}${slow}`,
  };
}

function crashAt(p: PlanInput, ctx: number) {
  // A crash at a smaller context also counts for larger ones: they need more memory.
  return (p.crashes ?? []).filter((c) => c.ctx <= ctx).sort((a, b) => (a.numGpu ?? 1e9) - (b.numGpu ?? 1e9))[0];
}

export type ProfileId = 'auto' | 'eco' | 'fast' | 'balanced' | 'deep' | 'long';

export interface ProfileSpec {
  id: ProfileId;
  label: string;
  description: string;
  /** Smallest context the profile starts from (if the request needs less). */
  minCtx: number;
  /** Prefer sizes that fit the GPU entirely. */
  preferGpu: boolean;
  /** Pick the largest stable size instead of the smallest sufficient one. */
  maximize: boolean;
  numBatch: number;
  keepAlive?: string;
  /** Reasoning budget for compatible models (tokens). */
  numPredict?: number;
  think?: boolean | 'high';
}

export const PROFILES: Record<ProfileId, ProfileSpec> = {
  auto: { id: 'auto', label: 'Auto', description: 'Наименьший стабильный контекст, которого хватает запросу; при нехватке VRAM часть слоёв на CPU с запасом.', minCtx: 4096, preferGpu: false, maximize: false, numBatch: 512 },
  eco: { id: 'eco', label: 'Eco', description: 'Минимум памяти: малый контекст, меньший batch, модель выгружается через минуту.', minCtx: 2048, preferGpu: true, maximize: false, numBatch: 256, keepAlive: '1m' },
  fast: { id: 'fast', label: 'Fast', description: 'Скорость: размер, который целиком в VRAM, если такой есть; иначе максимум слоёв на GPU.', minCtx: 2048, preferGpu: true, maximize: false, numBatch: 512 },
  balanced: { id: 'balanced', label: 'Balanced', description: 'Баланс: не меньше 8192, если это стабильно, остальное по запросу.', minCtx: 8192, preferGpu: false, maximize: false, numBatch: 512 },
  deep: { id: 'deep', label: 'Deep Reasoning', description: 'Больший бюджет рассуждения (num_predict) для моделей с thinking; контекст как Balanced.', minCtx: 8192, preferGpu: false, maximize: false, numBatch: 512, numPredict: 8192, think: 'high' },
  long: { id: 'long', label: 'Long Context', description: 'Максимальный стабильный контекст на этом железе; batch меньше, чтобы сэкономить VRAM.', minCtx: 16384, preferGpu: false, maximize: true, numBatch: 256 },
};

export interface ContextChoice {
  ctx: number;
  plan: StepPlan;
  /** What the user (or the profile) asked for. */
  requested: number | 'auto';
  notes: string[];
}

/**
 * Choose the context for one request.
 * `needTokens` = system + tools + history + current message + reserve for the answer and reasoning.
 */
export function chooseContext(steps: StepPlan[], o: { requested?: number; profile: ProfileSpec; needTokens: number }): ContextChoice | null {
  const ok = steps.filter((s) => s.available);
  if (!ok.length) return null;
  const notes: string[] = [];
  if (o.requested && o.requested > 0) {
    const exact = steps.find((s) => s.ctx === o.requested);
    const plan = exact ?? planNearest(steps, o.requested);
    if (plan?.available) return { ctx: plan.ctx === o.requested ? o.requested : plan.ctx, plan, requested: o.requested, notes };
    if (exact?.soft) {
      notes.push(`Контекст ${o.requested} задан вручную. ${exact.reason} Запускаю по вашему выбору; при сбое Kovrelon сам перейдёт на более безопасную конфигурацию.`);
      return { ctx: o.requested, plan: { ...exact, available: true }, requested: o.requested, notes };
    }
    const lower = [...ok].reverse().find((s) => s.ctx < o.requested!);
    const pick = lower ?? ok[0]!;
    notes.push(`Запрошен контекст ${o.requested}, но он недоступен: ${plan?.reason ?? 'нет плана'} Использован ${pick.ctx}.`);
    return { ctx: pick.ctx, plan: pick, requested: o.requested, notes };
  }
  const need = Math.ceil(o.needTokens * 1.1);
  if (o.profile.maximize) {
    const pick = ok.at(-1)!;
    return { ctx: pick.ctx, plan: pick, requested: 'auto', notes };
  }
  const floor = Math.max(o.profile.minCtx, need);
  let candidates = ok.filter((s) => s.ctx >= floor);
  if (o.profile.preferGpu) {
    const gpu = candidates.filter((s) => s.fit === 'gpu');
    if (gpu.length) candidates = gpu;
    else {
      const anyNeed = ok.filter((s) => s.ctx >= need);
      const gpuNeed = anyNeed.filter((s) => s.fit === 'gpu');
      candidates = gpuNeed.length ? gpuNeed : anyNeed;
    }
  }
  if (!candidates.length) candidates = ok.filter((s) => s.ctx >= need);
  if (!candidates.length) {
    const pick = ok.at(-1)!;
    notes.push(`Запросу нужно ≈${need} токенов, максимум стабильного контекста здесь ${pick.ctx}: старая история будет сжата.`);
    return { ctx: pick.ctx, plan: pick, requested: 'auto', notes };
  }
  const pick = candidates[0]!;
  return { ctx: pick.ctx, plan: pick, requested: 'auto', notes };
}

function planNearest(steps: StepPlan[], ctx: number): StepPlan | undefined {
  return [...steps].reverse().find((s) => s.ctx <= ctx);
}

export const ENGINE_LIMITS = { MiB, GiB };
