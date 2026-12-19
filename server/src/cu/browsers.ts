import type { BrowserId, CuBrowser, CuWindow } from './types.js';

/**
 * Browser detection (5.0). Pure functions: the native helper finds installed browsers and
 * windows; this module decides which browser the user meant and which window belongs to it.
 *
 * Rule: when the user named a browser, only that browser is used. A missing Chrome is reported,
 * never silently replaced by Edge or by the default browser.
 */
export const BROWSER_INFO: Record<BrowserId, { name: string; procs: string[]; chromium: boolean }> = {
  chrome: { name: 'Google Chrome', procs: ['chrome.exe'], chromium: true },
  edge: { name: 'Microsoft Edge', procs: ['msedge.exe'], chromium: true },
  firefox: { name: 'Mozilla Firefox', procs: ['firefox.exe'], chromium: false },
  brave: { name: 'Brave', procs: ['brave.exe'], chromium: true },
  opera: { name: 'Opera', procs: ['opera.exe', 'opera_gx.exe'], chromium: true },
  vivaldi: { name: 'Vivaldi', procs: ['vivaldi.exe'], chromium: true },
};
export const BROWSER_IDS = Object.keys(BROWSER_INFO) as BrowserId[];

/** Top-level browser windows have these classes; pop-ups, DevTools and notifications do not count as "the browser". */
const MAIN_CLASSES = /^(Chrome_WidgetWin_1|MozillaWindowClass)$/;

export function browserOfProcess(process: string | undefined | null): BrowserId | null {
  const p = String(process ?? '').toLowerCase();
  for (const id of BROWSER_IDS) if (BROWSER_INFO[id].procs.includes(p)) return id;
  return null;
}

export function isBrowserWindow(w: Pick<CuWindow, 'process' | 'cls'>): boolean {
  if (!browserOfProcess(w.process)) return false;
  return !w.cls || MAIN_CLASSES.test(w.cls);
}

const B = '(?<![\\p{L}\\p{N}_])';
const E = '(?![\\p{L}\\p{N}_])';
const ASK: [BrowserId, RegExp][] = [
  ['chrome', new RegExp(`${B}(?:google\\s*chrome|chrome|chromium|гугл\\s*хром\\p{L}{0,3}|хром(?:е|ом|а|у)?)${E}`, 'iu')],
  ['edge', new RegExp(`${B}(?:microsoft\\s*edge|ms\\s*edge|edge|эдж\\p{L}{0,2}|едж\\p{L}{0,2}|майкрософт\\s*эдж\\p{L}{0,2})${E}`, 'iu')],
  ['firefox', new RegExp(`${B}(?:mozilla\\s*firefox|firefox|файрфокс\\p{L}{0,2}|фаерфокс\\p{L}{0,2}|фаирфокс\\p{L}{0,2}|мозилл\\p{L}{0,2})${E}`, 'iu')],
  ['brave', new RegExp(`${B}(?:brave|брейв\\p{L}{0,2}|брэйв\\p{L}{0,2})${E}`, 'iu')],
  ['opera', new RegExp(`${B}(?:opera(?:\\s*gx)?|опер(?:а|у|ой|е)(?:\\s*gx)?)${E}`, 'iu')],
  ['vivaldi', new RegExp(`${B}(?:vivaldi|вивальди)${E}`, 'iu')],
];

/** The browser the user named in this message, or null. "гугл" alone is the search site, not Chrome. */
export function requestedBrowser(text: string): BrowserId | null {
  const t = String(text ?? '').replace(/ё/g, 'е');
  let best: { id: BrowserId; at: number } | null = null;
  for (const [id, re] of ASK) {
    const m = re.exec(t);
    if (m && (!best || m.index < best.at)) best = { id, at: m.index };
  }
  return best?.id ?? null;
}

/**
 * The browser window to work with. With `want` set, only windows of that browser qualify.
 * Prefers the window already in use, then the foreground one, then a visible one.
 */
export function pickBrowserWindow(windows: CuWindow[], want: BrowserId | null, current?: string | null): CuWindow | null {
  const cands = windows.filter((w) => w.title && isBrowserWindow(w) && (!want || browserOfProcess(w.process) === want));
  if (!cands.length) return null;
  const score = (w: CuWindow) => (w.hwnd === current ? 100 : 0) + (w.foreground ? 20 : 0) + (w.minimized ? 0 : 10) + (w.maximized ? 2 : 0);
  return [...cands].sort((a, b) => score(b) - score(a))[0]!;
}

