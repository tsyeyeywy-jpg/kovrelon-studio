import os from 'node:os';
import type { OllamaClient } from '../ollama/client.js';
import type { ModelService } from '../services/models.js';
import { sampleVram } from '../services/contextBudget.js';
import { CalibrationRepo } from './tokens.js';
import { RuntimeJournal } from './journal.js';
import {
  PROFILES,
  chooseContext,
  geometryFromShow,
  planOne,
  planSteps,
  type ContextChoice,
  type Geometry,
  type HardwareSnapshot,
  type KvCacheType,
  type PlanInput,
  type ProfileId,
  type StepPlan,
} from './planner.js';

const MiB = 1024 * 1024;

export interface EngineSettings {
  enabled: boolean;
  smartTools: boolean;
  /** What OLLAMA_KV_CACHE_TYPE is set to on the Ollama server (Kovrelon cannot read Ollama's environment). */
  kvCacheType: KvCacheType;
  /** What OLLAMA_FLASH_ATTENTION is on the Ollama server. "unknown" plans conservatively. Kovrelon never sets it. */
  flashAttention: 'on' | 'off' | 'unknown';
  vramReserveMb: number;
  ramReserveMb: number;
  maxRecoveries: number;
  defaultProfile: ProfileId;
  autoContinue: number;
  autoCompactPercent: number;
}

export const DEFAULT_ENGINE: EngineSettings = {
  enabled: true,
  smartTools: true,
  kvCacheType: 'f16',
  flashAttention: 'unknown',
  vramReserveMb: 1024,
  ramReserveMb: 3072,
  maxRecoveries: 2,
  defaultProfile: 'auto',
  autoContinue: 3,
  autoCompactPercent: 80,
};

export interface ModelPlan {
  model: string;
  modelBytes: number | null;
  contextLength?: number;
  geometry: Geometry | null;
  hw: HardwareSnapshot;
  profile: ProfileId;
  steps: StepPlan[];
  input: PlanInput;
  loaded: { contextLength?: number; sizeVram: number; size: number } | null;
  crashes: { ctx: number; numGpu: number | null }[];
}

/**
 * Orchestrates the planner with live measurements: nvidia-smi, OS memory, /api/ps and the
 * runtime journal. Stateless apart from the last placement per model (to avoid reloading the
 * model for a one-layer difference caused by VRAM noise).
 */
export class ContextEngine {
  readonly calibration: CalibrationRepo;
  readonly journal: RuntimeJournal;
  readonly reports = new ReportStore();
  private lastPlacement = new Map<string, { ctx: number; numGpu: number | null; numBatch?: number; actual?: number }>();

  constructor(
    db: ConstructorParameters<typeof CalibrationRepo>[0],
    private deps: { client: () => OllamaClient; models: ModelService; settings: () => EngineSettings; smiPath: () => string | undefined },
  ) {
    this.calibration = new CalibrationRepo(db);
    this.journal = new RuntimeJournal(db);
  }

  settings() {
    return { ...DEFAULT_ENGINE, ...this.deps.settings() };
  }

  profileFor(model: string, convProfile?: unknown): ProfileId {
    const own = typeof convProfile === 'string' && convProfile in PROFILES ? (convProfile as ProfileId) : undefined;
    const d = this.deps.models.getDefaults(model).contextProfile;
    const def = typeof d === 'string' && d in PROFILES ? (d as ProfileId) : undefined;
    return own ?? def ?? this.settings().defaultProfile;
  }

  async snapshot(model: string, unloadOthers = false): Promise<{ hw: HardwareSnapshot; loaded: ModelPlan['loaded'] }> {
    const [vram, ps] = await Promise.all([sampleVram(this.deps.smiPath()).catch(() => null), this.deps.client().ps().catch(() => [])]);
    const same = ps.find((m) => m.name === model);
    const others = ps.filter((m) => m.name !== model);
    const reclaim = (same?.size_vram ?? 0) + (unloadOthers ? others.reduce((a, m) => a + (m.size_vram ?? 0), 0) : 0);
    // RAM the loaded model already holds is reclaimed when it is reloaded with new options.
    const ramHeld = same ? Math.max(0, same.size - (same.size_vram ?? 0)) : 0;
    return {
      hw: { vramTotal: vram?.total ?? null, vramFree: vram?.free ?? null, ramTotal: os.totalmem(), ramFree: os.freemem() + ramHeld, vramReclaimable: reclaim },
      loaded: same ? { contextLength: same.context_length, sizeVram: same.size_vram ?? 0, size: same.size } : null,
    };
  }

