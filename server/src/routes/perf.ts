import os from 'node:os';
import fsp from 'node:fs/promises';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AppContext } from '../app.js';
import { newId } from '../lib/ids.js';
import { openSse } from '../lib/sse.js';
import {
  compareStats, envelope, fpsPerSecond, frameStats, FrametimeError, histogram, histogramRange, parseFrametimeLog,
  type FrameStats, type ParsedLog, type StutterOptions, type UnitSetting,
} from '../perf/frametime.js';
import { BENCH_PROMPTS, BenchInputSchema, BenchRepo, runBenchmark } from '../services/bench.js';
import { suggestPreset } from '../services/monitor.js';

export const MAX_LOG_BYTES = 200 * 1024 * 1024;

interface SessionRow {
  id: string;
  name: string;
  notes: string;
  file: string;
  meta: Omit<ParsedLog, 'frametimesMs'> & { originalName: string; bytes: number };
  stats: FrameStats;
  createdAt: number;
}

const StutterQuery = z.object({
  factor: z.coerce.number().min(1.1).max(10).optional(),
  minExcessMs: z.coerce.number().min(0).max(1000).optional(),
  window: z.coerce.number().int().min(5).max(1000).optional(),
});

export async function perfRoutes(app: FastifyInstance, ctx: AppContext) {
  const dir = path.join(ctx.cfg.dataDir, 'perf');
  const bench = new BenchRepo(ctx.db);
  const { monitor } = ctx;

  const rowOf = (x: Record<string, unknown>): SessionRow => ({
    id: x.id as string,
    name: x.name as string,
    notes: x.notes as string,
    file: x.file as string,
    meta: JSON.parse(x.meta as string),
    stats: JSON.parse(x.stats as string),
    createdAt: x.created_at as number,
  });
  const getRow = (id: string) => {
    const x = ctx.db.prepare('SELECT * FROM perf_sessions WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    return x ? rowOf(x) : null;
  };
  const loadFt = async (r: SessionRow) => {
    const buf = await fsp.readFile(path.join(dir, `${path.basename(r.file)}.f64`));
    return new Float64Array(buf.buffer, buf.byteOffset, buf.byteLength / 8);
  };

  // ---------- hardware monitor (on demand) ----------
  app.get('/api/monitor/snapshot', async () => {
    const g = await monitor.queryGpus();
    const ps = await ctx.client().ps().catch(() => null);
    const cpus = os.cpus();
    // 0.9 inspector: CPU model and RAM come from the OS (real), GPU from nvidia-smi (real or an error).
    return { gpus: g.gpus, gpuError: g.error, suggestion: suggestPreset(g.gpus), loaded: ps, cpu: { model: cpus[0]?.model.trim() ?? null, threads: cpus.length }, ram: { totalBytes: os.totalmem(), freeBytes: os.freemem() } };
  });
  /** Live samples while the page is open; nvidia-smi stops when the last client disconnects. */
  app.get('/api/monitor/stream', async (req, reply) => {
    const sse = openSse(req, reply);
    const release = monitor.acquire();
    for (const s of monitor.history.slice(-120)) sse.send('sample', s);
    const on = (s: unknown) => sse.send('sample', s);
    monitor.on('sample', on);
    sse.signal.addEventListener('abort', () => {
      monitor.off('sample', on);
      release();
    });
  });

  // ---------- benchmarks ----------
  app.get('/api/bench/prompts', async () => Object.entries(BENCH_PROMPTS).map(([id, p]) => ({ id, label: p.label })));
  app.get('/api/bench', async () => bench.list());
  app.post('/api/bench', async (req) => {
    const input = BenchInputSchema.parse(req.body);
    const s = ctx.settings.get();
    const job = ctx.jobs.add(
      'benchmark',
      `Бенчмарк ${input.model}`,
      async (jc) => {
        const rec = await runBenchmark(input, { contextEngine: ctx.contextEngine, client: ctx.client(), models: ctx.models, monitor, keepAlive: s.keepAlive, activeStreams: ctx.streams.size }, jc);
        bench.insert(rec);
        return { benchmarkId: rec.id };
      },
      { lane: 'analysis', ref: 'bench' },
    );
    return { job, paused: ctx.jobs.isPaused };
  });
  app.delete('/api/bench/:id', async (req, reply) => (bench.remove((req.params as { id: string }).id) ? { ok: true } : reply.code(404).send({ error: 'Not found' })));

  // ---------- frametime sessions ----------
  app.get('/api/perf/sessions', async () =>
    (ctx.db.prepare('SELECT * FROM perf_sessions ORDER BY created_at DESC').all() as Record<string, unknown>[]).map(rowOf).map(({ file: _f, ...r }) => r),
  );

  app.post('/api/perf/sessions', async (req, reply) => {
    const q = z
      .object({ unit: z.enum(['auto', 'ms', 's', 'us']).default('auto'), column: z.string().max(100).optional(), name: z.string().max(200).optional() })
      .parse(req.query);
    const file = await req.file({ limits: { fileSize: MAX_LOG_BYTES, files: 1 } });
    if (!file) return reply.code(400).send({ error: 'No file' });
    const originalName = path.basename(file.filename || 'frametimes.csv').slice(0, 255);
    const buf = await file.toBuffer();
    if (file.file.truncated) return reply.code(413).send({ error: `Файл больше ${MAX_LOG_BYTES / 1024 / 1024} МБ` });
    if (buf.subarray(0, 8000).includes(0)) return reply.code(415).send({ error: 'Это не текстовый лог (найдены бинарные данные). Нужен CSV или текст с временем кадров.' });
    let parsed: ParsedLog;
    let stats: FrameStats;
    try {
      parsed = parseFrametimeLog(buf.toString('utf8'), { unit: q.unit as UnitSetting, column: q.column || undefined });
      stats = frameStats(parsed.frametimesMs);
    } catch (e) {
      if (e instanceof FrametimeError) return reply.code(422).send({ error: e.message });
      throw e;
    }
    const id = newId();
    await fsp.mkdir(dir, { recursive: true });
    const f64 = parsed.frametimesMs;
    await fsp.writeFile(path.join(dir, `${id}.f64`), new Uint8Array(f64.buffer, f64.byteOffset, f64.byteLength), { flag: 'wx' });
    const { frametimesMs: _drop, ...rest } = parsed;
    const meta = { ...rest, originalName, bytes: buf.length };
    const name = q.name?.trim() || originalName.replace(/\.[^.]+$/, '');
    ctx.db.prepare('INSERT INTO perf_sessions (id, name, notes, file, meta, stats, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run(id, name, '', id, JSON.stringify(meta), JSON.stringify(stats), Date.now());
    const { file: _f, ...row } = getRow(id)!;
    return row;
  });

  app.get('/api/perf/sessions/:id', async (req, reply) => {
    const r = getRow((req.params as { id: string }).id);
    if (!r) return reply.code(404).send({ error: 'Not found' });
    const so = StutterQuery.parse(req.query) as StutterOptions;
    const ft = await loadFt(r);
    const stats = Object.keys(so).length ? frameStats(ft, so) : r.stats;
    const { file: _f, ...row } = r;
    return { ...row, stats, envelope: envelope(ft, 2000), fps: fpsPerSecond(ft), histogram: histogram(ft, histogramRange(stats)) };
  });

  app.patch('/api/perf/sessions/:id', async (req, reply) => {
    const id = (req.params as { id: string }).id;
    if (!getRow(id)) return reply.code(404).send({ error: 'Not found' });
    const b = z.object({ name: z.string().min(1).max(200).optional(), notes: z.string().max(5000).optional() }).strict().parse(req.body);
    if (b.name !== undefined) ctx.db.prepare('UPDATE perf_sessions SET name = ? WHERE id = ?').run(b.name, id);
    if (b.notes !== undefined) ctx.db.prepare('UPDATE perf_sessions SET notes = ? WHERE id = ?').run(b.notes, id);
    return { ok: true };
  });

  app.delete('/api/perf/sessions/:id', async (req, reply) => {
    const r = getRow((req.params as { id: string }).id);
    if (!r) return reply.code(404).send({ error: 'Not found' });
    ctx.db.prepare('DELETE FROM perf_sessions WHERE id = ?').run(r.id);
    await fsp.rm(path.join(dir, `${path.basename(r.file)}.f64`), { force: true });
    return { ok: true };
  });

  /** Compare captures against a baseline, with shared histogram bins. */
  app.get('/api/perf/compare', async (req, reply) => {
    const q = z.object({ ids: z.string().max(400) }).merge(StutterQuery).parse(req.query);
    const ids = [...new Set(q.ids.split(',').map((s) => s.trim()).filter(Boolean))].slice(0, 4);
    if (ids.length < 2) return reply.code(400).send({ error: 'Нужно минимум 2 записи' });
    const so: StutterOptions = { factor: q.factor, minExcessMs: q.minExcessMs, window: q.window };
    const items = [];
    for (const id of ids) {
      const r = getRow(id);
      if (!r) return reply.code(404).send({ error: `Запись ${id} не найдена` });
      const ft = await loadFt(r);
      items.push({ r, ft, stats: frameStats(ft, so) });
    }
    const ranges = items.map((i) => histogramRange(i.stats));
    const range: [number, number] = [Math.min(...ranges.map((x) => x[0])), Math.max(...ranges.map((x) => x[1]))];
    const base = items[0]!.stats;
    return {
      baseId: ids[0],
      items: items.map(({ r, ft, stats }) => ({
        id: r.id, name: r.name, stats,
        vsBase: compareStats(base, stats),
        envelope: envelope(ft, 1200),
        fps: fpsPerSecond(ft),
        histogram: histogram(ft, range, 50),
      })),
    };
  });
}
