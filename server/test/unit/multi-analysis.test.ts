import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { buildMockApp as buildApp } from '../helpers/buildMockApp.js';
import { loadConfig } from '../../src/config.js';
import { startMockOllama } from '../helpers/mockOllama.js';
import { ProjectRepo } from '../../src/projects/repo.js';
import { buildContext } from '../../src/projects/context.js';
import { analyzeWorkspace } from '../../src/toolkit/context.js';
import { boundedMessages, computeMetrics, renderReport } from '../../src/agent/analysis.js';
import { executeCall, previewCall, validateCall, type ToolScope } from '../../src/toolkit/registry.js';
import { AgentSettingsSchema } from '../../src/agent/runner.js';

const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-multi-'));
const a = path.join(temp, 'engine'), b = path.join(temp, 'renderer');
let mock: Awaited<ReturnType<typeof startMockOllama>>;
let app: Awaited<ReturnType<typeof buildApp>>['app'];
let ctx: Awaited<ReturnType<typeof buildApp>>['ctx'];
let id: string, second: string, scope: ToolScope;
const api = async (method: string, url: string, body?: unknown) => {
  const r = await app.inject({ method: method as 'GET', url, headers: {
    host: `127.0.0.1:${ctx.cfg.port}`, 'x-nexus-client': '1', ...(body ? { 'content-type': 'application/json' } : {}),
  }, payload: body ? JSON.stringify(body) : undefined });
  return { status: r.statusCode, data: r.json() };
};
const calls = () => mock.state.requests.filter((r) => r.path === '/api/chat');
const project = () => `/api/projects/${id}`;

beforeAll(async () => {
  mock = await startMockOllama({ tokenDelayMs: 0 });
  ({ app, ctx } = await buildApp(loadConfig({ dataDir: path.join(temp, 'db'), ollamaUrl: mock.url, logLevel: 'silent' })));
  for (const root of [a, b]) {
    fs.mkdirSync(path.join(root, 'src'), { recursive: true });
    fs.writeFileSync(path.join(root, 'src/main.ts'), `export const marker = '${path.basename(root)}';\n`);
  }
  fs.writeFileSync(path.join(b, '.env'), 'PRIVATE=hidden');
  fs.symlinkSync(b, path.join(a, 'escape'), process.platform === 'win32' ? 'junction' : 'dir');
  id = ctx.projects.add(a).id;
  second = ctx.projects.addRoot(id, b).roots[1]!.id;
  scope = { kind: 'project', ws: ctx.projects.workspace(id), projectId: id, label: 'test', buildCommands: [], allowCommands: true };
});
afterAll(async () => {
  await app.close();
  await mock.close();
  fs.rmSync(temp, { recursive: true, force: true });
});

it('adds several roots at once and keeps their order', async () => {
  const extra = [path.join(temp, 'assets'), path.join(temp, 'tools'), path.join(temp, 'docs')];
  for (const dir of extra) fs.mkdirSync(dir);
  fs.mkdirSync(path.join(temp, 'batch-root'));
  fs.mkdirSync(path.join(temp, 'more'));
  const created = ctx.projects.add(path.join(temp, 'batch-root'));
  const p = ctx.projects.addRoots(created.id, extra);
  expect(p.roots.map((r) => r.name)).toEqual(['batch-root', 'assets', 'tools', 'docs']);
  expect(p.roots.every((r, i) => r.order === i + 1)).toBe(true);
  const again = await api('POST', `/api/projects/${created.id}/roots`, { paths: [path.join(temp, 'more')] });
  expect(again.status).toBe(200);
  expect(again.data.roots.some((r: { name: string }) => r.name === 'more')).toBe(true);
});

it('persists root membership separately from project settings and safely detaches folders', async () => {
  const other = path.join(temp, 'other');
  fs.mkdirSync(other);
  const p = (await api('POST', project() + '/roots', { path: other })).data;
  expect(p.roots).toHaveLength(3);
  expect(new ProjectRepo(ctx.db).get(id)?.roots).toEqual(p.roots);
  expect((await api('POST', project() + '/roots', { path: path.join(a, 'src') })).status).toBe(409);
  const removed = await api('DELETE', project() + '/roots/' + p.roots[2].id);
  expect(removed.data.roots).toHaveLength(2);
  expect(fs.existsSync(other)).toBe(true);
  scope.ws = ctx.projects.workspace(id);
});

