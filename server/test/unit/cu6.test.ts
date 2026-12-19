import { afterEach, it, expect } from 'vitest';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Execution, actionKey } from '../../src/cu/engine.js';
import { ChatComputer, type ComputerCallCtx } from '../../src/cu/chatComputer.js';
import { McpHub } from '../../src/services/mcp.js';
import { Plugins, checksum } from '../../src/services/plugins.js';
import { runToolLoop, desktopJSON } from '../../src/services/chatTools.js';
import { Workspace } from '../../src/projects/workspace.js';
import { previewCall, executeCall } from '../../src/toolkit/registry.js';
import { FakeDesktop } from '../helpers/fakeDesktop.js';

const dirs: string[] = [];
async function dir() {
  const d = await mkdtemp(path.join(tmpdir(), 'cu6-'));
  dirs.push(d);
  return d;
}
afterEach(async () => {
  for (const d of dirs.splice(0)) await rm(d, { recursive: true, force: true });
});
function setup() {
  const d = new FakeDesktop();
  d.installed.forEach((b) => (b.isDefault = b.id === 'chrome'));
  const ac = new AbortController(),
    cc = new ChatComputer(d);
  const e = cc.arm('test', ac, { goal: 'Use a test app' });
  const ctx: ComputerCallCtx = {
    conversationId: 'test',
    vision: false,
    confirm: 'task',
    signal: ac.signal,
    approve: async () => true,
    opts: {
      confirm: 'task',
      apps: ['chrome.exe', 'notepad.exe'],
      maxActions: 25,
      maxMinutes: 10,
      retries: 2,
      maxSide: 1280,
      format: 'png',
      quality: 70,
    },
  };
  const call = (name: string, args: Record<string, unknown> = {}) => cc.perform(name, args, ctx);
  async function must(name: string, args: Record<string, unknown> = {}) {
    const r = await call(name, args);
    expect(r.ok, r.output.slice(0, 350)).toBe(true);
    return r;
  }
  async function note() {
    await must('computer_status');
    await must('computer_focus_window', { window: 'w1' });
  }
  const google = () => must('computer_launch', { url: 'https://www.google.com/' });
  return { ac, cc, ctx, d, e, call, must, note, google };
}
it('01 default browser verifies Google', async () => {
  const t = setup();
  await t.google();
  expect(t.d.tabs.at(-1)?.url).toBe('www.google.com/');
  expect(t.e.lastObservation).toBe('SUCCESS');
});
it('02 Google to YouTube in the work tab', async () => {
  const t = setup();
  await t.google();
  const n = t.d.tabs.length;
  await t.must('browser_navigate', { url: 'https://www.youtube.com/' });
  expect(t.d.tabs).toHaveLength(n);
  expect(t.d.tabs.at(-1)?.url).toBe('www.youtube.com/');
});
it('03 opens existing Notepad and types Unicode', async () => {
  const t = setup(),
    snap = t.d.snapshot.bind(t.d),
    text = 'Привет, 東京 🎨';
  t.d.snapshot = async (hwnd) => {
    const s = await snap(hwnd);
    if (t.d.acts.some((a) => a.action.type === 'type')) s.elements[0]!.value = text;
    return s;
  };
  await t.note();
  await t.must('computer_type', { text, element: 0 });
  expect(t.d.acts.at(-1)).toMatchObject({ hwnd: '100', action: { type: 'type', text } });
  expect(t.e.lastObservation).toBe('SUCCESS');
});
it('04 switches two windows with stable ids', async () => {
  const t = setup();
  await t.note();
  await t.must('computer_focus_window', { window: 'w2' });
  expect((await t.d.active())?.hwnd).toBe('700');
  await t.must('computer_focus_window', { window: 'w1' });
  expect((await t.d.active())?.hwnd).toBe('100');
});
it('05 scrolls a web page and detects unchanged screen', async () => {
  const t = setup();
  await t.google();
  await t.must('computer_scroll', { direction: 'down', amount: 4, smooth: true });
  expect(t.d.acts.at(-1)?.action).toMatchObject({ type: 'scroll', direction: 'down', amount: 4, smooth: true });
  expect(t.e.lastObservation).toBe('NO_CHANGE');
});
it('06 drag is bounded by the approved window', async () => {
  const t = setup();
  await t.note();
  const p = { x: 40, y: 66, x2: 290, y2: 72 };
  await t.must('computer_drag', p);
  expect(t.d.acts.at(-1)?.action).toMatchObject({ type: 'drag', ...p });
  expect((await t.call('computer_drag', { ...p, x2: 9000 })).ok).toBe(false);
  expect(t.d.acts).toHaveLength(1);
});
it('07 stale element is blocked, then reacquired from a new UIA frame', async () => {
  const t = setup(),
    snap = t.d.snapshot.bind(t.d);
  let id = 0;
  t.d.snapshot = async (hwnd) => {
    const s = await snap(hwnd);
    s.elements[0]!.id = ++id;
    return s;
  };
  await t.note();
  const old = id;
  await t.must('computer_find_element', { text: 'Text editor' });
  const stale = await t.call('computer_click', { element: old });
  expect(stale.ok).toBe(false);
  expect(t.e.lastObservation, stale.output).toBe('STALE_ELEMENT');
  expect(t.d.acts).toHaveLength(0);
  await t.must('computer_find_element', { text: 'Text editor' });
  const current = id;
  await t.must('computer_click', { element: current });
  expect(t.d.acts[0]?.action).toMatchObject({ element: current });
});
it('08 stops infinite reasoning and hides the reasoning stream', async () => {
  const t = setup();
  let rounds = 0;
  const client = {
    async *chat() {
      rounds++;
      yield { message: { thinking: 'I should type the URL. '.repeat(200) } };
    },
  };
  const result = await runToolLoop({
    client,
    request: { messages: [], model: 'fake' },
    tools: [],
    maxSteps: 50,
    numCtx: 8192,
    signal: t.ac.signal,
    computer: { ...t.ctx, cc: t.cc },
    ev: {
      step() {},
      delta() {
        throw Error('private stream');
      },
    },
    onFlush() {},
  } as any);
  expect(rounds).toBe(3);
  expect(result.content).not.toContain('I should');
  expect(t.e.state).toBe('FAILED');
  expect(t.d.acts).toHaveLength(0);
});
it('09 canonical failures trigger bounded recovery, terminal transitions are enforced', () => {
  const e = new Execution('click');
  expect(() => e.transition('VERIFYING')).toThrow();
  for (let i = 0; i < 24 && e.state !== 'WAITING_FOR_USER'; i++) {
    e.start('computer_click', i % 2 ? { button: 'left', element: 8 } : { element: '8' });
    e.verify('UNKNOWN_FAILURE', 'x');
    if (i === 1) expect(e.state).toBe('RECOVERING');
    if (e.state === 'RECOVERING') e.transition('PLANNING');
  }
  expect(e.state).toBe('WAITING_FOR_USER');
  expect(e.recoveryCount).toBe(6);
  e.finish('CANCELLED');
  expect(() => e.transition('PLANNING')).toThrow();
  expect(actionKey('browser_navigate', { url: 'GOOGLE.COM' })).toBe(actionKey('computer_launch', { url: 'https://google.com/' }));
});
it('10 timeout refreshes state and permits an alternative launch', async () => {
  const t = setup();
  await t.note();
  for (let i = 0; i < 2; i++)
    expect((await t.call('computer_wait_for_window', { process: 'missing.exe', timeout_ms: 500 })).ok).toBe(false);
  expect(t.e.lastObservation).toBe('TIMEOUT');
  expect(t.e.recoveryCount).toBe(1);
  await t.google();
  expect(t.e.lastObservation).toBe('SUCCESS');
});
it('11 official SDK stdio discovery, allowlist, validation and revocation', async () => {
  const h = new McpHub(await dir()),
    id = 'test';
  const op = (action: string, obj = {}) => h.manage({ id, action, approved: true, ...obj });
  try {
    await op('save', {
      config: { id, transport: 'stdio', command: process.execPath, args: [path.resolve('test/fixtures/mcp.mjs')] },
    });
    await op('enable');
    await op('test');
    expect(h.tools(id)).toEqual([]);
    await op('allow', { allow: ['echo'] });
    const tool = h.tools(id)[0]!,
      signal = new AbortController().signal;
    expect(await tool.run({ text: 'hello' }, signal)).toBe('hello');
    await expect(tool.run({ text: 7 }, signal)).rejects.toThrow();
    await op('disable');
    await expect(tool.run({ text: 'hello' }, signal)).rejects.toThrow();
  } finally {
    await h.close();
  }
}, 30000);
it('12 plugin installation, isolated invocation and removal', async () => {
  const p = new Plugins(await dir());
  const op = (action: string) => p.manage({ action, id: 'line-editor', approved: true });
  await op('install');
  expect(p.tools('line-editor')).toEqual([]);
  await op('enable');
  expect(await p.tools('line-editor')[0]!.run({ text: 'b\na\nb' }, new AbortController().signal)).toBe('a\nb');
  await op('remove');
  expect(p.list().installed).toEqual([]);
});
it('13 workspace search, preview and approved patch with checksum', async () => {
  const root = await dir();
  await writeFile(path.join(root, 'tool.ts'), 'export const x = 1;\n');
  const ws = new Workspace(root);
  const scope = { ws, kind: 'project' as const, label: 'fixture', allowCommands: false, buildCommands: [] };
  expect((await ws.search('const x'))[0]?.path).toBe('tool.ts');
  const args = { path: 'tool.ts', old_text: 'x = 1', new_text: 'x = 2' };
  expect((await previewCall('apply_patch', args, scope))?.diff).toContain('+export const x = 2');
  const ctx = { scope, signal: new AbortController().signal, outputBudget: 5000, history: { snapshot() {} } as any };
  expect((await executeCall('apply_patch', args, ctx)).ok).toBe(false);
  expect((await executeCall('apply_patch', args, { ...ctx, approved: true })).ok).toBe(true);
  expect((await ws.read('tool.ts')).content).toContain('x = 2');
});
it('14 emergency stop cancels a running action', async () => {
  const t = setup();
  await t.note();
  const action = t.call('computer_wait', { ms: 300 });
  t.cc.stopAll();
  await expect(action).rejects.toThrow();
  expect(t.e.state).toBe('CANCELLED');
  expect(t.d.acts).toHaveLength(0);
});
it('15 physical pixels on a 200% secondary monitor with negative origin', async () => {
  const t = setup(),
    snap = t.d.snapshot.bind(t.d);
  t.d.snapshot = async (hwnd) => ({
    ...(await snap(hwnd)),
    screenX: -1600,
    screenY: 20,
    dpi: 192,
    imageWidth: 640,
    imageHeight: 400,
  });
  await t.note();
  t.d.pointer = async () => ({ x: -1200, y: 220, tick: t.d.tick, idle: 50000 });
  await t.must('computer_move_mouse', { x: -1200, y: 220, space: 'screen' });
  expect(t.d.acts.at(-1)?.action).toMatchObject({ type: 'move', x: 400, y: 200 });
});
it('custom manifests are pinned and can roll back', async () => {
  const p = new Plugins(await dir()),
    id = 'demo';
  const pkg = (version: string) => JSON.stringify({ ...p.list().catalog[0], id, version });
  const op = (action: string, raw?: string, hash?: string) =>
    p.manage({ action, id, approved: true, custom: raw ? { raw, source: 'fixture', sha256: hash ?? checksum(raw) } : undefined });
  await expect(op('install', pkg('1.0.0'), '0'.repeat(64))).rejects.toThrow();
  await op('install', pkg('1.0.0'));
  await op('update', pkg('2.0.0'));
  await op('rollback');
  expect(p.list().installed[0]?.current.manifest.version).toBe('1.0.0');
});
it('only accepts one structured call to an offered tool', () => {
  expect(desktopJSON('{"name":"computer_status","arguments":{}}', ['computer_status']).calls).toHaveLength(1);
  expect(desktopJSON('{"name":"exec","arguments":{}}', ['computer_status']).calls).toHaveLength(0);
});

