import { sha } from '../projects/workspace.js';
import type { Risk } from './tools.js';
import { z } from 'zod';

const edges = {
  IDLE: ['OBSERVING'],
  OBSERVING: ['PLANNING', 'VALIDATING', 'VERIFYING'],
  PLANNING: ['VALIDATING', 'VERIFYING', 'RECOVERING', 'OBSERVING'],
  VALIDATING: ['WAITING_APPROVAL', 'EXECUTING', 'RECOVERING', 'VERIFYING'],
  WAITING_APPROVAL: ['VALIDATING', 'EXECUTING', 'RECOVERING'],
  EXECUTING: ['VERIFYING', 'RECOVERING'],
  VERIFYING: ['VALIDATING', 'OBSERVING', 'PLANNING', 'RECOVERING', 'COMPLETED'],
  RECOVERING: ['OBSERVING', 'PLANNING', 'VALIDATING', 'VERIFYING'],
  PAUSED: [],
  COMPLETED: [],
  FAILED: [],
  CANCELLED: [],
  NO_PROGRESS: [],
};
export type Phase = keyof typeof edges;
export class NoProgress extends Error {}
export class BudgetExceeded extends Error {}
const terminal = new Set<Phase>(['COMPLETED', 'FAILED', 'CANCELLED', 'NO_PROGRESS']);

export function signature(data: unknown) {
  return sha(
    JSON.stringify(data, (_, v) =>
      v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => a.localeCompare(b))) : v,
    ),
  );
}
export function planKey(plan: string) {
  const words =
    plan
      .toLowerCase()
      .replace(/(?:изучить|проверить|посмотреть|исследовать|inspect|examine|check|review)/gu, 'inspect')
      .replace(/(?:edit|modify|change|изменить|исправить)/gu, 'edit')
      .match(/[\p{L}\p{N}_./-]{3,}/gu) ?? [];
  return signature(
    [
      ...new Set(words.filter((w) => !['then', 'and', 'the', 'затем', 'после', 'потом', 'нужно', 'надо', 'will', 'should'].includes(w))),
    ].sort(),
  );
}
function permissionKey(name: string, args: unknown) {
  if (name === 'run_command') name = 'run_build';
  const { expectedSha: _, ...input } = (args ?? {}) as Record<string, unknown>;
  if (name === 'run_build') {
    input.command = String(input.command).trim();
    input.cwd = input.cwd || '.';
  }
  return signature([name, input]);
}
/** Project calls and desktop observations share a bounded cycle detector. */
export function repeats<T>(history: T[], count: number, equal: (a: T, b: T) => boolean, minPeriod = 1) {
  for (let n = minPeriod; n <= 4; n++) {
    if (history.length < count * n) break;
    const start = history.length - count * n;
    let match = true;
    for (let i = start + n; i < history.length; i++) {
      if (!equal(history[i]!, history[i - n]!)) {
        match = false;
        break;
      }
    }
    if (match) return true;
  }
  return false;
}
export class Runtime {
  phase: Phase = 'IDLE';
  private saved?: Phase;
  private recent: string[] = [];
  private plans: string[] = [];
  private rejected = new Set<string>();
  errors = 0;
  successes = 0;
  lastError = '';
  constructor(
    private limit: number,
    private notify: (phase: Phase, reason?: string) => void,
  ) {}
  move(next: Phase, reason?: string) {
    const current = this.phase;
    if (current === next) return;
    if (terminal.has(current)) throw Error('Задача завершена');
    const valid =
      next === 'FAILED' ||
      next === 'NO_PROGRESS' ||
      next === 'CANCELLED' ||
      next === 'PAUSED' ||
      (current === 'PAUSED' ? next === this.saved : (edges[current] as string[]).includes(next));
    if (!valid) throw Error('Invalid phase ' + current + ' → ' + next);
    if (next === 'PAUSED') this.saved = current;
    this.phase = next;
    this.notify(next, reason);
  }
  resume() {
    if (this.phase === 'PAUSED' && this.saved) this.move(this.saved);
  }
  plan(text: string) {
    this.plans.push(planKey(text));
    if (this.plans.length >= 3 && new Set(this.plans.slice(-3)).size === 1)
      throw new NoProgress('Повтор плана без нового результата. Уточните цель или укажите файл.');
    if (this.plans.length > 8) throw new NoProgress('Исчерпан бюджет перепланирования');
  }
  blocked(name: string, args: unknown) {
    return this.rejected.has(permissionKey(name, args));
  }
  deny(name: string, args: unknown) {
    this.rejected.add(permissionKey(name, args));
  }
  result(name: string, args: unknown, ok: boolean, output: string, changed = false) {
    if (ok) {
      this.errors = 0;
      this.successes++;
      this.lastError = '';
      this.plans = [];
    } else {
      this.errors++;
      this.lastError = output.slice(0, 300);
    }
    const normalized = output.replace(/\d{4}-\d\d-\d\dT[\d:.]+Z/g, '').replace(/\d+(?:\.\d+)?\s*(?:мс|ms)(?!\p{L})/gu, '');
    if (changed) this.recent = [];
    else this.recent.push(signature([name, args, ok, normalized]));
    if (this.recent.length > 12) this.recent.shift();
    if (this.errors >= this.limit) throw new NoProgress('Ошибок подряд ' + this.errors + '. ' + this.lastError);
    const loop = repeats(this.recent, 3, (a, b) => a === b);
    if (loop) throw new NoProgress('Повтор ' + name + ' без изменения результата. Укажите другую цель или способ проверки.');
  }
}
export const permissionSchema = z.enum(['default', 'read_only', 'always_ask', 'custom', 'deny']);
export class PermissionManager {
  private reads = new Set<string>();
  constructor(
    private policy: z.infer<typeof permissionSchema>,
    private legacyRoutine = false,
  ) {}
  decide(name: string, risk: Risk, scope: string) {
    if (this.policy === 'deny' || (risk !== 'safe' && this.policy === 'read_only')) return 'deny';
    if (risk === 'safe') return this.policy === 'always_ask' && !this.reads.has(signature([scope, name])) ? 'ask' : 'allow';
    if (this.legacyRoutine && this.policy === 'default' && risk === 'routine' && !name.startsWith('run_')) return 'allow';
    return 'ask';
  }
  allowRead(name: string, scope: string, risk: Risk) {
    if (risk === 'safe') this.reads.add(signature([scope, name]));
  }
}
const call = z.strictObject({ name: z.string().regex(/^[a-z][\w-]{0,80}$/), arguments: z.record(z.string(), z.unknown()) });
export function jsonCommand(text: string) {
  try {
    const parsed = call.safeParse(
      JSON.parse(
        text
          .trim()
          .replace(/^<tool_call>/, '')
          .replace(/<\/tool_call>$/, ''),
      ),
    );
    return parsed.success ? { function: parsed.data } : null;
  } catch {
    return null;
  }
}
export function cleanReply(text: string) {
  return text.replace(/<think>[\s\S]*?(?:<\/think>|$)/gi, '').trim();
}
export function failureCode(output: string) {
  if (/тайм.?аут|превышено время|timeout/i.test(output)) return 'TIMEOUT';
  if (/недоступен|отклонил|запрещено|DENIED/i.test(output)) return 'DENIED';
  if (/изменён|конфликт/i.test(output)) return 'CONFLICT';
  if (/аргумент|схем/i.test(output)) return 'INVALID_ARGUMENTS';
  return 'TOOL_ERROR';
}
