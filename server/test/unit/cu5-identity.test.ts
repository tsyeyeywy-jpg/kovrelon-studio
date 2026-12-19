// Pure functions of Computer Use 5.0: window identity and browser choice. No Windows involved.
import { describe, it, expect } from 'vitest';
import { WindowRegistry } from '../../src/cu/windowRegistry.js';
import { chooseBrowserToLaunch, isBrowserWindow, normalizeUrl, pageTitleFromWindow, pickBrowserWindow, requestedBrowser, sameUrl } from '../../src/cu/browsers.js';
import { userAskedForDesktop, browserTask, isContinueMessage } from '../../src/cu/desktopIntent.js';
import { classifyAction } from '../../src/cu/policy.js';
import type { CuBrowser, CuWindow } from '../../src/cu/types.js';

const W = (hwnd: string, title: string, process: string, pid = Number(hwnd), extra: Partial<CuWindow> = {}): CuWindow => ({ hwnd, title, process, pid, protected: false, minimized: false, ...extra });

describe('[unit] WindowRegistry', () => {
  it('assigns ids once per window and keeps them across reordering', () => {
    const r = new WindowRegistry();
    const a = [W('1', 'Блокнот', 'notepad.exe'), W('2', 'Почта - Google Chrome', 'chrome.exe')];
    expect(r.sync(a).map((e) => e.id)).toEqual(['w0', 'w1']);
    expect(r.sync([a[1]!, W('3', 'Калькулятор', 'calc.exe'), a[0]!]).map((e) => e.id)).toEqual(['w1', 'w2', 'w0']);
  });
  it('a reused HWND in another process is a new window; a stale id is an error', () => {
    const r = new WindowRegistry();
    r.sync([W('1', 'Блокнот', 'notepad.exe', 10)]);
    const list = [W('1', 'Чужое', 'other.exe', 99)];
    const res = r.resolve('w0', list);
    expect(res.ok).toBe(false);
    expect(r.sync(list)[0]!.id).toBe('w1');
  });
  it('resolves w3, 3 and titles; prefers exact process, visible windows', () => {
    const r = new WindowRegistry();
    const list = [W('1', 'Chrome help', 'notepad.exe'), W('2', 'Новая вкладка - Google Chrome', 'chrome.exe', 2, { minimized: true }), W('3', 'Почта - Google Chrome', 'chrome.exe')];
    r.sync(list);
    expect((r.resolve('w2', list) as { win: CuWindow }).win.hwnd).toBe('3');
    expect((r.resolve(2, list) as { win: CuWindow }).win.hwnd).toBe('3');
    expect((r.resolve(null, list, { title: 'chrome' }) as { win: CuWindow }).win.hwnd).toBe('3');
    expect(r.resolve('w9', list).ok).toBe(false);
  });
});

