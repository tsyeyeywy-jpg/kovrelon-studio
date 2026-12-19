// Computer Use: FAKE native helper (no real Windows here) + MOCK model. What is real:
// the server policy, session state, approvals, emergency stop and the HTTP API.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { buildMockApp as buildApp } from '../helpers/buildMockApp.js';
import { loadConfig } from '../../src/config.js';
import { startMockOllama } from '../helpers/mockOllama.js';
import { classifyAction, needsConfirmation } from '../../src/cu/policy.js';
import { WindowsHelper } from '../../src/cu/helper.js';
import type { CuAction, CuHelper, CuSnapshot, CuWindow } from '../../src/cu/types.js';

class FakeHelper implements CuHelper {
  available = true;
  acts: { hwnd: string; action: CuAction }[] = [];
  snapshots = 0;
  closed = 0;
  wins: CuWindow[] = [
    { hwnd: '100', title: 'Блокнот', pid: 1, process: 'notepad.exe', protected: false, minimized: false },
    { hwnd: '200', title: 'Банк', pid: 2, process: 'bank.exe', protected: true, minimized: false },
    { hwnd: '300', title: 'Windows PowerShell', pid: 3, process: 'powershell.exe', protected: false, minimized: false },
  ];
  async windows() {
    return this.wins;
  }
  async snapshot(hwnd: string): Promise<CuSnapshot> {
    this.snapshots++;
    const w = this.wins.find((x) => x.hwnd === hwnd)!;
    return {
      hwnd, title: w.title, process: w.process, width: 800, height: 600, imageWidth: 800, imageHeight: 600, png: Buffer.from('fake-png').toString('base64'), protected: false, maskedRects: 1, at: Date.now(),
      elements: [
        { id: 0, role: 'Edit', name: 'Text editor', value: '', password: false, enabled: true, rect: [0, 30, 800, 560], patterns: ['value'], depth: 1 },
        { id: 1, role: 'Button', name: 'Сохранить', password: false, enabled: true, rect: [10, 0, 60, 24], patterns: ['invoke'], depth: 1 },
        { id: 2, role: 'Edit', name: 'Пароль', value: '••••', password: true, enabled: true, rect: [100, 0, 100, 24], patterns: ['value'], depth: 1 },
        { id: 3, role: 'Button', name: 'Удалить', password: false, enabled: true, rect: [210, 0, 60, 24], patterns: ['invoke'], depth: 1 },
      ],
    };
  }
  async act(hwnd: string, action: CuAction) {
    this.acts.push({ hwnd, action });
    return { ok: true, detail: `fake ${action.type}` };
  }
  close() {
    this.closed++;
  }
}

let mock: Awaited<ReturnType<typeof startMockOllama>>;
let app: FastifyInstance;
let dir: string;
let base: string;
const helper = new FakeHelper();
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
const waitFor = async (f: () => Promise<boolean>, ms = 5000) => {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    if (await f()) return true;
    await new Promise((r) => setTimeout(r, 30));
  }
  return false;
};
const status = async () => (await api('GET', '/api/cu/status')).json;

