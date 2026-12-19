import type { CuRisk } from './policy.js';
import { WindowsRuntime } from './windowsRuntime.js';
export * from './windowsRuntime.js';
export type ComputerConfirm = 'observe' | 'assist' | 'task';

export interface ComputerOptions {
  cursorMs?: number;
  aimMs?: number;
  takeover?: 'wait' | 'pause';
  small?: boolean;
  qwenSide?: number;
  coords?: 'pixels' | 'norm1000';
  openOnly?: string;
  confirm: ComputerConfirm;
  /** Pre-approved applications (process names, lower case). */
  apps: string[];
  maxActions: number;
  maxMinutes: number;
  retries: number;
  maxSide: number;
  format: 'png' | 'jpeg';
  quality: number;
  /** Describes a screenshot for a primary model without vision (optional dedicated vision model). */
  describeImage?: (image: string, signal: AbortSignal) => Promise<{ model: string; text: string }>;
}

export interface ComputerResult {
  done?: boolean;
  stop?: boolean;
  ok: boolean;
  output: string;
  /** Image (base64) to show to the model after the tool result; only for vision models. */
  image?: string;
}
export interface ComputerCallCtx {
  conversationId: string;
  vision: boolean;
  /** Mode and limits for this answer (from settings). `confirm` alone is accepted for 0.8 callers. */
  confirm: ComputerConfirm;
  opts?: ComputerOptions;
  signal: AbortSignal;
  /** Ask the user in the chat (an approval card); resolves false on rejection. */
  approve(text: string, risk: string, reason: string): Promise<boolean>;
  /**
   * False: this message did not ask for desktop control, so the call must not touch
   * the helper or open a session. Undefined: the caller already decided (direct tests).
   */
  desktopRequested?: boolean;
  launchOnly?: boolean;
}

export type Verdict = 'changed' | 'unchanged' | 'closed' | 'failed' | 'blocked' | 'rejected' | 'info';
export interface CuChatAction {
  t: number;
  tool: string;
  label: string;
  window: string | null;
  risk: CuRisk | 'look';
  verdict: Verdict;
  detail: string;
  ms: number;
  hash?: string;
}
export interface CuMetrics {
  snapshots: number;
  captureMsTotal: number;
  lastCaptureMs: number;
  bytesSent: number;
  lastBytes: number;
  imagesSent: number;
  /** Identical image as last time: not sent again (duplicate detection). */
  imagesSkipped: number;
  visionDescriptions: number;
}

import { Execution, observationKey, outcome, type Limits } from './engine.js';
import { sameUrl } from './browsers.js';
export class ChatComputer extends WindowsRuntime {
  legacyActive = () => false;
  private deadlines = new Map<string, NodeJS.Timeout>();
  override finish(id: string) {
    clearTimeout(this.deadlines.get(id));
    this.deadlines.delete(id);
    super.finish(id);
  }
  arm(
    id: string,
    ac: AbortController,
    task: { goal: string; browser?: string | null; keep?: boolean; maxMinutes?: number },
    limits?: Partial<Limits>,
  ) {
    if (this.legacyActive() || this.armed.size) throw Error('Другая задача уже выполняется');
    ac.signal.throwIfAborted();
    this.prepare(id, ac, task);
    const s = this.state(id);
    const e = new Execution(task.goal, limits, () => this.emit('change'));
    s.execution = e;
    const timer = setTimeout(
      () => {
        if (this.armed.get(id) !== ac) return;
        e.feedback = 'Истекло время задачи';
        e.finish('FAILED');
        ac.abort();
      },
      (task.maxMinutes ?? 10) * 60000,
    ).unref();
    this.deadlines.set(id, timer);
    ac.signal.addEventListener(
      'abort',
      () => {
        clearTimeout(timer);
        if (this.deadlines.get(id) === timer) this.deadlines.delete(id);
      },
      { once: true },
    );
    s.motion = null;
    s.shots = [];
    s.actions = 0;
    ac.signal.addEventListener('abort', () => e.finish('CANCELLED'), { once: true });
    this.emit('change');
    return e;
  }

