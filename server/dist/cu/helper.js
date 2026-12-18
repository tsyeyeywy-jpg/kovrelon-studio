import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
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
export class WindowsHelper {
    available = process.platform === 'win32';
    reason = process.platform === 'win32' ? undefined : 'Computer Use работает только в Windows (нужны UI Automation и PrintWindow)';
    proc = null;
    seq = 0;
    pending = new Map();
    ready = null;
    start() {
        if (this.ready)
            return this.ready;
        const src = HELPER_SOURCE.replace(/'/g, "''");
        const ps = [
            "$ErrorActionPreference='Stop'",
            "$refs = 'UIAutomationClient','UIAutomationTypes','System.Drawing','System.Web.Extensions','WindowsBase','System.Windows.Forms' | ForEach-Object { [System.Reflection.Assembly]::LoadWithPartialName($_).Location }",
            `Add-Type -Path '${src}' -ReferencedAssemblies $refs`,
            '[NexusCu.Host]::Run()',
        ].join('; ');
        const exe = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
        this.ready = new Promise((resolve, reject) => {
            const p = spawn(exe, ['-NoProfile', '-NonInteractive', '-Command', ps], { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
            this.proc = p;
            let buf = '';
            let err = '';
            const t = setTimeout(() => reject(new Error('Помощник Computer Use не запустился за 30 секунд')), 30_000);
            p.stderr.on('data', (d) => (err += d.toString('utf8')).length > 4000 && (err = err.slice(-4000)));
            p.stdout.on('data', (d) => {
                buf += d.toString('utf8');
                let i;
                while ((i = buf.indexOf('\n')) >= 0) {
                    const line = buf.slice(0, i).trim();
                    buf = buf.slice(i + 1);
                    if (!line)
                        continue;
                    let msg;
                    try {
                        msg = JSON.parse(line);
                    }
                    catch {
                        continue;
                    }
                    if (msg.ready)
                        (clearTimeout(t), resolve());
                    else if (typeof msg.id === 'number') {
                        const w = this.pending.get(msg.id);
                        if (!w)
                            continue;
                        this.pending.delete(msg.id);
                        clearTimeout(w.timer);
                        if (msg.ok)
                            w.resolve(msg.result);
                        else
                            w.reject(new Error(msg.error ?? 'ошибка помощника'));
                    }
                }
            });
            p.on('error', (e) => (clearTimeout(t), reject(e)));
            p.on('exit', (code) => {
                clearTimeout(t);
                const e = new Error(`Помощник Computer Use завершился (код ${code})${err ? `: ${err.trim().split('\n').slice(-3).join(' ')}` : ''}`);
                reject(e);
                if (this.proc !== p)
                    return;
                for (const w of this.pending.values())
                    (clearTimeout(w.timer), w.reject(e));
                this.pending.clear();
                this.proc = null;
                this.ready = null;
            });
        });
        return this.ready;
    }
    async call(cmd, timeoutMs = 20_000) {
        if (!this.available)
            throw new Error(this.reason);
        const ready = this.start();
        await ready;
        if (this.ready !== ready || !this.proc)
            throw new Error('Сеанс Computer Use завершён');
        const id = ++this.seq;
        return new Promise((resolve, reject) => {
            const timer = setTimeout(() => (this.pending.delete(id), reject(new Error('Помощник не ответил вовремя'))), timeoutMs);
            this.pending.set(id, { resolve: resolve, reject, timer });
            this.proc.stdin.write(JSON.stringify({ id, ...cmd }) + '\n');
        });
    }
    windows() {
        return this.call({ cmd: 'windows' });
    }
    async snapshot(hwnd, opts) {
        const t0 = Date.now();
        const s = await this.call({ cmd: 'snapshot', hwnd, maxSide: opts.maxSide, image: opts.image, format: opts.format ?? 'png', quality: opts.quality ?? 70 }, 30_000);
        // captureMs from the helper covers UI Automation + PrintWindow; round trip adds JSON over stdio.
        return { ...s, captureMs: s.captureMs ?? Date.now() - t0, at: Date.now() };
    }
    apps() {
        return this.call({ cmd: 'apps' }, 30_000);
    }
    launch(kind, target) {
        return this.call({ cmd: 'launch', kind, target }, 20_000);
    }
    screens() {
        return this.call({ cmd: 'screens' });
    }
    async screen(index, opts) {
        const s = await this.call({ cmd: 'screen', index, maxSide: opts.maxSide, format: opts.format ?? 'png', quality: opts.quality ?? 70 }, 30_000);
        return { ...s, at: Date.now() };
    }
    async alive(hwnd) {
        return this.call({ cmd: 'alive', hwnd }, 5_000);
    }
    pointer() {
        return this.call({ cmd: 'pointer' }, 5_000);
    }
    act(hwnd, action) {
        return this.call({ cmd: 'act', hwnd, action });
    }
    close() {
        const p = this.proc;
        this.proc = null;
        this.ready = null;
        if (!p)
            return;
        for (const pending of this.pending.values()) {
            clearTimeout(pending.timer);
            pending.reject(new Error('Сеанс Computer Use завершён'));
        }
        this.pending.clear();
        try {
            p.stdin?.end();
            p.kill();
        }
        catch {
            /* already gone */
        }
    }
}
//# sourceMappingURL=helper.js.map