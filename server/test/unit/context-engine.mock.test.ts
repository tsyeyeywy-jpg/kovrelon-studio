// Context Engine tests. Planner/estimates are pure functions fed with RTX 3060 12 GB numbers measured
// on the user's machine (docs/reports/ROOT_CAUSE_ANALYSIS.md); the chat flow runs against the MOCK Ollama server.
// They do not load Gemma or touch CUDA: they prove the logic, not the hardware.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { buildMockApp as buildApp } from '../helpers/buildMockApp.js';
import { loadConfig } from '../../src/config.js';
import { startMockOllama } from '../helpers/mockOllama.js';
import { openDb } from '../../src/db.js';
import { classifyHttpError } from '../../src/ollama/errors.js';
import { chooseContext, geometryFromShow, kvBytes, planSteps, PROFILES, type PlanInput } from '../../src/context/planner.js';
import { CalibrationRepo, estimateTextTokens } from '../../src/context/tokens.js';
import { RuntimeJournal } from '../../src/context/journal.js';
import { compactMessages } from '../../src/context/compact.js';
import { detectIntents, selectToolGroups } from '../../src/context/toolSelect.js';
import { ContextEngine, DEFAULT_ENGINE, recoveryStep, type ModelPlan } from '../../src/context/engine.js';
import { CONTINUE_PROMPT } from '../../src/services/chatTools.js';

const MiB = 1024 ** 2;
const GiB = 1024 ** 3;

const gemmaLike = geometryFromShow({
  details: { family: 'gemma4' },
  model_info: {
    'general.architecture': 'gemma4',
    'gemma4.block_count': 30,
    'gemma4.embedding_length': 2816,
    'gemma4.attention.head_count': 16,
    'gemma4.attention.head_count_kv': 8,
    'gemma4.attention.key_length': 256,
    'gemma4.attention.value_length': 256,
    'gemma4.attention.sliding_window': 1024,
  },
})!;

/** RTX 3060 12 GB, 10814 MiB free at start, 32 GB RAM with 13.6 GB free; gemma4:26b ≈ 18 GB. */
const rtx3060 = (over: Partial<PlanInput> = {}): PlanInput => ({
  model: 'gemma4:26b',
  modelBytes: 18 * GiB,
  contextLength: 262144,
  geometry: gemmaLike,
  hw: { vramTotal: 12288 * MiB, vramFree: 10814 * MiB, ramTotal: 32 * GiB, ramFree: 13.6 * GiB, vramReclaimable: 0 },
  kvType: 'f16',
  flash: 'unknown',
  numBatch: 512,
  vramReserve: 1024 * MiB,
  ramReserve: 3072 * MiB,
  ...over,
});