describe('[unit] browser choice', () => {
  it('recognises the browser the user named, in Russian and English', () => {
    expect(requestedBrowser('открой классрум в хроме')).toBe('chrome');
    expect(requestedBrowser('Запусти Google Chrome')).toBe('chrome');
    expect(requestedBrowser('гугл хром открой')).toBe('chrome');
    expect(requestedBrowser('открой гугл')).toBeNull();
    expect(requestedBrowser('в эдже')).toBe('edge');
    expect(requestedBrowser('через фаерфокс')).toBe('firefox');
    expect(requestedBrowser('в опере')).toBe('opera');
    expect(requestedBrowser('операция прошла')).toBeNull();
    expect(requestedBrowser('хроматический')).toBeNull();
  });
  it('never picks another browser family than the one asked for', () => {
    const wins = [W('5', 'Новости - Microsoft Edge', 'msedge.exe', 5, { foreground: true, cls: 'Chrome_WidgetWin_1' }), W('7', 'Почта - Google Chrome', 'chrome.exe', 7, { cls: 'Chrome_WidgetWin_1' })];
    expect(pickBrowserWindow(wins, 'chrome')!.hwnd).toBe('7');
    expect(pickBrowserWindow(wins, 'firefox')).toBeNull();
    expect(pickBrowserWindow(wins, null)!.hwnd).toBe('5');
    expect(isBrowserWindow(W('8', 'DevTools', 'chrome.exe', 8, { cls: 'Chrome_RenderWidgetHostHWND' }))).toBe(false);
  });
  it('launch choice: the named browser or an honest error; otherwise the default', () => {
    const inst: CuBrowser[] = [{ id: 'edge', name: 'Microsoft Edge', exe: 'x', process: 'msedge.exe', isDefault: true, running: false }];
    expect(chooseBrowserToLaunch(inst, 'chrome').browser).toBeNull();
    expect(chooseBrowserToLaunch(inst, 'chrome').error).toMatch(/Google Chrome не найден.*не открываю/);
    expect(chooseBrowserToLaunch(inst, null).browser!.id).toBe('edge');
  });
  it('URLs: bare domains get https, dangerous schemes are refused; address bar comparison', () => {
    expect(normalizeUrl('classroom.google.com')).toEqual({ ok: true, url: 'https://classroom.google.com/' });
    expect(normalizeUrl('javascript:alert(1)').ok).toBe(false);
    expect(normalizeUrl('file:///C:/x').ok).toBe(false);
    expect(normalizeUrl('chrome://settings').ok).toBe(false);
    expect(normalizeUrl('https://user:pw@example.com').ok).toBe(false);
    expect(normalizeUrl('как решить уравнение').ok).toBe(false);
    expect(sameUrl('classroom.google.com', 'https://classroom.google.com/')).toBe(true);
    expect(sameUrl('classroom.google.com/u/0/h', 'https://classroom.google.com/')).toBe(false);
    expect(pageTitleFromWindow('Математика - Google Classroom - Google Chrome', 'chrome')).toBe('Математика - Google Classroom');
  });
});

describe('[unit] desktop intent and close protection', () => {
  it('browser tasks and "продолжай"', () => {
    expect(browserTask('открой classroom.google.com')).toBe(true);
    expect(browserTask('открой блокнот')).toBe(false);
    expect(isContinueMessage('продолжай')).toBe(true);
    expect(userAskedForDesktop('открой ютуб в хроме')).toBe(true);
    expect(userAskedForDesktop('реши задачу по математике')).toBe(false);
    expect(userAskedForDesktop('как открыть гугл хром?')).toBe(false);
  });
  it('closing windows/tabs and turning in work are sensitive', () => {
    const win = W('7', 'Classroom - Google Chrome', 'chrome.exe');
    expect(classifyAction('task', win, { type: 'key', keys: 'ctrl+shift+w' }).risk).toBe('sensitive');
    expect(classifyAction('task', win, { type: 'key', keys: 'ctrl+f4' }).risk).toBe('sensitive');
    const el = (name: string) => ({ id: 1, role: 'Button', name, password: false, enabled: true, rect: [0, 0, 10, 10] as [number, number, number, number], patterns: ['invoke'], depth: 0 });
    expect(classifyAction('task', win, { type: 'click', element: 1 }, el('Закрыть')).risk).toBe('sensitive');
    expect(classifyAction('task', win, { type: 'click', element: 1 }, el('Сдать')).risk).toBe('sensitive');
    expect(classifyAction('task', win, { type: 'click', element: 1 }, el('Математика 9Б')).risk).toBe('routine');
  });
});

it('accepts Google search tracking parameters but rejects different queries and search modes',()=>{
  const query='https://www.google.com/search?q=какой%20год';
  expect(sameUrl('google.com/search?sourceid=chrome&q=какой+год&ie=UTF-8',query)).toBe(true);
  expect(sameUrl('google.com/search?q=другой',query)).toBe(false);
  expect(sameUrl('google.com/search?q=какой+год&tbm=isch',query)).toBe(false);
  expect(sameUrl('google.com/sorry?q=какой+год',query)).toBe(false);
});
