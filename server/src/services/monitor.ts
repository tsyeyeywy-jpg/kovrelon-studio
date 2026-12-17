import os from 'node:os';
import { spawn, type ChildProcess } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { run, which } from '../lib/proc.js';
import type { OllamaClient } from '../ollama/client.js';
import type { PsModel } from '../ollama/types.js';

/**
 * Hardware monitoring, on demand only: nvidia-smi runs while at least one
 * subscriber (the Performance Lab page or a benchmark) is listening, and is
 * stopped as soon as the last one leaves. Nothing is sampled in the background.
 */

export const GPU_QUERY = [
  'index', 'name', 'utilization.gpu', 'utilization.memory', 'memory.used', 'memory.total',
  'temperature.gpu', 'clocks.sm', 'clocks.mem', 'power.draw', 'power.limit', 'fan.speed', 'driver_version',
] as const;

export interface GpuSample {
  index: number;
  name: string;
  utilPct: number | null;
  memUtilPct: number | null;
  memUsedMiB: number | null;
  memTotalMiB: number | null;
  tempC: number | null;
  smClockMHz: number | null;
  memClockMHz: number | null;
  powerW: number | null;
  powerLimitW: number | null;
  fanPct: number | null;
  driver: string | null;
}

export interface Sample {
  t: number;
  cpuPct: number | null;
  ramUsedGiB: number;
  ramTotalGiB: number;
  gpus: GpuSample[];
  /** null when nvidia-smi is missing or failed; message explains why. */
  gpuError: string | null;
  ollama: { name: string; sizeGiB: number; vramGiB: number; gpuPct: number; contextLength?: number }[] | null;
}

function val(s: string | undefined): number | null {
  if (s === undefined) return null;
  const t = s.trim();
  if (!t || /^\[?(n\/a|not supported|unknown|error)\]?$/i.test(t) || t.startsWith('[')) return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
}

/** Parse `nvidia-smi --query-gpu=<GPU_QUERY> --format=csv,noheader,nounits` output. */
export function parseNvidiaSmi(text: string): GpuSample[] {
  const out: GpuSample[] = [];
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const c = line.split(',').map((x) => x.trim());
    if (c.length < GPU_QUERY.length) continue;
    const idx = val(c[0]);
    if (idx === null) continue;
    out.push({
      index: idx,
      name: c[1]!,
      utilPct: val(c[2]),
      memUtilPct: val(c[3]),
      memUsedMiB: val(c[4]),
      memTotalMiB: val(c[5]),
      tempC: val(c[6]),
      smClockMHz: val(c[7]),
      memClockMHz: val(c[8]),
      powerW: val(c[9]),
      powerLimitW: val(c[10]),
      fanPct: val(c[11]),
      driver: c[12] && !c[12].startsWith('[') ? c[12] : null,
    });
  }
  return out;
}

function cpuTimes() {
  let idle = 0;
  let total = 0;
  for (const c of os.cpus()) {
    const t = c.times;
    idle += t.idle;
    total += t.user + t.nice + t.sys + t.idle + t.irq;
  }
  return { idle, total };
}

export function ollamaUsage(ps: PsModel[]): NonNullable<Sample['ollama']> {
  return ps.map((m) => {
    const size = m.size ?? 0;
    const vram = m.size_vram ?? 0;
    return {
      name: m.name,
      sizeGiB: Math.round((size / 1024 ** 3) * 100) / 100,
      vramGiB: Math.round((vram / 1024 ** 3) * 100) / 100,
      gpuPct: size ? Math.round((vram / size) * 100) : 0,
      contextLength: m.context_length,
    };
  });
}

export class HardwareMonitor extends EventEmitter {
  private subscribers = 0;
  private proc: ChildProcess | null = null;
  private timer: NodeJS.Timeout | null = null;
  private lastGpus: GpuSample[] = [];
  private gpuError: string | null = null;
  private prevCpu = cpuTimes();
  private lastPs: Sample['ollama'] = null;
  private psBusy = false;
  readonly history: Sample[] = [];
  private buf = '';
  private firstTick = true;

  constructor(private opts: { smiPath: () => string | undefined; client: () => OllamaClient; intervalMs?: number; historySize?: number }) {
    super();
  }

  get active() {
    return this.subscribers > 0;
  }

  private async resolveSmi(): Promise<string | null> {
    const p = this.opts.smiPath()?.trim();
    if (p) return p;
    return which('nvidia-smi');
  }

  /** One-shot GPU query (no background process). */
  async queryGpus(): Promise<{ gpus: GpuSample[]; error: string | null }> {
    const smi = await this.resolveSmi();
    if (!smi) return { gpus: [], error: 'nvidia-smi не найден (нет драйвера NVIDIA или он не в PATH). Путь можно указать в Настройках.' };
    const r = await run(smi, [`--query-gpu=${GPU_QUERY.join(',')}`, '--format=csv,noheader,nounits'], { timeoutMs: 8000 });
    if (r.code !== 0) return { gpus: [], error: `nvidia-smi завершился с ошибкой: ${(r.stderr || r.stdout).trim().slice(0, 300) || `код ${r.code}`}` };
    const gpus = parseNvidiaSmi(r.stdout);
    return { gpus, error: gpus.length ? null : 'nvidia-smi не вернул ни одной видеокарты' };
  }

