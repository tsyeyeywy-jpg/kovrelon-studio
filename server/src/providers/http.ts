import type { ChatMessage, ChatRequest, ToolCall } from '../ollama/types.js';
import type { ChatChunk } from '../ollama/types.js';
import { OllamaError } from '../ollama/errors.js';
import type { ProviderSpec } from './catalog.js';
import { reasoningField } from './policy.js';
import type { ReasoningLevel } from '../ollama/reasoning.js';
import { emptyAcc, pendingToolCalls, takeAnthropic, takeGemini, takeOpenAiChat, takeResponses } from './parse.js';
import { readFrames } from './sse.js';
import { scrub } from './policy.js';

export interface StreamInput {
  spec: ProviderSpec;
  baseUrl: string;
  model: string;
  key: string | null;
  request: ChatRequest;
  reasoning: ReasoningLevel | undefined;
  signal?: AbortSignal;
  fetchImpl?: typeof fetch;
}

export function endpoint(spec: ProviderSpec, baseUrl: string, model: string): string {
  const base = baseUrl.replace(/\/+$/, '');
  if (spec.adapter === 'anthropic') return `${base}/v1/messages`;
  if (spec.adapter === 'gemini') return `${base}/v1beta/models/${encodeURIComponent(model)}:streamGenerateContent?alt=sse`;
  if (spec.adapter === 'openai-responses') return `${base}/responses`;
  return `${base}/chat/completions`;
}

export function modelsUrl(spec: ProviderSpec, baseUrl: string): string {
  const base = baseUrl.replace(/\/+$/, '');
  if (spec.adapter === 'anthropic') return `${base}/v1/models`;
  if (spec.adapter === 'gemini') return `${base}/v1beta/models`;
  return `${base}/models`;
}

export function authHeaders(spec: ProviderSpec, key: string | null): Record<string, string> {
  const h: Record<string, string> = { 'content-type': 'application/json' };
  if (!key) return h;
  if (spec.auth === 'google') h['x-goog-api-key'] = key;
  else if (spec.auth === 'x-api-key') {
    h['x-api-key'] = key;
    h['anthropic-version'] = '2026-10-21';
  } else h.authorization = `Bearer ${key}`;
  if (spec.adapter === 'anthropic' && !h['anthropic-version']) h['anthropic-version'] = '2026-10-21';
  return h;
}

export function buildBody(spec: ProviderSpec, model: string, req: ChatRequest, reasoning: ReasoningLevel | undefined): { body: Record<string, unknown>; note?: string } {
  const mapped = reasoningField(spec.reasoning, reasoning);
  const temperature = typeof req.options?.temperature === 'number' ? req.options.temperature : undefined;
  if (spec.adapter === 'openai-responses') return { body: responsesBody(model, req, temperature, mapped.body), note: mapped.note };
  if (spec.adapter === 'anthropic') return { body: anthropicBody(model, req, temperature, mapped.body), note: mapped.note };
  if (spec.adapter === 'gemini') return { body: geminiBody(req, temperature, mapped.body), note: mapped.note };
  return { body: chatBody(model, req, temperature), note: mapped.note };
}

function chatBody(model: string, req: ChatRequest, temperature: number | undefined): Record<string, unknown> {
  const body: Record<string, unknown> = { model, messages: toOpenAiMessages(req.messages), stream: true };
  if (temperature !== undefined) body.temperature = temperature;
  if (req.tools?.length) body.tools = req.tools;
  return body;
}

function responsesBody(model: string, req: ChatRequest, temperature: number | undefined, extra?: Record<string, unknown>): Record<string, unknown> {
  const { instructions, input } = toResponsesInput(req.messages);
  const body: Record<string, unknown> = { model, input, stream: true, store: false, ...extra };
  if (instructions) body.instructions = instructions;
  if (temperature !== undefined) body.temperature = temperature;
  const cap = req.options?.num_predict;
  if (typeof cap === 'number' && cap > 0) body.max_output_tokens = cap;
  if (req.tools?.length) {
    body.tools = req.tools.map((t) => ({ type: 'function', name: t.function.name, description: t.function.description, parameters: t.function.parameters, strict: false }));
  }
  return body;
}

function anthropicBody(model: string, req: ChatRequest, temperature: number | undefined, extra?: Record<string, unknown>): Record<string, unknown> {
  const { system, messages } = toAnthropicMessages(req.messages);
  const cap = req.options?.num_predict;
  const body: Record<string, unknown> = {
    model,
    max_tokens: typeof cap === 'number' && cap > 0 ? cap : 4096,
    messages,
    stream: true,
    ...extra,
  };
  if (system) body.system = system;
  if (temperature !== undefined) body.temperature = temperature;
  if (req.tools?.length) {
    body.tools = req.tools.map((t) => ({ name: t.function.name, description: t.function.description, input_schema: t.function.parameters }));
  }
  return body;
}

