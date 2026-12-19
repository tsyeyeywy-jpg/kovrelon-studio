import { createHash } from 'node:crypto';
import { spawn, type ChildProcess } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type {
  CuBrowser,
  CuAction,
  CuActResult,
  CuApp,
  CuHelper,
  CuPointer,
  CuScreen,
  CuSnapshot,
  CuWindow,
  SnapshotOptions,
} from './types.js';

const here = path.dirname(fileURLToPath(import.meta.url));
/** server/assets/cu/NexusCu.cs (same relative place in dist/ and src/). */
export const HELPER_SOURCE = path.resolve(here, '..', '..', 'assets', 'cu', 'NexusCu.cs');

/**
 * Windows helper: Windows PowerShell 5.1 compiles NexusCu.cs with Add-Type and
 * runs it. The process is started only while a Computer Use session needs it
 * and is killed when the session stops, so nothing can be captured afterwards.
 * Constrained Language Mode / AppLocker policies that forbid Add-Type are
 * respected: the helper then reports itself unavailable.
 */
export function dllPath(source: Buffer, local: string) {
  return path.join(local, 'Kovrelon', 'cu', 'NexusCu-' + createHash('sha256').update(source).digest('hex') + '.dll');
}
export class WindowsHelper implements CuHelper {
  private serial = 0;
  private ids = new Map<string, Map<number, number>>();
  readonly available = process.platform === 'win32';
  readonly reason =
    process.platform === 'win32' ? undefined : 'Computer Use работает только в Windows (нужны UI Automation и PrintWindow)';
  private proc: ChildProcess | null = null;
  private seq = 0;
  private pending = new Map<number, { resolve(v: unknown): void; reject(e: Error): void; timer: NodeJS.Timeout }>();
  private ready: Promise<void> | null = null;

