// 0.9.1 regression: fake web search and reasoning loops (reported with gemma4:26b).
// MOCK Ollama (scripted replies / tool calls), MOCK Gemini API and web pages on a local server.
// Real: Nexus research control, tool execution, loop guard, citation checks, SDK header check.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../../src/app.js';
import { loadConfig } from '../../src/config.js';
import { startMockOllama } from '../helpers/mockOllama.js';
import { check, LoopGuard, simulatedSearch } from '../../src/services/loopGuard.js';
import { resolveRedirect } from '../../src/research/research.js';
import { searchProvider } from '../../src/research/providers.js';

const here = path.dirname(fileURLToPath(import.meta.url));
let mock: Awaited<ReturnType<typeof startMockOllama>>;
let app: FastifyInstance;
let dir: string;
let base: string;
let site: http.Server;
let siteUrl: string;
const gemini: { body: any; key: string }[] = [];
const H = { 'content-type': 'application/json', 'x-nexus-client': '1' };
const api = async (method: string, url: string, body?: unknown) => {
  const r = await fetch(base + url, { method, headers: H, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: r.status, json: await r.json().catch(() => null) };
};
const freePort = () => new Promise<number>((r) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = (s.address() as net.AddressInfo).port; s.close(() => r(p)); }); });
async function generate(id: string) {
  const text = await (await fetch(`${base}/api/conversations/${id}/generate`, { method: 'POST', headers: H, body: '{}' })).text();
  return text.split('\n\n').map((b) => [/^event: (.*)$/m.exec(b)?.[1], /^data: (.*)$/m.exec(b)?.[1]] as const).filter((x) => x[0]).map(([ev, d]) => ({ ev: ev!, data: JSON.parse(d!) }));
}
async function chat(content: string, options: Record<string, unknown>, model = 'qwen3:8b') {
  const c = (await api('POST', '/api/conversations', { model })).json;
  await api('PATCH', `/api/conversations/${c.id}`, { options });
  await api('POST', `/api/conversations/${c.id}/messages`, { content });
  return c.id as string;
}
const chatReqs = () => mock.state.requests.filter((q) => q.path === '/api/chat');