function geminiBody(req: ChatRequest, temperature: number | undefined, extra?: Record<string, unknown>): Record<string, unknown> {
  const { system, contents } = toGeminiContents(req.messages);
  const generation: Record<string, unknown> = { ...obj(extra?.generationConfig) };
  if (temperature !== undefined) generation.temperature = temperature;
  const cap = req.options?.num_predict;
  if (typeof cap === 'number' && cap > 0) generation.maxOutputTokens = cap;
  const body: Record<string, unknown> = { contents };
  if (system) body.systemInstruction = { parts: [{ text: system }] };
  if (Object.keys(generation).length) body.generationConfig = generation;
  if (req.tools?.length) {
    body.tools = [{ functionDeclarations: req.tools.map((t) => ({ name: t.function.name, description: t.function.description, parameters: t.function.parameters })) }];
  }
  return body;
}

export async function* streamChat(input: StreamInput): AsyncGenerator<ChatChunk> {
  if (!input.baseUrl.trim()) throw new OllamaError('http', 'адрес не задан');
  const built = buildBody(input.spec, input.model, input.request, input.reasoning);
  const fetchImpl = input.fetchImpl ?? fetch;
  const headers = authHeaders(input.spec, input.key);
  let res: Response;
  try {
    res = await fetchImpl(endpoint(input.spec, input.baseUrl, input.model), {
      method: 'POST',
      headers,
      body: JSON.stringify(built.body),
      signal: input.signal,
    });
  } catch (e) {
    if (input.signal?.aborted || (e as Error).name === 'AbortError') throw new OllamaError('aborted', 'Generation stopped by user');
    throw new OllamaError('unreachable', scrub((e as Error).message, input.key ? [input.key] : []));
  }
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new OllamaError('http', scrub(text.slice(0, 400) || `HTTP ${res.status}`, input.key ? [input.key] : []), res.status);
  }
  if (!res.body) throw new OllamaError('bad_response', 'пустой ответ провайдера');
  const acc = emptyAcc();
  let content = '';
  let thinking = '';
  try {
    for await (const frame of readFrames(res.body, input.signal)) {
      if (frame.event === 'done' || frame.data === '[DONE]') break;
      let payload: unknown;
      try {
        payload = JSON.parse(frame.data);
      } catch {
        continue;
      }
      const delta =
        input.spec.adapter === 'anthropic'
          ? takeAnthropic(acc, frame.event, payload)
          : input.spec.adapter === 'gemini'
            ? takeGemini(acc, payload)
            : input.spec.adapter === 'openai-responses'
              ? takeResponses(acc, payload)
              : takeOpenAiChat(acc, payload);
      if (delta.content) content += delta.content;
      if (delta.thinking) thinking += delta.thinking;
      if (delta.content || delta.thinking) {
        yield chunk(input.model, { content: delta.content ?? '', thinking: delta.thinking, tool_calls: undefined }, false);
      }
    }
  } catch (e) {
    if (input.signal?.aborted || (e as Error).name === 'AbortError') throw new OllamaError('aborted', 'Generation stopped by user');
    throw new OllamaError('stream_interrupted', scrub((e as Error).message, input.key ? [input.key] : []));
  }
  if (input.signal?.aborted) throw new OllamaError('aborted', 'Generation stopped by user');
  const tools = pendingToolCalls(acc);
  yield {
    model: input.model,
    created_at: new Date().toISOString(),
    message: { role: 'assistant', content: '', ...(tools.length ? { tool_calls: tools } : {}) },
    done: true,
    ...(acc.usage.promptTokens !== undefined ? { prompt_eval_count: acc.usage.promptTokens } : {}),
    ...(acc.usage.completionTokens !== undefined ? { eval_count: acc.usage.completionTokens } : {}),
  };
  void content;
  void thinking;
}

function chunk(model: string, message: { content: string; thinking?: string; tool_calls?: ToolCall[] }, done: boolean): ChatChunk {
  return { model, created_at: new Date().toISOString(), message: { role: 'assistant', content: message.content, ...(message.thinking ? { thinking: message.thinking } : {}), ...(message.tool_calls ? { tool_calls: message.tool_calls } : {}) }, done };
}

export function toOpenAiMessages(messages: ChatMessage[]): Record<string, unknown>[] {
  const out: Record<string, unknown>[] = [];
  let pending: { id: string; name: string }[] = [];
  let n = 0;
  for (const m of messages) {
    if (m.role === 'system') {
      out.push({ role: 'system', content: m.content });
      continue;
    }
    if (m.role === 'assistant') {
      const calls = (m.tool_calls ?? []).map((c) => {
        const id = `call_${n++}`;
        pending.push({ id, name: c.function.name });
        return { id, type: 'function', function: { name: c.function.name, arguments: JSON.stringify(c.function.arguments ?? {}) } };
      });
      const item: Record<string, unknown> = { role: 'assistant', content: textContent(m) };
      if (calls.length) item.tool_calls = calls;
      out.push(item);
      continue;
    }
    if (m.role === 'tool') {
      const hit = pending.find((p) => p.name === m.tool_name) ?? pending[0];
      pending = hit ? pending.filter((p) => p !== hit) : pending;
      out.push({ role: 'tool', tool_call_id: hit?.id ?? `call_${n++}`, content: m.content });
      continue;
    }
    out.push({ role: 'user', content: textContent(m) });
  }
  return out;
}