/** Which installed browser to start: the named one only; otherwise the default, then any running one. */
export function chooseBrowserToLaunch(installed: CuBrowser[], want: BrowserId | null): { browser: CuBrowser | null; error?: string } {
  if (want) {
    const b = installed.find((x) => x.id === want);
    if (b) return { browser: b };
    const others = installed.map((x) => x.name).join(', ');
    return { browser: null, error: `${BROWSER_INFO[want].name} не найден на этом компьютере${others ? ` (установлены: ${others})` : ''}. Другой браузер без разрешения пользователя не открываю — спроси, какой использовать.` };
  }
  const b = installed.find((x) => x.isDefault) ?? installed.find((x) => x.running) ?? installed[0] ?? null;
  return b ? { browser: b } : { browser: null, error: 'Браузеры не найдены (ни Chrome, ни Edge, ни Firefox, ни другие).' };
}

/**
 * Turn what the model typed into an http(s) URL. Bare domains get https://.
 * Anything else (javascript:, file:, chrome://, data:) is refused.
 */
export function normalizeUrl(raw: string): { ok: true; url: string } | { ok: false; error: string } {
  let s = String(raw ?? '').trim();
  if (!s) return { ok: false, error: 'Пустой адрес' };
  if (/^[a-z][a-z0-9+.-]*:/i.test(s) && !/^https?:\/\//i.test(s)) {
    // "classroom.google.com:443/path" has a colon but is still a host.
    if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+:\d+/i.test(s)) return { ok: false, error: 'Разрешены только адреса http(s) — не javascript:, file:, chrome:// и т. п.' };
  }
  if (!/^https?:\/\//i.test(s)) {
    if (/\s/.test(s) || !/^[\p{L}\p{N}-]+(\.[\p{L}\p{N}-]+)+(:\d+)?([/?#].*)?$/u.test(s)) return { ok: false, error: 'Это не адрес сайта. Для поиска открой https://www.google.com/search?q=…' };
    s = `https://${s}`;
  }
  try {
    const u = new URL(s);
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return { ok: false, error: 'Разрешены только http(s)' };
    if (u.username || u.password) return { ok: false, error: 'Адрес с логином или паролем внутри не открывается' };
    return { ok: true, url: u.toString() };
  } catch {
    return { ok: false, error: 'Неверный адрес' };
  }
}

/** Compare what the address bar shows with a target URL (Chromium hides https:// and a trailing slash). */
export function sameUrl(shown: string, target: string): boolean {
  if(/^http:\/\//i.test(shown.trim()) && /^https:\/\//i.test(target.trim()))return false;
  const k = (x: string) => {
    let s = String(x ?? '').trim();
    if (!s) return '';
    if (!/^[a-z]+:\/\//i.test(s)) s = `https://${s}`;
    try {
      const u = new URL(s);
      // Google adds request identifiers and may convert encoded spaces to plus signs.
      if (/^(www\.)?google\.com$/i.test(u.host) && u.pathname === '/search' && u.searchParams.getAll('q').length === 1) {
        for (const key of ['ved','ei','oq','gs_lcrp','sclient','sourceid','source','ie','iflsig','sca_esv','uact','sxsrf','rlz','sei','aqs','gs_lp']) {
          u.searchParams.delete(key);
        }
        u.searchParams.sort();
      }
      return `${u.host.replace(/^www\./, '')}${u.pathname.replace(/\/+$/, '')}${u.search}${u.hash}`;
    } catch {
      return s.replace(/\/+$/, '');
    }
  };
  const a = k(shown);
  return !!a && a === k(target);
}

export function hostOf(url: string): string {
  try {
    return new URL(/^[a-z]+:\/\//i.test(url) ? url : `https://${url}`).hostname.replace(/^www\./, '');
  } catch {
    return '';
  }
}

/** "Lesson - Google Classroom - Google Chrome" → "Lesson - Google Classroom". */
export function pageTitleFromWindow(title: string, id: BrowserId | null): string {
  const suffix = id ? [` - ${BROWSER_INFO[id].name}`, ` — ${BROWSER_INFO[id].name}`, ' - Google Chrome', ' – Mozilla Firefox', ' — Mozilla Firefox', ' - Personal - Microsoft​ Edge', ' - Microsoft Edge'] : [];
  let t = title;
  for (const s of suffix) if (t.endsWith(s)) t = t.slice(0, -s.length);
  return t.replace(/\s+-\s+(Profile|Профиль)\s+\d+$/i, '').trim();
}