  execution(id: string): Execution | undefined {
    return this.convs.get(id)?.execution;
  }

  async perform(name: string, args: Record<string, unknown>, ctx: ComputerCallCtx): Promise<ComputerResult> {
    const s = this.state(ctx.conversationId);
    const e = this.execution(ctx.conversationId);
    if (!e) return this.call(name, args, ctx);
    if (ctx.signal.aborted || e.terminal) throw Error('stopped');
    if (e.state !== 'PLANNING') return { ok: false, stop: true, output: e.feedback || 'Дождитесь завершения текущего шага.' };
    const before = observationKey(s.last, s.task.url);
    const v = this.validate(name, args);
    e.start(name, v.ok ? v.args : args);
    let rejected = false;
    const approve: ComputerCallCtx['approve'] = async (...a) => {
      const prior = e.state;
      e.transition('WAITING_FOR_USER');
      const yes = await ctx.approve(...a);
      if (!yes) rejected = true;
      if (ctx.signal.aborted || e.terminal) throw Error('stopped');
      e.transition(prior);
      return yes;
    };
    let result: ComputerResult;
    try {
      if (!v.ok) result = { ok: false, output: v.error ?? 'Некорректный вызов' };
      else if (name === 'task_done' && !e.canComplete())
        result = { ok: false, output: 'Нет подтверждённого результата. Проверь цель.' };
      else result = await this.call(name, v.args, { ...ctx, approve });
    } catch (err) {
      if (ctx.signal.aborted) throw err;
      result = { ok: false, output: String((err as Error).message).slice(0, 500) };
    }
    if (ctx.signal.aborted) throw Error('stopped');
    const after = observationKey(s.last, s.task.url);
    if (rejected) result = { ...result, ok: false, stop: true };
    if (args.url && result.ok && !sameUrl(String(s.task.url ?? ''), String(args.url))) {
      result = { ok: false, output: 'WRONG_TARGET: адрес назначения не подтверждён. ' + result.output, stop: true };
      s.task.completed = false;
    }
    const changed = /_(type|click|drag|scroll|key)$/.test(name) ? before !== after : undefined;
    const code = rejected ? 'PERMISSION_DENIED' : outcome(result.ok, result.output.split('\n\n')[0]!, changed);
    e.verify(code, after, s.last?.process, s.last?.title, !rejected && /защищено от захвата/.test(result.output));
    this.writeLog({
      t: new Date().toISOString(),
      tool: name,
      state: e.state,
      outcome: code,
      attempt: e.attemptCount,
      action: e.actionFingerprint,
      observation: after,
    });
    if ((e.state as string) === 'WAITING_FOR_USER')
      return { ...result, ok: false, stop: true, output: result.output + '\n' + e.feedback };
    if ((e.state as string) === 'RECOVERING') {
      this.setPhase(ctx.conversationId, 'recovering');
      const win = s.allowed.get(s.current);
      const check = win ? await this.verifyIdentity(s, win) : null;
      const refresh = win && !check && !s.background ? 'computer_screenshot' : 'computer_status';
      const info = await this.call(refresh, {}, ctx).catch(() => null);
      if (ctx.signal.aborted) throw Error('stopped');
      result = {
        ...result,
        output: result.output.slice(0, 550) + '\n' + e.feedback + '\n' + (info?.output ?? check ?? ''),
        image: info?.image,
      };
      e.transition('PLANNING');
    }
    if (code === 'NO_CHANGE' && !result.output.startsWith('NO_CHANGE'))
      result = { ...result, output: 'NO_CHANGE: результат пока не подтверждён. ' + result.output };
    if (result.done && result.ok) e.finish('COMPLETED');
    return result;
  }
}