describe('[unit] planner', () => {
  it('reads sliding-window geometry and counts local layers at the window only', () => {
    expect(gemmaLike.layers).toBe(30);
    expect(gemmaLike.swaSource).toBe('family');
    expect(gemmaLike.localLayers!.filter(Boolean).length).toBe(25);
    const full = kvBytes({ ...gemmaLike, slidingWindow: undefined, localLayers: undefined }, 32768);
    const swa = kvBytes(gemmaLike, 32768);
    expect(swa).toBeLessThan(full / 3);
    expect(kvBytes(gemmaLike, 32768, 'q8_0')).toBeLessThan(swa * 0.6);
  });

  it('does not cap an 18 GB model on 12 GB at 2048: larger sizes are offered with GPU layers moved to RAM and VRAM kept free', () => {
    const measured = planSteps(rtx3060());
    // With the RAM that was free during the measurement (13.6 GB) 16384 is right at the limit and refused with the reason.
    const s16 = measured.find((s) => s.ctx === 16384)!;
    if (!s16.available) expect(s16.reason).toMatch(/Не хватает RAM/);
    const steps = planSteps(rtx3060({ hw: { vramTotal: 12288 * MiB, vramFree: 10814 * MiB, ramTotal: 32 * GiB, ramFree: 20 * GiB, vramReclaimable: 0 } }));
    const by = (c: number) => steps.find((s) => s.ctx === c)!;
    for (const c of [2048, 4096, 8192, 16384]) {
      expect(by(c).available, `${c}: ${by(c).reason}`).toBe(true);
      expect(by(c).fit).toBe('hybrid');
      expect(by(c).numGpu!).toBeGreaterThan(0);
      expect(by(c).numGpu!).toBeLessThan(30);
    }
    // More context → more KV and buffers → fewer layers on the GPU, never more.
    expect(by(16384).numGpu!).toBeLessThanOrEqual(by(2048).numGpu!);
    expect(by(2048).reason).toMatch(/слоёв на GPU/);
  });

  it('refuses sizes that need more RAM than is free, and sizes above the model maximum, with the reason', () => {
    const tight = planSteps(rtx3060({ hw: { vramTotal: 12288 * MiB, vramFree: 10814 * MiB, ramTotal: 16 * GiB, ramFree: 6 * GiB, vramReclaimable: 0 } }));
    expect(tight.find((s) => s.ctx === 2048)!.available).toBe(false);
    expect(tight.find((s) => s.ctx === 2048)!.reason).toMatch(/Не хватает RAM/);
    const small = planSteps(rtx3060({ contextLength: 8192 }));
    expect(small.find((s) => s.ctx === 16384)!.reason).toMatch(/максимума модели/);
  });

  it('reuses a loaded 26B runner even when /api/ps reports only 993 MB and RAM is busy', async () => {
    const db = openDb('.', ':memory:');
    const engine = new ContextEngine(db, {
      settings: () => DEFAULT_ENGINE, smiPath: () => undefined,
      client: () => { throw new Error('unexpected network access'); },
      models: {
        list: async () => [{ name: 'gemma4:26b', size: 18 * GiB, profile: { contextLength: 262144 } }],
        show: async () => ({ model_info: {
          'general.architecture': 'gemma4', 'gemma4.block_count': 30,
          'gemma4.embedding_length': 2816, 'gemma4.attention.head_count': 16,
        } }),
        getDefaults: () => ({}),
      } as unknown as import('../../src/services/models.js').ModelService,
    });
    engine.snapshot = async () => ({
      hw: { vramFree: 1600 * MiB, vramTotal: 12 * GiB, vramReclaimable: 993819360, ramTotal: 32 * GiB, ramFree: 7.8 * GiB },
      loaded: { size: 993819360, sizeVram: 993819360, contextLength: 4096 },
    });
    try {
      engine.remember('gemma4:26b', 4096, 15, 512, 4096);
      const plan = await engine.plan('gemma4:26b');
      expect(plan.hw.ramFree).toBeGreaterThan(16 * GiB);
      expect(plan.hw.vramReclaimable).toBe(9 * GiB);
      expect(await engine.placementFor('gemma4:26b', 4096)).toEqual({ num_ctx: 4096, num_gpu: 15, num_batch: 512 });
      engine.remember('gemma4:26b', 8192, 15, 512, 4096);
      const capped = await engine.plan('gemma4:26b');
      expect(capped.steps.find(step => step.ctx === 8192)?.available).toBe(false);
    } finally {
      db.close();
    }
  });

  it('a small model fits the GPU entirely and gets no num_gpu', () => {
    const s = planSteps(rtx3060({ modelBytes: 5 * GiB })).find((x) => x.ctx === 8192)!;
    expect(s.fit).toBe('gpu');
    expect(s.numGpu).toBeNull();
  });

  it('after a recorded crash at 8192 with automatic placement, that size keeps fewer layers on the GPU', () => {
    const before = planSteps(rtx3060({ hw: { vramTotal: 12288 * MiB, vramFree: 12000 * MiB, ramTotal: 32 * GiB, ramFree: 20 * GiB, vramReclaimable: 0 }, modelBytes: 9 * GiB }));
    const after = planSteps(rtx3060({ hw: { vramTotal: 12288 * MiB, vramFree: 12000 * MiB, ramTotal: 32 * GiB, ramFree: 20 * GiB, vramReclaimable: 0 }, modelBytes: 9 * GiB, crashes: [{ ctx: 8192, numGpu: null }] }));
    expect(before.find((s) => s.ctx === 8192)!.fit).toBe('gpu');
    const a = after.find((s) => s.ctx === 8192)!;
    expect(a.crashAdjusted).toBe(true);
    expect(a.numGpu!).toBeLessThanOrEqual(24);
    expect(after.find((s) => s.ctx === 4096)!.crashAdjusted).toBe(false);
  });

  it('chooses the smallest sufficient size, explains an unavailable request and lets the user force a size that cannot be estimated', () => {
    const steps = planSteps(rtx3060({ hw: { vramTotal: 12288 * MiB, vramFree: 10814 * MiB, ramTotal: 32 * GiB, ramFree: 20 * GiB, vramReclaimable: 0 } }));
    const auto = chooseContext(steps, { profile: PROFILES.auto, needTokens: 6000 })!;
    expect(auto.ctx).toBe(8192);
    const long = chooseContext(steps, { profile: PROFILES.long, needTokens: 100 })!;
    expect(long.ctx).toBeGreaterThanOrEqual(16384);
    const tight = planSteps(rtx3060({ contextLength: 8192 }));
    const asked = chooseContext(tight, { requested: 32768, profile: PROFILES.auto, needTokens: 100 })!;
    expect(asked.ctx).toBe(8192);
    expect(asked.notes[0]).toMatch(/Запрошен контекст 32768/);
    const unknown = planSteps(rtx3060({ geometry: null }));
    unknown.push({ ...unknown.find((s) => s.ctx === 16384)!, ctx: 24000 });
    const forced = chooseContext(unknown.sort((a, b) => a.ctx - b.ctx), { requested: 24000, profile: PROFILES.auto, needTokens: 100 })!;
    expect(forced.ctx).toBe(24000);
    expect(forced.notes[0]).toMatch(/задан вручную/);
  });

  it('recovery: first fewer GPU layers at the same size, then a smaller size that still holds the prompt; never below the prompt', () => {
    const steps = planSteps(rtx3060());
    const plan = { geometry: gemmaLike, steps } as unknown as ModelPlan;
    const one = recoveryStep({ attempt: 1, ctx: 8192, numGpu: 20, plan, promptTokens: 1000, reserve: 1024 })!;
    expect(one).toMatchObject({ ctx: 8192, numGpu: 15 });
    const two = recoveryStep({ attempt: 2, ctx: 8192, numGpu: 15, plan, promptTokens: 1000, reserve: 1024 })!;
    expect(two.ctx).toBe(4096);
    expect(recoveryStep({ attempt: 2, ctx: 4096, numGpu: 10, plan, promptTokens: 3500, reserve: 1024 })).toBeNull();
  });
});

