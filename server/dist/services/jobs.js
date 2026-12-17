import { newId } from '../lib/ids.js';
/**
 * Background work with bounded concurrency per lane (e.g. "media": 1), so
 * FFmpeg never competes with inference by running many encodes at once.
 * Paused lanes keep queued jobs until resumed (e.g. while gaming).
 */
export class JobQueue {
    limits;
    entries = new Map();
    running = new Map();
    paused = false;
    constructor(limits = { media: 1, analysis: 1, default: 2 }) {
        this.limits = limits;
    }
    add(kind, title, runFn, opts = {}) {
        const job = { id: newId(), kind, title, status: 'queued', progress: 0, message: 'В очереди', createdAt: Date.now(), ref: opts.ref };
        this.entries.set(job.id, { job, ac: new AbortController(), run: runFn, lane: opts.lane ?? 'default' });
        this.pump();
        return job;
    }
    get(id) {
        return this.entries.get(id)?.job;
    }
    list(ref) {
        return [...this.entries.values()].map((e) => e.job).filter((j) => !ref || j.ref === ref).sort((a, b) => b.createdAt - a.createdAt);
    }
    cancel(id) {
        const e = this.entries.get(id);
        if (!e || ['done', 'error', 'cancelled'].includes(e.job.status))
            return false;
        e.ac.abort();
        if (e.job.status === 'queued')
            this.finish(e, 'cancelled', 'Отменено');
        return true;
    }
    cancelAll() {
        for (const id of this.entries.keys())
            this.cancel(id);
    }
    setPaused(p) {
        this.paused = p;
        if (!p)
            this.pump();
    }
    get isPaused() {
        return this.paused;
    }
    /** Wait for a job to finish (tests). */
    async wait(id, timeoutMs = 60_000) {
        const t0 = Date.now();
        while (Date.now() - t0 < timeoutMs) {
            const j = this.get(id);
            if (!j || ['done', 'error', 'cancelled'].includes(j.status))
                return j;
            await new Promise((r) => setTimeout(r, 25));
        }
        throw new Error('job wait timeout');
    }
    pump() {
        if (this.paused)
            return;
        for (const e of this.entries.values()) {
            if (e.job.status !== 'queued')
                continue;
            const limit = this.limits[e.lane] ?? this.limits.default ?? 1;
            const n = this.running.get(e.lane) ?? 0;
            if (n >= limit)
                continue;
            this.running.set(e.lane, n + 1);
            e.job.status = 'running';
            e.job.message = 'Выполняется';
            const ctx = {
                signal: e.ac.signal,
                progress: (p, m) => {
                    e.job.progress = Math.max(-1, Math.min(1, p));
                    if (m)
                        e.job.message = m;
                },
            };
            e.run(ctx)
                .then((r) => {
                if (e.ac.signal.aborted)
                    return this.finish(e, 'cancelled', 'Отменено');
                e.job.result = r;
                this.finish(e, 'done', 'Готово');
            })
                .catch((err) => {
                if (e.ac.signal.aborted)
                    return this.finish(e, 'cancelled', 'Отменено');
                e.job.error = err.message;
                this.finish(e, 'error', 'Ошибка');
            })
                .finally(() => {
                this.running.set(e.lane, (this.running.get(e.lane) ?? 1) - 1);
                this.pump();
            });
        }
        // Keep memory bounded: forget finished jobs older than 1 hour.
        for (const [id, e] of this.entries)
            if (e.job.finishedAt && Date.now() - e.job.finishedAt > 3600_000)
                this.entries.delete(id);
    }
    finish(e, status, message) {
        e.job.status = status;
        e.job.message = message;
        e.job.finishedAt = Date.now();
        if (status === 'done')
            e.job.progress = 1;
    }
}
//# sourceMappingURL=jobs.js.map