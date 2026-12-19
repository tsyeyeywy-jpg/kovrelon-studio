// Computer Use 0.9 in the chat: FAKE Windows helper (stateful), real ChatComputer and policy.
// Real: verification after actions, observe mode, limits, repeated failures, pause/resume, application
// approval, dialogs of the same process, launching (URL, Steam, Start menu), monitor capture, image dedupe.
import { describe, it, expect } from 'vitest';
import { ChatComputer, computerTools, type ComputerCallCtx, type ComputerOptions } from '../../src/cu/chatComputer.js';
import { classifyLaunch } from '../../src/cu/policy.js';
import type { CuAction, CuApp, CuHelper, CuScreen, CuSnapshot, CuWindow } from '../../src/cu/types.js';

class StatefulHelper implements CuHelper {
  available = true;
  acts: CuAction[] = [];
  launched: string[] = [];
  snapshots = 0;
  text = '';
  closedWindow = false;
  wins: CuWindow[] = [{ hwnd: '100', title: 'Блокнот', pid: 10, process: 'notepad.exe', protected: false, minimized: false }];
  async windows() {
    return this.wins;
  }
  async snapshot(hwnd: string): Promise<CuSnapshot> {
    this.snapshots++;
    if (this.closedWindow) throw new Error('Окно закрыто');
    const w = this.wins.find((x) => x.hwnd === hwnd)!;
    return {
      hwnd, title: w.title, process: w.process, pid: w.pid, width: 800, height: 600, imageWidth: 800, imageHeight: 600, mime: 'image/jpeg',
      // The image changes only when the text changes (so dedupe can be observed).
      png: Buffer.from(`img:${hwnd}:${this.text}`).toString('base64'), protected: false, maskedRects: 0, at: Date.now(), captureMs: 12,
      elements: [
        { id: 0, role: 'Edit', name: 'Text editor', value: this.text, password: false, enabled: true, rect: [0, 30, 800, 560], patterns: ['value'], depth: 1 },
        { id: 1, role: 'Button', name: 'Ничего', password: false, enabled: true, rect: [10, 0, 60, 24], patterns: ['invoke'], depth: 1 },
        { id: 2, role: 'MenuItem', name: 'Сохранить как', password: false, enabled: true, rect: [80, 0, 60, 24], patterns: ['invoke'], depth: 1 },
        { id: 3, role: 'Button', name: 'Закрыть окно', password: false, enabled: true, rect: [700, 0, 60, 24], patterns: ['invoke'], depth: 1 },
      ],
    };
  }
  async act(_hwnd: string, a: CuAction) {
    this.acts.push(a);
    if (a.type === 'type') this.text += a.text;
    if (a.type === 'click' && a.element === 2) this.wins = [...this.wins, { hwnd: '101', title: 'Сохранение', pid: 10, process: 'notepad.exe', protected: false, minimized: false }];
    if (a.type === 'click' && a.element === 3) this.closedWindow = true;
    return { ok: true, detail: `fake ${a.type}` };
  }
  async alive(hwnd: string) {
    return !(this.closedWindow && hwnd === '100');
  }
  async apps(): Promise<CuApp[]> {
    return [
      { kind: 'app', name: 'Google Chrome', path: 'C:\\ProgramData\\Microsoft\\Windows\\Start Menu\\Programs\\Google Chrome.lnk' },
      { kind: 'steam', name: 'Portal 2', path: '620' },
    ];
  }
  async launch(kind: string, target: string) {
    this.launched.push(`${kind}:${target}`);
    if (kind === 'steam') this.wins = [...this.wins, { hwnd: '300', title: 'Portal 2', pid: 30, process: 'portal2.exe', protected: false, minimized: false }];
    if (kind === 'url') this.wins = [...this.wins, { hwnd: '400', title: 'Google', pid: 40, process: 'chrome.exe', protected: false, minimized: false }];
    return { ok: true, detail: `Запущено: ${target}` };
  }
  async screens(): Promise<CuScreen[]> {
    return [{ index: 0, name: '\\\\.\\DISPLAY1', primary: true, x: 0, y: 0, width: 1920, height: 1080 }];
  }
  async screen(index: number): Promise<CuSnapshot> {
    this.snapshots++;
    return { hwnd: `screen:${index}`, title: 'Монитор 1 (1920×1080)', process: '', width: 1920, height: 1080, imageWidth: 1280, imageHeight: 720, png: Buffer.from('screen').toString('base64'), mime: 'image/jpeg', protected: false, elements: [], maskedRects: 0, at: Date.now() };
  }
  close() {}
}

