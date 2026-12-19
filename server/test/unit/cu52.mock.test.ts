import { describe, it, expect, vi } from 'vitest';
import path from 'node:path';
import { dllPath } from '../../src/cu/helper.js';
import { simpleBrowserUrl } from '../../src/cu/desktopIntent.js';
import { sameUrl } from '../../src/cu/browsers.js';
import { TaskState } from '../../src/cu/taskState.js';
import { waitStable, ChatComputer } from '../../src/cu/chatComputer.js';
import { FakeDesktop } from '../helpers/fakeDesktop.js';
import { greeting, greetingReply } from '../../src/services/greeting.js';

describe('Computer Use 5.2', () => {
  it('derives a local DLL name from the exact source bytes', () => {
    const local = 'local app data';
    const file = (s: string) => dllPath(Buffer.from(s), local);
    expect(file('abc')).toBe(path.join(local, 'Kovrelon', 'cu', 'NexusCu-ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad.dll'));
    expect(file('abc\n')).not.toBe(file('abc'));
  });
  it('samples every 120ms, exits on the second matching grid and bounds a hung capture', async () => {
    vi.useFakeTimers();
    try {
      const ac = new AbortController();
      const samples = ['a', 'b', 'b'];
      const poll = vi.fn(async () => samples.shift() ?? null);
      const p = waitStable(poll, ac.signal);
      await vi.advanceTimersByTimeAsync(359);
      expect(poll).toHaveBeenCalledTimes(2);
      await vi.advanceTimersByTimeAsync(1);
      await p;
      expect(poll).toHaveBeenCalledTimes(3);
      const hung = waitStable(() => new Promise(() => {}), ac.signal);
      await vi.advanceTimersByTimeAsync(1200);
      await hung;
      expect(vi.getTimerCount()).toBe(0);
    } finally { vi.useRealTimers(); }
  });
  it('one task creates only one tab and stops after the user selects another', async () => {
    const d = new FakeDesktop();
    const cc = new ChatComputer(d);
    const ac = new AbortController();
    cc.prepare('chat', ac, { goal: 'Открой сайт в Chrome', browser: 'chrome' });
    const call = (name: string, args = {}) => cc.call(name, args, { conversationId: 'chat', vision: false, confirm: 'task', signal: ac.signal, approve: async () => true });
    const original = { ...d.tabs[0] };
    expect((await call('browser_new_tab', { url: 'classroom.google.com' })).ok).toBe(true);
    await call('browser_new_tab');
    await call('computer_key', { keys: 'Ctrl+T' });
    await call('browser_navigate', { url: 'example.org' });
    expect(d.tabs).toHaveLength(2);
    expect(d.tabs[0]).toEqual(original);
    expect(d.opened).toEqual([]);
    d.sel = 0;
    const acts = d.acts.length;
    expect((await call('browser_read_page')).ok).toBe(false);
    expect((await call('browser_navigate', { url: 'example.net' })).ok).toBe(false);
    expect(d.acts).toHaveLength(acts);
    cc.finish('chat');
  });
  it('recognizes whole greetings without swallowing requests', () => {
    for (const s of ['Ку!', 'ку привет', 'Привет 👋', 'хай']) expect(greetingReply('Не могу понять вопрос', greeting(s)!)).toMatch(/^Привет/);
    expect(greeting('привет, открой сайт')).toBeNull();
    expect(greetingReply('Привет! Как справишься с задачей по математике?', greeting('ку')!)).toBe('Привет!');
    expect(greetingReply('Привет! Сделай урок по биологии', greeting('ку')!)).toBe('Привет!');
    expect(greetingReply('Привет, мир!', 'ку')).toBe('Привет, мир!');
  });
});

it('binds background commands to one extension and one chat and cancels on Stop', async () => {
  const d = new FakeDesktop();
  const cc = new ChatComputer(d);
  const ac = new AbortController();
  const bridge = cc.chrome;
  const [port, token] = (await bridge.pair()).split(':');
  const send = (data = {}, sender = 'a', password = token) => fetch('http://127.0.0.1:' + port, {
    method: 'POST', body: JSON.stringify(data),
    headers: { origin: 'chrome-extension://' + sender.repeat(32), authorization: 'Bearer ' + password },
  });
  try {
    expect((await send({}, 'b', 'wrong')).status).toBe(403);
    expect((await send()).status).toBe(200);
    expect((await send({}, 'b')).status).toBe(403);
    cc.prepare('bg', ac, { goal: 'Открой сайт', background: bridge.session, browser: 'chrome' });
    const ctx = { conversationId: 'bg', vision: false, confirm: 'task' as const, signal: ac.signal, approve: async () => true };
    const navigate = cc.call('browser_navigate', { url: 'example.org' }, ctx);
    await new Promise(resolve => setImmediate(resolve));
    const cmd = await (await send()).json() as { id: string; op: string };
    expect(cmd.op).toBe('navigate');
    expect(await (await send()).json()).toEqual({});
    await send({ id: cmd.id, ok: true, url: 'https://example.org/' });
    expect((await navigate).ok).toBe(true);
    expect(await bridge.send(bridge.session, 'other', { op: 'read' }, ac.signal)).toBeUndefined();
    expect((await cc.call('computer_click', { x: 2, y: 3 }, ctx)).ok).toBe(false);
    const read = cc.call('browser_read_page', {}, ctx);
    await new Promise(resolve => setImmediate(resolve));
    const pending = await (await send()).json() as { id: string };
    expect(pending.id).toBeTruthy();
    ac.abort();
    expect((await read).ok).toBe(false);
    expect(await (await send({ check: pending.id })).json()).toEqual({ live: false });
    expect(d.acts).toHaveLength(0);
    expect(d.opened).toHaveLength(0);
  } finally {
    cc.finish('bg');
    bridge.close();
  }
});