it('labels both content and filename hits, lists distinct tab keys, and rejects ambiguous paths', async () => {
  for (const url of [project() + '/search?q=marker', project() + '/search?q=main.ts', '/api/search?q=marker']) {
    const { data } = await api('GET', url);
    const hits = data.files ?? data.hits;
    expect(hits.map((x: any) => x.rootName)).toEqual(['engine', 'renderer']);
    expect(hits[1]).toMatchObject({ rootId: second, relativePath: 'src/main.ts' });
    expect(new Set(hits.map((x: any) => x.path)).size).toBe(2);
  }
  const result = await api('GET', project() + '/file?path=src/main.ts');
  expect(result.status).toBe(409);
  expect(result.data.error).toMatch(/rootId.*rootName/);
  const f = await api('GET', project() + '/file?rootName=renderer&relativePath=src/main.ts');
  expect(f.data.content).toContain('renderer');
  const bad = validateCall('read_file', { relativePath: 'src/main.ts' }, ['read_file'], scope);
  expect(bad).toMatchObject({ ok: false, error: expect.stringMatching(/rootId/) });
});

it('denies traversal, junction escapes, ambiguous and disabled roots, including outstanding tool scopes', async () => {
  const ws = scope.ws;
  expect(() => ws.resolve('src/../src/main.ts')).toThrow();
  expect(() => ws.resolve('escape/src/main.ts')).toThrow();
  await expect(ws.write('escape/new.ts', 'bad')).rejects.toMatchObject({ code: 'outside' });
  expect((await api('POST', '/api/terminal', { kind: 'project', id, rootId: id, cwd: '../renderer', command: 'echo test', shell: 'cmd' })).status).toBe(403);
  await api('POST', project() + '/index', {});
  await api('PATCH', project() + '/roots/' + second, { enabled: false });
  expect(new ProjectRepo(ctx.db).get(id)?.roots[1]?.enabled).toBe(false);
  expect(() => ws.roots[1]!.resolve('src/main.ts')).toThrow();
  expect((await api('GET', project() + '/file?rootId=' + second + '&path=src/main.ts')).status).toBe(403);
  expect((await api('GET', `/api/ws/project/${id}/text?path=${second}:src/main.ts`)).status).toBe(403);
  expect((await api('GET', project() + '/search?q=marker')).data.hits).toHaveLength(1);
  expect(ctx.indexer.status(id).files).toBe(0);
  expect((await api('POST', '/api/terminal', { kind: 'project', id, rootId: second, command: 'echo test', shell: 'cmd' })).status).toBe(403);
  await api('PATCH', project() + '/roots/' + second, { enabled: true });
  scope.ws = ctx.projects.workspace(id);
});

it('bounds context, identifies ranges across folders and skips secrets', async () => {
  const result = await buildContext(scope.ws, { limit: 700, query: 'marker', selected: [second + ':src'], open: [id + ':src/main.ts'], memory: 'notes'.repeat(500) });
  expect(result.text.length).toBeLessThanOrEqual(700);
  for (const name of ['engine', 'renderer']) expect(result.text).toContain(`[${name}] src/main.ts (lines 1–1)`);
  expect(result.text).toContain('[Project] Memory');
  expect(result.text).not.toContain('PRIVATE');
});

it('reports real local scan progress, stores a summary without model calls and supports cancellation', async () => {
  const count = calls().length;
  const job = (await api('POST', project() + '/analyze', {})).data;
  expect(await ctx.jobs.wait(job.id)).toMatchObject({ status: 'done', progress: 1 });
  expect(ctx.projects.get(id)?.analysis).toMatch(/engine[\s\S]+TypeScript[\s\S]+renderer[\s\S]+src\/main.ts/);
  expect(calls()).toHaveLength(count);
  const ac = new AbortController();
  await expect(analyzeWorkspace(scope.ws, { signal: ac.signal, progress: () => ac.abort() })).rejects.toThrow();
});

