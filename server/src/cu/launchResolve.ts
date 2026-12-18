import type { CuApp, CuWindow } from './types.js';

/**
 * Pure matching for computer_launch. No Windows calls: the native helper discovers
 * real shortcuts, registry locations and processes, and this module only decides
 * the bounded order of attempts.
 *
 * «Steam» is the client, never a game whose name merely contains those letters.
 */
export type LaunchStep =
  | { action: 'focus'; kind: 'focus'; target: string; name: string; label: string; via: 'running' }
  | { action: 'launch'; kind: 'app' | 'steam' | 'exe'; target: string; name: string; label: string; via: string };

const CLIENT_QUERY = new Set(['steam', 'стим']);
const BROWSERS = new Set(['chrome', 'msedge', 'firefox', 'opera', 'brave', 'browser']);
const MAX_STEPS = 4;

export function normalizeAppQuery(raw: string): string {
  return raw
    .trim()
    .replace(/^["']+|["']+$/g, '')
    .toLowerCase()
    .replace(/\.lnk$/i, '')
    .replace(/\.exe$/i, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function words(value: string): string[] {
  return normalizeAppQuery(value).split(/[^a-z0-9а-яё]+/i).filter((w) => w.length > 1);
}

/** Process names that belong to one product. Steam's window is often steamwebhelper.exe. */
export function processAliases(query: string): string[] {
  const q = normalizeAppQuery(query);
  if (CLIENT_QUERY.has(q)) return ['steam', 'steamwebhelper'];
  return q ? [q] : [];
}

function wordStart(name: string, q: string): boolean {
  return name === q || name.startsWith(`${q} `) || name.startsWith(`${q}(`);
}

/** Higher is a closer name. 0 means "do not launch this entry for this query". */
export function appNameScore(query: string, app: CuApp): number {
  const q = normalizeAppQuery(query);
  if (!q || !app.name) return 0;
  const client = CLIENT_QUERY.has(q);
  if (client && app.kind === 'steam') return 0;
  const name = normalizeAppQuery(app.name);
  const proc = normalizeAppQuery(app.process ?? '');
  let score = 0;
  if (name === q || proc === q) score = 100;
  else if (wordStart(name, q)) score = 84;
  else if (words(app.name).includes(q) || (proc && words(app.process ?? '').includes(q))) score = 72;
  if (client && (app.source === 'steam-client' || proc === 'steam' || proc === 'steamwebhelper')) score = Math.max(score, 110);
  return score;
}

function sourceRank(app: CuApp): number {
  if (app.kind === 'running' || app.source === 'running') return 0;
  if (app.kind === 'app' || app.source === 'start-menu') return 1;
  if (app.source === 'steam-client' || app.source === 'shortcut') return 2;
  if (app.source === 'app-paths') return 3;
  if (app.source === 'uninstall') return 4;
  if (app.kind === 'steam') return 5;
  return 6;
}

function windowMatches(query: string, w: CuWindow): boolean {
  if (!w.hwnd || !w.title) return false;
  const q = normalizeAppQuery(query);
  const proc = normalizeAppQuery(w.process);
  const title = normalizeAppQuery(w.title);
  if (processAliases(q).includes(proc) || proc === q) return true;
  // An exact window title matches (Notepad, Google Chrome). A browser tab titled "Steam" does not.
  return title === q && !BROWSERS.has(proc);
}

function rankWindow(query: string, w: CuWindow): number {
  const q = normalizeAppQuery(query);
  const proc = normalizeAppQuery(w.process);
  const title = normalizeAppQuery(w.title);
  let score = 0;
  if (processAliases(q).includes(proc) || proc === q) score += 40;
  if (title === q) score += 30;
  if (!w.minimized) score += 10;
  if (proc === 'steamwebhelper') score += 5;
  return score;
}

function launchLabel(app: CuApp): string {
  if (app.kind === 'steam') return `Запустить игру Steam «${app.name}»`;
  return `Запустить «${app.name}»`;
}

function isExePath(path: string): boolean {
  return /^[a-zA-Z]:\\/.test(path) && /\.exe$/i.test(path);
}

/**
 * Ordered attempts, each target once, at most four.
 * Already running → focus. Then shortcut, Steam client, App Paths, uninstall, game.
 * An explicit exe path is a single attempt (the helper still checks the drive and the source).
 */
export function launchPlan(query: string, apps: CuApp[], windows: CuWindow[]): LaunchStep[] {
  const raw = query.trim().replace(/^["']+|["']+$/g, '');
  if (/^[a-zA-Z]:\\/.test(raw) && /\.exe$/i.test(raw)) {
    if (!/^[cde]:\\/i.test(raw)) return [];
    const base = raw.split('\\').pop()!.replace(/\.exe$/i, '');
    return [{ action: 'launch', kind: 'exe', target: raw, name: base, label: `Запустить «${base}» (${raw})`, via: 'path' }];
  }
  const q = normalizeAppQuery(raw);
  if (!q) return [];
  const ranked = apps
    .map((app) => ({ app, score: appNameScore(raw, app) }))
    .filter((x) => x.score >= 70)
    .sort((a, b) => sourceRank(a.app) - sourceRank(b.app) || b.score - a.score || a.app.name.localeCompare(b.app.name));

  const steps: LaunchStep[] = [];
  const seen = new Set<string>();
  const push = (step: LaunchStep) => {
    const key = `${step.action}:${step.kind}:${step.target.toLowerCase()}`;
    if (seen.has(key) || steps.length >= MAX_STEPS) return;
    seen.add(key);
    steps.push(step);
  };

  const wins = windows.filter((w) => windowMatches(raw, w)).sort((a, b) => rankWindow(raw, b) - rankWindow(raw, a));
  const best = wins[0];
  if (best) push({ action: 'focus', kind: 'focus', target: best.hwnd, name: best.title, label: `Показать уже открытое окно «${best.title}» (${best.process})`, via: 'running' });

  for (const { app } of ranked) {
    if (app.hwnd) push({ action: 'focus', kind: 'focus', target: app.hwnd, name: app.name, label: `Показать уже запущенное «${app.name}»`, via: 'running' });
    if (app.kind === 'steam' && /^\d+$/.test(app.path)) {
      push({ action: 'launch', kind: 'steam', target: app.path, name: app.name, label: launchLabel(app), via: app.source ?? 'steam-game' });
      continue;
    }
    if (app.kind === 'app' || (app.source === 'start-menu' && /\.lnk$/i.test(app.path))) {
      push({ action: 'launch', kind: 'app', target: app.path, name: app.name, label: launchLabel(app), via: app.source ?? 'start-menu' });
      continue;
    }
    if (isExePath(app.path) && /^[cde]:\\/i.test(app.path)) {
      push({ action: 'launch', kind: 'exe', target: app.path, name: app.name, label: launchLabel(app), via: app.source ?? 'registry' });
    }
  }
  return steps;
}

/** Drives the helper is allowed to start an exe from. Null when the query is not a path. */
export function explicitExeIssue(query: string): string | null {
  const raw = query.trim().replace(/^["']+|["']+$/g, '');
  if (!/^[a-zA-Z]:\\/.test(raw) || !/\.exe$/i.test(raw)) return null;
  if (!/^[cde]:\\/i.test(raw)) return 'Запуск exe разрешён только с дисков C:, D: и E:. Укажите путь на одном из этих дисков.';
  return null;
}

export function missingLaunchMessage(name: string): string {
  return `Приложение «${name}» не найдено среди запущенных окон, ярлыков меню «Пуск», реестра Steam (SteamPath / SteamExe) и App Paths. Укажите полный путь к exe на диске C:, D: или E: (например C:\\Program Files (x86)\\Steam\\steam.exe). Этот запуск повторно не выполняется.`;
}

export function failedLaunchMessage(name: string, errors: string[]): string {
  const why = [...new Set(errors.map((e) => e.trim()).filter(Boolean))].slice(0, 3).join('; ');
  return `Не удалось открыть «${name}»${why ? `: ${why}` : ''}. Окно на экране не появилось. Укажите полный путь к exe на диске C:, D: или E:. Не повторяй этот запуск с тем же именем.`;
}

/**
 * A launch counts only when a new titled window appears, or a matching window
 * was minimized and is restored. `procs === null` accepts any new window
 * (Start-menu shortcut or Steam game, whose process name is not known ahead of time).
 */
export function launchedWindow(before: CuWindow[], now: CuWindow[], procs: string[] | null): CuWindow | undefined {
  const prev = new Map(before.map((w) => [w.hwnd, w]));
  const fresh = now.filter((w) => w.title && !prev.has(w.hwnd));
  if (procs && procs.length) {
    const hit = fresh.find((w) => procs.includes(w.process.toLowerCase()));
    if (hit) return hit;
  } else if (fresh[0]) return fresh[0];
  for (const w of now) {
    const old = prev.get(w.hwnd);
    if (!old?.title || !w.title || !old.minimized || w.minimized) continue;
    if (procs && procs.length && !procs.includes(w.process.toLowerCase())) continue;
    return w;
  }
  return undefined;
}

/** null: any new window is enough. A list: only those process names. */
export function expectProcesses(step: LaunchStep): string[] | null {
  if (step.action === 'focus') return null;
  if (step.kind === 'exe') {
    const base = step.target.split(/[/\\]/).pop()?.toLowerCase() ?? '';
    if (base === 'steam.exe') return ['steam.exe', 'steamwebhelper.exe'];
    return base ? [base] : null;
  }
  return null;
}

export function appListTag(app: CuApp): string {
  if (app.kind === 'steam' || app.source === 'steam-game') return ' [игра Steam]';
  if (app.source === 'steam-client') return ' [клиент Steam]';
  if (app.kind === 'running' || app.source === 'running') return ' [запущено]';
  if (app.source === 'app-paths' || app.source === 'uninstall' || app.source === 'shortcut') return ' [установлено]';
  return '';
}