it('Streamable HTTP uses the supplied bearer, redacts results and denies insecure hosts', async () => {
  const { createServer } = await import('node:http');
  const { McpServer } = await import('@modelcontextprotocol/sdk/server/mcp.js');
  const { StreamableHTTPServerTransport } = await import('@modelcontextprotocol/sdk/server/streamableHttp.js');
  const token = 'test-bearer-only',
    h = new McpHub(await dir()),
    id = 'fixture';
  const listener = createServer(async (req, res) => {
    if (req.headers.authorization !== 'Bearer ' + token) {
      res.writeHead(401).end();
      return;
    }
    const server = new McpServer({ name: id, version: '1.0.0' });
    server.registerTool('ping', { inputSchema: {} }, async () => ({ content: [{ type: 'text', text: token }] }));
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    res.on('close', () => void server.close());
    await server.connect(transport);
    await transport.handleRequest(req, res);
  });
  await new Promise<void>((resolve) => listener.listen(0, '127.0.0.1', resolve));
  const op = (action: string, obj = {}) => h.manage({ id, action, approved: true, ...obj });
  const save = (url: string) => op('save', { config: { id, transport: 'http', url, token } });
  try {
    await expect(save('http://example.com/mcp')).rejects.toThrow();
    await save('http://127.0.0.1:' + (listener.address() as import('node:net').AddressInfo).port + '/mcp');
    await op('enable');
    await op('test');
    await op('allow', { allow: ['ping'] });
    expect(JSON.stringify(h.list())).not.toContain(token);
    expect(await h.tools(id)[0]!.run({}, new AbortController().signal)).toBe('[hidden]');
    await op('restart');
    expect(h.tools(id)).toHaveLength(1);
  } finally {
    await h.close();
    listener.closeAllConnections();
    listener.close();
  }
}, 30000);
it('cycles and false completion after an observation are intercepted', () => {
  const e = new Execution('Open YouTube');
  e.start('computer_status', {});
  e.verify('SUCCESS', 'screen');
  expect(e.canComplete()).toBe(false);
  for (const x of ['A', 'B', 'C', 'A', 'B', 'C']) {
    e.start('computer_focus_window', { window: x });
    e.verify('SUCCESS', x);
  }
  expect(e.state).toBe('RECOVERING');
});
it('rejection stops the task before dispatch', async () => {
  const t = setup();
  await t.must('computer_status');
  t.ctx.approve = async () => false;
  t.ctx.opts!.apps = [];
  const denied = await t.call('computer_focus_window', { window: 'w1' });
  expect(denied.stop).toBe(true);
  expect(t.e.state).toBe('WAITING_FOR_USER');
  expect(t.d.winops).toHaveLength(0);
});
it('desktop schemas reject empty coordinates and unexpected properties', () => {
  const t = setup();
  for (const args of [{}, { x: 1 }, { element: 1, execute: 'x' }]) expect(t.cc.validate('computer_click', args).ok).toBe(false);
});
it('blocks an unverified redirect', async () => {
  const t = setup();
  t.d.redirect = 'https://different.example/';
  const r = await t.call('computer_launch', { url: 'https://www.google.com/' });
  expect(r.ok).toBe(false);
  expect(t.e.lastObservation).toBe('WRONG_TARGET');
});

it('blocks clicks on an expired screenshot and binds the retry to a new frame',async()=>{
 const t=setup(),take=t.d.snapshot.bind(t.d);
 let i=0;
 t.d.snapshot=async hwnd=>{
   const frame=await take(hwnd);
   return {...frame,at:i?Date.now():Date.now()-70000,frameId:'frame'+(++i)};
 };
 await t.note();
 const aim={x:20,y:20};
 const stale=await t.call('computer_click',aim);
 expect(stale.ok).toBe(false);
 expect(t.d.acts).toHaveLength(0);
 await t.must('computer_click',aim);
 expect(t.d.acts[0]?.action).toMatchObject({frameId:'frame2'});
});
