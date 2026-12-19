// [mock] App-name matching and launch fallback. No Windows calls: the helper is fake
// and launchPlan / launchedWindow are pure. Steam the client is not a Steam game.
import { describe, it, expect } from 'vitest';
import { ChatComputer, type ComputerCallCtx, type ComputerOptions } from '../../src/cu/chatComputer.js';
import { appNameScore, expectProcesses, explicitExeIssue, launchedWindow, launchPlan, missingLaunchMessage } from '../../src/cu/launchResolve.js';
import { mergeSettingsPatch, SettingsSchema } from '../../src/services/settings.js';
import type { CuAction, CuApp, CuHelper, CuSnapshot, CuWindow } from '../../src/cu/types.js';

const win = (p: Partial<CuWindow> & Pick<CuWindow, 'hwnd' | 'title' | 'process'>): CuWindow => ({
  pid: 1, protected: false, minimized: false, ...p,
});

describe('[mock] launch name matching', () => {
  const client: CuApp = { kind: 'exe', name: 'Steam', path: 'C:\\Program Files (x86)\\Steam\\steam.exe', source: 'steam-client', process: 'steam.exe' };
  const lnk: CuApp = { kind: 'app', name: 'Steam', path: 'C:\\ProgramData\\Microsoft\\Windows\\Start Menu\\Programs\\Steam\\Steam.lnk', source: 'start-menu' };
  const game: CuApp = { kind: 'steam', name: 'SteamWorld Dig', path: '252410', source: 'steam-game' };
  const portal: CuApp = { kind: 'steam', name: 'Portal 2', path: '620', source: 'steam-game' };

  it('scores the Steam client above a game whose name only contains steam', () => {
    expect(appNameScore('Steam', game)).toBe(0);
    expect(appNameScore('стим', game)).toBe(0);
    expect(appNameScore('Steam', client)).toBeGreaterThanOrEqual(100);
    expect(appNameScore('Steam.lnk', lnk)).toBeGreaterThanOrEqual(100);
    expect(appNameScore('portal', portal)).toBeGreaterThanOrEqual(70);
    expect(appNameScore('chrome', { kind: 'app', name: 'Google Chrome', path: 'C:\\x\\Google Chrome.lnk', source: 'start-menu' })).toBeGreaterThanOrEqual(70);
    expect(appNameScore('Steam', { kind: 'exe', name: 'ms-teams', path: 'C:\\Program Files\\WindowsApps\\ms-teams.exe', source: 'app-paths', process: 'ms-teams.exe' })).toBe(0);
  });

  it('focuses a running Steam window before launching, and never selects the game', () => {
    const plan = launchPlan('Steam', [game, client, lnk], [win({ hwnd: '42', title: 'Steam', process: 'steamwebhelper.exe' })]);
    expect(plan[0]).toMatchObject({ action: 'focus', target: '42', via: 'running' });
    expect(plan.map((s) => s.kind)).not.toContain('steam');
    expect(plan.some((s) => s.kind === 'app' && s.via === 'start-menu')).toBe(true);
    expect(plan.some((s) => s.kind === 'exe' && s.via === 'steam-client')).toBe(true);
    expect(plan.length).toBeLessThanOrEqual(4);
  });

  it('launches the client exe when Steam is running but has no window yet', () => {
    const plan = launchPlan('Steam', [{ ...client, source: 'running' }], []);
    expect(plan).toEqual([expect.objectContaining({ action: 'launch', kind: 'exe', target: client.path, via: 'running' })]);
  });

  it('keeps a Steam game launch for the game name and a Start-menu app for its own name', () => {
    expect(launchPlan('portal', [portal, client], [])).toEqual([
      expect.objectContaining({ action: 'launch', kind: 'steam', target: '620', label: 'Запустить игру Steam «Portal 2»' }),
    ]);
    const chrome = launchPlan('Google Chrome', [{ kind: 'app', name: 'Google Chrome', path: 'C:\\Start\\Google Chrome.lnk', source: 'start-menu' }], []);
    expect(chrome).toEqual([expect.objectContaining({ action: 'launch', kind: 'app', target: 'C:\\Start\\Google Chrome.lnk' })]);
  });

  it('accepts one explicit exe on C, D or E and rejects other drives', () => {
    expect(launchPlan('D:\\Steam\\steam.exe', [], [])).toEqual([
      expect.objectContaining({ action: 'launch', kind: 'exe', target: 'D:\\Steam\\steam.exe', via: 'path' }),
    ]);
    expect(launchPlan('F:\\Games\\steam.exe', [], [])).toEqual([]);
    expect(explicitExeIssue('F:\\Games\\steam.exe')).toMatch(/C:/);
    expect(explicitExeIssue('Steam')).toBeNull();
  });

  it('collapses the same target and stops after four steps', () => {
    const apps: CuApp[] = [
      client,
      { ...client, source: 'app-paths' },
      { ...client, source: 'uninstall' },
      lnk,
      { kind: 'exe', name: 'Steam', path: 'D:\\Steam\\steam.exe', source: 'steam-client', process: 'steam.exe' },
      { kind: 'exe', name: 'Steam', path: 'E:\\Games\\steam.exe', source: 'shortcut', process: 'steam.exe' },
    ];
    const plan = launchPlan('Steam', apps, []);
    expect(plan.length).toBeLessThanOrEqual(4);
    expect(new Set(plan.map((s) => s.target.toLowerCase())).size).toBe(plan.length);
    expect(plan.every((s) => s.kind !== 'steam')).toBe(true);
  });

  it('counts a new Steam window or a restored one, and ignores an unrelated popup', () => {
    const before = [win({ hwnd: '1', title: 'Steam', process: 'steamwebhelper.exe', minimized: true })];
    const restored = [win({ hwnd: '1', title: 'Steam', process: 'steamwebhelper.exe', minimized: false })];
    expect(launchedWindow(before, restored, ['steam.exe', 'steamwebhelper.exe'])?.hwnd).toBe('1');
    const fresh = [...before, win({ hwnd: '2', title: 'Steam', process: 'steam.exe' })];
    expect(launchedWindow(before, fresh, ['steam.exe', 'steamwebhelper.exe'])?.hwnd).toBe('2');
    const other = [...before, win({ hwnd: '9', title: 'Блокнот', process: 'notepad.exe' })];
    expect(launchedWindow(before, other, ['steam.exe', 'steamwebhelper.exe'])).toBeUndefined();
    expect(launchedWindow(before, other, null)?.hwnd).toBe('9');
    expect(expectProcesses({ action: 'launch', kind: 'exe', target: 'C:\\Program Files (x86)\\Steam\\steam.exe', name: 'Steam', label: 'x', via: 'steam-client' })).toEqual(['steam.exe', 'steamwebhelper.exe']);
    expect(expectProcesses({ action: 'launch', kind: 'steam', target: '620', name: 'Portal 2', label: 'x', via: 'steam-game' })).toBeNull();
  });

  it('says the app is missing instead of asking for the same lookup again', () => {
    expect(missingLaunchMessage('Steam')).toMatch(/Пуск/);
    expect(missingLaunchMessage('Steam')).toMatch(/SteamPath/);
    expect(missingLaunchMessage('Steam')).not.toMatch(/Вызови computer_apps/);
  });
});