describe('[unit] tokens, journal, compaction, errors, tool selection', () => {
  it('estimates Cyrillic denser than Latin and learns from real counts', () => {
    expect(estimateTextTokens('а'.repeat(220))).toBe(100);
    expect(estimateTextTokens('a'.repeat(360))).toBe(100);
    const db = openDb(os.tmpdir(), ':memory:');
    const cal = new CalibrationRepo(db);
    expect(cal.factor('m')).toBe(1);
    cal.record('m', 1000, 1300);
    expect(cal.factor('m')).toBeCloseTo(1.3, 5);
    cal.record('m', 1000, 1000);
    expect(cal.factor('m')).toBeCloseTo(1.21, 5);
    expect(cal.bump('m')).toBeCloseTo(1.452, 3);
  });

  it('journal: a crash counts until a success with the same context and at least as many GPU layers', () => {
    const j = new RuntimeJournal(openDb(os.tmpdir(), ':memory:'));
    j.add({ model: 'g', kind: 'runner_crash', numCtx: 8192, numGpu: null, conversationId: null, detail: null });
    expect(j.crashes('g')).toEqual([{ ctx: 8192, numGpu: null }]);
    j.add({ model: 'g', kind: 'ok', numCtx: 8192, numGpu: 18, conversationId: null, detail: null });
    expect(j.crashes('g')).toHaveLength(1);
    j.add({ model: 'g', kind: 'ok', numCtx: 8192, numGpu: null, conversationId: null, detail: null });
    expect(j.crashes('g')).toEqual([]);
  });

  it('compaction shortens old tool results and never the system prompt or the current request', () => {
    const big = 'строка результата '.repeat(800);
    const msgs = [
      { role: 'system' as const, content: 'system' },
      { role: 'user' as const, content: 'Сделай отчёт по всем файлам — это текущий запрос' },
      { role: 'assistant' as const, content: '', tool_calls: [{ function: { name: 'read_file', arguments: { path: 'a' } } }] },
      { role: 'tool' as const, tool_name: 'read_file', content: big },
      { role: 'tool' as const, tool_name: 'read_file', content: big + 'x' },
      { role: 'tool' as const, tool_name: 'read_file', content: big + 'y' },
    ];
    const r = compactMessages(msgs, undefined, 3000);
    expect(r.shortened).toBeGreaterThan(0);
    expect(msgs[1]!.content).toBe('Сделай отчёт по всем файлам — это текущий запрос');
    expect(msgs[0]!.content).toBe('system');
    expect(msgs[3]!.content).toMatch(/сокращено Kovrelon/);
  });

  it('classifies the context overflow text of Ollama', () => {
    expect(classifyHttpError(500, '{"error":"the prompt is longer than the context length currently available to the model"}').kind).toBe('context_overflow');
    expect(classifyHttpError(500, 'llama-server reported out-of-memory during startup: unable to allocate CUDA_Host buffer').kind).toBe('out_of_memory');
    expect(classifyHttpError(500, 'llama-server process has terminated: exit status 0xc0000409').kind).toBe('runner_crash');
  });

  it('plain chat gets no file tools; asks for files get only their groups; coding mode keeps everything', () => {
    const all = ['read', 'write', 'document', 'command', 'git'] as const;
    const base = { chatMode: 'chat', scopeKind: 'chat' as const, modeGroups: [...all], previousUsedTools: false, enabled: true };
    expect(selectToolGroups({ ...base, text: 'привет, как дела?' }).mode).toBe('none');
    expect(selectToolGroups({ ...base, text: 'Что такое KV cache?' }).groups).toEqual([]);
    expect(selectToolGroups({ ...base, text: 'создай файл index.html с игрой' }).groups.sort()).toEqual(['read', 'write']);
    expect(selectToolGroups({ ...base, text: 'сделай отчёт в pdf' }).groups.sort()).toEqual(['document', 'read', 'write']);
    expect(selectToolGroups({ ...base, text: 'продолжай', previousUsedTools: true }).mode).toBe('continue');
    expect(selectToolGroups({ ...base, chatMode: 'code', text: 'привет' }).mode).toBe('all');
    expect(selectToolGroups({ ...base, scopeKind: 'project', text: 'привет' }).mode).toBe('all');
    expect(detectIntents('створи файл notes.md')).toContain('write');
  });
});

