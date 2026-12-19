/**
 * Persistent task state for one desktop task (5.0).
 *
 * The model used to re-read the whole chat after every click and lost track of what was already
 * done (it reopened the browser, refocused the same window, started over). The runtime now keeps
 * a small structured state, updates it after every tool call, and gives the model only this
 * compact summary plus the newest observation.
 */
export type AgentPhase =
  | 'idle'
  | 'observing'
  | 'thinking'
  | 'executing'
  | 'waiting_page'
  | 'waiting_confirmation'
  | 'waiting_user'
  | 'paused_user'
  | 'recovering'
  | 'completed'
  | 'failed';

export const PHASE_LABELS: Record<AgentPhase, string> = {
  idle: 'Ожидание',
  observing: 'Смотрит на экран',
  thinking: 'Думает',
  executing: 'Выполняет действие',
  waiting_page: 'Ждёт загрузки страницы',
  waiting_confirmation: 'Ждёт вашего подтверждения',
  waiting_user: 'Вы работаете мышью — ИИ ждёт',
  paused_user: 'Пауза (вы)',
  recovering: 'Восстановление после ошибки',
  completed: 'Готово',
  failed: 'Ошибка',
};

export interface TaskStep {
  title: string;
  status: 'pending' | 'active' | 'done' | 'failed';
  note?: string;
}

export interface TaskSnapshot {
  goal: string;
  phase: AgentPhase;
  pauseReason: string | null;
  steps: TaskStep[];
  milestones: string[];
  app: string | null;
  windowId: string | null;
  windowTitle: string | null;
  tab: string | null;
  url: string | null;
  lastAction: string | null;
  lastResult: string | null;
  actions: number;
  errors: number;
  permissions: string[];
  startedAt: number;
  completed: boolean;
  summary: string | null;
}

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

export class TaskState {
  goal = '';
  phase: AgentPhase = 'idle';
  pauseReason: string | null = null;
  steps: TaskStep[] = [];
  /** Facts the runtime verified ("Chrome w3 активирован", "Открыта classroom.google.com"). */
  milestones: string[] = [];
  app: string | null = null;
  windowId: string | null = null;
  windowTitle: string | null = null;
  tab: string | null = null;
  url: string | null = null;
  lastAction: string | null = null;
  lastResult: string | null = null;
  actions = 0;
  errors = 0;
  permissions: string[] = [];
  startedAt = Date.now();
  completed = false;
  summary: string | null = null;

  /** New answer. "продолжай" keeps the goal and what was already done. */
  begin(goal: string, keep: boolean) {
    const g = goal.replace(/\s+/g, ' ').trim();
    if (!keep || !this.goal) {
      this.goal = clip(g, 400);
      this.steps = [];
      this.milestones = [];
      this.errors = 0;
      this.summary = null;
      this.lastAction = null;
      this.lastResult = null;
      this.tab = null;
      this.url = null;
      this.windowId = null;
      this.windowTitle = null;
      this.app = null;
    }
    this.completed = false;
    this.actions = 0;
    this.startedAt = Date.now();
    this.phase = 'observing';
    this.pauseReason = null;
  }

  setPlan(steps: string[]) {
    this.steps = steps.map((t) => clip(t.trim(), 120)).filter(Boolean).slice(0, 12).map((title, i) => ({ title, status: i === 0 ? 'active' : 'pending' }));
  }

  /** Mark the active step (or the step with this number, 1-based) done and activate the next. */
  stepDone(n?: number, note?: string): TaskStep | null {
    if (n !== undefined && (!Number.isInteger(n) || n < 1 || n > this.steps.length)) return null;
    const idx = n !== undefined ? n - 1 : this.steps.findIndex((s) => s.status === 'active' || s.status === 'pending');
    const s = this.steps[idx];
    if (!s || s.status === 'done') return null;
    s.status = 'done';
    if (note) s.note = clip(note, 160);
    const next = this.steps.find((x) => x.status === 'pending');
    if (next && !this.steps.some((x) => x.status === 'active')) next.status = 'active';
    return s;
  }

  next(): TaskStep | undefined {
    return this.steps.find((s) => s.status === 'active') ?? this.steps.find((s) => s.status === 'pending');
  }

  pendingSteps(): number {
    return this.steps.filter((s) => s.status === 'pending' || s.status === 'active').length;
  }

  milestone(text: string) {
    const t = clip(text, 140);
    if (this.milestones[this.milestones.length - 1] === t) return;
    this.milestones.push(t);
    if (this.milestones.length > 30) this.milestones.shift();
  }

  record(label: string, ok: boolean, result: string) {
    this.lastAction = clip(label, 160);
    this.lastResult = clip(result.replace(/\s+/g, ' '), 200);
    if (!ok) this.errors++;
  }

  finish(summary: string) {
    this.completed = true;
    this.summary = clip(summary, 600);
    const incomplete = /не удалось|невозможно|не выполнен|не получилось|нужен вход|отклон|ошибк|failed|unable/i.test(summary);
    for (const s of this.steps) {
      if (incomplete && s.status === 'active') s.status = 'failed';
      else if (!incomplete && s.status !== 'failed') s.status = 'done';
    }
    this.phase = 'completed';
  }

  /** Short, model-facing summary. Kept under ~900 characters on purpose (small models). */
  compact(): string {
    const lines = ['СОСТОЯНИЕ ЗАДАЧИ (обновляется Kovrelon после каждого шага):'];
    if (this.goal) lines.push(`Цель: ${clip(this.goal, 240)}`);
    if (this.steps.length) {
      lines.push(`План: ${this.steps.map((s, i) => `${s.status === 'done' ? '✓' : s.status === 'active' ? '▶' : s.status === 'failed' ? '✗' : '·'}${i + 1} ${s.title}`).join('; ')}`);
    }
    if (this.milestones.length) lines.push(`Уже сделано и проверено: ${this.milestones.slice(-8).join('; ')}`);
    const where = [this.windowId ? `окно ${this.windowId}${this.windowTitle ? ` «${clip(this.windowTitle, 60)}»` : ''}${this.app ? ` (${this.app})` : ''}` : '', this.tab ? `вкладка «${clip(this.tab, 60)}»` : '', this.url ? `адрес ${clip(this.url, 100)}` : ''].filter(Boolean);
    if (where.length) lines.push(`Сейчас: ${where.join(', ')}`);
    if (this.lastAction) lines.push(`Последнее действие: ${this.lastAction} → ${this.lastResult ?? ''}`);
    if (this.errors) lines.push(`Ошибок: ${this.errors}`);
    const nx = this.next();
    lines.push(nx ? `Следующий шаг: ${nx.title}. Не повторяй выполненное.` : 'Не повторяй выполненное. Выбери следующее действие к цели или вызови task_done, если цель достигнута.');
    return lines.join('\n');
  }

  snapshot(): TaskSnapshot {
    return {
      goal: this.goal,
      phase: this.phase,
      pauseReason: this.pauseReason,
      steps: this.steps.map((s) => ({ ...s })),
      milestones: this.milestones.slice(-12),
      app: this.app,
      windowId: this.windowId,
      windowTitle: this.windowTitle,
      tab: this.tab,
      url: this.url,
      lastAction: this.lastAction,
      lastResult: this.lastResult,
      actions: this.actions,
      errors: this.errors,
      permissions: [...this.permissions],
      startedAt: this.startedAt,
      completed: this.completed,
      summary: this.summary,
    };
  }
}
