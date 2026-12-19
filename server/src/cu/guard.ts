/** Loop guards for Computer Use: repeats, consecutive errors, cancellable waits. */

export const DEFAULT_MAX_STEPS = 20;
export const DEFAULT_MAX_CONSECUTIVE_ERRORS = 3;
export const REPEAT_LIMIT = 3;

export function callSignature(tool: string, args: Record<string, unknown>) {
  return `${tool}:${JSON.stringify(args)}`;
}

export class ProgressGuard {
  private last = '';
  private repeats = 0;
  private consecutiveErrors = 0;
  steps = 0;
  constructor(readonly maxSteps = DEFAULT_MAX_STEPS, readonly maxConsecutiveErrors = DEFAULT_MAX_CONSECUTIVE_ERRORS, readonly repeatLimit = REPEAT_LIMIT) {}

  beginStep() {
    this.steps++;
    if (this.steps > this.maxSteps) return { stop: true as const, reason: `NO_PROGRESS: достигнут предел шагов (${this.maxSteps})` };
    return { stop: false as const };
  }

  noteCall(sig: string, progressed: boolean) {
    if (sig === this.last && !progressed) this.repeats++;
    else this.repeats = progressed ? 0 : 1;
    this.last = sig;
    if (this.repeats >= this.repeatLimit) return { stop: true as const, reason: 'NO_PROGRESS: один и тот же вызов повторён без изменений' };
    return { stop: false as const };
  }

  noteError() {
    this.consecutiveErrors++;
    if (this.consecutiveErrors >= this.maxConsecutiveErrors) return { stop: true as const, reason: `NO_PROGRESS: ${this.consecutiveErrors} ошибки подряд` };
    return { stop: false as const };
  }

  noteSuccess() {
    this.consecutiveErrors = 0;
  }
}

export function waitCancellable(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(new Error('stopped'));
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

export function repeatedText(prev: string, next: string) {
  const a = prev.trim();
  const b = next.trim();
  return a.length >= 40 && a === b;
}
