import type { ToolGroup } from '../toolkit/registry.js';

/**
 * Context Engine — smart tool selection.
 *
 * The full file toolset of a chat is 16 definitions ≈ 9 KB of JSON schema (≈3k tokens), plus the
 * Computer Use set ≈ 4 KB. At num_ctx 2048–4096 that alone overflowed the window
 * ("the prompt is longer than the context length…") for a plain «привет». So in the plain chat
 * mode only the tool groups the current message asks for are sent; coding/build modes and project
 * chats keep their full set. During a task the model can ask for more groups with `request_tools`.
 */

export type Intent = 'read' | 'write' | 'document' | 'command' | 'git';

const RX: Record<Intent, RegExp> = {
  write: new RegExp(
    [
      'созда(й|ть|йте)', 'сделай\\s+(файл|папк|проект|сайт|страниц|игр|скрипт|программ)', 'напиши\\s+(код|программ|скрипт|сайт|игр|страниц|функци|класс|файл)', 'сохрани', 'запиши\\s+в\\s+файл',
      'измени', 'исправь', 'отредактир', 'перепиши', 'рефактор', 'удали\\s+(файл|папк)', 'переименуй', 'перемести', 'скопируй',
      'створи', 'зроби\\s+(файл|проєкт|сайт|гру)', 'напиши\\s+(код|програм|скрипт)', 'зміни', 'виправ', 'збережи', 'видали',
      '\\bcreate\\b', '\\bwrite\\s+(a\\s+)?(file|script|program|code|function|class|page|game)', '\\bedit\\b', '\\bfix\\b', '\\bimplement\\b', '\\brefactor\\b', '\\bsave\\b', '\\brename\\b', '\\bdelete\\s+(the\\s+)?file',
      '\\b(html|css)\\b', '\\.(js|ts|tsx|jsx|py|html|css|json|md|cpp|hpp|h|cs|java|rs|go|lua|ps1|bat|cmd)\\b', '(^|\\s)игр[уаы](?=$|[\\s.,!?])',
    ].join('|'),
    'i',
  ),
  read: new RegExp(
    ['прочитай', 'прочти', 'открой\\s+файл', 'покажи\\s+(файл|содерж|папк|структур)', 'что\\s+(в|лежит\\s+в)\\s+(файл|папк|проект)', 'проанализируй\\s+(проект|код|файл)', 'найди\\s+в\\s+(файл|проект|код)', 'файл', 'папк',
      'відкрий\\s+файл', 'покажи\\s+файл',
      '\\bread\\b', '\\bopen\\s+(the\\s+)?file', '\\blist\\s+(the\\s+)?(files|folder|directory)', '\\b(file|folder|directory|project)\\b'].join('|'),
    'i',
  ),
  document: /\b(pdf|docx?|xlsx?|pptx|csv|zip)\b|документ|таблиц[уыа]|отч[её]т|архив|презентац|звіт|\bword\b|\bexcel\b|\breport\b|\bspreadsheet\b|\barchive\b/i,
  command: /запусти|выполни\s+команд|скомпилируй|собери|прогони\s+тест|запусти\s+тест|збери|\b(build|compile|run|npm|npx|pnpm|yarn|pip|cargo|dotnet|cmake|make|msbuild|gradle|pytest|vitest|jest)\b/i,
  git: /\bgit\b|коммит|\bcommit\b|ветк[уаи]|\bbranch\b|pull\s*request|\bpr\b|\bmerge\b|\bdiff\b|гілк/i,
};

const CONTINUE = /^\s*(продолжай|продолжи|дальше|далее|ещё|еще|давай|го|continue|go on|keep going|next|продовжуй|далі)(?=$|[\s.,!?])/i;

export function detectIntents(text: string): Intent[] {
  const t = text.slice(0, 4000);
  const out = (Object.keys(RX) as Intent[]).filter((k) => RX[k].test(t));
  // A document is written as a file; writing a file implies reading the folder first.
  if (out.includes('document') && !out.includes('write')) out.push('write');
  if (out.includes('write') && !out.includes('read')) out.push('read');
  return out;
}

export interface ToolSelection {
  groups: ToolGroup[];
  /** 'all' when the mode/scope keeps its full set. */
  mode: 'all' | 'intent' | 'none' | 'continue';
  intents: Intent[];
  note: string;
}

/**
 * Tool groups for one answer.
 * `modeGroups` is what the chat mode allows; the result is always a subset of it.
 */
export function selectToolGroups(o: {
  text: string;
  chatMode: string;
  scopeKind: 'project' | 'chat';
  modeGroups: ToolGroup[];
  /** The previous answer in this chat used tools (a task is in progress). */
  previousUsedTools: boolean;
  enabled: boolean;
}): ToolSelection {
  if (!o.enabled || o.chatMode !== 'chat' || o.scopeKind === 'project')
    return { groups: o.modeGroups, mode: 'all', intents: [], note: '' };
  const intents = detectIntents(o.text);
  if (!intents.length && o.previousUsedTools && (CONTINUE.test(o.text) || o.text.trim().length < 40))
    return { groups: o.modeGroups, mode: 'continue', intents, note: 'Инструменты: задача продолжается — передан полный набор инструментов режима.' };
  const groups = o.modeGroups.filter((g) => intents.includes(g as Intent));
  if (!groups.length)
    return { groups: [], mode: 'none', intents, note: 'Инструменты: в сообщении нет просьбы работать с файлами — описания инструментов не переданы (экономия контекста). Попросите создать или открыть файл, и они подключатся.' };
  return { groups, mode: 'intent', intents, note: `Инструменты: подключены группы ${groups.join(', ')} по тексту запроса.` };
}

/** Group names a model may request with `request_tools`. */
export const REQUESTABLE: ToolGroup[] = ['read', 'write', 'document', 'command', 'git'];