beforeAll(async () => {
  site = http.createServer(async (req, res) => {
    let body = '';
    for await (const ch of req) body += ch;
    if (req.url!.startsWith('/v1beta/models/')) {
      gemini.push({ body: JSON.parse(body), key: String(req.headers['x-goog-api-key']) });
      res.writeHead(200, { 'content-type': 'application/json' });
      return res.end(JSON.stringify({ candidates: [{ content: { parts: [{ text: 'ok' }] }, groundingMetadata: { webSearchQueries: ['ollama num_ctx'], searchEntryPoint: { renderedContent: '<div>Google suggestions</div>' }, groundingChunks: [{ web: { uri: `${siteUrl}/docs/faq`, title: 'ollama.com' } }], groundingSupports: [{ segment: { text: 'num_ctx sets the context window' }, groundingChunkIndices: [0] }] } }] }));
    }
    if (req.url === '/docs/faq') {
      res.writeHead(200, { 'content-type': 'text/html' });
      return res.end('<html><head><title>FAQ - Ollama</title></head><body><main><p>To change the context window size set the num_ctx parameter, for example in a Modelfile: PARAMETER num_ctx 8192.</p></main></body></html>');
    }
    res.writeHead(404);
    res.end();
  });
  await new Promise<void>((r) => site.listen(0, '127.0.0.1', () => r()));
  siteUrl = `http://127.0.0.1:${(site.address() as net.AddressInfo).port}`;
  mock = await startMockOllama({ tokenDelayMs: 0 });
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-v091-'));
  const port = await freePort();
  base = `http://127.0.0.1:${port}`;
  ({ app } = await buildApp(loadConfig({ dataDir: path.join(dir, 'data'), ollamaUrl: mock.url, logLevel: 'silent', port }), { researchBases: { google: siteUrl } }));
  await app.listen({ host: '127.0.0.1', port });
});
afterAll(async () => {
  await app.close();
  await mock.close();
  site.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

describe('[mock] 0.9.1 Google via Gemini grounding', () => {
  it('calls the official generateContent with the google_search tool and reads the returned sources', async () => {
    const meta: any[] = [];
    const hits = await searchProvider('google', 'ollama num_ctx', { key: 'g-key', model: 'gemini-3.6-flash' }, new AbortController().signal, { bases: { google: siteUrl }, onMeta: (m) => meta.push(m) });
    expect(gemini.at(-1)!.key).toBe('g-key');
    expect(gemini.at(-1)!.body.tools).toEqual([{ google_search: {} }]);
    expect(hits[0]).toMatchObject({ url: `${siteUrl}/docs/faq`, snippet: 'num_ctx sets the context window' });
    expect(meta[0]).toMatchObject({ queries: ['ollama num_ctx'], entryPointHtml: '<div>Google suggestions</div>' });
  });

  it('resolves Google grounding redirect links to the publisher URL before reading', async () => {
    const f = (async (u: string) => (u.includes('grounding-api-redirect') ? new Response('', { status: 302, headers: { location: 'https://learn.microsoft.com/x' } }) : new Response('x'))) as unknown as typeof fetch;
    expect(await resolveRedirect('https://vertexaisearch.cloud.google.com/grounding-api-redirect/AbC', f, new AbortController().signal)).toBe('https://learn.microsoft.com/x');
  });
});

describe('[mock] 0.9.1 application-controlled research', () => {
  it('an explicitly requested search that fails does NOT call the model and says why', async () => {
    const st = (await api('GET', '/api/settings')).json;
    await api('PATCH', '/api/settings', { network: { ...st.network, web: true }, research: { ...st.research, provider: 'google' } }); // no Gemini key yet
    const before = chatReqs().length;
    const id = await chat('Какой тип возвращает ID3D12Device::CreateCommittedResource?', { webMode: 'google', tools: 'off' });
    const ev = await generate(id);
    const done = ev.find((e) => e.ev === 'done')!.data.message;
    expect(chatReqs().length).toBe(before); // the model was never asked
    expect(done.content).toMatch(/Поиск не выполнен/);
    expect(done.content).toMatch(/ключ Gemini API/);
    expect(done.workflow[0].research).toMatchObject({ mandatory: true, blocked: true });
  });

  it('with a key, real evidence with source ids reaches the model before generation', async () => {
    await api('POST', '/api/research/key', { provider: 'google', key: 'g-key' });
    mock.state.replyFor = (b) => (String(b.messages.at(-1)?.content).startsWith('Составь') ? ['["ollama num_ctx"]'] : ['Задайте num_ctx [1].']);
    const id = await chat('Как в Ollama увеличить контекст num_ctx?', { webMode: 'google', researchLevel: 'quick', tools: 'off' });
    const ev = await generate(id);
    const sys = chatReqs().at(-1)!.body.messages[0].content as string;
    expect(sys).toMatch(/\[1\] FAQ - Ollama[\s\S]*PARAMETER num_ctx 8192/);
    expect(sys).toMatch(/Никогда не «симулируй»/);
    const src = ev.find((e) => e.ev === 'done')!.data.message.workflow[0];
    expect(src.research).toMatchObject({ engine: 'Google', providerQueries: ['ollama num_ctx'], entryPointHtml: '<div>Google suggestions</div>' });
    expect(src.research.check.cited).toEqual([1]);
    mock.state.replyFor = undefined;
  });

  it('native tool calling: web_search is offered, executed by Nexus and the real result is returned to the model', async () => {
    let round = 0;
    mock.state.toolCallsFor = (b) => {
      const isTool = b.tools?.some((t: any) => t.function.name === 'web_search');
      if (!isTool) return null;
      round++;
      return b.messages.some((m: any) => m.role === 'tool') ? null : [{ function: { name: 'web_search', arguments: { query: 'ollama num_ctx' } } }];
    };
    mock.state.replyFor = (b) => (b.messages.some((m: any) => m.role === 'tool') ? ['Контекст задаётся num_ctx [1].'] : ['']);
    const id = await chat('напиши, как поменять размер окна модели', { webMode: 'auto', tools: 'auto' });
    const ev = await generate(id);
    expect(round).toBeGreaterThan(0);
    const toolMsg = chatReqs().at(-1)!.body.messages.find((m: any) => m.role === 'tool' && m.tool_name === 'web_search');
    expect(toolMsg.content).toMatch(/реальный, выполнен Nexus[\s\S]*\[1\] FAQ - Ollama[\s\S]*PARAMETER num_ctx 8192/);
    const msg = ev.find((e) => e.ev === 'done')!.data.message;
    expect(msg.steps.find((s: any) => s.kind === 'tool')).toMatchObject({ name: 'web_search', status: 'ok' });
    const src = msg.workflow.find((w: any) => w.phase === 'sources');
    expect(src.sources[0]).toMatchObject({ n: 1, fetched: true, title: 'FAQ - Ollama' });
    expect(src.research.toolCalls[0]).toMatchObject({ name: 'web_search', ok: true, found: 1 });
    expect(src.research.check.invalid).toEqual([]);
    mock.state.toolCallsFor = undefined;
    mock.state.replyFor = undefined;
  });

  it('flags fabricated citations, links from no source and "simulated search" wording', async () => {
    mock.state.replyFor = (b) => (String(b.messages.at(-1)?.content).startsWith('Составь') ? ['[]'] : ['Search Process (Mental Simulation of Search): I will simulate the result. Ответ [1], ещё [7], см. https://example.com/fake.']);
    const id = await chat('Как в Ollama увеличить контекст num_ctx?', { webMode: 'google', researchLevel: 'quick', tools: 'off' });
    const ev = await generate(id);
    const c = ev.find((e) => e.ev === 'done')!.data.message.workflow[0].research.check;
    expect(c.invalid).toEqual([7]);
    expect(c.unsourcedUrls).toEqual(['https://example.com/fake.']);
    expect(c.simulatedSearch).toMatch(/Mental|simulate/i);
    mock.state.replyFor = undefined;
  });

  it('confirms API names against local Windows SDK headers when they are not in the read pages', async () => {
    const st = (await api('GET', '/api/settings')).json;
    await api('PATCH', '/api/settings', { verifyIncludeDirs: [path.join(here, '..', 'fixtures', 'dxsdk')] });
    mock.state.replyFor = (b) => (String(b.messages.at(-1)?.content).startsWith('Составь') ? ['[]'] : ['Используйте `ID3D12Device::CreateCommandQueue` и `ID3D12Device::CreateMagicHeap` [1].']);
    const id = await chat('Как в Ollama увеличить контекст num_ctx?', { webMode: 'docs', researchLevel: 'quick', tools: 'off' });
    const c = (await generate(id)).find((e) => e.ev === 'done')!.data.message.workflow[0].research.check;
    expect(c.sdkConfirmed).toEqual(['ID3D12Device::CreateCommandQueue']);
    expect(c.unverifiedApis).toEqual(['ID3D12Device::CreateMagicHeap']);
    await api('PATCH', '/api/settings', { verifyIncludeDirs: st.verifyIncludeDirs });
    mock.state.replyFor = undefined;
  });
});

describe('[mock] 0.9.1 loop guard', () => {
  it('stops a model that repeats itself and says so honestly', async () => {
    mock.state.replyFor = () => Array.from({ length: 40 }, () => 'I will simulate the result of a precise search for the API.\n');
    const id = await chat('расскажи про num_ctx', { tools: 'off' });
    const msg = (await generate(id)).find((e) => e.ev === 'done')!.data.message;
    expect(msg.content).toMatch(/Генерация остановлена Nexus: модель зациклилась \(одна и та же строка повторилась 6 раз/);
    expect(msg.metrics.loop_stopped).toBe(1);
    expect(msg.content.split('I will simulate').length - 1).toBeLessThan(12);
    mock.state.replyFor = undefined;
  });

  it('also stops a looping round inside the tool loop', async () => {
    mock.state.replyFor = () => Array.from({ length: 30 }, () => 'Проверяю ещё раз тот же самый вариант решения задачи, снова и снова.\n');
    const id = await chat('сделай файл', { tools: 'auto' });
    const msg = (await generate(id)).find((e) => e.ev === 'done')!.data.message;
    expect(msg.content).toMatch(/модель зациклилась/);
    mock.state.replyFor = undefined;
  });

  it('does not fire on normal long text, code or tables; cuts runaway reasoning', () => {
    const s = { enabled: true, maxLineRepeats: 6, maxBlockRepeats: 3, maxThinkingChars: 1000 };
    const code = Array.from({ length: 40 }, (_, i) => `    value_${i} = compute(${i})  # step ${i}`).join('\n') + '\n|---|---|\n'.repeat(20) + '```\n'.repeat(10);
    expect(check(code, s)).toBeNull();
    const g = new LoopGuard(s);
    expect(g.push('', 'x'.repeat(1200))).toMatch(/рассуждение превысило/);
    expect(simulatedSearch('Я симулирую поиск и представлю результаты')).toBeTruthy();
    expect(simulatedSearch('Nexus выполнил поиск; источники ниже')).toBeNull();
  });
});
