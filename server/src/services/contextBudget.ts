import { run } from '../lib/proc.js';

/**
 * How large a context Kovrelon may ask for.
 * A model whose weights already exceed VRAM must not inherit a 8k–32k window:
 * on RTX 3060 12 GB, gemma4:26b (18 GB, Q4_K_M) died inside the CUDA Flash Attention
 * kernel at num_ctx 8192 (exit 0xc0000409) and answered at 2048.
 */
export function contextCeiling(o: { requested?: number; modelBytes: number | null; vramTotal: number | null; contextLength?: number }): { ctx?: number; note?: string; spill: boolean } {
  const hard = o.contextLength && o.contextLength > 0 ? Math.min(o.contextLength, 262144) : undefined;
  const spill = !!(o.modelBytes && o.vramTotal && o.modelBytes > o.vramTotal * 0.92);
  let ceiling: number | undefined;
  let note: string | undefined;
  if (spill && o.modelBytes && o.vramTotal) {
    const ratio = o.modelBytes / o.vramTotal;
    ceiling = ratio >= 1.4 ? 2048 : 4096;
    note = `Веса модели ${(o.modelBytes / 1024 ** 3).toFixed(1)} ГБ больше видеопамяти ${(o.vramTotal / 1024 ** 3).toFixed(1)} ГБ, поэтому num_ctx ограничен ${ceiling}. На этой связке больший контекст ронял CUDA (Flash Attention, код 0xc0000409).`;
  } else if (o.modelBytes && o.modelBytes > 14 * 1024 ** 3 && !o.vramTotal) {
    ceiling = 4096;
    note = 'VRAM не измерена, а модель больше 14 ГБ: num_ctx ограничен 4096, пока nvidia-smi не ответит.';
  }
  if (hard && ceiling) ceiling = Math.min(ceiling, hard);
  const asked = o.requested && o.requested > 0 ? o.requested : undefined;
  if (!ceiling && asked && hard && asked > hard) return { ctx: hard, note: `num_ctx уменьшен до максимума модели ${hard}.`, spill: false };
  if (!ceiling) return { ctx: asked, spill: false };
  const ctx = Math.min(asked ?? ceiling, ceiling);
  if (asked && asked > ctx) note = `${note} Запрошено было ${asked}.`;
  return { ctx, note, spill };
}

/** One nvidia-smi sample. Null when the tool is missing or fails — never a guessed number. */
export async function sampleVram(smiPath?: string): Promise<{ total: number; free: number } | null> {
  const exe = smiPath?.trim() || 'nvidia-smi';
  const r = await run(exe, ['--query-gpu=memory.total,memory.free', '--format=csv,noheader,nounits'], { timeoutMs: 4000, maxOutput: 4000 }).catch(() => null);
  if (!r || r.code !== 0) return null;
  const line = r.stdout.split(/\r?\n/).find((l) => l.trim());
  if (!line) return null;
  const parts = line.split(',').map((x) => Number(x.trim()));
  const t = parts[0];
  const f = parts[1];
  if (t === undefined || f === undefined || !Number.isFinite(t) || !Number.isFinite(f) || t <= 0) return null;
  return { total: t * 1024 * 1024, free: Math.max(0, f) * 1024 * 1024 };
}
