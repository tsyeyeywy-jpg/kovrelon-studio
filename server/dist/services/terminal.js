import { WorkspaceError } from '../projects/workspace.js';
import { spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import { newId } from '../lib/ids.js';
import { redact } from '../lib/redact.js';
import { safeEnv } from '../agent/tools.js';
const MAX_BUFFER = 1_500_000;
export function availableShells() {
    if (process.platform !== 'win32')
        return ['sh'];
    const out = ['powershell', 'cmd'];
    const pf = process.env.ProgramFiles ?? 'C:\\Program Files';
    if (fs.existsSync(`${pf}\\PowerShell\\7\\pwsh.exe`))
        out.splice(1, 0, 'pwsh');
    return out;
}
function shellArgv(shell, command) {
    switch (shell) {
        case 'powershell':
        case 'pwsh':
            return {
                exe: shell === 'pwsh' ? 'pwsh.exe' : 'powershell.exe',
                // UTF-8 output so Cyrillic text and compiler messages arrive intact. Execution policy is left as the user configured it.
                args: ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', `[Console]::OutputEncoding=[Text.Encoding]::UTF8; $OutputEncoding=[Text.Encoding]::UTF8; ${command}`],
            };
        case 'cmd':
            return { exe: process.env.ComSpec ?? 'cmd.exe', args: ['/d', '/s', '/c', `"chcp 65001>nul & ${command}"`], verbatim: true };
        default:
            return { exe: '/bin/sh', args: ['-c', command] };
    }
}
class Proc extends EventEmitter {
    info;
    rootId;
    chunks = [];
    size = 0;
    seq = 0;
    child = null;
    constructor(info, rootId) {
        super();
        this.info = info;
        this.rootId = rootId;
    }
    push(stream, text) {
        const c = { seq: ++this.seq, stream, text: redact(text) };
        this.chunks.push(c);
        this.size += text.length;
        while (this.size > MAX_BUFFER && this.chunks.length > 1)
            this.size -= this.chunks.shift().text.length;
        this.emit('chunk', c);
    }
}
export class TerminalService {
    procs = new Map();
    run(ws, wsLabel, shell, command, cwdRel = '.') {
        // The working folder is checked first: a path outside the workspace is refused (403) whatever the shell.
        const cwd = ws.resolve(cwdRel, { mustExist: true });
        if (!fs.statSync(cwd).isDirectory())
            throw new WorkspaceError('invalid', 'Рабочий путь терминала должен быть папкой');
        if (!availableShells().includes(shell))
            throw new Error(`Оболочка ${shell} недоступна на этой системе`);
        const running = [...this.procs.values()].filter((p) => p.info.status === 'running').length;
        if (running >= 8)
            throw new Error('Уже запущено 8 процессов. Остановите какой-нибудь, прежде чем запускать новый.');
        const info = { id: newId(), shell, command, cwd: ws.rel(cwd), wsLabel, startedAt: Date.now(), endedAt: null, code: null, signal: null, status: 'running' };
        const p = new Proc(info, ws.rootId);
        this.procs.set(info.id, p);
        this.gc();
        const { exe, args, verbatim } = shellArgv(shell, command);
        p.push('system', `${shell === 'cmd' ? '>' : shell === 'sh' ? '$' : 'PS>'} ${command}\n`);
        try {
            const child = spawn(exe, args, {
                cwd,
                env: { ...safeEnv(), FORCE_COLOR: '0', NO_COLOR: '1' },
                windowsHide: true,
                windowsVerbatimArguments: verbatim,
                detached: process.platform !== 'win32',
                stdio: ['pipe', 'pipe', 'pipe'],
            });
            p.child = child;
            child.stdout?.on('data', (d) => p.push('stdout', d.toString('utf8')));
            child.stderr?.on('data', (d) => p.push('stderr', d.toString('utf8')));
            child.on('error', (e) => {
                info.status = 'failed';
                info.error = e.message;
                info.endedAt = Date.now();
                p.push('system', `\nНе удалось запустить: ${e.message}\n`);
                p.emit('exit', info);
            });
            child.on('close', (code, signal) => {
                if (info.status === 'failed')
                    return;
                info.code = code;
                info.signal = signal;
                info.endedAt = Date.now();
                if (info.status !== 'killed')
                    info.status = 'exited';
                p.push('system', `\n[${info.status === 'killed' ? 'остановлено' : `код выхода ${code}`} · ${((info.endedAt - info.startedAt) / 1000).toFixed(1)} с]\n`);
                p.emit('exit', info);
            });
        }
        catch (e) {
            info.status = 'failed';
            info.error = e.message;
            info.endedAt = Date.now();
            p.push('system', `Не удалось запустить: ${info.error}\n`);
        }
        return info;
    }
    get(id) {
        return this.procs.get(id) ?? null;
    }
    list() {
        return [...this.procs.values()].map((p) => p.info).sort((a, b) => b.startedAt - a.startedAt);
    }
    input(id, text) {
        const p = this.procs.get(id);
        if (!p?.child?.stdin || p.info.status !== 'running')
            return false;
        p.child.stdin.write(text.endsWith('\n') ? text : `${text}\n`);
        return true;
    }
    /** Stop the process and everything it started (dev servers spawn children). */
    stop(id) {
        const p = this.procs.get(id);
        if (!p?.child || p.info.status !== 'running' || p.child.pid === undefined)
            return false;
        p.info.status = 'killed';
        const pid = p.child.pid;
        if (process.platform === 'win32')
            spawn('taskkill.exe', ['/pid', String(pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' }).on('error', () => p.child?.kill());
        else {
            try {
                process.kill(-pid, 'SIGTERM');
                setTimeout(() => {
                    try {
                        process.kill(-pid, 'SIGKILL');
                    }
                    catch {
                        /* gone */
                    }
                }, 2000).unref();
            }
            catch {
                p.child.kill('SIGKILL');
            }
        }
        return true;
    }
    remove(id) {
        const p = this.procs.get(id);
        if (p?.info.status === 'running')
            this.stop(id);
        return this.procs.delete(id);
    }
    stopRoot(rootId) {
        for (const p of this.procs.values())
            if (p.rootId === rootId && p.info.status === 'running')
                this.stop(p.info.id);
    }
    stopAll() {
        for (const p of this.procs.values())
            if (p.info.status === 'running')
                this.stop(p.info.id);
    }
    gc() {
        const done = [...this.procs.values()].filter((p) => p.info.status !== 'running').sort((a, b) => a.info.startedAt - b.info.startedAt);
        while (done.length > 30)
            this.procs.delete(done.shift().info.id);
    }
}
//# sourceMappingURL=terminal.js.map