beforeAll(async () => {
  mock = await startMockOllama({ tokenDelayMs: 0 });
  mock.state.models.push({ name: 'qwen2.5vl:7b', capabilities: ['completion', 'vision', 'tools'], family: 'qwen25vl', contextLength: 32768 });
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-cu-'));
  const port = await new Promise<number>((r) => {
    const s = net.createServer();
    s.listen(0, '127.0.0.1', () => {
      const p = (s.address() as net.AddressInfo).port;
      s.close(() => r(p));
    });
  });
  base = `http://127.0.0.1:${port}`;
  ({ app } = await buildApp(loadConfig({ dataDir: path.join(dir, 'data'), ollamaUrl: mock.url, logLevel: 'silent', port }), { cuHelper: helper }));
  await app.listen({ host: '127.0.0.1', port });
});
afterAll(async () => {
  await app.close();
  await mock.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

describe('Computer Use policy (pure)', () => {
  const np = { hwnd: '1', title: 'n', pid: 1, process: 'notepad.exe', protected: false, minimized: false };
  const sh = { ...np, process: 'WindowsTerminal.exe' };
  it('classifies by what the action touches, not by the model', () => {
    expect(classifyAction('observe', np, { type: 'key', keys: 'a' }).risk).toBe('blocked');
    expect(classifyAction('task', np, { type: 'key', keys: 'Win+R' }).risk).toBe('blocked');
    expect(classifyAction('task', np, { type: 'key', keys: 'ctrl+alt+del' }).risk).toBe('blocked');
    expect(classifyAction('task', np, { type: 'key', keys: 'ctrl+s' }).risk).toBe('sensitive');
    expect(classifyAction('task', np, { type: 'key', keys: 'ctrl+a' }).risk).toBe('routine');
    expect(classifyAction('task', sh, { type: 'type', text: 'dir' }).risk).toBe('sensitive');
    expect(classifyAction('task', np, { type: 'type', text: 'a\nb' }).risk).toBe('sensitive');
    expect(classifyAction('task', np, { type: 'click', x: 5, y: 5 }).risk).toBe('sensitive');
    expect(classifyAction('task', np, { type: 'drag', x: 1, y: 1, x2: 2, y2: 2 }).risk).toBe('sensitive');
    expect(classifyAction('observe', np, { type: 'drag', x: 1, y: 1, x2: 2, y2: 2 }).risk).toBe('blocked');
    expect(classifyAction('task', { ...np, protected: true }, { type: 'focus' }).risk).toBe('blocked');
    expect(needsConfirmation('assist', 'routine')).toBe(true);
    expect(needsConfirmation('task', 'routine')).toBe(false);
    expect(needsConfirmation('task', 'blocked')).toBe(false);
  });
  it('the real Windows helper reports itself unavailable off Windows', () => {
    if (process.platform === 'win32') return;
    const h = new WindowsHelper();
    expect(h.available).toBe(false);
    expect(h.reason).toMatch(/Windows/);
  });
});

describe('[fake helper + mock model] Computer Use session', () => {
  it('refuses a model without vision and a protected window', async () => {
    expect((await api('POST', '/api/cu/session', { mode: 'task', model: 'qwen3:8b', task: 'x', windows: ['100'] })).json.error).toMatch(/vision/);
    expect((await api('POST', '/api/cu/session', { mode: 'task', model: 'qwen2.5vl:7b', task: 'x', windows: ['200'] })).json.error).toMatch(/защищено/);
    expect((await api('POST', '/api/cu/session', { mode: 'task', model: 'qwen2.5vl:7b', task: '', windows: ['100'] })).status).toBe(400);
  });

  it('task mode: routine runs, password and system keys are blocked, a sensitive click waits and a rejection is honoured', async () => {
    let n = 0;
    const plan = [
      { name: 'cu_type', arguments: { element: 0, text: 'hello' } },
      { name: 'cu_type', arguments: { element: 2, text: 'secret' } },
      { name: 'cu_key', arguments: { keys: 'win+r' } },
      { name: 'cu_click', arguments: { element: 3 } },
      { name: 'cu_done', arguments: { summary: 'Готово: напечатал hello' } },
    ];
    mock.state.toolCallsFor = (b) => (b.tools?.some((t: any) => t.function.name === 'cu_click') ? [{ function: plan[n++]! }] : null);
    mock.state.replyFor = () => [''];
    const before = helper.acts.length;
    const s = (await api('POST', '/api/cu/session', { mode: 'task', model: 'qwen2.5vl:7b', task: 'Напиши hello', windows: ['100'] })).json;
    expect(s.status).toBe('running');
    expect(await waitFor(async () => (await status()).session?.status === 'awaiting_approval')).toBe(true);
    const st = await status();
    expect(st.session.pending.reason).toMatch(/Удалить/);
    // Image of the approved window is visible to the user while the session runs.
    expect((await fetch(`${base}/api/cu/image`)).status).toBe(200);
    expect((await api('POST', '/api/cu/decide', { id: st.session.pending.id, approve: false, note: 'не надо' })).status).toBe(200);
    expect(await waitFor(async () => (await status()).session?.status === 'done')).toBe(true);
    const fin = await status();
    expect(fin.session.summary).toBe('Готово: напечатал hello');
    // Only the routine action reached the native helper.
    expect(helper.acts.slice(before).map((a) => a.action)).toEqual([{ type: 'type', element: 0, text: 'hello' }]);
    const kinds = fin.log.map((l: any) => `${l.kind}:${l.text}`);
    expect(kinds.some((k: string) => k.startsWith('blocked:') && /пароля/.test(k))).toBe(true);
    expect(kinds.some((k: string) => k.startsWith('blocked:') && /Системное/.test(k))).toBe(true);
    expect(kinds.some((k: string) => k.startsWith('decision:Отклонено'))).toBe(true);
    // The model got the screenshot and the real results, including the refusals.
    const chats = mock.state.requests.filter((q) => q.path === '/api/chat' && q.body.tools?.some((t: any) => t.function.name === 'cu_click'));
    const last = chats.at(-1)!.body.messages;
    expect(last.filter((m: any) => m.images?.length).length).toBe(1);
    const tools = last.filter((m: any) => m.role === 'tool').map((m: any) => m.content);
    expect(tools[1]).toMatch(/ЗАПРЕЩЕНО.*пароля/);
    expect(tools[3]).toMatch(/ОТКЛОНИЛ/);
    expect(helper.closed).toBeGreaterThan(0);
    // After the session no image is served.
    expect((await fetch(`${base}/api/cu/image`)).status).toBe(404);
  });

  it('assist mode asks for every action; emergency stop ends it and nothing is captured afterwards', async () => {
    mock.state.toolCallsFor = (b) => (b.tools?.some((t: any) => t.function.name === 'cu_click') ? [{ function: { name: 'cu_click', arguments: { element: 1 } } }] : null);
    const closed = helper.closed;
    await api('POST', '/api/cu/session', { mode: 'assist', model: 'qwen2.5vl:7b', task: 'Нажми кнопку', windows: ['100'] });
    expect(await waitFor(async () => (await status()).session?.status === 'awaiting_approval')).toBe(true);
    const acts = helper.acts.length;
    expect((await api('POST', '/api/cu/stop', {})).json.stopped).toBe(true);
    expect((await status()).session.status).toBe('stopped');
    expect(helper.closed).toBeGreaterThan(closed);
    const snaps = helper.snapshots;
    await new Promise((r) => setTimeout(r, 300));
    expect(helper.snapshots).toBe(snaps);
    expect(helper.acts.length).toBe(acts);
    expect((await fetch(`${base}/api/cu/image`)).status).toBe(404);
  });

  it('pause holds snapshots and actions until resume; the action limit ends the session', async () => {
    mock.state.replyFor = undefined;
    // A routine click every turn (typing into the editor is routine in task mode).
    mock.state.toolCallsFor = (b) => (b.tools?.some((t: any) => t.function.name === 'cu_type') ? [{ function: { name: 'cu_type', arguments: { element: 0, text: 'x' } } }] : null);
    mock.state.tokenDelayMs = 40;
    await api('POST', '/api/cu/session', { mode: 'task', model: 'qwen2.5vl:7b', task: 'Печатай', windows: ['100'], maxSteps: 3, maxMinutes: 5 });
    expect((await status()).session.maxMinutes).toBe(5);
    expect((await api('POST', '/api/cu/pause', {})).status).toBe(200);
    expect((await status()).session.status).toBe('paused');
    await new Promise((r) => setTimeout(r, 400)); // let any in-flight model request finish
    const snaps = helper.snapshots;
    const acts = helper.acts.length;
    await new Promise((r) => setTimeout(r, 400));
    expect(helper.snapshots).toBe(snaps);
    expect(helper.acts.length).toBe(acts);
    expect((await api('POST', '/api/cu/resume', {})).status).toBe(200);
    expect(await waitFor(async () => (await status()).session.status === 'done')).toBe(true);
    const st = await status();
    expect(st.session.steps).toBe(3);
    expect(st.session.summary).toMatch(/предел действий \(3\)/);
    expect((await api('POST', '/api/cu/resume', {})).status).toBe(409);
    mock.state.tokenDelayMs = 0;
  });

  it('observe mode answers about the window without actions', async () => {
    mock.state.toolCallsFor = () => null;
    mock.state.replyFor = () => ['Открыт Блокнот, текст пустой.'];
    const acts = helper.acts.length;
    await api('POST', '/api/cu/session', { mode: 'observe', model: 'gemma3:12b', task: 'Что открыто?', windows: ['100'] });
    expect(await waitFor(async () => (await status()).log.some((l: any) => l.kind === 'model'))).toBe(true);
    expect((await status()).log.find((l: any) => l.kind === 'model').text).toBe('Открыт Блокнот, текст пустой.');
    const req = mock.state.requests.filter((q) => q.path === '/api/chat').at(-1)!.body;
    expect(req.tools).toBeUndefined();
    expect(helper.acts.length).toBe(acts);
    await api('POST', '/api/cu/stop', {});
  });
});