class LaunchHelper implements CuHelper {
  available = true;
  launched: string[] = [];
  wins: CuWindow[] = [win({ hwnd: '100', title: 'Блокнот', process: 'notepad.exe', pid: 10 })];
  appsList: CuApp[] = [];
  async windows() { return this.wins; }
  async snapshot(): Promise<CuSnapshot> {
    return { hwnd: '100', title: 'Блокнот', process: 'notepad.exe', width: 10, height: 10, protected: false, elements: [], maskedRects: 0, at: Date.now() };
  }
  async act(_hwnd: string, _a: CuAction) { return { ok: true, detail: 'noop' }; }
  async apps() { return this.appsList; }
  async launch(kind: string, target: string) {
    this.launched.push(`${kind}:${target}`);
    if (kind === 'focus') {
      if (!this.wins.some((w) => w.hwnd === target)) throw new Error('нет окна');
      return { ok: true, detail: 'Окно на переднем плане', hwnd: target, focused: true };
    }
    if (kind === 'exe' && /steam\.exe/i.test(target)) {
      this.wins = [...this.wins, win({ hwnd: '9', title: 'Steam', process: 'steamwebhelper.exe', pid: 9 })];
    }
    if (kind === 'exe' && /nope\.exe/i.test(target)) throw new Error('Этот exe не из реестра');
    if (kind === 'steam') this.wins = [...this.wins, win({ hwnd: '300', title: 'Portal 2', process: 'portal2.exe', pid: 30 })];
    return { ok: true, detail: `Запущено: ${target}` };
  }
  close() {}
}

const opts: ComputerOptions = { confirm: 'task', apps: [], maxActions: 25, maxMinutes: 10, retries: 2, maxSide: 1280, format: 'jpeg', quality: 70 };