// ---------- chat flow against the MOCK Ollama ----------
let mock: Awaited<ReturnType<typeof startMockOllama>>;
let app: FastifyInstance;
let dir: string;
let base: string;
const H = { 'content-type': 'application/json', 'x-nexus-client': '1' };
const api = async (method: string, url: string, body?: unknown) => {
  const r = await fetch(base + url, { method, headers: H, body: body === undefined ? undefined : JSON.stringify(body) });
  const t = await r.text();
  let json: any = null;
  try {
    json = JSON.parse(t);
  } catch {
    /* not json */
  }
  return { status: r.status, json };
};
async function generate(id: string) {
  const r = await fetch(`${base}/api/conversations/${id}/generate`, { method: 'POST', headers: H, body: '{}' });
  const text = await r.text();
  return text
    .split('\n\n')
    .map((b) => ({ ev: /^event: (.*)$/m.exec(b)?.[1], data: /^data: (.*)$/m.exec(b)?.[1] }))
    .filter((x) => x.ev && x.data)
    .map((x) => ({ ev: x.ev!, data: JSON.parse(x.data!) }));
}
async function chatWith(content: string, o: Record<string, unknown> = {}) {
  const c = (await api('POST', '/api/conversations', { model: 'qwen3:8b', ...o })).json;
  await api('POST', `/api/conversations/${c.id}/messages`, { content });
  return c.id as string;
}
const chats = () => mock.state.requests.filter((q) => q.path === '/api/chat');

