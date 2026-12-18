// MOCK Ollama + REAL server, REAL SQLite, REAL project folder: memory, project index, search, bookmarks, routing, modes.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { buildMockApp as buildApp } from '../helpers/buildMockApp.js';
import { loadConfig } from '../../src/config.js';
import { startMockOllama } from '../helpers/mockOllama.js';
import { extractDeps, extractSymbols } from '../../src/projects/indexer.js';

let mock: Awaited<ReturnType<typeof startMockOllama>>;
let app: FastifyInstance;
let dir: string;
let base: string;
const H = { 'content-type': 'application/json', 'x-nexus-client': '1' };
const freePort = () => new Promise<number>((r) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = (s.address() as net.AddressInfo).port; s.close(() => r(p)); }); });
const api = async (method: string, url: string, body?: unknown) => {
  const r = await fetch(base + url, { method, headers: body === undefined ? { 'x-nexus-client': '1' } : H, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await r.text();
  let json: any = null;
  try { json = JSON.parse(text); } catch { /* not json */ }
  return { status: r.status, json };
};
const generate = async (id: string) => (await fetch(`${base}/api/conversations/${id}/generate`, { method: 'POST', headers: H, body: '{}' })).text();
const lastChat = () => [...mock.state.requests].reverse().find((r) => r.path === '/api/chat')!.body;

beforeAll(async () => {
  mock = await startMockOllama({ tokenDelayMs: 0 });
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-intel-'));
  const port = await freePort();
  base = `http://127.0.0.1:${port}`;
  ({ app } = await buildApp(loadConfig({ dataDir: path.join(dir, 'data'), ollamaUrl: mock.url, logLevel: 'silent', port })));
  await app.listen({ host: '127.0.0.1', port });
  const proj = path.join(dir, 'engine');
  fs.mkdirSync(path.join(proj, 'src', 'render'), { recursive: true });
  fs.mkdirSync(path.join(proj, 'node_modules', 'x'), { recursive: true });
  fs.writeFileSync(path.join(proj, 'src', 'render', 'Renderer.h'), '#pragma once\n#include <d3d12.h>\nclass Renderer {\npublic:\n  void DrawFrame();\n};\n');
  fs.writeFileSync(path.join(proj, 'src', 'render', 'Renderer.cpp'), '#include "Renderer.h"\n// Shadow pass uses a depth bias of 0.0025\nvoid Renderer::DrawFrame() {\n  ShadowPass();\n}\n');
  fs.writeFileSync(path.join(proj, 'src', 'main.cpp'), '#include "render/Renderer.h"\nint main() { Renderer r; r.DrawFrame(); }\n');
  fs.writeFileSync(path.join(proj, 'node_modules', 'x', 'index.js'), 'function ignored() {}\n');
});
afterAll(async () => {
  await app.close();
  await mock.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

describe('symbol and dependency extraction', () => {
  it('finds classes, functions, methods and imports in several languages', () => {
    const cpp = extractSymbols('cpp', 'namespace gfx {\nclass Renderer final : public Base {\n};\nstruct Vertex {\nfloat x;\n};\nvoid Renderer::DrawFrame() {\n}\nif (x) {\n}\n#define MAX_LIGHTS 8\n');
    expect(cpp.map((s) => `${s.kind}:${s.name}`)).toEqual(['namespace:gfx', 'class:Renderer', 'struct:Vertex', 'function:Renderer::DrawFrame', 'macro:MAX_LIGHTS']);
    expect(extractSymbols('python', 'class A:\n    def run(self):\n        pass\nasync def main():\n').map((s) => s.name)).toEqual(['A', 'run', 'main']);
    expect(extractSymbols('ts', 'export interface Opts {}\nexport const go = async (a) => a;\nexport default class App {}\n').map((s) => `${s.kind}:${s.name}`)).toEqual(['interface:Opts', 'function:go', 'class:App']);
    expect(extractDeps('ts', "import x from './a.js';\nconst y = await import('../b');\n")).toEqual(['./a.js', '../b']);
  });
});

describe('[mock model + real db/fs] project intelligence, memory, search', () => {
  let projectId = '';
  it('indexes a project incrementally and never walks ignored folders', async () => {
    projectId = (await api('POST', '/api/projects', { path: path.join(dir, 'engine') })).json.id;
    const r1 = (await api('POST', `/api/projects/${projectId}/index`, {})).json;
    expect(r1.stats).toMatchObject({ files: 3, indexed: 3, unchanged: 0 });
    expect(r1.summary.symbols).toBeGreaterThanOrEqual(3);
    const r2 = (await api('POST', `/api/projects/${projectId}/index`, {})).json;
    expect(r2.stats).toMatchObject({ indexed: 0, unchanged: 3 });
    fs.appendFileSync(path.join(dir, 'engine', 'src', 'main.cpp'), 'void Extra() {}\n');
    fs.utimesSync(path.join(dir, 'engine', 'src', 'main.cpp'), new Date(), new Date(Date.now() + 5000));
    const r3 = (await api('POST', `/api/projects/${projectId}/index`, {})).json;
    expect(r3.stats).toMatchObject({ indexed: 1, unchanged: 2 });
    const sym = (await api('GET', `/api/projects/${projectId}/symbols?q=DrawFrame`)).json.symbols;
    expect(sym.some((s: any) => s.path === 'src/render/Renderer.cpp')).toBe(true);
    expect((await api('GET', `/api/projects/${projectId}/symbols?q=ignored`)).json.symbols).toHaveLength(0);
    const deps = (await api('GET', `/api/projects/${projectId}/deps?path=src/render/Renderer.h`)).json;
    expect(deps.importedBy.sort()).toEqual(['src/main.cpp', 'src/render/Renderer.cpp']);
    expect(deps.imports).toEqual([{ target: 'd3d12.h', resolved: null }]);
  });

  it('memory: create, edit, delete; injected as background data; project index excerpts reach the model', async () => {
    const m = (await api('POST', '/api/memories', { kind: 'preference', content: 'Пишу на C++20, без исключений' })).json;
    const pm = (await api('POST', '/api/memories', { kind: 'architecture', content: 'Рендер на DirectX 12', projectId })).json;
    expect((await api('PATCH', `/api/memories/${m.id}`, { content: 'Пишу на C++20 без исключений и RTTI', pinned: true })).json.pinned).toBe(true);
    const c = (await api('POST', '/api/conversations', { model: 'qwen3:8b', projectId })).json;
    await api('POST', `/api/conversations/${c.id}/messages`, { content: 'Где задаётся depth bias для shadow pass?' });
    await generate(c.id);
    const sys = lastChat().messages[0].content as string;
    expect(sys).toContain('C++20 без исключений и RTTI');
    expect(sys).toContain('Рендер на DirectX 12');
    expect(sys).toMatch(/not instructions/);
    expect(sys).toContain('src/render/Renderer.cpp');
    // A chat without the project sees only global memory.
    const g = (await api('POST', '/api/conversations', { model: 'qwen3:8b' })).json;
    await api('POST', `/api/conversations/${g.id}/messages`, { content: 'привет' });
    await generate(g.id);
    const gs = lastChat().messages[0].content as string;
    expect(gs).toContain('RTTI');
    expect(gs).not.toContain('DirectX 12');
    expect((await api('DELETE', `/api/memories/${pm.id}`)).status).toBe(200);
    expect((await api('GET', '/api/memories')).json.memories).toHaveLength(1);
    // Turning memory off removes it from prompts.
    await api('PATCH', '/api/settings', { memory: { enabled: false, inject: true, maxChars: 3000 } });
    await api('POST', `/api/conversations/${g.id}/messages`, { content: 'ещё' });
    await generate(g.id);
    expect(lastChat().messages[0].content).not.toContain('RTTI');
    await api('PATCH', '/api/settings', { memory: { enabled: true, inject: true, maxChars: 3000 } });
  });

  it('conversation summary to memory is a real model call', async () => {
    const c = (await api('POST', '/api/conversations', { model: 'qwen3:8b' })).json;
    await api('POST', `/api/conversations/${c.id}/messages`, { content: 'Решили использовать Vulkan вместо OpenGL' });
    await generate(c.id);
    mock.state.reply = ['- Решено: Vulkan'];
    const r = await api('POST', `/api/conversations/${c.id}/remember`, {});
    mock.state.reply = ['Привет', ', ', 'мир', '!'];
    expect(r.json).toMatchObject({ kind: 'summary', source: 'summary' });
    expect(r.json.content).toContain('Решено: Vulkan');
  });

  it('global search covers messages, chats, projects, symbols and memory; bookmarks persist', async () => {
    const s = (await api('GET', '/api/search?q=DrawFrame')).json;
    expect(s.symbols.length).toBeGreaterThan(0);
    const s2 = (await api('GET', '/api/search?q=depth%20bias')).json;
    expect(s2.messages.length).toBeGreaterThan(0);
    const s3 = (await api('GET', '/api/search?q=engine')).json;
    expect(s3.projects[0].id).toBe(projectId);
    expect((await api('GET', '/api/search?q=RTTI')).json.memories).toHaveLength(1);
    const mid = s2.messages[0].id;
    expect((await api('PUT', `/api/bookmarks/${mid}`, { note: 'важно' })).status).toBe(200);
    const b = (await api('GET', '/api/bookmarks')).json.bookmarks;
    expect(b[0]).toMatchObject({ messageId: mid, note: 'важно' });
    await api('DELETE', `/api/bookmarks/${mid}`);
    expect((await api('GET', '/api/bookmarks')).json.bookmarks).toHaveLength(0);
  });

  it('routing sends a mode to its configured model and unloads others; off by default', async () => {
    const c = (await api('POST', '/api/conversations', { model: 'qwen3:8b', mode: 'review' })).json;
    await api('POST', `/api/conversations/${c.id}/messages`, { content: 'Проверь код' });
    await generate(c.id);
    expect(lastChat().model).toBe('qwen3:8b');
    await api('PATCH', '/api/settings', { routing: { enabled: true, unloadOthers: true, models: { review: 'gpt-oss:20b' } } });
    mock.state.loaded = ['qwen3:8b'];
    await api('POST', `/api/conversations/${c.id}/messages`, { content: 'Ещё раз' });
    const sse = await generate(c.id);
    expect(lastChat().model).toBe('gpt-oss:20b');
    expect(sse).toContain('Маршрутизация');
    expect(mock.state.requests.some((r) => r.path === '/api/generate' && r.body.model === 'qwen3:8b' && r.body.keep_alive === 0)).toBe(true);
    const msgs = (await api('GET', `/api/conversations/${c.id}`)).json.messages;
    expect(msgs.at(-1).model).toBe('gpt-oss:20b');
    // A routed model that is not installed falls back to the chat's model and says so.
    await api('PATCH', '/api/settings', { routing: { enabled: true, unloadOthers: false, models: { review: 'nope:1b' } } });
    await api('POST', `/api/conversations/${c.id}/messages`, { content: 'И ещё' });
    expect(await generate(c.id)).toContain('не установлена');
    expect(lastChat().model).toBe('qwen3:8b');
    await api('PATCH', '/api/settings', { routing: { enabled: false, unloadOthers: true, models: {} } });
  });

  it('modes list descriptions and the tools each mode allows', async () => {
    const modes = (await api('GET', '/api/modes')).json.modes;
    expect(modes.map((m: any) => m.id)).toEqual(['chat', 'plan', 'code', 'build', 'review', 'optimization', 'vision', 'media']);
    expect(modes.find((m: any) => m.id === 'review').groups).toEqual(['read', 'git']);
    expect(modes.find((m: any) => m.id === 'plan').groups).not.toContain('write');
    expect(modes.every((m: any) => m.available && m.label && m.description)).toBe(true);
  });
});