  async plan(model: string, o: { profile?: ProfileId; unloadOthers?: boolean; extraCtx?: number } = {}): Promise<ModelPlan> {
    const st = this.settings();
    const listed = await this.deps.models.list().catch(() => []);
    const entry = listed.find((m) => m.name === model);
    const show = await this.deps.models.show(model, entry?.digest).catch(() => null);
    const geometry = show ? geometryFromShow(show) : null;
    const { hw, loaded } = await this.snapshot(model, o.unloadOthers ?? true);
    let previous = this.lastPlacement.get(model);
    // Auxiliary clients only know the requested placement until /api/ps confirms the context.
    if (loaded && previous && previous.actual === undefined && previous.ctx === loaded.contextLength) {
      previous = { ...previous, actual: loaded.contextLength };
    }
    if (loaded && !previous) {
      const [event] = this.journal.list({ model, limit: 1 });
      if (event?.kind === 'ok' && Date.now() - event.at < 30 * 60_000 && event.numCtx && event.numCtx === loaded.contextLength) {
        previous = { ctx: event.numCtx, actual: event.numCtx, numGpu: event.numGpu };
      }
    }
    // Some Windows runners report only the projector in /api/ps. Reuse the last
    // layer split as an estimate, bounded by the memory actually occupied.
    if (entry && loaded && loaded.size < entry.size / 2 && geometry && previous &&
        previous.numGpu !== null && previous.actual && previous.actual === loaded.contextLength) {
      const gpu = entry.size * Math.min(1, previous.numGpu / geometry.layers);
      const ram = entry.size - gpu;
      if (hw.vramTotal !== null && hw.vramFree !== null) {
        hw.vramReclaimable = Math.min(hw.vramTotal - hw.vramFree, hw.vramReclaimable - loaded.sizeVram + gpu);
      }
      hw.ramFree = Math.min(hw.ramTotal, hw.ramFree - Math.max(0, loaded.size - loaded.sizeVram) + ram);
    }
    const actualLimit = previous?.actual && previous.actual < previous.ctx && previous.actual === loaded?.contextLength
      ? previous.actual : undefined;
    const profile = o.profile ?? this.profileFor(model);
    const crashes = this.journal.crashes(model);
    const input: PlanInput = {
      model,
      modelBytes: entry?.size ?? null,
      contextLength: actualLimit ?? entry?.profile?.contextLength,
      geometry,
      hw,
      kvType: st.kvCacheType,
      flash: st.flashAttention,
      numBatch: PROFILES[profile].numBatch,
      vramReserve: st.vramReserveMb * MiB,
      ramReserve: st.ramReserveMb * MiB,
      crashes,
    };
    const steps = planSteps(input);
    for (const ctx of [loaded?.contextLength, o.extraCtx]) {
      if (ctx && !steps.some(step => step.ctx === ctx)) steps.push(planOne(input, ctx));
    }
    steps.sort((a, b) => a.ctx - b.ctx);
    // A running context needs no second copy of the weights. Reuse only a
    // confirmed placement, never a configuration that has since crashed.
    const warm = steps.find(step => step.ctx === loaded?.contextLength);
    if (warm && previous?.actual === warm.ctx && previous.ctx === warm.ctx &&
        !crashes.some(crash => crash.ctx <= warm.ctx) && (!input.contextLength || warm.ctx <= input.contextLength)) {
      warm.available = true;
      warm.numGpu = previous.numGpu;
      if (geometry && previous.numGpu !== null) warm.gpuShare = Math.round(100 * previous.numGpu / geometry.layers);
      warm.reason = 'Уже загружено в Ollama. Используется текущее размещение модели.';
    }
    return { model, modelBytes: input.modelBytes, contextLength: input.contextLength, geometry, hw, profile, steps, input, loaded, crashes };
  }

  /**
   * Final placement for a request. Reuses the previous `num_gpu` for the same model and context
   * when the new estimate differs by ≤ 2 layers and the model is loaded, so VRAM noise does not
   * force a 30-second reload.
   */
  choose(plan: ModelPlan, o: { requested?: number; needTokens: number }): ContextChoice | null {
    const choice = chooseContext(plan.steps, { requested: o.requested, profile: PROFILES[plan.profile], needTokens: o.needTokens });
    if (!choice) return null;
    const prev = this.lastPlacement.get(plan.model);
    if (prev && plan.loaded?.contextLength === choice.ctx && prev.ctx === choice.ctx && prev.numGpu !== null && choice.plan.numGpu !== null && Math.abs(prev.numGpu - choice.plan.numGpu) <= 2 && !choice.plan.crashAdjusted)
      choice.plan = { ...choice.plan, numGpu: prev.numGpu };
    return choice;
  }

  remember(model: string, ctx: number, numGpu: number | null, numBatch?: number, actual?: number) {
    this.lastPlacement.set(model, { ctx, numGpu, numBatch, actual });
  }

