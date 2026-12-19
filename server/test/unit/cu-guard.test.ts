// [mock] Computer Use guards: coordinates, DPI, duplicate frames, repeats, cancel, focus errors.
import { describe, expect, it } from 'vitest';
import { dpiPercent, explainActError, imageToWindow, sameFrame, validatePoint, windowToScreen } from '../../src/cu/coords.js';
import { ProgressGuard, waitCancellable } from '../../src/cu/guard.js';
import { pointInside } from '../../src/cu/policy.js';

describe('[mock] Computer Use reliability helpers', () => {
  it('rejects out-of-bounds, negative and NaN coordinates', () => {
    expect(validatePoint(10, 10, 100, 80).ok).toBe(true);
    expect(validatePoint(100, 10, 100, 80)).toMatchObject({ ok: false, reason: 'Координаты вне окна' });
    expect(validatePoint(-1, 4, 100, 80)).toMatchObject({ ok: false, reason: 'Координаты отрицательные' });
    expect(validatePoint(Number.NaN, 4, 100, 80)).toMatchObject({ ok: false, reason: 'Координаты не число (NaN или пусто)' });
    expect(pointInside(100, 80, Number.NaN, 4)).toBe(false);
  });

  it('converts screenshot pixels and DPI 100/125/150', () => {
    expect(dpiPercent(96)).toBe(100);
    expect(dpiPercent(120)).toBe(125);
    expect(dpiPercent(144)).toBe(150);
    expect(imageToWindow(200, 100, 2)).toEqual({ x: 100, y: 50 });
    expect(windowToScreen({ screenX: 10, screenY: 20, dpi: 144 }, 40, 15)).toEqual({ x: 50, y: 35, dpi: 144, scale: 1.5 });
  });

  it('detects duplicate frames by hash', () => {
    expect(sameFrame('abc', 'abc')).toBe(true);
    expect(sameFrame('abc', 'abd')).toBe(false);
    expect(sameFrame(null, 'abc')).toBe(false);
  });

  it('stops repeated actions with NO_PROGRESS', () => {
    const g = new ProgressGuard(20, 3, 3);
    expect(g.noteCall('computer_click:{"x":1}', false).stop).toBe(false);
    expect(g.noteCall('computer_click:{"x":1}', false).stop).toBe(false);
    expect(g.noteCall('computer_click:{"x":1}', false)).toMatchObject({ stop: true, reason: expect.stringMatching(/NO_PROGRESS/) });
  });

  it('cancels a wait immediately', async () => {
    const ac = new AbortController();
    const pending = waitCancellable(5000, ac.signal);
    ac.abort();
    await expect(pending).rejects.toThrow(/stopped/);
  });

  it('explains a missing window focus before click', () => {
    expect(explainActError('Разрешённое окно не на переднем плане (Windows не дала переключить фокус).')).toMatch(/Окно не в фокусе/);
    expect(explainActError('SendInput failed')).toMatch(/SendInput/);
  });
});
