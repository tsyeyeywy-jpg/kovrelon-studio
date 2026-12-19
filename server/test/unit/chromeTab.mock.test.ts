import { expect, it, vi } from 'vitest';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';

it('Chrome worker uses one inactive tab in the selected window and never replaces a lost tab', async () => {
  const state = { id: 37, windowId: 5, active: false, status: 'complete', url: 'https://example.org/' };
  const tabs = {
    create: vi.fn(async () => state),
    get: vi.fn(async () => ({ ...state })),
    update: vi.fn(async (_id, change) => Object.assign(state, change)),
  };
  const context = vm.createContext({
    chrome: { tabs, runtime: { onMessage: { addListener() {} } } },
    URL, AbortSignal,
    fetch: async () => ({ ok: true, json: async () => ({ live: true }) }),
  });
  const code = readFileSync(new URL('../../assets/cu/ChromeTab/worker.js', import.meta.url), 'utf8');
  vm.runInContext(code + '\nsession = {windowId: 5, origin:"https://example.org"};', context);
  const go = (url: string) => {
    context.target = url;
    return vm.runInContext('execute(session, {id:"test", op:"navigate", url:target})', context);
  };
  await go('https://example.org/');
  await go('https://example.org/');
  await go('https://example.org/next');
  expect(tabs.create).toHaveBeenCalledTimes(1);
  expect(tabs.create).toHaveBeenCalledWith({ windowId: 5, active: false, url: 'https://example.org/' });
  expect(tabs.update).toHaveBeenCalledWith(37, { url: 'https://example.org/next' });
  await expect(go('https://other.org/')).rejects.toThrow();
  state.active = true;
  await expect(go('https://example.org/active')).rejects.toThrow();
  state.active = false;
  state.windowId++;
  await expect(go('https://example.org/moved')).rejects.toThrow();
  expect(tabs.create).toHaveBeenCalledTimes(1);
  expect(tabs.update).toHaveBeenCalledTimes(1);
});
