import type { ChatMessage, ToolDefinition } from '../ollama/types.js';
import { estimateMessageTokens, estimateToolTokens } from './tokens.js';

/**
 * Context Engine — compaction inside one answer.
 *
 * Between tool rounds the conversation grows by every tool result. Before each round the oldest
 * tool results are shortened to head + tail (steps have a separate display limit), duplicates of the same file read are collapsed, and older screenshots dropped.
 * The system prompt and the user's current message are never touched.
 */

const SHORT_HEAD = 700;
const SHORT_TAIL = 300;

export function promptTokens(messages: ChatMessage[], tools: ToolDefinition[] | undefined, factor = 1): number {
  return Math.ceil((messages.reduce((a, m) => a + estimateMessageTokens(m), 0) + estimateToolTokens(tools)) * factor);
}

export interface CompactResult {
  shortened: number;
  deduplicated: number;
  imagesDropped: number;
  tokens: number;
  fits: boolean;
}

/** Shorten in place until the prompt fits `maxTokens` (estimate × factor). */
export function compactMessages(messages: ChatMessage[], tools: ToolDefinition[] | undefined, maxTokens: number, factor = 1): CompactResult {
  const res: CompactResult = { shortened: 0, deduplicated: 0, imagesDropped: 0, tokens: promptTokens(messages, tools, factor), fits: false };
  if (res.tokens <= maxTokens) return { ...res, fits: true };
  const lastUser = messages.map((m) => m.role).lastIndexOf('user');
  // 1) Identical tool outputs (the same file read twice): keep the newest.
  const seen = new Map<string, number>();
  for (let i = messages.length - 1; i > 0; i--) {
    const m = messages[i]!;
    if (m.role !== 'tool' || m.content.length < 400) continue;
    const key = `${m.tool_name}:${m.content}`;
    if (seen.has(key)) {
      messages[i] = { ...m, content: `[тот же результат ${m.tool_name}, что и в шаге ниже — повтор убран из контекста]` };
      res.deduplicated++;
    } else seen.set(key, i);
  }
  res.tokens = promptTokens(messages, tools, factor);
  if (res.tokens <= maxTokens) return { ...res, fits: true };
  // 2) Older screenshots (all but the newest image message after the current user turn).
  let keptImage = false;
  for (let i = messages.length - 1; i > 0; i--) {
    const m = messages[i]!;
    if (!m.images?.length || i === lastUser) continue;
    if (!keptImage) {
      keptImage = true;
      continue;
    }
    messages[i] = { ...m, images: undefined, content: `${m.content}\n[изображение убрано из контекста, чтобы поместиться]` };
    res.imagesDropped++;
  }
  res.tokens = promptTokens(messages, tools, factor);
  if (res.tokens <= maxTokens) return { ...res, fits: true };
  // 3) Oldest tool results first, the newest two stay whole.
  const toolIdx = messages.map((m, i) => (m.role === 'tool' ? i : -1)).filter((i) => i > 0);
  const shortenable = toolIdx.slice(0, Math.max(0, toolIdx.length - 2));
  for (const i of [...shortenable, ...toolIdx.slice(-2)]) {
    const m = messages[i]!;
    if (m.content.length <= SHORT_HEAD + SHORT_TAIL + 120) continue;
    messages[i] = { ...m, content: `${m.content.slice(0, SHORT_HEAD)}\n… [сокращено Kovrelon: ${m.content.length} симв.; см. шаг инструмента] …\n${m.content.slice(-SHORT_TAIL)}` };
    res.shortened++;
    res.tokens = promptTokens(messages, tools, factor);
    if (res.tokens <= maxTokens) return { ...res, fits: true };
  }
  // 4) Long assistant texts from earlier rounds (never the user's message).
  for (let i = 1; i < messages.length; i++) {
    const m = messages[i]!;
    if (m.role !== 'assistant' || m.content.length < 3000 || i > messages.length - 3) continue;
    messages[i] = { ...m, content: `${m.content.slice(0, 1500)}\n… [сокращено Kovrelon] …\n${m.content.slice(-600)}` };
    res.shortened++;
    res.tokens = promptTokens(messages, tools, factor);
    if (res.tokens <= maxTokens) return { ...res, fits: true };
  }
  return res;
}