function textContent(m: ChatMessage): string | Record<string, unknown>[] {
  if (!m.images?.length) return m.content;
  const parts: Record<string, unknown>[] = [];
  if (m.content) parts.push({ type: 'text', text: m.content });
  for (const img of m.images) parts.push({ type: 'image_url', image_url: { url: `data:image/png;base64,${img}` } });
  return parts;
}

function toResponsesInput(messages: ChatMessage[]): { instructions: string; input: Record<string, unknown>[] } {
  const systems: string[] = [];
  const input: Record<string, unknown>[] = [];
  let pending: { id: string; name: string }[] = [];
  let n = 0;
  for (const m of messages) {
    if (m.role === 'system') {
      systems.push(m.content);
      continue;
    }
    if (m.role === 'assistant') {
      if (m.content.trim()) input.push({ role: 'assistant', content: m.content });
      for (const c of m.tool_calls ?? []) {
        const id = `call_${n++}`;
        pending.push({ id, name: c.function.name });
        input.push({ type: 'function_call', call_id: id, name: c.function.name, arguments: JSON.stringify(c.function.arguments ?? {}) });
      }
      continue;
    }
    if (m.role === 'tool') {
      const hit = pending.find((p) => p.name === m.tool_name) ?? pending[0];
      pending = hit ? pending.filter((p) => p !== hit) : pending;
      input.push({ type: 'function_call_output', call_id: hit?.id ?? `call_${n++}`, output: m.content });
      continue;
    }
    const content: Record<string, unknown>[] = [{ type: 'input_text', text: m.content }];
    for (const img of m.images ?? []) content.push({ type: 'input_image', image_url: `data:image/png;base64,${img}` });
    input.push({ role: 'user', content });
  }
  return { instructions: systems.join('\n\n'), input };
}

function toAnthropicMessages(messages: ChatMessage[]): { system: string; messages: Record<string, unknown>[] } {
  const systems: string[] = [];
  const out: Record<string, unknown>[] = [];
  let pending: { id: string; name: string }[] = [];
  let n = 0;
  for (const m of messages) {
    if (m.role === 'system') {
      systems.push(m.content);
      continue;
    }
    if (m.role === 'assistant') {
      const blocks: Record<string, unknown>[] = [];
      if (m.content.trim()) blocks.push({ type: 'text', text: m.content });
      for (const c of m.tool_calls ?? []) {
        const id = `toolu_${n++}`;
        pending.push({ id, name: c.function.name });
        blocks.push({ type: 'tool_use', id, name: c.function.name, input: c.function.arguments ?? {} });
      }
      if (blocks.length) out.push({ role: 'assistant', content: blocks });
      continue;
    }
    if (m.role === 'tool') {
      const hit = pending.find((p) => p.name === m.tool_name) ?? pending[0];
      pending = hit ? pending.filter((p) => p !== hit) : pending;
      out.push({ role: 'user', content: [{ type: 'tool_result', tool_use_id: hit?.id ?? `toolu_${n++}`, content: m.content }] });
      continue;
    }
    const blocks: Record<string, unknown>[] = [];
    if (m.content) blocks.push({ type: 'text', text: m.content });
    for (const img of m.images ?? []) blocks.push({ type: 'image', source: { type: 'base64', media_type: 'image/png', data: img } });
    out.push({ role: 'user', content: blocks.length ? blocks : m.content });
  }
  return { system: systems.join('\n\n'), messages: out };
}

function toGeminiContents(messages: ChatMessage[]): { system: string; contents: Record<string, unknown>[] } {
  const systems: string[] = [];
  const contents: Record<string, unknown>[] = [];
  let pending: string[] = [];
  for (const m of messages) {
    if (m.role === 'system') {
      systems.push(m.content);
      continue;
    }
    if (m.role === 'assistant') {
      const parts: Record<string, unknown>[] = [];
      if (m.content.trim()) parts.push({ text: m.content });
      for (const c of m.tool_calls ?? []) {
        pending.push(c.function.name);
        parts.push({ functionCall: { name: c.function.name, args: c.function.arguments ?? {} } });
      }
      if (parts.length) contents.push({ role: 'model', parts });
      continue;
    }
    if (m.role === 'tool') {
      const name = m.tool_name || pending.shift() || 'tool';
      contents.push({ role: 'user', parts: [{ functionResponse: { name, response: { result: m.content } } }] });
      continue;
    }
    const parts: Record<string, unknown>[] = [];
    if (m.content) parts.push({ text: m.content });
    for (const img of m.images ?? []) parts.push({ inlineData: { mimeType: 'image/png', data: img } });
    contents.push({ role: 'user', parts: parts.length ? parts : [{ text: m.content }] });
  }
  return { system: systems.join('\n\n'), contents };
}

function obj(v: unknown): Record<string, unknown> {
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
}
