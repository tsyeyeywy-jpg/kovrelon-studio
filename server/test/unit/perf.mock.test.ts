// MOCK Ollama + FAKE nvidia-smi (a script printing nvidia-smi's CSV format). No real GPU is used here:
// these tests check plumbing (on-demand sampling, parsing, storage), not hardware numbers.
import { vi, describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import type { FastifyInstance } from 'fastify';
import type { AppContext } from '../../src/app.js';
import { buildMockApp as buildApp } from '../helpers/buildMockApp.js';
import { loadConfig } from '../../src/config.js';
import { startMockOllama } from '../helpers/mockOllama.js';
import { parseNvidiaSmi, suggestPreset } from '../../src/services/monitor.js';

// Windows does not interpret a shebang. Launch only this fixture via Node.
vi.mock('node:child_process', async (importOriginal) => {
  const proc = await importOriginal<typeof import('node:child_process')>();
  return { ...proc, spawn: (cmd: string, args: string[], options: import('node:child_process').SpawnOptions) =>
    process.platform === 'win32' && cmd.endsWith('fake-nvidia-smi.mjs')
      ? proc.spawn(process.execPath, [cmd, ...args], options) : proc.spawn(cmd, args, options) };
});

let mock: Awaited<ReturnType<typeof startMockOllama>>;
let app: FastifyInstance;
let ctx: AppContext;
let dir: string;
let base: string;
const H = { 'x-nexus-client': '1' };
const api = async (method: string, url: string, body?: unknown) => {
  const r = await fetch(base + url, { method, headers: { ...H, ...(body !== undefined ? { 'content-type': 'application/json' } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: r.status, json: (await r.json()) as any };
};
const LINE = '0, NVIDIA GeForce RTX 3060, 37, 12, 5321, 12288, 54, 1777, 7500, 61.20, 170.00, 33, 610.74';

beforeAll(async () => {
  mock = await startMockOllama({ tokenDelayMs: 0 });
  mock.state.reply = ['a', 'b', 'c', 'd'];
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-perf-'));
  const smi = path.join(dir, 'fake-nvidia-smi.mjs');
  fs.writeFileSync(
    smi,
    `#!/usr/bin/env node
const i = process.argv.indexOf('-lms');
const line = ${JSON.stringify(LINE)};
if (i < 0) { console.log(line); process.exit(0); }
const ms = Number(process.argv[i + 1]);
console.log(line);
setInterval(() => console.log(line), ms);
`,
  );
  fs.chmodSync(smi, 0o755);
  const port = await new Promise<number>((res) => {
    const s = net.createServer().listen(0, '127.0.0.1', () => {
      const p = (s.address() as net.AddressInfo).port;
      s.close(() => res(p));
    });
  });
  const cfg = loadConfig({ dataDir: path.join(dir, 'data'), ollamaUrl: mock.url, logLevel: 'silent', port });
  ({ app, ctx } = await buildApp(cfg));
  ctx.settings.update({ nvidiaSmiPath: smi });
  await app.listen({ host: '127.0.0.1', port });
  base = `http://127.0.0.1:${port}`;
});
afterAll(async () => {
  await app.close();
  await mock.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

describe('[real] nvidia-smi parsing', () => {
  it('parses values, N/A fields and suggests a preset from VRAM', () => {
    const g = parseNvidiaSmi(`${LINE}\n1, NVIDIA GeForce RTX 4050 Laptop GPU, [N/A], [N/A], 300, 6141, 45, 210, 405, [N/A], [Not Supported], [N/A], 610.74\n`);
    expect(g).toHaveLength(2);
    expect(g[0]).toMatchObject({ name: 'NVIDIA GeForce RTX 3060', utilPct: 37, memUsedMiB: 5321, memTotalMiB: 12288, tempC: 54, powerW: 61.2, driver: '610.74' });
    expect(g[1]).toMatchObject({ utilPct: null, powerW: null, powerLimitW: null, memTotalMiB: 6141 });
    expect(suggestPreset([g[1]!]).preset).toBe('rtx4050-6gb');
    expect(suggestPreset([g[0]!]).preset).toBe('rtx3060-12gb');
    expect(suggestPreset([]).preset).toBe('cpu-only');
  });
});

describe('[mock] monitor, benchmarks, frametime sessions', () => {
  it('snapshot uses one-shot nvidia-smi; stream starts and stops the sampler on demand', async () => {
    const snap = (await api('GET', '/api/monitor/snapshot')).json;
    expect(snap.gpuError).toBeNull();
    expect(snap.gpus[0].memTotalMiB).toBe(12288);
    expect(snap.suggestion.preset).toBe('rtx3060-12gb');
    expect(ctx.monitor.active).toBe(false);

    const ac = new AbortController();
    const res = await fetch(base + '/api/monitor/stream', { signal: ac.signal });
    const reader = res.body!.getReader();
    let text = '';
    const t0 = Date.now();
    while (!/"gpus":\[\{/.test(text) && Date.now() - t0 < 5000) text += new TextDecoder().decode((await reader.read()).value);
    expect(ctx.monitor.active).toBe(true);
    expect(text).toMatch(/event: sample/);
    expect(text).toMatch(/"utilPct":37/);
    ac.abort();
    for (let i = 0; i < 50 && ctx.monitor.active; i++) await new Promise((r) => setTimeout(r, 20));
    expect(ctx.monitor.active).toBe(false);
  });

  it('runs a benchmark through the job queue and flags the mock', async () => {
    const r = await api('POST', '/api/bench', { model: 'qwen3:8b', prompt: 'short', runs: 2, numPredict: 32 });
    expect(r.status).toBe(200);
    const job = await ctx.jobs.wait(r.json.job.id, 10_000);
    expect(job.status).toBe('done');
    const list = (await api('GET', '/api/bench')).json;
    expect(list).toHaveLength(1);
    const b = list[0];
    expect(b.mock).toBe(true);
    expect(b.result.runs).toHaveLength(2);
    // 4 tokens in 0.5 s of eval_duration (mock counters) = 8 tok/s; 100 prompt tokens in 0.25 s = 400 tok/s.
    expect(b.result.median.genTps).toBe(8);
    expect(b.result.median.promptTps).toBe(400);
    expect(b.result.think).toBe(false); // qwen3 thinking was switched off for a fair comparison
    expect(b.result.peak.vramMiB).toBe(5321);
    expect(b.result.notes.join(' ')).toMatch(/имитация/);
    const gen = mock.state.requests.filter((q) => q.path === '/api/generate' && q.body.prompt);
    expect(gen.every((q) => q.body.options.num_ctx === 4096 && q.body.options.temperature === 0)).toBe(true);
    expect((await api('DELETE', `/api/bench/${b.id}`)).status).toBe(200);
    expect((await api('POST', '/api/bench', { model: 'qwen3:8b', runs: 9 })).status).toBe(400);
  });

  it('uploads, analyses, compares and deletes frametime captures', async () => {
    const up = async (text: string, name: string, q = '') => {
      const fd = new FormData();
      fd.append('file', new Blob([text]), name);
      const r = await fetch(`${base}/api/perf/sessions${q}`, { method: 'POST', headers: H, body: fd });
      return { status: r.status, json: (await r.json()) as any };
    };
    const a = await up('MsBetweenPresents\n' + Array(600).fill('16.67').join('\n') + '\n50\n', 'before.csv');
    expect(a.status).toBe(200);
    expect(a.json.stats.frames).toBe(601);
    expect(a.json.stats.stutters).toBe(1);
    const b = await up('frametime_ms\n' + Array(600).fill('12.5').join('\n'), 'after.csv', '?name=После%20патча');
    expect(b.json.name).toBe('После патча');
    expect((await up('hello world', 'bad.csv')).status).toBe(422);
    expect((await up('a\u0000b', 'bin.csv')).status).toBe(415);

    const one = (await api('GET', `/api/perf/sessions/${a.json.id}`)).json;
    expect(one.envelope.length).toBeGreaterThan(10);
    expect(one.fps[0][1]).toBe(59); // 60 × 16.67 ms = 1000.2 ms: the 60th frame finishes in second 1
    const strict = (await api('GET', `/api/perf/sessions/${a.json.id}?factor=5`)).json;
    expect(strict.stats.stutters).toBe(0);

    const cmp = (await api('GET', `/api/perf/compare?ids=${a.json.id},${b.json.id}`)).json;
    expect(cmp.items).toHaveLength(2);
    expect(cmp.items[0].histogram[0].fromMs).toBe(cmp.items[1].histogram[0].fromMs);
    const avg = cmp.items[1].vsBase.find((x: any) => x.key === 'avgFps');
    expect(avg.better).toBe(true);

    expect((await api('PATCH', `/api/perf/sessions/${a.json.id}`, { notes: 'CSM 4 каскада' })).status).toBe(200);
    expect((await api('DELETE', `/api/perf/sessions/${a.json.id}`)).status).toBe(200);
    expect(fs.existsSync(path.join(dir, 'data', 'perf', `${a.json.id}.f64`))).toBe(false);
    expect((await api('GET', '/api/perf/sessions')).json).toHaveLength(1);
  });
});