  /** Start sampling; returns a function that unsubscribes. */
  acquire(): () => void {
    this.subscribers++;
    if (this.subscribers === 1) void this.start();
    let released = false;
    return () => {
      if (released) return;
      released = true;
      this.subscribers--;
      if (this.subscribers <= 0) this.stop();
    };
  }

  private async start() {
    this.prevCpu = cpuTimes();
    this.firstTick = true;
    const interval = this.opts.intervalMs ?? 1000;
    const smi = await this.resolveSmi();
    if (!this.active) return;
    if (!smi) this.gpuError = 'nvidia-smi не найден (нет драйвера NVIDIA или он не в PATH). Путь можно указать в Настройках.';
    else {
      this.gpuError = null;
      try {
        // Loop mode: one long-lived process instead of spawning every second.
        const p = spawn(smi, [`--query-gpu=${GPU_QUERY.join(',')}`, '--format=csv,noheader,nounits', `-lms`, String(interval)], { shell: false, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
        this.proc = p;
        p.stdout!.on('data', (d: Buffer) => this.onSmiData(d.toString('utf8')));
        let err = '';
        p.stderr!.on('data', (d: Buffer) => (err += d.toString('utf8')).length > 2000 && (err = err.slice(-2000)));
        p.on('error', (e) => (this.gpuError = `nvidia-smi: ${e.message}`));
        p.on('close', (code) => {
          if (this.proc === p) {
            this.proc = null;
            if (this.active) this.gpuError = `nvidia-smi остановился (код ${code})${err ? `: ${err.trim().slice(0, 200)}` : ''}`;
          }
        });
      } catch (e) {
        this.gpuError = `nvidia-smi: ${(e as Error).message}`;
      }
    }
    this.timer = setInterval(() => this.tick(), interval);
    this.tick();
  }

  private onSmiData(s: string) {
    this.buf += s;
    const lines = this.buf.split(/\r?\n/);
    this.buf = lines.pop() ?? '';
    // Loop output prints one line per GPU per interval; group by index order.
    const parsed = parseNvidiaSmi(lines.join('\n'));
    if (!parsed.length) return;
    const byIdx = new Map(this.lastGpus.map((g) => [g.index, g]));
    for (const g of parsed) byIdx.set(g.index, g);
    this.lastGpus = [...byIdx.values()].sort((a, b) => a.index - b.index);
  }

  private tick() {
    const now = cpuTimes();
    const dTotal = now.total - this.prevCpu.total;
    // The first tick has almost no interval behind it: report nothing rather than a noisy spike.
    const cpuPct = dTotal > 0 && !this.firstTick ? Math.round((1 - (now.idle - this.prevCpu.idle) / dTotal) * 1000) / 10 : null;
    this.prevCpu = now;
    this.firstTick = false;
    if (!this.psBusy) {
      this.psBusy = true;
      this.opts
        .client()
        .ps(AbortSignal.timeout(2000))
        .then((ps) => (this.lastPs = ollamaUsage(ps)))
        .catch(() => (this.lastPs = null))
        .finally(() => (this.psBusy = false));
    }
    const sample: Sample = {
      t: Date.now(),
      cpuPct,
      ramUsedGiB: Math.round(((os.totalmem() - os.freemem()) / 1024 ** 3) * 100) / 100,
      ramTotalGiB: Math.round((os.totalmem() / 1024 ** 3) * 100) / 100,
      gpus: this.lastGpus,
      gpuError: this.gpuError,
      ollama: this.lastPs,
    };
    this.history.push(sample);
    const max = this.opts.historySize ?? 600;
    if (this.history.length > max) this.history.splice(0, this.history.length - max);
    this.emit('sample', sample);
  }

  private stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    const p = this.proc;
    this.proc = null;
    try {
      p?.kill();
    } catch {
      /* already gone */
    }
    this.buf = '';
  }

  stopAll() {
    this.subscribers = 0;
    this.stop();
  }
}

/** Suggest a hardware preset from detected VRAM (the user applies it). */
export function suggestPreset(gpus: GpuSample[]): { preset: string; reason: string } {
  const g = [...gpus].sort((a, b) => (b.memTotalMiB ?? 0) - (a.memTotalMiB ?? 0))[0];
  if (!g || !g.memTotalMiB) return { preset: 'cpu-only', reason: 'Видеокарта NVIDIA не обнаружена' };
  const gb = g.memTotalMiB / 1024;
  const preset = gb <= 7 ? 'rtx4050-6gb' : gb <= 13 ? 'rtx3060-12gb' : gb <= 17 ? 'gpu-16gb' : 'gpu-24gb';
  return { preset, reason: `${g.name}: ${gb.toFixed(1)} ГБ видеопамяти` };
}
