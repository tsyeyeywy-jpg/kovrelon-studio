import type { CuWindow } from './types.js';

/**
 * Stable window identity (5.0).
 *
 * The old tools addressed windows by their position in the last `computer_status` list. That list
 * was rebuilt after launches and actions in a different order (EnumWindows follows the z-order,
 * which changes whenever focus changes), so «окно 2» could silently become another application.
 *
 * Here every top-level window gets an id `wN` for its whole lifetime. The id is bound to the
 * HWND *and* the owning process: Windows reuses HWND values, so a handle that reappears in
 * another process is a new window with a new id. Before each use the caller re-checks the
 * window against a fresh list (`verify`).
 */
export interface WinEntry {
  id: string;
  hwnd: string;
  pid: number;
  process: string;
  exe: string;
  cls: string;
  title: string;
  firstSeen: number;
  lastSeen: number;
}

export type WinRef = string | number | undefined | null;

export type Resolved = { ok: true; win: CuWindow; entry: WinEntry } | { ok: false; error: string };

export type Verification = { ok: true; win: CuWindow } | { ok: false; reason: 'closed' | 'reused'; error: string };

const norm = (s: string) => s.toLowerCase().replace(/ё/g, 'е').replace(/\.exe$/i, '').trim();

export class WindowRegistry {
  private byHwnd = new Map<string, WinEntry>();
  private byId = new Map<string, WinEntry>();
  private seq = 0;

  /** Assign ids to a fresh list. Returns entries in list order. */
  sync(list: CuWindow[], now = Date.now()): WinEntry[] {
    const out: WinEntry[] = [];
    for (const w of list) {
      let e = this.byHwnd.get(w.hwnd);
      if (e && e.pid !== w.pid) {
        // HWND value reused by another process: a different window.
        this.byId.delete(e.id);
        e = undefined;
      }
      if (!e) {
        e = { id: `w${this.seq++}`, hwnd: w.hwnd, pid: w.pid, process: w.process, exe: w.exe ?? '', cls: w.cls ?? '', title: w.title, firstSeen: now, lastSeen: now };
        this.byHwnd.set(w.hwnd, e);
        this.byId.set(e.id, e);
      }
      e.title = w.title;
      e.lastSeen = now;
      if (w.exe) e.exe = w.exe;
      if (w.cls) e.cls = w.cls;
      out.push(e);
    }
    // Keep the table small: windows not seen for 30 minutes are forgotten.
    if (this.byId.size > 300) for (const [id, e] of this.byId) if (now - e.lastSeen > 30 * 60_000) (this.byId.delete(id), this.byHwnd.delete(e.hwnd));
    return out;
  }

  idOf(w: Pick<CuWindow, 'hwnd' | 'pid'>): string | null {
    const e = this.byHwnd.get(w.hwnd);
    return e && e.pid === w.pid ? e.id : null;
  }

  get(id: string): WinEntry | undefined {
    return this.byId.get(id);
  }

  /** "w3", 3, "3" → the id; anything else → null. */
  static parseId(ref: WinRef): string | null {
    if (ref === undefined || ref === null) return null;
    if (typeof ref === 'number') return Number.isInteger(ref) && ref >= 0 ? `w${ref}` : null;
    const m = /^\s*#?w?(\d{1,6})\s*$/i.exec(String(ref));
    return m ? `w${Number(m[1])}` : null;
  }

  /**
   * Resolve a window reference against a fresh list: an id (w3 / 3) or a title / process query.
   * An id that no longer matches the same HWND and process is an error, never another window.
   */
  resolve(ref: WinRef, list: CuWindow[], opts: { title?: string; prefer?: (w: CuWindow) => number } = {}): Resolved {
    this.sync(list);
    const id = WindowRegistry.parseId(ref);
    if (id) {
      const e = this.byId.get(id);
      if (!e) return { ok: false, error: `Окна ${id} нет. Вызови computer_list_windows — идентификаторы вида w3 не меняются, пока окно открыто.` };
      const v = this.verify(e, list);
      if (!v.ok) return { ok: false, error: v.error };
      return { ok: true, win: v.win, entry: e };
    }
    const q = norm(String(opts.title ?? (typeof ref === 'string' ? ref : '')));
    if (!q) return { ok: false, error: 'Нужен идентификатор окна (например w3) или часть заголовка.' };
    const scored = list
      .map((w) => ({ w, s: matchScore(q, w) + (opts.prefer?.(w) ?? 0) }))
      .filter((x) => x.s > 0)
      .sort((a, b) => b.s - a.s);
    const best = scored[0];
    if (!best) return { ok: false, error: `Окно «${String(opts.title ?? ref)}» не найдено. Вызови computer_list_windows.` };
    const e = this.byHwnd.get(best.w.hwnd)!;
    return { ok: true, win: best.w, entry: e };
  }

  /** The same HWND still exists and still belongs to the same process. */
  verify(e: WinEntry, list: CuWindow[]): Verification {
    const w = list.find((x) => x.hwnd === e.hwnd);
    if (!w) return { ok: false, reason: 'closed', error: `Окно ${e.id} «${e.title}» (${e.process}) закрыто. Не действуй в другом окне вместо него: вызови computer_list_windows.` };
    if (w.pid !== e.pid) return { ok: false, reason: 'reused', error: `Окно ${e.id} закрыто, а его дескриптор теперь у другого процесса (${w.process}). Действие отменено.` };
    return { ok: true, win: w };
  }
}

/** Title / process match. 0 = no match. Exact process or title beats a substring; visible beats minimized. */
export function matchScore(q: string, w: CuWindow): number {
  const title = norm(w.title);
  const proc = norm(w.process);
  let s = 0;
  if (proc === q) s = 90;
  else if (title === q) s = 85;
  else if (title.startsWith(q)) s = 70;
  else if (title.includes(q)) s = 60;
  else if (proc.includes(q) && q.length >= 3) s = 50;
  if (!s) return 0;
  if (!w.minimized) s += 5;
  if (w.foreground) s += 3;
  return s;
}

/** One line per window for the model: the id is the only number it should use. */
export function windowLine(e: WinEntry, w: CuWindow, tags: string[]): string {
  const flags = [w.foreground ? 'активно' : '', w.minimized ? 'свёрнуто' : '', w.maximized ? 'развёрнуто' : '', ...tags].filter(Boolean);
  return `${e.id} «${w.title}» (${w.process})${flags.length ? ` — ${flags.join(', ')}` : ''}`;
}
