// [mock] Click target choice. No Windows, no Chrome.
import { describe, it, expect } from 'vitest';
import { coversWindow, planClick, screenPoint, NO_CLICK_RECT, ROOT_NOT_CLICKED } from '../../src/cu/clickTarget.js';
import { ChatComputer, type ComputerCallCtx, type ComputerOptions } from '../../src/cu/chatComputer.js';
import type { CuAction, CuHelper, CuSnapshot, CuWindow } from '../../src/cu/types.js';

const page: [number, number, number, number] = [8, 8, 2560, 1392];
const link: [number, number, number, number] = [40, 220, 480, 28];

describe('[mock] click target', () => {
  it('does not click a Document or a Pane that covers the page', () => {
    expect(coversWindow(page, 2576, 1408)).toBe(true);
    expect(planClick({ role: 'Document', rect: page, windowW: 2576, windowH: 1408, patterns: ['invoke'] }).action).toBe('reject');
    expect(planClick({ role: 'Pane', rect: page, windowW: 2576, windowH: 1408, patterns: [] }).action).toBe('reject');
    const root = planClick({ role: 'Document', rect: page, windowW: 2576, windowH: 1408, patterns: ['invoke'] });
    expect(root.action === 'reject' && root.message).toBe(ROOT_NOT_CLICKED);
  });

  it('uses a mouse point for a Hyperlink and refuses an empty rectangle', () => {
    const hit = planClick({ role: 'Hyperlink', rect: link, windowW: 2576, windowH: 1408, patterns: ['invoke'] });
    expect(hit).toEqual({ action: 'mouse', x: 40 + 240, y: 220 + 14 });
    const empty = planClick({ role: 'Hyperlink', rect: [10, 10, 0, 0], windowW: 800, windowH: 600, patterns: ['invoke'] });
    expect(empty.action === 'reject' && empty.message).toBe(NO_CLICK_RECT);
    const outside = planClick({ role: 'Button', rect: [900, 10, 40, 20], windowW: 800, windowH: 600, patterns: ['invoke'] });
    expect(outside.action).toBe('reject');
  });

  it('keeps Invoke for a normal button and accepts an explicit point on a Document', () => {
    const button = planClick({ role: 'Button', rect: [10, 0, 60, 24], windowW: 800, windowH: 600, patterns: ['invoke'] });
    expect(button.action).toBe('pattern');
    const pointed = planClick({ role: 'Document', rect: page, windowW: 2576, windowH: 1408, patterns: ['invoke'], point: { x: 400, y: 300 } });
    expect(pointed).toEqual({ action: 'mouse', x: 400, y: 300 });
  });

  it('maps a window point to screen pixels for the overlay cursor', () => {
    expect(screenPoint({ screenX: 10, screenY: 20, dpi: 144 }, 40, 15)).toEqual({ x: 50, y: 35, dpi: 144 });
    expect(screenPoint({}, 1, 1)).toBeNull();
  });

  it('refuses the page root without calling the helper, and the same call is then blocked', async () => {
    const acts: CuAction[] = [];
    const helper: CuHelper = {
      available: true,
      async windows() {
        return [{ hwnd: '1', title: 'Главная страница - Класс - Google Chrome', pid: 2, process: 'chrome.exe', protected: false, minimized: false }];
      },
      async snapshot(): Promise<CuSnapshot> {
        return {
          hwnd: '1', title: 'Главная страница - Класс - Google Chrome', process: 'chrome.exe', pid: 2,
          width: 2576, height: 1408, imageWidth: 1280, imageHeight: 699, protected: false, maskedRects: 0, at: Date.now(),
          elements: [
            { id: 0, role: 'Document', name: 'Главная страница - Класс', password: false, enabled: true, rect: page, patterns: ['invoke'], depth: 0 },
            { id: 1, role: 'Hyperlink', name: 'Задание', password: false, enabled: true, rect: link, patterns: ['invoke'], depth: 2 },
          ],
        };
      },
      async act(_hwnd: string, a: CuAction) {
        acts.push(a);
        return { ok: true, detail: 'fake' };
      },
      close() {},
    };
    const cc = new ChatComputer(helper);
    const ac = new AbortController();
    cc.begin('c1', ac);
    const opts: ComputerOptions = { confirm: 'task', apps: ['chrome.exe'], maxActions: 25, maxMinutes: 10, retries: 0, maxSide: 1280, format: 'jpeg', quality: 70 };
    const ctx: ComputerCallCtx = { conversationId: 'c1', vision: true, confirm: 'task', opts, signal: ac.signal, approve: async () => true };
    await cc.call('computer_open_window', { title: 'Класс' }, ctx);
    const refused = await cc.call('computer_click', { element: 0 }, ctx);
    expect(refused.ok).toBe(false);
    expect(refused.output).toMatch(/корень страницы/);
    expect(acts).toHaveLength(0);
    const again = await cc.call('computer_click', { element: 0 }, ctx);
    expect(again.output).toMatch(/не дало результата/);
    const linkClick = await cc.call('computer_click', { element: 1 }, ctx);
    expect(linkClick.ok).toBe(true);
    expect(acts[0]).toMatchObject({ type: 'click', mouse: true, element: 1 });
    cc.end('c1');
  });
});