  private start(): Promise<void> {
    if (this.ready) return this.ready;
    const src = HELPER_SOURCE.replace(/'/g, "''");
    const ps = [
      "$ErrorActionPreference='Stop'",
      "$refs = 'UIAutomationClient','UIAutomationTypes','System.Drawing','System.Web.Extensions','WindowsBase','System.Windows.Forms' | ForEach-Object { [System.Reflection.Assembly]::LoadWithPartialName($_).Location }",
      `Add-Type -Path '${src}' -ReferencedAssemblies $refs`,
      '[NexusCu.Host]::Run()',
    ].join('; ');
    const exe = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
    this.ready = new Promise((resolve, reject) => {
      const p = spawn(exe, ['-NoProfile', '-NonInteractive', '-Command', ps], {
        windowsHide: true,
        stdio: ['pipe', 'pipe', 'pipe'],
      });
      this.proc = p;
      p.stdin.on('error', () => {
        if (this.proc === p) this.close();
      });
      let buf = '';
      let err = '';
      const t = setTimeout(() => {
        if (this.proc === p) this.close();
        reject(new Error('Помощник Computer Use не запустился за 30 секунд'));
      }, 30_000);
      p.stderr!.on('data', (d: Buffer) => (err += d.toString('utf8')).length > 4000 && (err = err.slice(-4000)));
      p.stdout!.on('data', (d: Buffer) => {
        buf += d.toString('utf8');
        let i;
        while ((i = buf.indexOf('\n')) >= 0) {
          const line = buf.slice(0, i).trim();
          buf = buf.slice(i + 1);
          if (!line) continue;
          let msg: { ready?: boolean; id?: number; ok?: boolean; result?: unknown; error?: string };
          try {
            msg = JSON.parse(line);
          } catch {
            continue;
          }
          if (msg.ready) (clearTimeout(t), resolve());
          else if (typeof msg.id === 'number') {
            const w = this.pending.get(msg.id);
            if (!w) continue;
            this.pending.delete(msg.id);
            clearTimeout(w.timer);
            if (msg.ok) w.resolve(msg.result);
            else w.reject(new Error(msg.error ?? 'ошибка помощника'));
          }
        }
      });
      p.on('error', (e) => (clearTimeout(t), reject(e)));
      p.on('exit', (code) => {
        clearTimeout(t);
        const e = new Error(
          `Помощник Computer Use завершился (код ${code})${err ? `: ${err.trim().split('\n').slice(-3).join(' ')}` : ''}`,
        );
        reject(e);
        if (this.proc !== p) return;
        for (const w of this.pending.values()) (clearTimeout(w.timer), w.reject(e));
        this.pending.clear();
        this.ids.clear();
        this.proc = null;
        this.ready = null;
      });
    });
    return this.ready;
  }

  private async call<T>(cmd: Record<string, unknown>, timeoutMs = 20_000): Promise<T> {
    if (!this.available) throw new Error(this.reason);
    const ready = this.start();
    await ready;
    if (this.ready !== ready || !this.proc) throw new Error('Сеанс Computer Use завершён');
    if (this.pending.size >= 32) throw Error('Очередь помощника переполнена');
    const id = ++this.seq;
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        this.close();
        reject(new Error('TIMEOUT: Помощник не ответил вовремя'));
      }, timeoutMs);
      this.pending.set(id, { resolve: resolve as (v: unknown) => void, reject, timer });
      this.proc!.stdin!.write(JSON.stringify({ id, ...cmd }) + '\n');
    });
  }

  windows() {
    return this.call<CuWindow[]>({ cmd: 'windows' });
  }
  async snapshot(hwnd: string, opts: SnapshotOptions) {
    const t0 = Date.now();
    const s = await this.call<Omit<CuSnapshot, 'at'>>(
      {
        cmd: 'snapshot',
        hwnd,
        maxSide: opts.maxSide,
        image: opts.image,
        format: opts.format ?? 'png',
        quality: opts.quality ?? 70,
        crop: opts.crop ?? null,
        browser: !!opts.browser,
      },
      30_000,
    );
    // captureMs from the helper covers UI Automation + PrintWindow; round trip adds JSON over stdio.
    const ids = new Map<number, number>();
    // UIA indices are private to the last native snapshot. Never expose reusable indices.
    for (const e of s.elements) {
      const raw = e.id;
      e.id = ++this.serial;
      ids.set(e.id, raw);
    }
    if (this.ids.size >= 64) this.ids.clear();
    this.ids.set(hwnd, ids);
    return { ...s, captureMs: s.captureMs ?? Date.now() - t0, at: Date.now() };
  }
  apps() {
    return this.call<CuApp[]>({ cmd: 'apps' }, 30_000);
  }
  launch(kind: 'app' | 'steam' | 'url' | 'settings' | 'exe' | 'focus', target: string) {
    return this.call<CuActResult & { pid?: number; hwnd?: string; focused?: boolean }>({ cmd: 'launch', kind, target }, 20_000);
  }
  screens() {
    return this.call<CuScreen[]>({ cmd: 'screens' });
  }
  async screen(index: number, opts: SnapshotOptions) {
    const s = await this.call<Omit<CuSnapshot, 'at'>>(
      { cmd: 'screen', index, maxSide: opts.maxSide, format: opts.format ?? 'png', quality: opts.quality ?? 70 },
      30_000,
    );
    return { ...s, at: Date.now() };
  }
  async alive(hwnd: string) {
    return this.call<boolean>({ cmd: 'alive', hwnd }, 5_000);
  }
  pointer() {
    return this.call<CuPointer>({ cmd: 'pointer' }, 5_000);
  }
  act(hwnd: string, action: CuAction) {
    const data: Record<string, unknown> = { ...action };
    for (const key of ['element', 'toElement']) {
      if (data[key] === undefined) continue;
      const index = this.ids.get(hwnd)?.get(Number(data[key]));
      if (index === undefined) return Promise.reject(new Error('STALE_ELEMENT'));
      data[key] = index;
    }
    return this.call<CuActResult>({ cmd: 'act', hwnd, action: data });
  }
  probe() {
    return this.call({ cmd: 'probe' });
  }
  grid(hwnd: string) {
    return this.call<string>({ cmd: 'grid', hwnd }, 1200);
  }

  active() {
    return this.call<CuWindow | null>({ cmd: 'active' }, 5_000);
  }
  info(hwnd: string) {
    return this.call<CuWindow>({ cmd: 'info', hwnd }, 5_000);
  }
  winop(hwnd: string, op: string) {
    return this.call({ cmd: 'winop', hwnd, op }, 10_000);
  }
  browsers() {
    return this.call<CuBrowser[]>({ cmd: 'browsers' }, 15_000);
  }
  openBrowser(id: string, url: string | null, newWindow = false) {
    return this.call({ cmd: 'browser', browser: id, url: url ?? '', newWindow }, 20_000);
  }
  browserState(hwnd: string) {
    return this.call({ cmd: 'bstate', hwnd }, 15_000);
  }
  browserTab(hwnd: string, index: number) {
    return this.call({ cmd: 'btab', hwnd, index }, 10_000);
  }
  focused(hwnd: string) {
    return this.call({ cmd: 'focused', hwnd }, 5_000);
  }
  pageText(hwnd: string, maxChars: number) {
    return this.call({ cmd: 'ptext', hwnd, maxChars, all: true }, 45_000);
  }
  close() {
    this.ids.clear();
    const p = this.proc;
    this.proc = null;
    this.ready = null;
    if (!p) return;
    for (const pending of this.pending.values()) {
      clearTimeout(pending.timer);
      pending.reject(new Error('Сеанс Computer Use завершён'));
    }
    this.pending.clear();
    try {
      p.stdin?.end();
      p.kill();
    } catch {
      /* already gone */
    }
  }
}
