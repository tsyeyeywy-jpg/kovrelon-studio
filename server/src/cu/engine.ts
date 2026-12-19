import { repeats, type Phase } from '../agent/runtime.js';
import { createHash } from 'node:crypto';
import { normalizeUrl } from './browsers.js';
import type { CuSnapshot } from './types.js';

const graph = {
  IDLE: ['PLANNING'],
  PLANNING: ['ACTION_READY', 'WAITING_FOR_USER', 'RECOVERING', 'COMPLETED'],
  ACTION_READY: ['EXECUTING', 'RECOVERING'],
  EXECUTING: ['OBSERVING', 'WAITING_FOR_USER'],
  OBSERVING: ['VERIFYING', 'WAITING_FOR_USER'],
  VERIFYING: ['RECOVERING', 'PLANNING', 'COMPLETED', 'WAITING_FOR_USER'],
  RECOVERING: ['PLANNING', 'WAITING_FOR_USER'],
  WAITING_FOR_USER: ['PLANNING', 'EXECUTING', 'OBSERVING'],
  CANCELLED: [],
  FAILED: [],
  COMPLETED: [],
};
export type ExecutionState = keyof typeof graph;
export const defaults = {
  failures: 2,
  stagnant: 3,
  recoveries: 2,
  strategies: 3,
  retries: 2,
  reasoningTokens: 768,
  timeoutMs: 90000,
};
export type Limits = typeof defaults;
export type Outcome =
  | 'SUCCESS'
  | 'NO_CHANGE'
  | 'WRONG_TARGET'
  | 'TIMEOUT'
  | 'PERMISSION_DENIED'
  | 'STALE_ELEMENT'
  | 'APPLICATION_CRASHED'
  | 'UNKNOWN_FAILURE';
const digest = (v: unknown) => createHash('sha256').update(JSON.stringify(v)).digest('hex').slice(0, 24);

function canonical(value: unknown, key = ''): unknown {
  if (Array.isArray(value)) return value.map((v) => canonical(v));
  if (value && typeof value === 'object')
    return Object.fromEntries(
      Object.entries(value)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([k, v]) => [k, canonical(v, k)]),
    );
  if (typeof value === 'string') {
    if (key === 'url') {
      const u = normalizeUrl(value);
      if (u.ok) return u.url;
    }
    if (/^(keys|app|direction|button|window|title)$/.test(key))
      return value
        .trim()
        .toLowerCase()
        .replace(/\s*\+\s*/g, '+');
    if (/^(x2?|y2?|element|amount|ms)$/.test(key) && /^-?\d+$/.test(value)) return Number(value);
  }
  return value;
}
export function actionKey(name: string, args: Record<string, unknown>) {
  if (args.url && /^(browser_navigate|browser_new_tab|computer_launch)$/.test(name)) name = 'navigate';
  const a = name === 'computer_click' ? { button: 'left', double: false, ...args } : args;
  return digest([name, canonical(a)]);
}
export function observationKey(s?: CuSnapshot & { grid?: string }, url?: string) {
  return digest([
    s?.hwnd,
    s?.title,
    url,
    s?.grid ?? s?.png,
    s?.elements.map((e) => [e.role, e.name, e.value, e.enabled, e.state, e.rect]),
  ]);
}
export function outcome(ok: boolean, output: string, changed?: boolean): Outcome {
  if (!ok) {
    if (/stale|устарел|нет в последнем снимке/i.test(output)) return 'STALE_ELEMENT';
    if (/timeout|время ожидания|не появил|вовремя|тайм-аут/i.test(output)) return 'TIMEOUT';
    if (/permission_denied|отклонил|не разрешил|доступ запрещ|защищено от захвата/i.test(output)) return 'PERMISSION_DENIED';
    if (/wrong_target|другому|вкладку сменил|не совпада|фокус/i.test(output)) return 'WRONG_TARGET';
    if (/crashed|завершилось|окно закрыто/i.test(output)) return 'APPLICATION_CRASHED';
    if (!/no_change|без изменений/i.test(output)) return 'UNKNOWN_FAILURE';
  }
  return changed === false || /NO_CHANGE|видимых изменений нет/.test(output) ? 'NO_CHANGE' : 'SUCCESS';
}

