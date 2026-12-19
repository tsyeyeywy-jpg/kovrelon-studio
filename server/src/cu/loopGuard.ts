/**
 * Detects a Computer Use model that is rewriting the same plan instead of calling a tool.
 * A mention of a tool name is not a call. This only looks at the text.
 */
export type LoopReason = 'repeat-sentence' | 'repeat-plan' | 'no-progress' | 'budget';

export interface LoopHit {
  loop: boolean;
  reason: LoopReason | null;
}

const BUDGET = 3200;

export function normalizePlan(text: string): string {
  return text
    .toLowerCase()
    .replace(/ё/g, 'е')
    .replace(/[`*_#>[\]()]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function sentences(text: string): string[] {
  return normalizePlan(text)
    .split(/(?<=[.!?])\s+|\n+/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 28);
}

/** True when the text is spinning: the same sentence, the same plan lines, or a tail copied from earlier. */
export function reasoningLoop(text: string, budget = BUDGET): LoopHit {
  const n = normalizePlan(text);
  if (!n) return { loop: false, reason: null };
  if (n.length >= budget) return { loop: true, reason: 'budget' };
  const counts = new Map<string, number>();
  for (const s of sentences(text)) {
    const c = (counts.get(s) ?? 0) + 1;
    counts.set(s, c);
    if (c >= 3) return { loop: true, reason: 'repeat-sentence' };
  }
  const plan = text
    .split(/\n/)
    .map((l) => l.trim())
    .filter((l) => /^(?:\d+[.)]|[-*•])\s+\S/.test(l))
    .map((l) => normalizePlan(l).replace(/^(?:\d+[.)]|[-*•])\s+/, ''))
    .filter((l) => l.length >= 12);
  const planCounts = new Map<string, number>();
  for (const line of plan) {
    const c = (planCounts.get(line) ?? 0) + 1;
    planCounts.set(line, c);
    if (c >= 3) return { loop: true, reason: 'repeat-plan' };
  }
  if (n.length > 900) {
    const tail = n.slice(-240);
    const head = n.slice(0, -240);
    if (tail.length > 100 && head.includes(tail.slice(0, 160))) return { loop: true, reason: 'no-progress' };
  }
  return { loop: false, reason: null };
}

/** Two generations are the same plan if their openings overlap. */
export function samePlan(a: string, b: string): boolean {
  const x = normalizePlan(a).slice(0, 220);
  const y = normalizePlan(b).slice(0, 220);
  if (x.length < 48 || y.length < 48) return false;
  return x === y || x.includes(y.slice(0, 80)) || y.includes(x.slice(0, 80));
}

/** Sent instead of the repeated plan. Short on purpose: the old plan is not copied back. */
export const LOOP_FORCE =
  'Рассуждение прервано: план повторяется, инструмент не вызван. Название инструмента в тексте не выполняется. Ответь одним вызовом и ничем больше. Окно ещё не открыто — computer_launch или computer_open_window. Окно уже есть — computer_click, computer_type или computer_key. Не пиши план.';