it('recovers after invalid arguments, previews a labelled patch and guards against stale approvals', async () => {
  const args = { rootName: 'renderer', relativePath: 'src/main.ts', old_text: 'marker', new_text: 'newMarker' };
  const names = ['apply_patch', 'propose_patch'];
  expect(validateCall('apply_patch', { path: 3 }, names, scope)).toMatchObject({ ok: false, error: expect.stringMatching(/path/) });
  const run = { scope, history: ctx.fileHistory, signal: new AbortController().signal, outputBudget: 3000 };
  const proposal = validateCall('propose_patch', args, names, scope);
  if (!proposal.ok) throw new Error(proposal.error);
  const preview = await executeCall(proposal.name, proposal.args, run);
  expect(preview.output).toContain('[renderer] src/main.ts');
  expect(preview.changes).toHaveLength(0);
  const apply = validateCall('apply_patch', args, names, scope);
  if (!apply.ok) throw new Error(apply.error);
  expect(apply.risk).toBe('elevated');
  expect(await previewCall(apply.name, apply.args, scope)).toMatchObject({ diff: expect.stringContaining('[renderer] src/main.ts') });
  expect((await executeCall(apply.name, apply.args, run)).ok).toBe(false);
  const file = path.join(b, 'src/main.ts');
  const original = fs.readFileSync(file, 'utf8');
  fs.appendFileSync(file, '// external edit');
  expect((await executeCall(apply.name, apply.args, { ...run, approved: true })).ok).toBe(false);
  expect(fs.readFileSync(file, 'utf8')).toContain('external edit');
  fs.writeFileSync(file, original);
});

it('computes measured FPS, slow tail, percentiles and stutters without treating video timestamps as frames', () => {
  const result = computeMetrics('frametime_ms\n' + '10\n'.repeat(99) + '110\n');
  expect(result).toMatchObject({ frames: 100, avgFps: 90.91, low1Fps: 9.09, p95Ms: 10, p99Ms: 11, stutters: 1 });
  expect(result.topStutters[0]?.atS).toBe(0.99);
  expect(() => computeMetrics('time_s,video_fps\n0,30\n1,30\n2,30')).toThrow(/NO_DATA/);
});

const report = { findings: [{ fact: 'marker', evidence: '[engine] src/main.ts:1' }], hypotheses: [], proposedActions: [], risks: [], openQuestions: [] };
it('requires a structured report with in-range evidence and rejects unsupported success claims', () => {
  const src = '[engine] src/main.ts (lines 1–2)';
  expect(renderReport(JSON.stringify(report), src)).toContain('Hypotheses (unverified)');
  expect(() => renderReport('{}', src)).toThrow();
  expect(() => renderReport(JSON.stringify(report).replace(':1', ':8'), src)).toThrow();
  expect(() => renderReport(JSON.stringify(report).replace('marker', 'build passed'), src)).toThrow();
});

const run = async (mode: string, openFiles: string[] = []) => {
  const agent = ctx.agent.start(id, 'inspect', AgentSettingsSchema.parse({ model: 'gemma3:12b', mode, openFiles }));
  await expect.poll(() => agent.status).toMatch(/done|error/);
  return agent;
};
it('returns NO_DATA without inference for missing logs and files', async () => {
  const n = calls().length;
  for (const mode of ['PERF_ANALYSIS', 'CODE_ANALYSIS', 'LOG_ANALYSIS']) {
    const agent = await run(mode);
    expect(agent.events.find((e) => e.type === 'assistant')?.content).toBe('NO_DATA');
  }
  expect(calls()).toHaveLength(n);
});
it('retries invalid output once without tool execution, then surfaces errors', async () => {
  let tries = 0;
  mock.state.replyFor = () => [++tries === 2 ? JSON.stringify(report) : 'invalid'];
  const first = await run('CODE_ANALYSIS', [id + ':src/main.ts']);
  expect(first.status).toBe('done');
  expect(tries).toBe(2);
  const second = await run('PLAN');
  expect(second.status).toBe('error');
  expect(tries).toBe(4);
  expect(second.events.some((e) => e.type === 'error')).toBe(true);
});

