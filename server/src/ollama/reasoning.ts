import type { ModelProfile } from './capabilities.js';
import type { ThinkSetting } from './types.js';

/**
 * Reasoning effort as the user picks it. Only some of this is native to a
 * model; the rest is done by Kovrelon and is labelled as such:
 *  - native: the `think` value Ollama receives (level, on/off, or nothing);
 *  - passes: extra app-level verification passes (Ultra = 1, Max = 2);
 *  - numPredict: an output cap applied only when the user did not set one.
 * Nothing here claims to make a model smarter; it changes what is requested.
 */
export const REASONING_LEVELS = ['off', 'low', 'medium', 'high', 'ultra', 'max'] as const;
export type ReasoningLevel = (typeof REASONING_LEVELS)[number];

export interface ReasoningPlan {
  level: ReasoningLevel;
  /** Value for Ollama's `think`; undefined = not sent (model default / unsupported). */
  think: ThinkSetting | undefined;
  /** How `think` is controlled for this model. */
  control: 'levels' | 'boolean' | 'none';
  passes: 0 | 1 | 2;
  numPredict?: number;
  notes: string[];
  /** Extra cost hint for the UI. */
  cost: 'lower' | 'normal' | 'higher' | 'much_higher';
}

export const NATIVE_UNAVAILABLE = 'Нативное управление рассуждением недоступно для этой модели.';

const RANK: Record<string, number> = { minimal: 0, low: 1, medium: 2, high: 3, xhigh: 4, max: 5 };
const WANT: Record<ReasoningLevel, number> = { off: -1, low: 1, medium: 2, high: 3, ultra: 4, max: 5 };

/** Pick the model level closest to the wanted rank (never above the highest it has). */
function nearestLevel(levels: string[], want: number): string {
  const ranked = levels.map((l) => ({ l, r: RANK[l] ?? levels.indexOf(l) + 1 }));
  let best = ranked[0]!;
  for (const x of ranked) if (Math.abs(x.r - want) < Math.abs(best.r - want) || (Math.abs(x.r - want) === Math.abs(best.r - want) && x.r > best.r)) best = x;
  return best.l;
}

export function planReasoning(level: ReasoningLevel, profile: ModelProfile, model = 'модель'): ReasoningPlan {
  const notes: string[] = [];
  const passes: ReasoningPlan['passes'] = level === 'ultra' ? 1 : level === 'max' ? 2 : 0;
  const cost: ReasoningPlan['cost'] = level === 'off' || level === 'low' ? 'lower' : level === 'medium' ? 'normal' : level === 'high' ? 'higher' : 'much_higher';
  const numPredict = level === 'off' ? undefined : level === 'low' ? 4096 : level === 'medium' ? 8192 : level === 'high' ? 12288 : 8192;
  let think: ThinkSetting | undefined;
  const control = profile.thinkStyle;

  if (control === 'levels') {
    const levels = profile.thinkLevels?.length ? profile.thinkLevels : ['low', 'medium', 'high'];
    if (level === 'off') {
      if (profile.thinkCanDisable) think = false;
      else {
        think = levels[0]!;
        notes.push(`${model} не отключает рассуждение полностью: будет минимальный уровень «${think}».`);
      }
    } else {
      think = nearestLevel(levels, WANT[level]);
      const top = levels.reduce((a, b) => ((RANK[b] ?? 0) > (RANK[a] ?? 0) ? b : a));
      if ((level === 'ultra' || level === 'max') && think === top && (RANK[top] ?? 0) < WANT[level])
        notes.push(`Нативный максимум модели — «${top}»; сверх него Kovrelon добавляет проверку ответа (${passes} доп. проход${passes > 1 ? 'а' : ''}).`);
    }
  } else if (control === 'boolean') {
    think = level !== 'off';
    if (level !== 'off') notes.push('Модель поддерживает только «вкл/выкл» рассуждения; уровни отличаются лимитом вывода и проверкой приложением.');
  } else {
    think = undefined;
    notes.push(NATIVE_UNAVAILABLE);
    if (passes) notes.push(`Выбранный уровень выполняется только средствами Kovrelon: ${passes} доп. проход${passes > 1 ? 'а' : ''} проверки ответа.`);
  }
  if (numPredict) notes.push(`Лимит вывода ${numPredict} токенов (если num_predict не задан вручную). Это потолок ответа, не уровень мышления модели.`);
  if (level === 'max') notes.push('Максимальный: ответ, затем критика и исправленная версия — примерно в 3 раза дольше; длинные рассуждения занимают контекст (больше памяти KV-кэша).');
  else if (level === 'ultra') notes.push('Сверхвысокий: ответ и проверка с исправлением — примерно в 2 раза дольше.');
  return { level, think, control, passes, numPredict, notes, cost };
}

/** Prompts for the app-level verification workflow (Ultra/Max). */
export const VERIFY_PROMPTS = {
  ultra:
    'Проверь свой предыдущий ответ: найди фактические, логические и кодовые ошибки, пропуски и несоответствия вопросу. Затем выведи ТОЛЬКО итоговый исправленный ответ целиком, без описания проверки. Если ошибок нет, повтори ответ без изменений. Answer in the same language as the original user question.',
  critique:
    'Критически проверь свой предыдущий ответ как строгий рецензент. Перечисли конкретные ошибки, пропуски, неверные утверждения, проблемы в коде и непроверенные допущения. Не переписывай ответ — только список замечаний. Если замечаний нет, так и напиши. Write in the same language as the original user question.',
  revise: 'С учётом замечаний выше напиши итоговый исправленный ответ целиком. Не упоминай процесс проверки. Answer in the same language as the original user question.',
};