export class Execution {
  state: ExecutionState = 'IDLE';
  readonly limits: Limits;
  readonly startedAt = Date.now();
  readonly history: { at: number; state: ExecutionState; tool: string; reason?: string; outcome?: Outcome }[] = [];
  private samples: { action: string; observation: string; failed: boolean }[] = [];
  private stagnant = 0;
  private failures = 0;
  actionFingerprint = '';
  observationFingerprint = '';
  targetApplication = '';
  targetWindow = '';
  attemptCount = 0;
  lastSuccessfulAction = '';
  lastProgressTimestamp = Date.now();
  toolErrorCount = 0;
  recoveryCount = 0;
  missing = 0;
  repairCount = 0;
  lastAction = '';
  lastObservation: Outcome | undefined;
  progressScore = 0;
  feedback = '';
  private acted = false;
  canComplete() {
    const requiresAction =
      /\b(open|launch|switch|type|navigate|press|close|scroll|move|drag|click|enter)\b|откр(ой|ыть)|запуст|нажм|введи|перейд|переключ|напечата|кликни|прокрут|перетащ|закрой/iu.test(
        this.currentGoal,
      );
    return !!this.lastSuccessfulAction && this.lastObservation === 'SUCCESS' && (!requiresAction || this.acted);
  }
  constructor(
    readonly currentGoal: string,
    limits: Partial<Limits> = {},
    private notify: () => void = () => {},
  ) {
    this.limits = { ...defaults, ...limits };
    this.transition('PLANNING');
  }
  get terminal() {
    return !graph[this.state].length;
  }
  transition(next: ExecutionState) {
    if (this.terminal || (!['CANCELLED', 'FAILED'].includes(next) && !(graph[this.state] as string[]).includes(next)))
      throw Error('Invalid transition ' + this.state + ' → ' + next);
    this.state = next;
    this.history.push({ at: Date.now(), state: next, tool: this.lastAction, reason: next==='RECOVERING'||next==='FAILED' ? this.feedback : undefined, outcome: this.lastObservation });
    if (this.history.length > 80) this.history.shift();
    this.notify();
  }
  finish(state: 'FAILED' | 'CANCELLED' | 'COMPLETED') {
    if (!this.terminal) this.transition(state);
  }
  noCall(reason = 'Модель не выбрала действие') {
    this.missing++;
    this.feedback = reason + ' · повторов ' + Math.min(this.missing,this.limits.retries) + '/' + this.limits.retries;

    if (this.missing > this.limits.retries) {
      this.finish('FAILED');
      return false;
    }
    this.repairCount++;
    this.transition('RECOVERING');
    this.feedback += '. Верни один вызов с аргументами по схеме без плана.';
    this.transition('PLANNING');
    return true;
  }
  start(name: string, args: Record<string, unknown>) {
    this.lastAction = name;
    this.actionFingerprint = actionKey(name, args);
    this.attemptCount++;
    if (this.missing) this.feedback = '';
    this.missing = 0;
    this.transition('ACTION_READY');
    this.transition('EXECUTING');
  }
  verify(result: Outcome, observation: string, app = '', win = '', lockedTarget = false) {
    if (this.terminal) return;
    if (this.state === 'EXECUTING') this.transition('OBSERVING');
    this.targetApplication = app;
    this.targetWindow = win;
    this.lastObservation = result;
    this.transition('VERIFYING');
    const failed = result !== 'SUCCESS';
    const sample = { action: this.actionFingerprint, observation, failed };
    this.samples.push(sample);
    if (this.samples.length > 32) this.samples.shift();
    const cycle = repeats(this.samples, 2, (x,y) => x.action===y.action && x.observation===y.observation, 2);
    const changed = observation !== this.observationFingerprint;
    this.observationFingerprint = observation;
    const progress = !failed && changed && !cycle && !this.lastAction.startsWith('task_');
    this.progressScore = progress ? 1 : 0;
    if (
      !failed &&
      /^(computer_(?:click|move_mouse|type|key|scroll|drag|launch|close_window|focus_window|resize_window|move_window)|browser_(?:navigate|new_tab|click|type|scroll|switch_tab|go_back|go_forward|reload))$/.test(
        this.lastAction,
      )
    )
      this.acted = true;
    if (progress) {
      this.lastProgressTimestamp = Date.now();
      this.lastSuccessfulAction = this.lastAction;
      this.stagnant = this.failures = this.recoveryCount = 0;
      this.feedback = '';
    } else this.stagnant++;
    if (failed) {
      this.toolErrorCount++;
      this.failures++;
    }
    const l = this.limits;
    if (result === 'PERMISSION_DENIED' && !lockedTarget) {
      this.feedback = 'Нет разрешения. Продолжение возможно только по указанию пользователя.';
      this.transition('WAITING_FOR_USER');
      return;
    }
    if (
      cycle ||
      this.stagnant >= l.stagnant ||
      this.failures >= l.stagnant ||
      (failed &&
        this.samples.slice(-Math.max(l.failures, this.stagnant)).filter((x) => x.failed && x.action === sample.action).length >=
          l.failures) ||
      result === 'STALE_ELEMENT'
    ) {
      this.transition('RECOVERING');
      this.recoveryCount++;
      this.failures = this.stagnant = 0;
      const strategy = Math.floor((this.recoveryCount - 1) / l.recoveries);
      if (this.recoveryCount >= l.recoveries * l.strategies || this.toolErrorCount >= l.recoveries * l.strategies * l.stagnant) {
        this.feedback = 'Нет прогресса. Проверьте целевое окно и доступ к нему.';
        this.transition('WAITING_FOR_USER');
        return;
      }
      this.feedback = [
        'Проверь окно, обнови снимок и найди элемент заново.',
        'Проверь фокус. Попробуй координаты свежего снимка вместо UI Automation.',
        'Используй клавиатуру или browser_navigate для перехода по адресу.',
      ][Math.min(strategy, 2)]!;
      return;
    }
    this.transition('PLANNING');
  }
  compact() {
    return {
      goal: this.currentGoal.slice(0, 500),
      current_state: this.state,
      last_action: this.lastAction,
      last_observation: this.lastObservation,
      next_action: this.feedback,
      attempts: this.attemptCount,
    };
  }
  publicStatus() {
    const phase:Phase=this.state==='ACTION_READY'?'VALIDATING':this.state==='WAITING_FOR_USER'?
      (this.feedback.startsWith('Нет прогресса')?'NO_PROGRESS':'WAITING_APPROVAL'):this.state;
    return {
      phase,
      startedAt:this.startedAt,
      ...this.compact(),
      targetWindow: this.targetWindow,
      targetApplication: this.targetApplication,
      toolErrorCount: this.toolErrorCount,
      lastProgressTimestamp: this.lastProgressTimestamp,
      lastSuccessfulAction: this.lastSuccessfulAction,
      progressScore: this.progressScore,
      actionFingerprint: this.actionFingerprint,
      observationFingerprint: this.observationFingerprint,
      repairCount: this.repairCount,
      recoveryCount: this.recoveryCount,
      history: this.history.slice(-24),
    };
  }
}
