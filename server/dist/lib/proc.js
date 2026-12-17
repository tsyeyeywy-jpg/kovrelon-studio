import { spawn } from 'node:child_process';
import { execFile } from 'node:child_process';
/**
 * Run a program WITHOUT a shell: arguments are passed as an array, so nothing
 * in them is interpreted. Output is capped; the process is killed on abort or
 * timeout.
 */
export function run(cmd, args, opts = {}) {
    const max = opts.maxOutput ?? 2 * 1024 * 1024;
    return new Promise((resolve) => {
        let stdout = '';
        let stderr = '';
        let truncated = false;
        let timedOut = false;
        let aborted = false;
        let child;
        try {
            child = spawn(cmd, args, { cwd: opts.cwd, env: opts.env ?? process.env, shell: false, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
        }
        catch (e) {
            return resolve({ code: -1, stdout: '', stderr: e.message, truncated: false, timedOut: false, aborted: false });
        }
        const kill = () => {
            try {
                child.kill(process.platform === 'win32' ? undefined : 'SIGKILL');
            }
            catch {
                /* gone */
            }
        };
        const timer = opts.timeoutMs ? setTimeout(() => ((timedOut = true), kill()), opts.timeoutMs) : null;
        const onAbort = () => ((aborted = true), kill());
        opts.signal?.addEventListener('abort', onAbort, { once: true });
        if (opts.signal?.aborted)
            onAbort();
        child.stdout.on('data', (d) => {
            const s = d.toString('utf8');
            opts.onStdout?.(s);
            if (stdout.length < max)
                stdout += s;
            else
                truncated = true;
        });
        child.stderr.on('data', (d) => {
            const s = d.toString('utf8');
            opts.onStderr?.(s);
            if (stderr.length < max)
                stderr += s;
            else
                truncated = true;
        });
        if (opts.input !== undefined)
            child.stdin.end(opts.input);
        else
            child.stdin.end();
        child.on('error', (e) => {
            stderr += e.message;
        });
        child.on('close', (code) => {
            if (timer)
                clearTimeout(timer);
            opts.signal?.removeEventListener('abort', onAbort);
            resolve({ code, stdout: stdout.slice(0, max), stderr: stderr.slice(0, max), truncated, timedOut, aborted });
        });
    });
}
const whichCache = new Map();
export function which(cmd) {
    if (whichCache.has(cmd))
        return Promise.resolve(whichCache.get(cmd));
    const finder = process.platform === 'win32' ? 'where' : 'which';
    return new Promise((resolve) => {
        execFile(finder, [cmd], { timeout: 3000, windowsHide: true }, (err, stdout) => {
            const p = err ? null : (stdout.split(/\r?\n/).find(Boolean)?.trim() ?? null);
            whichCache.set(cmd, p);
            resolve(p);
        });
    });
}
export const clearWhichCache = () => whichCache.clear();
//# sourceMappingURL=proc.js.map