it('separates distinct URL paths, ports, queries and page fragments', () => {
  expect(sameUrl('EXAMPLE.org', 'https://example.org/')).toBe(true);
  for (const [a,b] of [['/Ab','/ab'], [':8080/',':8081/'], ['?id=A','?id=a'], ['#first','#second']]) {
    expect(sameUrl('example.org'+a, 'https://example.org'+b)).toBe(false);
  }
});

it('does not credit a nonexistent step or carry the last URL into another task', () => {
  const task = new TaskState();
  task.begin('Сайт', false);
  task.url = 'example.org';
  task.setPlan(['Найти', 'Проверить']);
  expect(task.stepDone(5)).toBeNull();
  expect(task.pendingSteps()).toBe(2);
  task.begin('Новая задача', false);
  expect(task.compact()).not.toContain('example.org');
});

it('stops an armed answer before it can start a delayed tool', async () => {
  const d = new FakeDesktop();
  const cc = new ChatComputer(d);
  const ac = new AbortController();
  cc.prepare('c', ac, { goal: 'Открой сайт' });
  expect(cc.stopAll()).toBe(true);
  expect(ac.signal.aborted).toBe(true);
  expect(cc.cursorState('c')).toEqual({ running: false });
  await expect(cc.call('browser_new_tab', {}, { conversationId: 'c', vision: false, confirm: 'task', signal: ac.signal, approve: async () => true })).rejects.toThrow('stopped');
  expect(d.acts).toHaveLength(0);
});

it('reuses a verified tab across requests without opening another or stealing focus', async () => {
  const d = new FakeDesktop();
  const native = d.browserState.bind(d);
  d.browserState = async hwnd => {
    const st = await native(hwnd);
    st.tabs.forEach(t => { t.id = 'id-' + t.index; });
    return st;
  };
  const cc = new ChatComputer(d);
  const start = () => {
    const ac = new AbortController();
    cc.prepare('single', ac, { goal: 'Открой сайт в Chrome', browser: 'chrome' });
    return (url: string) => cc.call('browser_navigate', { url }, { conversationId: 'single', vision: false, confirm: 'task', signal: ac.signal, approve: async () => true });
  };
  const original = { ...d.tabs[0] };
  expect((await start()('example.org')).ok).toBe(true);
  cc.finish('single');
  expect((await start()('classroom.google.com')).ok).toBe(true);
  cc.finish('single');
  d.sel = 0;
  const count = d.acts.length;
  expect((await start()('example.net')).stop).toBe(true);
  expect(d.acts.length).toBe(count);
  expect(d.tabs).toHaveLength(2);
  expect(d.tabs[0]).toEqual(original);
  cc.finish('single');
});

it('reserves the short route for a single explicit HTTPS domain', () => {
  expect(simpleBrowserUrl('Открой classroom.google.com в Chrome')).toBe('https://classroom.google.com/');
  for (const t of ['как открыть example.org', 'открой example.org и нажми Сдать', 'открой http://example.org', 'открой example.org/submit', 'открой example.org?x=1', 'открой site.org@other.org'])
    expect(simpleBrowserUrl(t)).toBeUndefined();
});

it('keeps a simple navigation on the requested URL, obeys confirmation, and finishes without pixels', async () => {
  const d = new FakeDesktop();
  const capture = vi.spyOn(d,'snapshot');
  const cc = new ChatComputer(d);
  const ac = new AbortController();
  cc.prepare('open', ac, { goal: 'Открой classroom.google.com в Chrome', browser: 'chrome' });
  let grant = false;
  const approve = vi.fn(async () => grant);
  const opts = {
    openOnly: 'https://classroom.google.com/', confirm: 'task' as const, apps: [], maxActions: 8,
    maxMinutes: 1, retries: 1, maxSide: 896, format: 'jpeg' as const, quality: 60,
  };
  const call = (url: string) => cc.call('browser_navigate', { url }, { conversationId: 'open', vision: true, confirm: 'task', opts, signal: ac.signal, approve });
  expect((await call('other.org')).ok).toBe(false);
  expect((await call('classroom.google.com')).ok).toBe(false);
  expect(approve).toHaveBeenCalled();
  expect(d.acts).toHaveLength(0);
  grant = true;
  const result = await call('classroom.google.com');
  expect(result.done).toBe(true);
  expect(result.output).toContain('classroom.google.com');
  expect(capture).not.toHaveBeenCalled();
  expect(cc.cursorState('open')).not.toHaveProperty('history');
  cc.finish('open');
});
