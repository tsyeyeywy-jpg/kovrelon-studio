/** Loop guards for Computer Use: repeats, consecutive errors, cancellable waits. */
export const DEFAULT_MAX_STEPS = 20;
export const DEFAULT_MAX_CONSECUTIVE_ERRORS = 3;
export const REPEAT_LIMIT = 3;
export function callSignature(tool, args) {
    return `${tool}:${JSON.stringify(args)}`;
}
export class ProgressGuard {
    maxSteps;
    maxConsecutiveErrors;
    repeatLimit;
    last = '';
    repeats = 0;
    consecutiveErrors = 0;
    steps = 0;
    constructor(maxSteps = DEFAULT_MAX_STEPS, maxConsecutiveErrors = DEFAULT_MAX_CONSECUTIVE_ERRORS, repeatLimit = REPEAT_LIMIT) {
        this.maxSteps = maxSteps;
        this.maxConsecutiveErrors = maxConsecutiveErrors;
        this.repeatLimit = repeatLimit;
    }
    beginStep() {
        this.steps++;
        if (this.steps > this.maxSteps)
            return { stop: true, reason: `NO_PROGRESS: достигнут предел шагов (${this.maxSteps})` };
        return { stop: false };
    }
    noteCall(sig, progressed) {
        if (sig === this.last && !progressed)
            this.repeats++;
        else
            this.repeats = progressed ? 0 : 1;
        this.last = sig;
        if (this.repeats >= this.repeatLimit)
            return { stop: true, reason: 'NO_PROGRESS: один и тот же вызов повторён без изменений' };
        return { stop: false };
    }
    noteError() {
        this.consecutiveErrors++;
        if (this.consecutiveErrors >= this.maxConsecutiveErrors)
            return { stop: true, reason: `NO_PROGRESS: ${this.consecutiveErrors} ошибки подряд` };
        return { stop: false };
    }
    noteSuccess() {
        this.consecutiveErrors = 0;
    }
}
export function waitCancellable(ms, signal) {
    return new Promise((resolve, reject) => {
        if (signal.aborted)
            return reject(new Error('stopped'));
        const t = setTimeout(() => {
            signal.removeEventListener('abort', onAbort);
            resolve();
        }, Math.max(0, ms));
        const onAbort = () => {
            clearTimeout(t);
            reject(new Error('stopped'));
        };
        signal.addEventListener('abort', onAbort, { once: true });
    });
}
export function repeatedText(prev, next) {
    const a = prev.trim();
    const b = next.trim();
    return a.length >= 40 && a === b;
}
//# sourceMappingURL=guard.js.map