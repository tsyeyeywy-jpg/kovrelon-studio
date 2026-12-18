import type { ToolCall } from '../ollama/types.js';

/** Text that arrived in one frame. Tool calls stay in the accumulator until the stream finishes. */
export interface TextDelta {
  content?: string;
  thinking?: string;
}

export interface UsageCounts {
  promptTokens?: number;
  completionTokens?: number;
}

interface ToolBuf {
  id: string;
  name: string;
  args: string;
}

export interface StreamAcc {
  tools: Map<string, ToolBuf>;
  usage: UsageCounts;
}

export function emptyAcc(): StreamAcc {
  return { tools: new Map(), usage: {} };
}

export function pendingToolCalls(acc: StreamAcc): ToolCall[] {
  const out: ToolCall[] = [];
  for (const t of acc.tools.values()) {
    if (!t.name) continue;
    out.push({ function: { name: t.name, arguments: parseArgs(t.args) } });
  }
  acc.tools.clear();
  return out;
}

function parseArgs(raw: string): Record<string, unknown> {
  const t = raw.trim();
  if (!t) return {};
  try {
    const v = JSON.parse(t) as unknown;
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

function num(v: unknown): number | undefined {
  return typeof v === 'number' && Number.isFinite(v) ? v : undefined;
}

/** OpenAI Chat Completions SSE object. `reasoning_content` is thinking, never a tool call. */
export function takeOpenAiChat(acc: StreamAcc, payload: unknown): TextDelta {
  const o = obj(payload);
  const usage = obj(o.usage);
  const p = num(usage.prompt_tokens);
  const c = num(usage.completion_tokens);
  if (p !== undefined) acc.usage.promptTokens = p;
  if (c !== undefined) acc.usage.completionTokens = c;
  const choice = Array.isArray(o.choices) ? obj(o.choices[0]) : {};
  const delta = obj(choice.delta ?? choice.message);
  const out: TextDelta = {};
  if (typeof delta.content === 'string' && delta.content) out.content = delta.content;
  const think = delta.reasoning_content ?? delta.reasoning;
  if (typeof think === 'string' && think) out.thinking = think;
  const calls = Array.isArray(delta.tool_calls) ? delta.tool_calls : [];
  for (const raw of calls) {
    const call = obj(raw);
    const idx = String(call.index ?? call.id ?? acc.tools.size);
    const cur = acc.tools.get(idx) ?? { id: '', name: '', args: '' };
    if (typeof call.id === 'string') cur.id = call.id;
    const fn = obj(call.function);
    if (typeof fn.name === 'string' && fn.name) cur.name = fn.name;
    if (typeof fn.arguments === 'string') cur.args += fn.arguments;
    acc.tools.set(idx, cur);
  }
  return out;
}

/** Anthropic Messages SSE. Thinking deltas stay text; tool_use is a tool call. */
export function takeAnthropic(acc: StreamAcc, event: string, payload: unknown): TextDelta {
  const o = obj(payload);
  const name = event === 'message' && typeof o.type === 'string' ? o.type : event;
  const out: TextDelta = {};
  if (name === 'message_start') {
    const u = obj(obj(o.message).usage);
    const n = num(u.input_tokens);
    if (n !== undefined) acc.usage.promptTokens = n;
  }
  if (name === 'message_delta') {
    const n = num(obj(o.usage).output_tokens);
    if (n !== undefined) acc.usage.completionTokens = n;
  }
  if (name === 'content_block_start') {
    const block = obj(o.content_block);
    if (block.type === 'tool_use' && typeof block.name === 'string') {
      const key = String(o.index ?? block.id ?? acc.tools.size);
      acc.tools.set(key, { id: typeof block.id === 'string' ? block.id : key, name: block.name, args: '' });
    }
  }
  if (name === 'content_block_delta') {
    const d = obj(o.delta);
    if (d.type === 'text_delta' && typeof d.text === 'string' && d.text) out.content = d.text;
    if (d.type === 'thinking_delta' && typeof d.thinking === 'string' && d.thinking) out.thinking = d.thinking;
    if (d.type === 'input_json_delta' && typeof d.partial_json === 'string') {
      const key = String(o.index ?? '');
      const cur = key ? acc.tools.get(key) : undefined;
      if (cur) cur.args += d.partial_json;
    }
  }
  return out;
}

/** Gemini streamGenerateContent JSON. `thought: true` is thinking, not a tool. */
export function takeGemini(acc: StreamAcc, payload: unknown): TextDelta {
  const o = obj(payload);
  const u = obj(o.usageMetadata);
  const p = num(u.promptTokenCount);
  const c = num(u.candidatesTokenCount);
  if (p !== undefined) acc.usage.promptTokens = p;
  if (c !== undefined) acc.usage.completionTokens = c;
  const out: TextDelta = {};
  const cand = Array.isArray(o.candidates) ? obj(o.candidates[0]) : {};
  const parts = Array.isArray(obj(cand.content).parts) ? (obj(cand.content).parts as unknown[]) : [];
  for (const raw of parts) {
    const part = obj(raw);
    if (typeof part.text === 'string' && part.text) {
      if (part.thought === true) out.thinking = (out.thinking ?? '') + part.text;
      else out.content = (out.content ?? '') + part.text;
    }
    const call = obj(part.functionCall);
    if (typeof call.name === 'string' && call.name) {
      const args = call.args && typeof call.args === 'object' ? JSON.stringify(call.args) : '';
      acc.tools.set(`${call.name}:${args}`, { id: call.name, name: call.name, args });
    }
  }
  return out;
}

/** OpenAI Responses SSE. Reasoning text is not a function call. */
export function takeResponses(acc: StreamAcc, payload: unknown): TextDelta {
  const o = obj(payload);
  const type = typeof o.type === 'string' ? o.type : '';
  const out: TextDelta = {};
  if (type === 'response.output_text.delta' && typeof o.delta === 'string' && o.delta) out.content = o.delta;
  if (type === 'response.reasoning_text.delta' && typeof o.delta === 'string' && o.delta) out.thinking = o.delta;
  if (type === 'response.output_item.added') {
    const item = obj(o.item);
    if (item.type === 'function_call' && typeof item.name === 'string') {
      const id = typeof item.id === 'string' ? item.id : typeof item.call_id === 'string' ? item.call_id : item.name;
      acc.tools.set(id, { id, name: item.name, args: typeof item.arguments === 'string' ? item.arguments : '' });
    }
  }
  if (type === 'response.function_call_arguments.delta' && typeof o.item_id === 'string' && typeof o.delta === 'string') {
    const cur = acc.tools.get(o.item_id);
    if (cur) cur.args += o.delta;
  }
  if (type === 'response.function_call_arguments.done' && typeof o.item_id === 'string' && typeof o.arguments === 'string') {
    const cur = acc.tools.get(o.item_id);
    if (cur) cur.args = o.arguments;
  }
  if (type === 'response.completed' || type === 'response.incomplete') {
    const u = obj(obj(o.response).usage);
    const p = num(u.input_tokens);
    const c = num(u.output_tokens);
    if (p !== undefined) acc.usage.promptTokens = p;
    if (c !== undefined) acc.usage.completionTokens = c;
  }
  return out;
}

function obj(v: unknown): Record<string, unknown> {
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
}

/** Ids actually present on a model-list payload. No context length, vision, or price is invented. */
export function readListedModels(payload: unknown): { id: string; label?: string }[] {
  const root = obj(payload);
  const arr = Array.isArray(root.data) ? root.data : Array.isArray(root.models) ? root.models : Array.isArray(payload) ? payload : null;
  if (!arr) throw new Error('ответ не содержит список моделей');
  const out: { id: string; label?: string }[] = [];
  for (const item of arr) {
    const m = obj(item);
    const raw = typeof m.id === 'string' ? m.id : typeof m.name === 'string' ? m.name : '';
    const id = raw.replace(/^models\//, '').trim();
    if (!id) continue;
    const label = typeof m.display_name === 'string' ? m.display_name : typeof m.displayName === 'string' ? m.displayName : typeof m.owned_by === 'string' ? m.owned_by : undefined;
    out.push(label ? { id, label } : { id });
  }
  return out;
}