it('uses actual tool facts, requires separate approvals for a patch and its verification and supports rollback', async () => {
  mock.state.replyFor = () => [JSON.stringify(report)];
  mock.state.toolCallsFor = (body) => body.messages.some((m: any) => m.role === 'tool') ? null : [
    { function: { name: 'apply_patch', arguments: { rootName: 'engine', relativePath: 'src/main.ts', old_text: 'marker', new_text: 'renamed' } } },
  ];
  const settings = AgentSettingsSchema.parse({
    mode: 'BUILD', model: 'qwen3:8b', openFiles: [id + ':src/main.ts'], buildCommands: ['node --version'], routineApprovals: true,
  });
  const agent = ctx.agent.start(id, 'rename marker', settings);
  const file = path.join(a, 'src/main.ts');
  await expect.poll(() => agent.pendingCallId).toBe('1.1');
  expect(agent.events.find((e) => e.type === 'approval')?.diff).toContain('[engine] src/main.ts');
  expect(fs.readFileSync(file, 'utf8')).toContain('marker');
  agent.decide('1.1', true);
  await expect.poll(() => agent.pendingCallId).toBe('1.1.v0');
  expect(fs.readFileSync(file, 'utf8')).toContain('renamed');
  expect(fs.readFileSync(path.join(b, 'src/main.ts'), 'utf8')).toContain('marker');
  expect(agent.events.some((e) => e.type === 'tool_result' && e.name === 'run_build')).toBe(false);
  agent.decide('1.1.v0', true);
  await expect.poll(() => agent.status, { timeout: 5000 }).toBe('done');
  expect(agent.events.find((e) => e.name === 'run_build' && e.type === 'tool_result')).toMatchObject({ ok: true, output: expect.stringContaining(process.version) });
  const messages = calls().at(-1)!.body.messages;
  expect(messages.find((m: any) => m.role === 'tool').content).toMatch(/\d{4}-\d{2}-\d{2}T.*FACT/);
  expect(agent.changes[0]?.path).toBe(id + ':src/main.ts');
  await agent.rollback();
  expect(fs.readFileSync(file, 'utf8')).toContain('marker');
  mock.state.toolCallsFor = undefined;
});

it('shares the retrieval budget between snippets and the newest timestamped tool facts', () => {
  const recent = 'recent'.repeat(40);
  const result = boundedMessages([
    { role: 'system', content: 'rules' }, { role: 'user', content: 'task' },
    { role: 'tool', content: 'prior'.repeat(100) }, { role: 'tool', content: recent },
  ], 'x'.repeat(512), 512);
  expect(result.map((m) => m.content.length)).toEqual([261, 4, 16, 240]);
  expect(result[3]?.content).toBe(recent);
});

it('compares measured frame times in two roots and preserves original spike timestamps', async () => {
  fs.writeFileSync(path.join(a, 'before.csv'), 'frametime_ms\n' + '20\n'.repeat(100));
  fs.writeFileSync(path.join(b, 'after.csv'), 'frametime_ms\n' + '10\n'.repeat(100));
  const compare = validateCall('compare_builds', {
    rootName: 'engine', relativePath: 'before.csv', afterRootName: 'renderer', after: 'after.csv',
  }, ['compare_builds'], scope);
  if (!compare.ok) throw new Error(compare.error);
  const r = await executeCall(compare.name, compare.args, {
    scope, history: ctx.fileHistory, signal: new AbortController().signal, outputBudget: 6000,
  });
  expect(r.output).toContain('[engine] before.csv');
  expect(r.output).toContain('[renderer] after.csv');
  expect(JSON.parse(r.output.split('\n').at(-1)!)).toMatchObject({ deltaAvgFps: 50, deltaP99Ms: -10 });
  const measured = computeMetrics('frametime_ms,timestamp\n' + '10,11:00:00\n'.repeat(20) + '65,11:00:01\n');
  expect(measured.topStutters[0]).toMatchObject({ line: 22, timestamp: '11:00:01' });
});
