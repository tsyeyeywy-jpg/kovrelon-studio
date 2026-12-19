// MOCK model (scripted tool calls) + REAL filesystem, REAL tool execution, REAL approvals over SSE.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { buildMockApp as buildApp } from '../helpers/buildMockApp.js';
import { loadConfig } from '../../src/config.js';
import { startMockOllama } from '../helpers/mockOllama.js';
import { zipNames } from '../../src/toolkit/zip.js';
import { parseTextToolCalls } from '../../src/toolkit/textcalls.js';
import { PREVIEW_TOKEN } from '../../src/routes/workspace.js';

let mock: Awaited<ReturnType<typeof startMockOllama>>;
let app: FastifyInstance;
let dir: string;
let base: string;
let H: Record<string, string> = {};

async function freePort(): Promise<number> {
  return new Promise((r) => {
    const s = net.createServer();
    s.listen(0, '127.0.0.1', () => {
      const p = (s.address() as net.AddressInfo).port;
      s.close(() => r(p));
    });
  });
}
const api = async (method: string, url: string, body?: unknown, headers: Record<string, string> = {}) => {
  const r = await fetch(base + url, { method, headers: { ...H, ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await r.text();
  let json: any = null;
  try {
    json = JSON.parse(text);
  } catch {
    /* not json */
  }
  return { status: r.status, json, text, headers: r.headers };
};
/** POST generate and collect SSE events; `onEvent` may act (e.g. approve) while the stream is open. */
async function generate(convId: string, onEvent?: (ev: string, data: any) => Promise<void> | void) {
  const r = await fetch(`${base}/api/conversations/${convId}/generate`, { method: 'POST', headers: H, body: '{}' });
  const events: { ev: string; data: any }[] = [];
  const reader = r.body!.getReader();
  const dec = new TextDecoder();
  let buf = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let i;
    while ((i = buf.indexOf('\n\n')) >= 0) {
      const block = buf.slice(0, i);
      buf = buf.slice(i + 2);
      const ev = /^event: (.*)$/m.exec(block)?.[1];
      const data = /^data: (.*)$/m.exec(block)?.[1];
      if (!ev || data === undefined) continue;
      const d = JSON.parse(data);
      events.push({ ev, data: d });
      await onEvent?.(ev, d);
    }
  }
  return events;
}
/** Script: n-th model turn (counted by assistant messages so far after the last user turn) returns these calls. */
const script = (turns: ({ name: string; arguments: Record<string, unknown> }[] | null)[]) => {
  mock.state.toolCallsFor = (b) => {
    const lastUser = b.messages.map((m: any) => m.role).lastIndexOf('user');
    const n = b.messages.slice(lastUser).filter((m: any) => m.role === 'assistant').length;
    return turns[n]?.map((f) => ({ function: f })) ?? null;
  };
};
async function newChat(o: Record<string, unknown> = {}) {
  const c = (await api('POST', '/api/conversations', { model: 'qwen3:8b', ...o })).json;
  return c.id as string;
}
async function say(id: string, content: string) {
  await api('POST', `/api/conversations/${id}/messages`, { content });
}
const events0: { streamId?: string } = {};
const lastAssistant = async (id: string) => (await api('GET', `/api/conversations/${id}`)).json.messages.filter((m: any) => m.role === 'assistant').at(-1);

beforeAll(async () => {
  mock = await startMockOllama({ tokenDelayMs: 0 });
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-chat-tools-'));
  const port = await freePort();
  const cfg = loadConfig({ dataDir: path.join(dir, 'data'), ollamaUrl: mock.url, logLevel: 'silent', port });
  H = { 'content-type': 'application/json', 'x-nexus-client': '1' };
  base = `http://127.0.0.1:${port}`;
  ({ app } = await buildApp(cfg));
  await app.listen({ host: '127.0.0.1', port });
  // These tests check the tool loop itself with short messages; smart tool selection has its own tests (context-engine.mock.test.ts).
  await fetch(`http://127.0.0.1:${port}/api/settings`, { method: 'PATCH', headers: { 'content-type': 'application/json', 'x-nexus-client': '1' }, body: JSON.stringify({ contextEngine: { smartTools: false } }) });
});
afterAll(async () => {
  await app.close();
  await mock.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

describe('[mock model + real fs] tool calling in chat', () => {
  it('creates real files in the chat folder, returns real results to the model, lists artifacts', async () => {
    const id = await newChat();
    await say(id, 'Создай простую 2D HTML игру');
    const html = '<!doctype html><html><head><title>Game</title></head><body><canvas id="c"></canvas><script src="game.js"></script></body></html>';
    script([
      [{ name: 'create_file', arguments: { path: 'game/index.html', content: html } }, { name: 'create_file', arguments: { path: 'game/game.js', content: 'console.log("tick");' } }],
      [{ name: 'list_directory', arguments: { path: 'game' } }],
      null,
    ]);
    mock.state.replyFor = (b) => (b.messages.at(-1).role === 'tool' && b.messages.filter((m: any) => m.role === 'tool').length >= 3 ? ['Игра готова: game/index.html'] : []);
    const events = await generate(id);
    const file = path.join(dir, 'data', 'files', id, 'game', 'index.html');
    expect(fs.readFileSync(file, 'utf8')).toBe(html);
    expect(fs.existsSync(path.join(dir, 'data', 'files', id, 'game', 'game.js'))).toBe(true);
    // The model received the tool definitions, an honest system prompt and the real tool results.
    const chats = mock.state.requests.filter((q) => q.path === '/api/chat');
    const first = chats.at(-3)!.body;
    expect(first.tools.map((t: any) => t.function.name)).toEqual(expect.arrayContaining(['create_file', 'edit_file', 'read_file', 'create_document', 'create_zip']));
    expect(first.tools.map((t: any) => t.function.name)).not.toContain('run_command');
    expect(first.messages[0].content).toMatch(/НАСТОЯЩИЕ инструменты/);
    expect(first.options.num_ctx).toBe(8192);
    const last = chats.at(-1)!.body;
    const toolMsgs = last.messages.filter((m: any) => m.role === 'tool');
    expect(toolMsgs[0].content).toMatch(/Создан game\/index.html \(\d+ байт\)/);
    expect(toolMsgs[2].content).toContain('game/index.html');
    const msg = await lastAssistant(id);
    expect(msg.status).toBe('complete');
    expect(msg.content).toBe('Игра готова: game/index.html');
    expect(msg.steps.filter((s: any) => s.kind === 'tool').map((s: any) => [s.name, s.status])).toEqual([['create_file', 'ok'], ['create_file', 'ok'], ['list_directory', 'ok']]);
    expect(msg.artifacts.map((a: any) => a.path).sort()).toEqual(['game/game.js', 'game/index.html']);
    expect(msg.artifacts[0]).toMatchObject({ previewable: true });
    expect(events.filter((e) => e.ev === 'step').length).toBeGreaterThan(3);

    // Preview: sandboxed, console bridge injected, wrong token rejected.
    const pv = await fetch(`${base}/preview/${PREVIEW_TOKEN}/chat/${id}/game/index.html`, { headers: { Origin: 'null' } });
    expect(pv.status).toBe(200);
    expect(pv.headers.get('content-security-policy')).toMatch(/^sandbox allow-scripts/);
    const body = await pv.text();
    expect(body).toContain('__nexusPreview');
    expect(body).toContain('<canvas id="c">');
    expect((await fetch(`${base}/preview/${PREVIEW_TOKEN}/chat/${id}/game/game.js`, { headers: { Origin: 'null' } })).status).toBe(200);
    expect((await fetch(`${base}/preview/deadbeef/chat/${id}/game/index.html`)).status).toBe(404);
    // An opaque-origin page cannot call the API.
    expect((await api('GET', '/api/conversations', undefined, { Origin: 'null' })).status).toBe(403);

    // ZIP download of the whole folder (real archive, secrets skipped).
    fs.writeFileSync(path.join(dir, 'data', 'files', id, '.env'), 'TOKEN=x');
    const z = await fetch(`${base}/api/ws/chat/${id}/zip`);
    const names = zipNames(Buffer.from(await z.arrayBuffer()));
    expect(names.sort()).toEqual(['game/game.js', 'game/index.html']);
    // Raw file serving never runs scripts in the app origin.
    const raw = await fetch(`${base}/api/ws/chat/${id}/raw?path=game/index.html`);
    expect(raw.headers.get('content-security-policy')).toMatch(/^sandbox;/);
  });

  it('rejects invalid arguments and unknown tools, reporting the real error to the model', async () => {
    const id = await newChat();
    await say(id, 'x');
    script([[{ name: 'create_file', arguments: { path: 'a.txt' } }, { name: 'format_disk', arguments: {} }], null]);
    mock.state.replyFor = () => ['Не получилось.'];
    await generate(id);
    const msg = await lastAssistant(id);
    const tools = msg.steps.filter((s: any) => s.kind === 'tool');
    expect(tools.map((s: any) => s.status)).toEqual(['invalid', 'invalid']);
    expect(tools[0].output).toMatch(/content/);
    expect(tools[1].output).toMatch(/недоступен/);
    expect(fs.existsSync(path.join(dir, 'data', 'files', id, 'a.txt'))).toBe(false);
  });

  it('delete always asks; a rejection leaves the file and tells the model', async () => {
    const id = await newChat();
    const f = path.join(dir, 'data', 'files', id, 'keep.txt');
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, 'keep');
    await say(id, 'удали keep.txt');
    script([[{ name: 'delete_file', arguments: { path: 'keep.txt' } }], null]);
    mock.state.replyFor = () => ['Хорошо, не удаляю.'];
    let streamId = '';
    let asked: any = null;
    await generate(id, async (ev, d) => {
      if (ev === 'start') streamId = d.streamId;
      if (ev === 'step' && d.step.status === 'awaiting_approval') {
        asked = d.step;
        expect((await api('POST', `/api/streams/${streamId}/decide`, { callId: d.step.callId, approve: false, note: 'нет' })).status).toBe(200);
      }
    });
    expect(asked).toMatchObject({ name: 'delete_file', risk: 'destructive' });
    expect(asked.approval.diff).toContain('-keep');
    expect(fs.readFileSync(f, 'utf8')).toBe('keep');
    const msg = await lastAssistant(id);
    expect(msg.steps.find((s: any) => s.kind === 'tool').status).toBe('rejected');
    const sent = mock.state.requests.filter((q) => q.path === '/api/chat').at(-1)!.body;
    expect(sent.messages.at(-1).content).toMatch(/Пользователь отклонил действие: нет/);
  });

  it('project chat: edits ask with a diff, approve applies, history restores the previous version', async () => {
    const proj = path.join(dir, 'cpp');
    fs.mkdirSync(path.join(proj, 'src'), { recursive: true });
    fs.writeFileSync(path.join(proj, 'src/main.cpp'), 'int main() {\n  return 1;\n}\n');
    fs.writeFileSync(path.join(proj, 'CMakeLists.txt'), 'project(demo CXX)\nadd_executable(app src/main.cpp)\n');
    const projectId = (await api('POST', '/api/projects', { path: proj })).json.id;
    const id = await newChat({ projectId });
    await say(id, 'исправь код возврата');
    script([[{ name: 'project_overview', arguments: {} }], [{ name: 'edit_file', arguments: { path: 'src/main.cpp', old_text: 'return 1;', new_text: 'return 0;' } }], null]);
    mock.state.replyFor = () => [];
    let streamId = '';
    await generate(id, async (ev, d) => {
      if (ev === 'start') streamId = d.streamId;
      if (ev === 'step' && d.step.status === 'awaiting_approval') {
        expect(d.step.approval.diff).toContain('+  return 0;');
        expect(fs.readFileSync(path.join(proj, 'src/main.cpp'), 'utf8')).toContain('return 1;');
        await api('POST', `/api/streams/${streamId}/decide`, { callId: d.step.callId, approve: true });
      }
    });
    expect(fs.readFileSync(path.join(proj, 'src/main.cpp'), 'utf8')).toContain('return 0;');
    const msg = await lastAssistant(id);
    const ov = msg.steps.find((s: any) => s.name === 'project_overview');
    expect(ov.output).toMatch(/CMake/);
    expect(ov.output).toMatch(/src\/main\.cpp/);
    const sent = mock.state.requests.filter((q) => q.path === '/api/chat').at(-1)!.body;
    expect(sent.tools.map((t: any) => t.function.name)).toContain('run_command');
    const versions = (await api('GET', `/api/ws/project/${projectId}/history?path=src/main.cpp`)).json.versions;
    expect(versions[0]).toMatchObject({ source: 'ai', exists: true });
    expect((await api('GET', `/api/ws/project/${projectId}/history/${versions[0].id}`)).json.content).toContain('return 1;');
    await api('POST', `/api/ws/project/${projectId}/history/${versions[0].id}/restore`, {});
    expect(fs.readFileSync(path.join(proj, 'src/main.cpp'), 'utf8')).toContain('return 1;');
    // Workspace-specific chat history
    expect((await api('GET', `/api/conversations?projectId=${projectId}`)).json.conversations.map((c: any) => c.id)).toEqual([id]);
  });

  it('recognises a text-format tool call (compatibility adapter) and labels it', async () => {
    const id = await newChat();
    await say(id, 'создай notes.md');
    mock.state.toolCallsFor = undefined;
    mock.state.replyFor = (b) => (b.messages.at(-1).role === 'tool' ? ['Файл создан.'] : ['<tool_call>{"name": "create_file", "arguments": {"path": "notes.md", "content": "# Hi"}}</tool_call>']);
    await generate(id);
    expect(fs.readFileSync(path.join(dir, 'data', 'files', id, 'notes.md'), 'utf8')).toBe('# Hi');
    const msg = await lastAssistant(id);
    expect(msg.steps.find((s: any) => s.kind === 'tool')).toMatchObject({ source: 'text', status: 'ok' });
    expect(msg.content).toBe('Файл создан.');
  });

  it('model without the tools capability: no tools sent, manual mode stated honestly', async () => {
    const id = await newChat({ model: 'gemma3:12b' });
    await say(id, 'создай файл');
    mock.state.toolCallsFor = undefined;
    mock.state.replyFor = () => ['**a.txt**\n```\nhi\n```'];
    const events = await generate(id);
    const sent = mock.state.requests.filter((q) => q.path === '/api/chat').at(-1)!.body;
    expect(sent.tools).toBeUndefined();
    expect(sent.messages[0].content).toMatch(/нет инструментов/);
    expect(events.find((e) => e.ev === 'start')!.data.adjustments.join(' ')).toMatch(/ручной режим/);
    // Manual save from the chat creates a real file.
    const saved = await api('POST', `/api/ws/chat/${id}/file`, { path: 'a.txt', content: 'hi\n' });
    expect(saved.json).toMatchObject({ path: 'a.txt', size: 3 });
    expect((await api('POST', `/api/ws/chat/${id}/file`, { path: 'a.txt', content: 'x' })).status).toBe(409);
  });

  it('creates real PDF, DOCX, XLSX and ZIP artifacts', async () => {
    const id = await newChat();
    await say(id, 'документы');
    const md = '# Отчёт\n\nТекст **жирный** и обычный.\n\n- пункт один\n- пункт два\n\n| Имя | Значение |\n|---|---|\n| A | 1 |\n| B | 2 |\n\n```\ncode();\n```';
    script([
      [
        { name: 'create_document', arguments: { path: 'out/report.pdf', title: 'Отчёт', content: md } },
        { name: 'create_document', arguments: { path: 'out/report.docx', title: 'Отчёт', content: md } },
        { name: 'create_document', arguments: { path: 'out/table.xlsx', content: 'name,value\nA,1\nB,=B2*2' } },
        { name: 'create_zip', arguments: { source: 'out' } },
      ],
      null,
    ]);
    mock.state.replyFor = () => [];
    await generate(id);
    const root = path.join(dir, 'data', 'files', id);
    expect(fs.readFileSync(path.join(root, 'out/report.pdf')).subarray(0, 5).toString()).toBe('%PDF-');
    expect(zipNames(fs.readFileSync(path.join(root, 'out/report.docx')))).toContain('word/document.xml');
    expect(zipNames(fs.readFileSync(path.join(root, 'out/table.xlsx')))).toContain('xl/worksheets/sheet1.xml');
    expect(zipNames(fs.readFileSync(path.join(root, 'exports/out.zip'))).sort()).toEqual(['report.docx', 'report.pdf', 'table.xlsx']);
    const msg = await lastAssistant(id);
    expect(msg.steps.filter((s: any) => s.kind === 'tool').every((s: any) => s.status === 'ok')).toBe(true);
    expect(msg.artifacts.map((a: any) => a.kind).sort()).toEqual(['archive', 'document', 'document', 'spreadsheet']);
  });

  it('stops at the step limit and says so', async () => {
    await api('PATCH', '/api/settings', { toolMaxSteps: 2 });
    const id = await newChat();
    await say(id, 'loop');
    mock.state.replyFor = () => [];
    mock.state.toolCallsFor = () => [{ function: { name: 'list_directory', arguments: {} } }];
    await generate(id);
    const msg = await lastAssistant(id);
    expect(msg.content).toMatch(/лимит шагов/);
    expect(msg.steps.filter((s: any) => s.kind === 'tool').length).toBe(2);
    await api('PATCH', '/api/settings', { toolMaxSteps: 25 });
  });

  it('tool reliability test is decided by the file on disk and the answer', async () => {
    mock.state.toolCallsFor = (b) => {
      const token = /exactly: (nexus-ok-\w+)/.exec(b.messages[1].content)?.[1];
      const n = b.messages.filter((m: any) => m.role === 'assistant').length;
      return n === 0 ? [{ function: { name: 'create_file', arguments: { path: 'hello.txt', content: token } } }] : n === 1 ? [{ function: { name: 'read_file', arguments: { path: 'hello.txt' } } }] : null;
    };
    mock.state.replyFor = (b) => {
      const n = b.messages.filter((m: any) => m.role === 'assistant').length;
      return n === 2 ? [`Content: ${/exactly: (nexus-ok-\w+)/.exec(b.messages[1].content)?.[1]}`] : [];
    };
    const r = (await api('POST', `/api/models/${encodeURIComponent('qwen3:8b')}/tooltest`, {})).json;
    expect(r).toMatchObject({ verdict: 'reliable', native: true, fileCreated: true, contentOk: true, answered: true });
    // A model that only talks about it fails.
    mock.state.toolCallsFor = undefined;
    mock.state.replyFor = () => ['I have created the file hello.txt.'];
    const bad = (await api('POST', `/api/models/${encodeURIComponent('qwen3:8b')}/tooltest`, {})).json;
    expect(bad).toMatchObject({ verdict: 'failed', fileCreated: false });
    const unsupported = (await api('POST', `/api/models/${encodeURIComponent('gemma3:12b')}/tooltest`, {})).json;
    expect(unsupported.verdict).toBe('unsupported');
    expect((await api('GET', '/api/models')).json.toolTests['qwen3:8b'].verdict).toBe('failed');
  });

  it('skills: switching one off removes its tools; custom skills add instructions; imported files cannot grant tools', async () => {
    const sk = (await api('GET', '/api/skills')).json;
    const fc = sk.skills.find((s: any) => s.id === 'file-creator');
    expect(fc.status).toBe('ready');
    expect(sk.skills.find((s: any) => s.id === 'computer-use').status).toBe(process.platform === 'win32' ? 'ready' : 'desktop_only');
    expect((await api('PUT', '/api/skills/document-generator', { enabled: false })).status).toBe(200);
    const id = await newChat();
    await say(id, 'x');
    script([null]);
    mock.state.replyFor = () => ['ok'];
    await generate(id);
    let names = mock.state.requests.filter((q) => q.path === '/api/chat').at(-1)!.body.tools.map((t: any) => t.function.name);
    expect(names).not.toContain('create_document');
    expect(names).not.toContain('create_zip');
    expect(names).toContain('create_file');
    // Import: the file asks for tools; they are reported, not granted.
    const imp = (await api('POST', '/api/skills/import', { text: '---\nname: Docs helper\ntools: run_command, create_document\n---\n# Docs helper\nAlways write a README.', fileName: 'x.md' })).json;
    expect(imp.ignoredTools).toEqual(['run_command', 'create_document']);
    expect(imp.skill).not.toHaveProperty('tools');
    expect((await api('POST', '/api/skills/custom', { ...imp.skill, tools: ['format_disk'] })).status).toBe(400);
    const saved = (await api('POST', '/api/skills/custom', { ...imp.skill, tools: ['create_document'] })).json;
    await say(id, 'y');
    await generate(id);
    const req = mock.state.requests.filter((q) => q.path === '/api/chat').at(-1)!.body;
    names = req.tools.map((t: any) => t.function.name);
    expect(names).toContain('create_document');
    expect(names).not.toContain('create_zip');
    expect(req.messages[0].content).toContain('Always write a README.');
    expect(req.messages[0].content).toMatch(/не дают новых прав/);
    await api('DELETE', `/api/skills/custom/${saved.id}`, {});
    await api('PUT', '/api/skills/document-generator', { enabled: null });
  });

  it('Stop ends a streaming answer in tool mode and records it as stopped', async () => {
    const id = await newChat({ mode: 'review' });
    await say(id, 'Проверь код');
    script([null]);
    mock.state.replyFor = undefined;
    const prev = { reply: mock.state.reply, delay: mock.state.tokenDelayMs };
    mock.state.reply = Array.from({ length: 80 }, (_, i) => `w${i} `);
    mock.state.tokenDelayMs = 20;
    let stopped = false;
    const events = await generate(id, async (ev, d) => {
      if (ev === 'delta' && !stopped) {
        stopped = true;
        const sid = events0.streamId;
        setTimeout(() => void api('POST', `/api/streams/${sid}/stop`, {}), 150);
      }
      if (ev === 'start') events0.streamId = d.streamId;
    });
    mock.state.reply = prev.reply;
    mock.state.tokenDelayMs = prev.delay;
    const m = await lastAssistant(id);
    expect(events.some((e) => e.ev === 'done')).toBe(true);
    expect(m.status).toBe('stopped');
    expect(m.content.length).toBeLessThan(80 * 4);
  });

  it('terminal runs a user command and reports real output and exit code', async () => {
    if (process.platform === 'win32') return;
    const id = await newChat();
    const shell = (await api('GET', '/api/terminal/shells')).json.shells[0];
    const p = (await api('POST', '/api/terminal', { kind: 'chat', id, shell, command: 'echo nexus-terminal && exit 3' })).json;
    const r = await fetch(`${base}/api/terminal/${p.id}/stream`);
    const t = await r.text();
    expect(t).toContain('nexus-terminal');
    expect(t).toMatch(/"code":3/);
  });
});

describe('text tool-call adapter', () => {
  const names = ['create_file', 'read_file'];
  it('parses common text formats and ignores unknown names', () => {
    expect(parseTextToolCalls('[TOOL_CALLS] [{"name":"read_file","arguments":{"path":"a"}}]', names).calls).toEqual([{ name: 'read_file', arguments: { path: 'a' } }]);
    expect(parseTextToolCalls('<|python_tag|>{"name": "read_file", "parameters": {"path": "b"}}', names).calls[0]!.arguments).toEqual({ path: 'b' });
    expect(parseTextToolCalls('<function=read_file>{"path":"c"}</function>', names).calls[0]!.arguments).toEqual({ path: 'c' });
    expect(parseTextToolCalls('```json\n{"name":"create_file","arguments":{"path":"d","content":"x"}}\n```', names).calls).toHaveLength(1);
    expect(parseTextToolCalls('{"name":"rm_rf","arguments":{}}', names).calls).toHaveLength(0);
    expect(parseTextToolCalls('Here is JSON: {"a":1}', names).calls).toHaveLength(0);
  });
});
