import type { DB } from '../db.js';
import type { ChatMessage, ToolDefinition } from '../ollama/types.js';

/**
 * Context Engine — token estimates.
 *
 * Ollama has no stable tokenizer endpoint, so Kovrelon estimates tokens from the text and then
 * corrects the estimate with what the model really reported: after every answer Ollama returns
 * `prompt_eval_count` (+ `prompt_eval_cached_count`), and the ratio actual/estimated is kept per
 * model (exponential average). The estimate is only used for budgeting; the numbers shown in the
 * Context Inspector after an answer are Ollama's own counts.
 */

/** Tokens of one image in common vision encoders (Gemma/Qwen-VL class); budgeting only. */
export const IMAGE_TOKENS = 768;
/** Per-message template overhead (role markers, separators). */
const MESSAGE_OVERHEAD = 6;

const CYRILLIC = /[\u0400-\u04FF]/g;
const CJK = /[\u3040-\u30FF\u3400-\u9FFF\uAC00-\uD7AF]/g;

/**
 * Script-aware estimate before calibration. Measured shapes for current tokenizers:
 * Latin/code ≈ 3.6 chars per token, Cyrillic ≈ 2.2, CJK ≈ 1 per character.
 */
export function estimateTextTokens(text: string): number {
  if (!text) return 0;
  const cyr = text.match(CYRILLIC)?.length ?? 0;
  const cjk = text.match(CJK)?.length ?? 0;
  const rest = Math.max(0, text.length - cyr - cjk);
  return Math.ceil(rest / 3.6 + cyr / 2.2 + cjk);
}

export interface TokenBreakdown {
  system: number;
  history: number;
  current: number;
  images: number;
  tools: number;
  total: number;
}

export function estimateToolTokens(tools: ToolDefinition[] | undefined): number {
  if (!tools?.length) return 0;
  // JSON schema renders into the template almost verbatim; punctuation-heavy text ≈ 3 chars per token.
  return Math.ceil(JSON.stringify(tools).length / 3) + tools.length * 4;
}

export function estimateMessageTokens(m: ChatMessage): number {
  let t = estimateTextTokens(m.content ?? '') + MESSAGE_OVERHEAD;
  if (m.thinking) t += estimateTextTokens(m.thinking);
  if (m.tool_calls?.length) t += Math.ceil(JSON.stringify(m.tool_calls).length / 3);
  if (m.images?.length) t += m.images.length * IMAGE_TOKENS;
  return t;
}

/** Breakdown of a request: system prompt, older history, the current (last user) message, images, tools. */
export function breakdown(messages: ChatMessage[], tools?: ToolDefinition[], factor = 1): TokenBreakdown {
  let system = 0;
  let history = 0;
  let current = 0;
  let images = 0;
  const lastUser = messages.map((m) => m.role).lastIndexOf('user');
  messages.forEach((m, i) => {
    const img = (m.images?.length ?? 0) * IMAGE_TOKENS;
    const t = estimateMessageTokens(m) - img;
    images += img;
    if (m.role === 'system') system += t;
    else if (i === lastUser) current += t;
    else history += t;
  });
  const toolT = estimateToolTokens(tools);
  const f = (n: number) => Math.ceil(n * factor);
  const out = { system: f(system), history: f(history), current: f(current), images, tools: f(toolT), total: 0 };
  out.total = out.system + out.history + out.current + out.images + out.tools;
  return out;
}

/** Chars per token for this text under the calibrated estimate (used by older char-based budgets). */
export function charsPerToken(sample: string, factor = 1): number {
  const t = estimateTextTokens(sample) * factor;
  if (!sample || t <= 0) return 3;
  return Math.max(1.2, Math.min(6, sample.length / t));
}

export interface Calibration {
  model: string;
  /** actual tokens / estimated tokens (1 = the estimate was exact). */
  factor: number;
  samples: number;
  updatedAt: number;
}

/** Per-model correction of the estimate, from Ollama's real prompt_eval_count. */
export class CalibrationRepo {
  constructor(private db: DB) {}
  get(model: string): Calibration | null {
    const r = this.db.prepare('SELECT factor, samples, updated_at FROM token_calibration WHERE model = ?').get(model) as { factor: number; samples: number; updated_at: number } | undefined;
    return r ? { model, factor: r.factor, samples: r.samples, updatedAt: r.updated_at } : null;
  }
  factor(model: string): number {
    return this.get(model)?.factor ?? 1;
  }
  /**
   * Record one real measurement. Small prompts are skipped (template overhead dominates them).
   * Returns the new factor.
   */
  record(model: string, estimated: number, actual: number): number {
    if (!(estimated > 200) || !(actual > 0)) return this.factor(model);
    const ratio = Math.max(0.4, Math.min(3, actual / estimated));
    const prev = this.get(model);
    const factor = prev ? prev.factor * 0.7 + ratio * 0.3 : ratio;
    this.db
      .prepare('INSERT INTO token_calibration (model, factor, samples, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(model) DO UPDATE SET factor = excluded.factor, samples = token_calibration.samples + 1, updated_at = excluded.updated_at')
      .run(model, factor, 1, Date.now());
    return factor;
  }
  /** After a context-overflow error the estimate was too low: make it 20% more pessimistic. */
  bump(model: string): number {
    const f = Math.min(3, this.factor(model) * 1.2);
    this.db
      .prepare('INSERT INTO token_calibration (model, factor, samples, updated_at) VALUES (?, ?, 0, ?) ON CONFLICT(model) DO UPDATE SET factor = excluded.factor, updated_at = excluded.updated_at')
      .run(model, f, Date.now());
    return f;
  }
}