  /** Auxiliary calls must use a compatible placement, even on their first run. */
  async placementFor(model: string, requested?: number) {
    if (!this.settings().enabled) return requested ? { num_ctx: requested } : {};
    const plan = await this.plan(model, { extraCtx: requested, unloadOthers: false });
    const target = requested ?? plan.loaded?.contextLength;
    const choice = this.choose(plan, { requested: target, needTokens: 0 });
    if (!choice || (requested && choice.ctx !== requested)) {
      const reason = plan.steps.find(step => step.ctx === requested)?.reason ?? 'Недостаточно памяти для модели.';
      throw new Error('Контекст ' + (requested ?? 'Авто') + ' недоступен. ' + reason);
    }
    const gpu = choice.plan.numGpu;
    if (plan.loaded?.contextLength !== choice.ctx) this.remember(model, choice.ctx, gpu, PROFILES[plan.profile].numBatch);
    return {
      num_ctx: choice.ctx,
      ...(gpu === null ? {} : { num_gpu: gpu }),
      num_batch: PROFILES[plan.profile].numBatch,
    };
  }

  forget(model: string) {
    this.lastPlacement.delete(model);
  }

  /** Free the model's memory properly before a retry and wait until Ollama answers again. */
  async release(model: string, signal?: AbortSignal): Promise<boolean> {
    const client = this.deps.client();
    try {
      await client.unload(model);
    } catch {
      // A crashed runner can already be gone. Confirm that through /api/ps.
    }
    this.forget(model);
    for (let i = 0; i < 10; i++) {
      if (signal?.aborted) return false;
      const ok = await client.version(signal).then(() => true).catch(() => false);
      if (ok) {
        const loaded = await client.ps().catch(() => null);
        if (loaded && !loaded.some(entry => entry.name === model)) return true;
      }
      await new Promise((r) => setTimeout(r, 1000));
    }
    return false;
  }
}

/**
 * Next configuration after a runner crash or out-of-memory error, or null when nothing safer
 * exists that still holds the prompt. Attempt 1 keeps the context and moves 25% of the GPU layers
 * to the CPU (more free VRAM for CUDA kernels); attempt 2 also halves the context if the prompt
 * still fits it. Flash Attention and other server settings are never touched.
 */
export function recoveryStep(o: { attempt: number; ctx: number; numGpu: number | null; plan: ModelPlan; promptTokens: number; reserve: number }): { ctx: number; numGpu: number | null; note: string } | null {
  const layers = o.plan.geometry?.layers;
  const cur = o.numGpu ?? (layers ?? null);
  if (o.attempt === 1 && cur !== null && cur > 1) {
    const n = Math.max(0, Math.floor(cur * 0.75));
    return { ctx: o.ctx, numGpu: n, note: `Повтор 1: тот же контекст ${o.ctx}, слоёв на GPU ${n}${layers ? ` из ${layers}` : ''} (больше свободной VRAM).` };
  }
  const lower = [...o.plan.steps].reverse().find((s) => s.available && s.ctx < o.ctx && s.ctx >= o.promptTokens + o.reserve);
  if (!lower) return null;
  const n = lower.numGpu === null ? (cur !== null ? Math.floor(cur * 0.75) : null) : Math.min(lower.numGpu, cur !== null ? Math.floor(cur * 0.75) : lower.numGpu);
  return { ctx: lower.ctx, numGpu: n, note: `Повтор ${o.attempt}: контекст ${lower.ctx}${n !== null ? `, слоёв на GPU ${n}` : ''}.` };
}

/** What the Context Inspector shows for the last answer of a conversation. Real numbers where Ollama reports them. */
export interface ContextReport {
  conversationId: string;
  model: string;
  at: number;
  profile: ProfileId;
  requested: number | 'auto';
  planned: number;
  /** Context the loaded model really has (/api/ps), after the answer. */
  actual: number | null;
  numGpu: number | null;
  numBatch: number | null;
  fit: string;
  planReason: string;
  layers: number | null;
  estimate: { system: number; history: number; current: number; images: number; tools: number; total: number; reserve: number };
  /** Ollama's prompt_eval_count (+ cached) of the first request, and generated tokens. */
  promptTokens: number | null;
  evalTokens: number | null;
  tokensPerSecond: number | null;
  ttftMs: number | null;
  loadMs: number | null;
  calibration: number;
  tools: { mode: string; count: number; groups: string[] };
  memory: { vramTotal: number | null; vramFree: number | null; ramTotal: number; ramFree: number; kvBytes: number | null; modelVram: number | null; modelRam: number | null; gpuPercent: number | null };
  recoveries: number;
  autoContinues: number;
  compacted: boolean;
  notes: string[];
}

export class ReportStore {
  private m = new Map<string, ContextReport>();
  set(r: ContextReport) {
    this.m.delete(r.conversationId);
    this.m.set(r.conversationId, r);
    while (this.m.size > 200) this.m.delete(this.m.keys().next().value!);
  }
  get(id: string) {
    return this.m.get(id) ?? null;
  }
}