const baseOpts: ComputerOptions = { confirm: 'task', apps: [], maxActions: 25, maxMinutes: 10, retries: 2, maxSide: 1280, format: 'jpeg', quality: 70 };
function setup(o: Partial<ComputerOptions> = {}, vision = true) {
  const helper = new StatefulHelper();
  const cc = new ChatComputer(helper);
  const ac = new AbortController();
  const asked: string[] = [];
  let answer = true;
  const opts = { ...baseOpts, ...o };
  const ctx: ComputerCallCtx = {
    conversationId: 'c1', vision, confirm: opts.confirm, opts, signal: ac.signal,
    approve: async (text) => (asked.push(text), answer),
  };
  cc.begin('c1', ac);
  const call = (name: string, args: Record<string, unknown> = {}) => cc.call(name, args, ctx);
  return { helper, cc, ctx, ac, asked, call, setAnswer: (v: boolean) => (answer = v) };
}

describe('[mock] Computer Use 0.9', () => {
  it('verifies each action with a new observation: changed vs no visible change, repeated failures refused', async () => {
    const t = setup();
    await t.call('computer_status');
    await t.call('computer_open_window', { title: 'Блокнот' });
    const typed = await t.call('computer_type', { element: 0, text: 'abc' });
    expect(typed.output).toMatch(/Проверка: окно изменилось/);
    // A button that does nothing: honestly reported, and after `retries` tries refused.
    for (let i = 0; i < 3; i++) expect((await t.call('computer_click', { element: 1 })).output).toMatch(/видимых изменений нет/);
    const refused = await t.call('computer_click', { element: 1 });
    expect(refused.output).toMatch(/не дало результата/);
    expect(t.helper.acts.filter((a) => a.type === 'click')).toHaveLength(3);
    const h = t.cc.status().chats[0]!.history;
    expect(h.map((x) => x.verdict)).toEqual(['info', 'info', 'changed', 'unchanged', 'unchanged', 'unchanged', 'blocked']);
  });

  it('observe mode offers no action tools and refuses actions', async () => {
    expect(computerTools('observe').map((t) => t.function.name)).toEqual(['computer_status', 'computer_open_window', 'computer_screenshot', 'computer_screen']);
    const t = setup({ confirm: 'observe' });
    await t.call('computer_open_window', { title: 'Блокнот' });
    expect(t.asked[0]).toMatch(/видеть приложением notepad\.exe/);
    expect((await t.call('computer_type', { element: 0, text: 'x' })).output).toMatch(/Наблюдение/);
    expect((await t.call('computer_launch', { url: 'https://www.google.com' })).output).toMatch(/Наблюдение/);
    expect(t.helper.acts).toHaveLength(0);
    expect(t.helper.launched).toHaveLength(0);
  });

  it('stops at the action limit of the answer', async () => {
    const t = setup({ maxActions: 2 });
    await t.call('computer_open_window', { title: 'Блокнот' });
    await t.call('computer_type', { element: 0, text: 'a' });
    await t.call('computer_type', { element: 0, text: 'b' });
    expect((await t.call('computer_type', { element: 0, text: 'c' })).output).toMatch(/предел действий \(2\)/);
    expect(t.helper.text).toBe('ab');
  });

  it('pre-approved application: no question in task mode; its dialog is reachable without a new question', async () => {
    const t = setup({ apps: ['notepad.exe'] });
    await t.call('computer_open_window', { title: 'Блокнот' });
    expect(t.asked).toHaveLength(0);
    const r = await t.call('computer_click', { element: 2 }); // «Сохранить как» → sensitive → asked
    expect(t.asked).toHaveLength(1);
    expect(r.output).toMatch(/Появилось окно того же приложения.*«Сохранение»/);
    await t.call('computer_status');
    const d = await t.call('computer_open_window', { title: 'Сохранение' });
    expect(d.ok).toBe(true);
    expect(t.asked).toHaveLength(1);
  });

  it('pause holds the next action until resume; stop while paused aborts without acting', async () => {
    const t = setup();
    await t.call('computer_open_window', { title: 'Блокнот' });
    expect(t.cc.pause('c1', 'user')).toBe(true);
    let done = false;
    const p = t.call('computer_type', { element: 0, text: 'z' }).then(() => (done = true));
    await new Promise((r) => setTimeout(r, 60));
    expect(done).toBe(false);
    expect(t.cc.status().chats[0]!.paused).toBe('user');
    t.cc.resume('c1');
    await p;
    expect(t.helper.text).toBe('z');
    t.cc.pause('c1');
    const q = t.call('computer_type', { element: 0, text: 'y' }).catch((e: Error) => e.message);
    t.cc.stopAll();
    expect(await q).toBe('stopped');
    expect(t.helper.text).toBe('z');
  });

  it('stop during the overlay delay cancels the pending click', async () => {
    const t = setup();
    const snapshot = t.helper.snapshot.bind(t.helper);
    t.helper.snapshot = async hwnd => ({ ...await snapshot(hwnd), screenX: 100, screenY: 50 });
    await t.call('computer_open_window', { title: 'Блокнот' });
    t.cc.on('change', () => {
      if (t.cc.status().chats[0]?.aim) setTimeout(() => t.cc.stopAll(), 10);
    });
    await expect(t.call('computer_click', { element: 1 })).rejects.toThrow('stopped');
    expect(t.helper.acts).toHaveLength(0);
  });

  it('launch: https opens without a question in task mode, a Steam game asks; the new window is verified', async () => {
    const t = setup();
    const u = await t.call('computer_launch', { url: 'https://www.google.com/search?q=nexus' });
    expect(t.asked[0]).toMatch(/chrome\.exe/);
    expect(u.output).toMatch(/новой вкладкой|появились окна|Текущее окно/);
    const typed = await t.call('computer_type', { text: 'Kovrelon' });
    expect(typed.ok).toBe(true);
    expect(t.helper.acts.at(-1)).toMatchObject({ type: 'type', text: 'Kovrelon' });
    const scrolled = await t.call('computer_scroll', { direction: 'down', amount: 3 });
    expect(scrolled.ok).toBe(true);
    expect(t.helper.acts.at(-1)).toMatchObject({ type: 'scroll', direction: 'down' });
    const g = await t.call('computer_launch', { app: 'portal' });
    expect(t.asked.some((q) => /Запустить игру Steam «Portal 2»/.test(q))).toBe(true);
    expect(g.output).toMatch(/появились окна — «Portal 2»/);
    expect(t.helper.launched).toEqual(['url:https://www.google.com/search?q=nexus', 'steam:620']);
    t.setAnswer(false);
    await t.call('computer_launch', { app: 'Google Chrome' });
    expect(t.helper.launched).toHaveLength(2);
    expect(classifyLaunch('task', 'url', 'file:///c:/x', []).risk).toBe('blocked');
    expect(classifyLaunch('task', 'app', 'запустить «windows powershell»', ['powershell.exe']).risk).toBe('sensitive');
    expect(classifyLaunch('task', 'steam', 'x', ['steam.exe']).risk).toBe('routine');
  });

  it('monitor capture asks once, is view only, and actions still go to the window', async () => {
    const t = setup();
    await t.call('computer_open_window', { title: 'Блокнот' });
    const s1 = await t.call('computer_screen', { monitor: 0 });
    expect(s1.output).toMatch(/только просмотр/);
    await t.call('computer_screen', { monitor: 0 });
    expect(t.asked.filter((a) => /монитор/.test(a))).toHaveLength(1);
    await t.call('computer_type', { element: 0, text: 'ok' });
    expect(t.helper.acts.at(-1)).toMatchObject({ type: 'type', text: 'ok' });
  });

  it('identical screenshots are not sent twice; a model without vision gets a description from the vision model (cached)', async () => {
    const t = setup();
    await t.call('computer_open_window', { title: 'Блокнот' });
    const again = await t.call('computer_screenshot');
    expect(again.image).toBeUndefined();
    expect(again.output).toMatch(/не изменилось/);
    expect(t.cc.status().chats[0]!.metrics).toMatchObject({ imagesSent: 1, imagesSkipped: 1 });
    let described = 0;
    const n = setup({ describeImage: async () => (described++, { model: 'qwen2.5vl:7b', text: 'Пустой блокнот' }) }, false);
    const r = await n.call('computer_open_window', { title: 'Блокнот' });
    expect(r.image).toBeUndefined();
    expect(r.output).toMatch(/vision-модель qwen2\.5vl:7b.*Пустой блокнот/);
    await n.call('computer_screenshot');
    expect(described).toBe(1);
  });

  it('detects a window that closed after an action', async () => {
    const t = setup();
    await t.call('computer_open_window', { title: 'Блокнот' });
    const r = await t.call('computer_click', { element: 3 });
    expect(r.output).toMatch(/закрылось/);
    expect(t.cc.status().chats[0]!.history.at(-1)!.verdict).toBe('closed');
    expect((await t.call('computer_type', { element: 0, text: 'x' })).output).toMatch(/Нет разрешённого окна/);
  });
});
