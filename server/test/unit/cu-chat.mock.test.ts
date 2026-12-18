// Computer Use inside the chat: FAKE Windows helper + MOCK model (scripted tool calls).
// Real: settings gate, tool loop, approvals over SSE, policy, helper lifecycle, emergency stop.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { buildMockApp as buildApp } from '../helpers/buildMockApp.js';
import { loadConfig } from '../../src/config.js';
import { startMockOllama } from '../helpers/mockOllama.js';
import type { CuAction, CuHelper, CuSnapshot, CuWindow } from '../../src/cu/types.js';

class FakeHelper implements CuHelper {
  available = true;
  acts: CuAction[] = [];
  snapshots = 0;
  closed = 0;
  wins: CuWindow[] = [
    { hwnd: '100', title: 'Блокнот', pid: 1, process: 'notepad.exe', protected: false, minimized: false },
    { hwnd: '200', title: 'Банк', pid: 2, process: 'bank.exe', protected: true, minimized: false },
  ];
  async windows() {
    return this.wins;
  }
  async snapshot(hwnd: string): Promise<CuSnapshot> {
    this.snapshots++;
    const w = this.wins.find((x) => x.hwnd === hwnd)!;
    return {
      hwnd, title: w.title, process: w.process, width: 800, height: 600, imageWidth: 800, imageHeight: 600, png: Buffer.from('fake-png').toString('base64'), protected: false, maskedRects: 0, at: Date.now(),
      elements: [
        { id: 0, role: 'Edit', name: 'Text editor', value: '', password: false, enabled: true, rect: [0, 30, 800, 560], patterns: ['value'], depth: 1 },
        { id: 1, role: 'Button', name: 'Удалить', password: false, enabled: true, rect: [10, 0, 60, 24], patterns: ['invoke'], depth: 1 },
        { id: 2, role: 'Edit', name: 'Пароль', value: '••••', password: true, enabled: true, rect: [100, 0, 100, 24], patterns: ['value'], depth: 1 },
      ],
    };
  }
  async act(_hwnd: string, action: CuAction) {
    this.acts.push(action);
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
  return { status: r.status, json: await r.json().catch(() => null) };
};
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
/** n-th tool round (counted by tool results so far) returns these calls. */
const script = (turns: ({ name: string; arguments: Record<string, unknown> }[] | null)[]) => {
  mock.state.toolCallsFor = (b) => {
    const lastHuman = b.messages.map((m: any) => (m.role === 'user' && !String(m.content).startsWith('[снимок') ? 1 : 0)).lastIndexOf(1);
    const n = b.messages.slice(lastHuman).filter((m: any) => m.role === 'assistant').length;
    return turns[n]?.map((f) => ({ function: f })) ?? null;
  };
};

beforeAll(async () => {
  mock = await startMockOllama({ tokenDelayMs: 0 });
  mock.state.models.push({ name: 'qwen2.5vl:7b', capabilities: ['completion', 'vision', 'tools'], family: 'qwen25vl', contextLength: 32768 });
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-cuchat-'));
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
  // These tests check the tool loop itself with short messages; smart tool selection has its own tests (context-engine.mock.test.ts).
  await fetch(`http://127.0.0.1:${port}/api/settings`, { method: 'PATCH', headers: { 'content-type': 'application/json', 'x-nexus-client': '1' }, body: JSON.stringify({ contextEngine: { smartTools: false } }) });
});
afterAll(async () => {
  await app.close();
  await mock.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

async function chat(text: string) {
  const c = (await api('POST', '/api/conversations', { model: 'qwen2.5vl:7b' })).json;
  await api('POST', `/api/conversations/${c.id}/messages`, { content: text });
  return c.id as string;
}

describe('[mock] Computer Use in the chat', () => {
  it('"check connection" lists windows without capture and stops the helper again', async () => {
    const snaps = helper.snapshots;
    const closed = helper.closed;
    const r = await api('POST', '/api/cu/check', {});
    expect(r.status).toBe(200);
    expect(r.json).toMatchObject({ ok: true, windows: 2 });
    expect(helper.snapshots).toBe(snaps);
    expect(helper.closed).toBe(closed + 1);
  });

  it('is not offered until the user turns it on in Settings', async () => {
    script([null]);
    const id = await chat('Открой блокнот');
    await generate(id);
    const req = mock.state.requests.filter((q) => q.path === '/api/chat').at(-1)!.body;
    expect(req.tools.map((t: any) => t.function.name)).not.toContain('computer_status');
    expect(helper.snapshots).toBe(0);
  });

  it('checks the connection, asks for the window, then acts; password and protected windows are refused', async () => {
    expect((await api('PATCH', '/api/settings', { computerUse: { enabled: true, confirm: 'task' } })).status).toBe(200);
    script([
      [{ name: 'computer_status', arguments: {} }],
      [{ name: 'computer_open_window', arguments: { window: 1 } }],
      [{ name: 'computer_open_window', arguments: { title: 'Блокнот' } }],
      [{ name: 'computer_type', arguments: { element: 2, text: 'secret' } }],
      [{ name: 'computer_type', arguments: { element: 0, text: 'Привет' } }],
      [{ name: 'computer_click', arguments: { element: 1 } }],
      null,
    ]);
    const id = await chat('Напиши в блокноте Привет');
    const closedBefore = helper.closed;
    const approvals: string[] = [];
    const sid = { v: "" };
    const events = await generate(id, async (ev, d) => {
      if (ev === "start") sid.v = d.streamId;
      if (ev === 'step' && d.step.status === 'awaiting_approval') {
        const live = await api('GET', '/api/cu/status');
        expect(live.json.chat.active).toBe(true);
        expect(live.json.chat.chats.some((c: { conversationId: string; running: boolean }) => c.conversationId === id && c.running)).toBe(true);
        approvals.push(d.step.approval.command);
        // allow the window, reject the "Удалить" click
        await api('POST', `/api/streams/${sid.v}/decide`, { callId: d.step.callId, approve: !/Удалить/.test(d.step.approval.command) });
      }
    });
    const msg = events.find((e) => e.ev === 'done')!.data.message;
    const tools = msg.steps.filter((s: any) => s.kind === 'tool');
    expect(tools.map((s: any) => [s.name, s.status])).toEqual([
      ['computer_status', 'ok'],
      ['computer_open_window', 'error'], // protected window
      ['computer_open_window', 'ok'],
      ['computer_type', 'error'], // password field: blocked by policy
      ['computer_type', 'ok'],
      ['computer_click', 'rejected'],
    ]);
    expect(tools[0].output).toMatch(/Подключение к компьютеру работает/);
    expect(tools[3].output).toMatch(/парол/i);
    expect(approvals[0]).toMatch(/Разрешить ИИ видеть и управлять приложением notepad\.exe \(окно «Блокнот»\)/);
    expect(approvals.some((a) => /Удалить/.test(a))).toBe(true);
    expect(helper.acts).toEqual([{ type: 'type', element: 0, text: 'Привет', replace: false }]);
    // The vision model got the screenshot as an image after the tool result.
    const last = mock.state.requests.filter((q) => q.path === '/api/chat').at(-1)!.body;
    expect(last.messages.filter((m: any) => m.images?.length)).toHaveLength(1);
    // The helper is stopped when the answer ends.
    expect(helper.closed).toBeGreaterThan(closedBefore);
    expect((await api('GET', '/api/cu/status')).json.chat.chats[0].windows).toEqual(['Блокнот']);
  });

  it('works with a vision model without native tools (gemma3): calls written as text', async () => {
    mock.state.toolCallsFor = () => null;
    const turns = ['<tool_call>{"name": "computer_status", "arguments": {}}</tool_call>', '<tool_call>{"name": "computer_open_window", "arguments": {"title": "Блокнот"}}</tool_call>', 'Вижу пустой Блокнот.'];
    mock.state.replyFor = (b) => {
      const n = b.messages.filter((m: any) => m.role === 'tool').length;
      return [turns[Math.min(n, turns.length - 1)]!];
    };
    const c = (await api('POST', '/api/conversations', { model: 'gemma3:12b' })).json;
    await api('POST', `/api/conversations/${c.id}/messages`, { content: 'Что в блокноте?' });
    let sid = '';
    const events = await generate(c.id, async (ev, d) => {
      if (ev === 'start') sid = d.streamId;
      if (ev === 'step' && d.step.status === 'awaiting_approval') await api('POST', `/api/streams/${sid}/decide`, { callId: d.step.callId, approve: true });
    });
    const msg = events.find((e) => e.ev === 'done')!.data.message;
    const tools = msg.steps.filter((s: any) => s.kind === 'tool');
    expect(tools.map((s: any) => [s.name, s.status, s.source])).toEqual([['computer_status', 'ok', 'text'], ['computer_open_window', 'ok', 'text']]);
    const sent = mock.state.requests.filter((q) => q.path === '/api/chat').at(-1)!.body;
    expect(sent.tools).toBeUndefined();
    expect(sent.messages[0].content).toMatch(/<tool_call>/);
    expect(msg.content).toMatch(/Вижу пустой Блокнот/);
    mock.state.replyFor = undefined;
  });

  it('emergency stop aborts the answer that is waiting on the computer', async () => {
    script([[{ name: 'computer_status', arguments: {} }], [{ name: 'computer_open_window', arguments: { title: 'Блокнот' } }], [{ name: 'computer_click', arguments: { element: 1 } }], null]);
    const id = await chat('Нажми удалить');
    const acts = helper.acts.length;
    const events = await generate(id, async (ev, d) => {
      if (ev === 'step' && d.step.status === 'awaiting_approval') expect((await api('POST', '/api/cu/stop', {})).json.stopped).toBe(true);
    });
    const done = events.find((e) => e.ev === 'done')!.data.message;
    expect(done.status).toBe('stopped');
    expect(helper.acts.length).toBe(acts);
    await api('POST', '/api/cu/revoke', {});
    expect((await api('GET', '/api/cu/status')).json.chat.chats.every((c: any) => c.windows.length === 0 && !c.running)).toBe(true);
  });

  it('ordinary chat keeps Computer Use enabled without a running session or a capture', async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    mock.state.hold = gate;
    mock.state.toolCallsFor = () => null;
    mock.state.replyFor = undefined;
    mock.state.reply = ['Функция ', 'сортировки.'];
    const snaps = helper.snapshots;
    const before = mock.state.requests.filter((q) => q.path === '/api/chat').length;
    const id = await chat('Напиши функцию сортировки массива чисел на TypeScript');
    const pending = generate(id);
    try {
      const started = await waitFor(() => mock.state.requests.filter((q) => q.path === '/api/chat').length > before);
      expect(started).toBe(true);
      const live = await api('GET', '/api/cu/status');
      expect(live.json.enabled).toBe(true);
      expect(live.json.chat.active).toBe(false);
      expect(live.json.chat.chats.some((c: { running: boolean }) => c.running)).toBe(false);
      const req = mock.state.requests.filter((q) => q.path === '/api/chat').at(-1)!.body;
      const names = (req.tools ?? []).map((t: { function: { name: string } }) => t.function.name);
      expect(names).not.toContain('computer_status');
      expect(names).not.toContain('computer_launch');
    } finally {
      release();
      mock.state.hold = undefined;
    }
    const events = await pending;
    expect(events.some((e) => e.ev === 'done')).toBe(true);
    const after = await api('GET', '/api/cu/status');
    expect(after.json.chat.chats.some((c: { conversationId: string; running: boolean }) => c.conversationId === id && c.running)).toBe(false);
    expect(helper.snapshots).toBe(snaps);
  });
});

function waitFor(pred: () => boolean, ms = 8000) {
  const t0 = Date.now();
  return new Promise<boolean>((resolve) => {
    const tick = () => {
      if (pred()) return resolve(true);
      if (Date.now() - t0 > ms) return resolve(false);
      setTimeout(tick, 20);
    };
    tick();
  });
}