function setup(appsList: CuApp[] = [], wins?: CuWindow[]) {
  const helper = new LaunchHelper();
  helper.appsList = appsList;
  if (wins) helper.wins = wins;
  const cc = new ChatComputer(helper);
  const ac = new AbortController();
  const asked: string[] = [];
  const ctx: ComputerCallCtx = {
    conversationId: 'c1', vision: true, confirm: 'task', opts, signal: ac.signal,
    approve: async (text) => (asked.push(text), true),
  };
  cc.begin('c1', ac);
  const call = (args: Record<string, unknown>) => cc.call('computer_launch', args, ctx);
  return { helper, cc, asked, call };
}

describe('[mock] computer_launch fallback', () => {
  it('opens the Steam client from the registry entry and checks the window', async () => {
    const t = setup([
      { kind: 'steam', name: 'SteamWorld Dig', path: '252410', source: 'steam-game' },
      { kind: 'exe', name: 'Steam', path: 'C:\\Program Files (x86)\\Steam\\steam.exe', source: 'steam-client', process: 'steam.exe' },
    ]);
    const r = await t.call({ app: 'Steam' });
    expect(r.ok).toBe(true);
    expect(r.output).toMatch(/«Steam» \(steamwebhelper\.exe\)/);
    expect(t.helper.launched).toEqual(['exe:C:\\Program Files (x86)\\Steam\\steam.exe']);
    expect(t.asked[0]).toMatch(/Запустить «Steam»/);
  });

  it('focuses Steam when its window is already open and does not start it again', async () => {
    const t = setup(
      [{ kind: 'exe', name: 'Steam', path: 'C:\\Program Files (x86)\\Steam\\steam.exe', source: 'steam-client', process: 'steam.exe' }],
      [win({ hwnd: '7', title: 'Steam', process: 'steamwebhelper.exe', pid: 7 })],
    );
    const r = await t.call({ app: 'Steam' });
    expect(r.ok).toBe(true);
    expect(r.output).toMatch(/steamwebhelper\.exe/);
    expect(t.helper.launched).toEqual(['focus:7']);
  });

  it('does not launch a game named like Steam, and refuses the same miss on the next call', async () => {
    const t = setup([{ kind: 'steam', name: 'SteamWorld Dig', path: '252410', source: 'steam-game' }]);
    const r = await t.call({ app: 'Steam' });
    expect(r.ok).toBe(false);
    expect(r.output).toMatch(/не найдено/);
    expect(r.output).not.toMatch(/Вызови computer_apps/);
    expect(t.helper.launched).toEqual([]);
    const again = await t.call({ app: 'Steam' });
    expect(again.ok).toBe(false);
    expect(again.output).toMatch(/ЗАПРЕЩЕНО/);
    expect(t.helper.launched).toEqual([]);
  });

  it('tries the next source when the first exe is rejected, then stops', async () => {
    const t = setup([
      { kind: 'exe', name: 'Nope', path: 'C:\\Temp\\nope.exe', source: 'running', process: 'nope.exe' },
      { kind: 'app', name: 'Nope', path: 'C:\\ProgramData\\Microsoft\\Windows\\Start Menu\\Programs\\Nope.lnk', source: 'start-menu' },
    ]);
    t.helper.launch = async (kind: string, target: string) => {
      t.helper.launched.push(`${kind}:${target}`);
      if (kind === 'exe') throw new Error('Этот exe не из реестра');
      t.helper.wins = [...t.helper.wins, win({ hwnd: '8', title: 'Nope', process: 'nope.exe', pid: 8 })];
      return { ok: true, detail: `Запущено: ${target}` };
    };
    const r = await t.call({ app: 'Nope' });
    expect(r.ok).toBe(true);
    expect(t.helper.launched[0]).toMatch(/^exe:/);
    expect(t.helper.launched[1]).toMatch(/^app:/);
    expect(r.output).toMatch(/«Nope»/);
  });
});

describe('[mock] settings patch keeps unrelated computerUse keys', () => {
  it('applies only the nested keys that were sent', () => {
    const current = SettingsSchema.parse({
      computerUse: { enabled: true, confirm: 'task', apps: ['steam.exe'], maxActions: 40, overlayColor: 'green', overlayThickness: 6 },
      backupKeep: 3,
    });
    const parsed = { computerUse: SettingsSchema.shape.computerUse.parse({ overlayColor: 'blue' }) };
    const merged = SettingsSchema.parse(mergeSettingsPatch(current, parsed, { computerUse: { overlayColor: 'blue' } }));
    expect(merged.computerUse.overlayColor).toBe('blue');
    expect(merged.computerUse.apps).toEqual(['steam.exe']);
    expect(merged.computerUse.maxActions).toBe(40);
    expect(merged.computerUse.enabled).toBe(true);
    expect(merged.computerUse.overlayThickness).toBe(6);
    expect(merged.backupKeep).toBe(3);
  });
});