beforeAll(async () => {
  mock = await startMockOllama({ tokenDelayMs: 0 });
  mock.state.models.push({ name: 'tiny:1b', capabilities: ['completion'], family: 'llama', contextLength: 2048 });
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kovrelon-ctx-'));
  const port = await new Promise<number>((r) => {
    const s = net.createServer();
    s.listen(0, '127.0.0.1', () => {
      const p = (s.address() as net.AddressInfo).port;
      s.close(() => r(p));
    });
  });
  const cfg = loadConfig({ dataDir: path.join(dir, 'data'), ollamaUrl: mock.url, logLevel: 'silent', port });
  ({ app } = await buildApp(cfg));
  base = `http://127.0.0.1:${port}`;
  await app.listen({ host: '127.0.0.1', port });
});
afterAll(async () => {
  await app?.close();
  await mock?.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

describe('[mock] Context Engine in the chat', () => {
  it('a plain message is sent without tool definitions, with a planned num_ctx, and the inspector report has real counts', async () => {
    mock.state.requests.length = 0;
    const id = await chatWith('привет', { options: { tools: 'auto' } });
    const ev = await generate(id);
    expect(ev.at(-1)!.ev).toBe('done');
    const req = chats().at(-1)!.body;
    expect(req.tools).toBeUndefined();
    expect(req.options.num_ctx).toBeGreaterThanOrEqual(4096);
    const rep = (await api('GET', `/api/context/report/${id}`)).json.report;
    expect(rep).toMatchObject({ model: 'qwen3:8b', planned: req.options.num_ctx, actual: req.options.num_ctx, promptTokens: 42, tools: { mode: 'none', count: 0 } });
    expect(rep.estimate.system).toBeGreaterThan(0);
    const msg = ev.at(-1)!.data.message;
    expect(msg.metrics).toMatchObject({ ctx_planned: req.options.num_ctx, tok_tools: 0 });
  });

  it('a request to create a file gets the write tools but not commands or git', async () => {
    mock.state.requests.length = 0;
    const id = await chatWith('создай файл notes.md со списком дел', { options: { tools: 'auto' } });
    await generate(id);
    const names = chats().at(-1)!.body.tools.map((t: any) => t.function.name);
    expect(names).toContain('create_file');
    expect(names).toContain('request_tools');
    expect(names).not.toContain('run_command');
  });

  it('looks up a unique marker in compacted history only when requested', async () => {
    mock.state.requests.length = 0;
    const id = await chatWith('ORCHID RIVER-729', { options: { num_ctx: 4096, tools: 'auto', think: false } });
    for (let i = 0; i < 32; i++) await api('POST', '/api/conversations/' + id + '/messages', { content: 'Запись ' + i + ' о датах поездок. '.repeat(34) });
    await api('POST', '/api/conversations/' + id + '/messages', { content: 'Напомни код из начала разговора' });
    mock.state.toolCallsFor = body => body.tools?.some((t: any) => t.function.name === 'recall_history') && body.messages.at(-1)?.role !== 'tool'
      ? [{ function: { name: 'recall_history', arguments: { query: 'ORCHID' } } }] : null;
    try {
      const ev = await generate(id);
      expect(ev.at(-1)?.ev).toBe('done');
      const message = chats().at(-1)?.body.messages.at(-1);
      expect(message).toMatchObject({ role: 'tool', tool_name: 'recall_history' });
      expect(message.content).toContain('RIVER-729');
    } finally { mock.state.toolCallsFor = undefined; }
  });

  it('any typed context size is used as asked', async () => {
    mock.state.requests.length = 0;
    const id = await chatWith('hello', { options: { num_ctx: 6000 } });
    await generate(id);
    expect(chats().at(-1)!.body.options.num_ctx).toBe(6000);
  });

  it('continues automatically when the answer stops on the token limit', async () => {
    mock.state.requests.length = 0;
    let n = 0;
    mock.state.doneReasonFor = () => (n++ === 0 ? 'length' : 'stop');
    const id = await chatWith('Напиши длинный рассказ');
    const ev = await generate(id);
    mock.state.doneReasonFor = undefined;
    expect(chats()).toHaveLength(2);
    expect(chats()[1]!.body.messages.at(-1).content).toBe(CONTINUE_PROMPT);
    expect(ev.some((e) => e.ev === 'notice' && /продолжаю автоматически/.test(e.data.text))).toBe(true);
    const msg = ev.at(-1)!.data.message;
    expect(msg.content).toBe('Привет, мир!');
    expect(msg.metrics.auto_continues).toBe(1);
  });

  it('a context overflow error is retried once with the budget recalculated', async () => {
    mock.state.requests.length = 0;
    mock.state.errorQueue = ['the prompt is longer than the context length currently available to the model'];
    const id = await chatWith('вопрос');
    const ev = await generate(id);
    expect(ev.at(-1)!.ev).toBe('done');
    expect(chats()).toHaveLength(2);
    expect(ev.some((e) => e.ev === 'notice')).toBe(true);
  });

  it('a llama-server crash before any output: resources freed, retried with a safer size, recorded in the journal', async () => {
    mock.state.requests.length = 0;
    mock.state.errorQueue = ['llama-server process has terminated: exit status 0xc0000409: CUDA error: shared object initialization failed'];
    const id = await chatWith('ещё вопрос');
    const ev = await generate(id);
    expect(ev.at(-1)!.ev).toBe('done');
    const [a, b] = chats();
    expect(b!.body.options.num_ctx).toBeLessThan(a!.body.options.num_ctx);
    expect(mock.state.requests.some((q) => (q.path === '/api/generate' || q.path === '/api/embed') && q.body.keep_alive === 0)).toBe(true);
    const events = (await api('GET', '/api/context/events?model=qwen3:8b')).json.events.map((e: any) => e.kind);
    expect(events).toEqual(expect.arrayContaining(['runner_crash', 'recovery', 'recovered']));
    expect(ev.at(-1)!.data.message.metrics.recoveries).toBe(1);
  });

  it('a message that cannot fit any stable context is refused openly, not cut', async () => {
    const id = await chatWith('Проанализируй этот текст. ' + 'очень длинный абзац без конца '.repeat(700), { model: 'tiny:1b' });
    const before = (await api('GET', `/api/conversations/${id}`)).json.messages.length;
    const ev = await generate(id);
    expect(ev.at(-1)).toMatchObject({ ev: 'error', data: { kind: 'request_too_large' } });
    expect(ev.at(-1)!.data.message).toMatch(/не обрезает/);
    expect((await api('GET', `/api/conversations/${id}`)).json.messages.length).toBe(before);
  });

  it('plan endpoint lists every size with a reason; profile is stored per model', async () => {
    const p = (await api('GET', '/api/context/plan?model=qwen3:8b')).json;
    expect(p.steps.map((s: any) => s.ctx)).toEqual([2048, 4096, 8192, 16384, 32768, 65536, 131072]);
    expect(p.steps.find((s: any) => s.ctx === 65536).reason).toMatch(/максимума модели/);
    expect((await api('PUT', '/api/context/profile', { model: 'qwen3:8b', profile: 'long' })).status).toBe(200);
    expect((await api('GET', '/api/context/plan?model=qwen3:8b')).json.modelProfile).toBe('long');
    await api('PUT', '/api/context/profile', { model: 'qwen3:8b', profile: null });
  });
});
