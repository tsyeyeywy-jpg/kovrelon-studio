import { newId } from '../lib/ids.js';

export type JobStatus = 'queued' | 'running' | 'done' | 'error' | 'cancelled';
export interface Job {
  id: string;
  kind: string;
  title: string;
  status: JobStatus;
  progress: number; // 0..1, or -1 when unknown
  message: string;
  result?: unknown;
  error?: string;
  createdAt: number;
  finishedAt?: number;
  ref?: string; // e.g. media id
}
interface Entry {
  job: Job;
  ac: AbortController;
  run(ctx: JobCtx): Promise<unknown>;
  lane: string;
}
export interface JobCtx {
  signal: AbortSignal;
  progress(p: number, message?: string): void;
}

/**
 * Background work with bounded concurrency per lane (e.g. "media": 1), so
 * FFmpeg never competes with inference by running many encodes at once.
 * Paused lanes keep queued jobs until resumed (e.g. while gaming).
 */
export class JobQueue {
  private entries = new Map<string, Entry>();
  private running = new Map<string, number>();
  private paused = false;
  constructor(private limits: Record<string, number> = { media: 1, analysis: 1, default: 2 }) {}

  add(kind: string, title: string, runFn: (ctx: JobCtx) => Promise<unknown>, opts: { lane?: string; ref?: string } = {}): Job {
    const job: Job = { id: newId(), kind, title, status: 'queued', progress: 0, message: 'В очереди', createdAt: Date.now(), ref: opts.ref };
    this.entries.set(job.id, { job, ac: new AbortController(), run: runFn, lane: opts.lane ?? 'default' });
    this.pump();
    return job;
  }

  get(id: string) {
    return this.entries.get(id)?.job;
  }
  list(ref?: string) {
    return [...this.entries.values()].map((e) => e.job).filter((j) => !ref || j.ref === ref).sort((a, b) => b.createdAt - a.createdAt);
  }
  cancel(id: string): boolean {
    const e = this.entries.get(id);
    if (!e || ['done', 'error', 'cancelled'].includes(e.job.status)) return false;
    e.ac.abort();
    if (e.job.status === 'queued') this.finish(e, 'cancelled', 'Отменено');
    return true;
  }
  cancelAll() {
    for (const id of this.entries.keys()) this.cancel(id);
  }
  setPaused(p: boolean) {
    this.paused = p;
    if (!p) this.pump();
  }
  get isPaused() {
    return this.paused;
  }
  /** Wait for a job to finish (tests). */
  async wait(id: string, timeoutMs = 60_000): Promise<Job> {
    const t0 = Date.now();
    while (Date.now() - t0 < timeoutMs) {
      const j = this.get(id);
      if (!j || ['done', 'error', 'cancelled'].includes(j.status)) return j!;
      await new Promise((r) => setTimeout(r, 25));
    }
    throw new Error('job wait timeout');
  }

  private pump() {
    if (this.paused) return;
    for (const e of this.entries.values()) {
      if (e.job.status !== 'queued') continue;
      const limit = this.limits[e.lane] ?? this.limits.default ?? 1;
      const n = this.running.get(e.lane) ?? 0;
      if (n >= limit) continue;
      this.running.set(e.lane, n + 1);
      e.job.status = 'running';
      e.job.message = 'Выполняется';
      const ctx: JobCtx = {
        signal: e.ac.signal,
        progress: (p, m) => {
          e.job.progress = Math.max(-1, Math.min(1, p));
          if (m) e.job.message = m;
        },
      };
      e.run(ctx)
        .then((r) => {
          if (e.ac.signal.aborted) return this.finish(e, 'cancelled', 'Отменено');
          e.job.result = r;
          this.finish(e, 'done', 'Готово');
        })
        .catch((err: Error) => {
          if (e.ac.signal.aborted) return this.finish(e, 'cancelled', 'Отменено');
          e.job.error = err.message;
          this.finish(e, 'error', 'Ошибка');
        })
        .finally(() => {
          this.running.set(e.lane, (this.running.get(e.lane) ?? 1) - 1);
          this.pump();
        });
    }
    // Keep memory bounded: forget finished jobs older than 1 hour.
    for (const [id, e] of this.entries) if (e.job.finishedAt && Date.now() - e.job.finishedAt > 3600_000) this.entries.delete(id);
  }
  private finish(e: Entry, status: JobStatus, message: string) {
    e.job.status = status;
    e.job.message = message;
    e.job.finishedAt = Date.now();
    if (status === 'done') e.job.progress = 1;
  }
}
