/**
 * Anti-loop engine (5.0). Independent of the model: it looks only at what the runtime really did.
 *
 *  - the same action with no visible effect, again and again;
 *  - opening a site that is already open, or activating a window that is already active;
 *  - switching back and forth between the same tabs;
 *  - starting a browser over and over (open → close → open);
 *  - repeating a step that already succeeded;
 *  - repeated reasoning in the model's own stream (see `repetitive`).
 *
 * A detected loop does not just fail: the caller refreshes the observation and gives the model
 * only the current facts. Recovery is bounded (`maxRecoveries`).
 */
export interface LoopEvent {
  tool: string;
  /** Normalized arguments. */
  key: string;
  verdict: 'changed' | 'unchanged' | 'closed' | 'failed' | 'blocked' | 'rejected' | 'info';
  /** Target of the action: url, window id, tab index… */
  target?: string;
  at: number;
}

export interface LoopVerdict {
  loop: boolean;
  kind?: 'no_effect' | 'already_open' | 'already_active' | 'tab_ping_pong' | 'browser_cycle' | 'repeat_done';
  message?: string;
}

const OPEN_TOOLS = new Set(['browser_navigate', 'browser_new_tab']);
const FOCUS_TOOLS = new Set(['computer_focus_window', 'computer_open_window']);

export class LoopGuard {
  private events: LoopEvent[] = [];
  recoveries = 0;
  constructor(readonly maxRecoveries = 3) {}

  reset() {
    this.events = [];
    this.recoveries = 0;
  }

  note(e: Omit<LoopEvent, 'at'>) {
    this.events.push({ ...e, at: Date.now() });
    if (this.events.length > 60) this.events.shift();
  }

  /** Check an action before it runs. */
  check(tool: string, key: string, ctx: { target?: string; currentUrlMatches?: boolean; alreadyActive?: boolean }): LoopVerdict {
    const recent = this.events.slice(-8);
    // Identical calls without effect are refused by the caller's retry counter (settings → retries);
    // here: the same action under different wording, i.e. same tool and target, no effect three times.
    if (ctx.target) {
      const sameTarget = recent.filter((e) => e.tool === tool && e.target === ctx.target);
      if (sameTarget.length >= 3 && sameTarget.slice(-3).every((e) => e.verdict === 'unchanged' || e.verdict === 'failed')) {
        return { loop: true, kind: 'no_effect', message: `Действие ${tool} с этой целью уже 3 раза не дало результата. Не повторяй его: посмотри на экран заново и выбери другой путь, или сообщи пользователю, что не получилось.` };
      }
    }
    if (OPEN_TOOLS.has(tool) && ctx.currentUrlMatches) {
      return { loop: true, kind: 'already_open', message: 'Этот адрес уже открыт в текущей вкладке. Не открывай его снова — читай страницу (browser_read_page / browser_find_element) и переходи к следующему шагу.' };
    }
    if (FOCUS_TOOLS.has(tool) && ctx.alreadyActive && recent.slice(-3).filter((e) => FOCUS_TOOLS.has(e.tool) && e.target === ctx.target).length >= 2) {
      return { loop: true, kind: 'already_active', message: 'Это окно уже активно и уже открыто. Не активируй его снова — выполни следующий шаг задачи.' };
    }
    if (tool === 'browser_switch_tab') {
      const sw = this.events.filter((e) => e.tool === 'browser_switch_tab').slice(-4).map((e) => e.target);
      if (sw.length >= 4 && new Set(sw).size <= 2) {
        return { loop: true, kind: 'tab_ping_pong', message: 'Ты переключаешься между одними и теми же вкладками по кругу. Остановись на нужной вкладке (browser_list_tabs покажет заголовки) и работай в ней.' };
      }
    }
    if (tool === 'browser_open' || tool === 'computer_launch') {
      const starts = this.events.filter((e) => (e.tool === 'browser_open' || (e.tool === 'computer_launch' && e.target === 'browser')) && e.verdict !== 'failed');
      const closes = this.events.filter((e) => e.verdict === 'closed');
      if (ctx.target === 'browser' && starts.length >= 2 && closes.length >= 1) {
        return { loop: true, kind: 'browser_cycle', message: 'Браузер уже запускался несколько раз и закрывался. Не запускай его снова: вызови browser_list_windows и работай с уже открытым окном, либо сообщи пользователю.' };
      }
    }
    const ok = recent.filter((e) => e.tool === tool && e.key === key && e.verdict === 'changed');
    if (ok.length >= 2 && !OPEN_TOOLS.has(tool) && /^(browser_new_tab|computer_launch)$/.test(tool)) {
      return { loop: true, kind: 'repeat_done', message: 'Этот шаг уже выполнен успешно. Не повторяй его — переходи к следующему шагу.' };
    }
    return { loop: false };
  }

  canRecover(): boolean {
    return this.recoveries < this.maxRecoveries;
  }
}

/**
 * Repeated reasoning in a model's stream: the same sentence (≥ 30 chars) three times, or the same
 * ~60-char block three times in the tail. Cheap enough to run on every streamed flush.
 */
export function repetitive(text: string): boolean {
  const tail = text.slice(-4000);
  if (tail.length < 240) return false;
  const sentences = tail.split(/(?<=[.!?…\n])\s+/).map((s) => s.trim().toLowerCase()).filter((s) => s.length >= 30);
  const counts = new Map<string, number>();
  for (const s of sentences) {
    const n = (counts.get(s) ?? 0) + 1;
    if (n >= 3) return true;
    counts.set(s, n);
  }
  // Block repetition without punctuation (models looping on a fragment).
  const probe = tail.slice(-60);
  if (probe.trim().length >= 40) {
    let at = 0;
    let hits = 0;
    while ((at = tail.indexOf(probe, at)) >= 0) {
      hits++;
      at += probe.length;
      if (hits >= 3) return true;
    }
  }
  return false;
}

/** Model text that says it will act next ("Теперь открою…", "Next I will click…") instead of calling a tool. */
export function announcesAction(text: string): boolean {
  const t = text.toLowerCase().replace(/ё/g, 'е');
  if (!t.trim()) return false;
  if (/\?\s*$/.test(t.trim())) return false;
  return /(?<![\p{L}])(теперь|далее|дальше|затем|сейчас|следующ\p{L}*|давай\p{L}*|попробую|открою|нажму|кликну|перейду|введу|напишу|найду|прокручу|переключусь|подожду|let me|next|now i|i will|i'll|then i)(?![\p{L}])/u.test(t);
}

/** Text that hands the turn to the user (login, a question, a confirmation). */
export function asksUser(text: string): boolean {
  const t = text.toLowerCase().replace(/ё/g, 'е').trim();
  if (/\?\s*$/.test(t)) return true;
  return /(войдите|авторизуйтесь|введите пароль|подтвердите|нужен ваш|нужно ваше|выберите|укажите|please sign in|please log in|confirm)/u.test(t);
}

/** "I can't access your computer / the internet" although the tools are right there. */
export function refuses(text: string): boolean {
  const t = text.toLowerCase().replace(/ё/g, 'е');
  return /(не могу|не имею (доступа|возможности)|нет доступа|не умею|не в состоянии|не способен|i can(no|')t|i do not have access|i don't have access|unable to)/u.test(t);
}
