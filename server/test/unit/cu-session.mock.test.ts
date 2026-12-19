// MOCK helper. Ordinary chat must not mark a desktop session running.
// A session starts only after the user asked for the desktop AND a window/action tool runs.
import { describe, expect, it } from 'vitest';
import { ChatComputer, type ComputerCallCtx, type ComputerOptions } from '../../src/cu/chatComputer.js';
import { userAskedForDesktop } from '../../src/cu/desktopIntent.js';
import type { CuHelper, CuSnapshot, CuWindow } from '../../src/cu/types.js';

class FakeHelper implements CuHelper {
  available = true;
  pointers = 0;
  windowsN = 0;
  snapshots = 0;
  wins: CuWindow[] = [{ hwnd: '9', title: 'Steam', pid: 9, process: 'steam.exe', protected: false, minimized: false }];
  async windows() {
    this.windowsN++;
    return this.wins;
  }
  async snapshot(hwnd: string): Promise<CuSnapshot> {
    this.snapshots++;
    const w = this.wins.find((x) => x.hwnd === hwnd)!;
    return { hwnd, title: w.title, process: w.process, width: 800, height: 600, protected: false, elements: [], maskedRects: 0, at: Date.now() };
  }
  async pointer() {
    this.pointers++;
    return { x: 0, y: 0, tick: 1 };
  }
  async act() {
    return { ok: true, detail: 'noop' };
  }
  close() {}
}

const opts: ComputerOptions = { confirm: 'task', apps: [], maxActions: 25, maxMinutes: 10, retries: 2, maxSide: 1280, format: 'jpeg', quality: 70 };

function ctx(id: string, desktopRequested: boolean | undefined, approve?: ComputerCallCtx['approve']): ComputerCallCtx {
  return {
    conversationId: id,
    vision: false,
    confirm: 'task',
    opts,
    signal: new AbortController().signal,
    desktopRequested,
    approve: approve ?? (async () => true),
  };
}

describe('[mock] desktop session is not an ordinary chat', () => {
  it('does not treat code, research or a document as a desktop request', () => {
    expect(userAskedForDesktop('Напиши функцию сортировки массива чисел на TypeScript')).toBe(false);
    expect(userAskedForDesktop('Объясни, чем Steam отличается от Epic Games Store')).toBe(false);
    expect(userAskedForDesktop('Сделай документ про Google Classroom')).toBe(false);
    expect(userAskedForDesktop('Как открыть блокнот?')).toBe(false);
    expect(userAskedForDesktop('открой файл README и поправь функцию')).toBe(false);
    expect(userAskedForDesktop('включи Computer Use в настройках')).toBe(false);
    expect(userAskedForDesktop('продолжай')).toBe(false);
  });

  it('treats Steam, Classroom and an open window as a desktop request', () => {
    expect(userAskedForDesktop('Открой Steam')).toBe(true);
    expect(userAskedForDesktop('Запусти Google Classroom')).toBe(true);
    expect(userAskedForDesktop('зайди в classroom и нажми Войти')).toBe(true);
    expect(userAskedForDesktop('open Classroom')).toBe(true);
    expect(userAskedForDesktop('Открой блокнот')).toBe(true);
    expect(userAskedForDesktop('Напиши в блокноте Привет')).toBe(true);
    expect(userAskedForDesktop('Что в блокноте?')).toBe(true);
    expect(userAskedForDesktop('Нажми удалить')).toBe(true);
    expect(userAskedForDesktop('продолжай', true)).toBe(true);
    expect(userAskedForDesktop('Открой гугл')).toBe(true);
    expect(userAskedForDesktop('введи в поиск Google текст Kovrelon')).toBe(true);
    expect(userAskedForDesktop('прокрути страницу вниз')).toBe(false);
    expect(userAskedForDesktop('прокрути страницу вниз', true)).toBe(true);
    expect(userAskedForDesktop('напечатай Привет', true)).toBe(true);
    expect(userAskedForDesktop('Напиши функцию сортировки массива чисел на TypeScript')).toBe(false);
  });

  it('prepare() does not start a session; a refused tool does not touch the helper', async () => {
    const helper = new FakeHelper();
    const cc = new ChatComputer(helper);
    const ac = new AbortController();
    cc.prepare('ordinary', ac);
    expect(cc.status()).toMatchObject({ active: false, chats: [] });
    expect(helper.pointers).toBe(0);
    expect(helper.windowsN).toBe(0);
    const refused = await cc.call('computer_click', { element: 0 }, ctx('ordinary', false));
    expect(refused.output).toMatch(/не активирован/);
    expect(helper.pointers).toBe(0);
    expect(helper.windowsN).toBe(0);
    expect(helper.snapshots).toBe(0);
    expect(cc.status().chats.some((c) => c.running)).toBe(false);
    cc.finish('ordinary');
    expect(cc.status().active).toBe(false);
  });

  it('listing windows is not a session; opening the window the user asked for is', async () => {
    const helper = new FakeHelper();
    const cc = new ChatComputer(helper);
    const ac = new AbortController();
    cc.prepare('steam', ac);
    const listed = await cc.call('computer_status', {}, ctx('steam', true));
    expect(listed.ok).toBe(true);
    expect(helper.windowsN).toBe(1);
    expect(helper.pointers).toBe(0);
    expect(cc.status().active).toBe(false);
    expect(cc.status().chats.every((c) => !c.running)).toBe(true);

    let runningAtApproval = false;
    const opened = await cc.call('computer_open_window', { title: 'Steam' }, ctx('steam', true, async () => {
      runningAtApproval = cc.status().chats.some((c) => c.conversationId === 'steam' && c.running);
      return true;
    }));
    expect(opened.ok).toBe(true);
    expect(runningAtApproval).toBe(true);
    expect(cc.status().chats.some((c) => c.conversationId === 'steam' && c.running)).toBe(true);
    expect(helper.pointers).toBeGreaterThan(0);
    expect(helper.snapshots).toBe(1);
    expect(cc.hasDesktopGrant('steam')).toBe(true);
    cc.finish('steam');
    expect(cc.status().chats.some((c) => c.running)).toBe(false);
    expect(cc.status().active).toBe(false);
    expect(cc.hasDesktopGrant('steam')).toBe(true);
  });
});
