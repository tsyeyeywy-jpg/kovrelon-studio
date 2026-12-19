/**
 * Compatibility adapter: some models (or Ollama templates) emit a tool call
 * as text instead of a structured `tool_calls` entry. Recognised formats are
 * generic, not tied to model names:
 *   <tool_call>{"name":…,"arguments":…}</tool_call>            (Hermes-style)
 *   [TOOL_CALLS] [{"name":…,"arguments":…}]                     (bracket tag)
 *   <|python_tag|>{"name":…,"parameters":…}                     (python tag)
 *   <function=name>{…}</function>                               (function tag)
 *   ```json {"name":…,"arguments":…} ```  or a bare JSON object (fenced/bare)
 * Only names from the offered tool list are accepted; the UI labels such calls
 * as "recognised from text".
 */
export interface TextCall {
  name: string;
  arguments: Record<string, unknown>;
}

function parseJsonLoose(s: string): unknown {
  try {
    return JSON.parse(s);
  } catch {
    return undefined;
  }
}

function toCalls(v: unknown, offered: Set<string>): TextCall[] {
  const arr = Array.isArray(v) ? v : [v];
  const out: TextCall[] = [];
  for (const x of arr) {
    if (!x || typeof x !== 'object') continue;
    const o = x as Record<string, unknown>;
    const fn = (o.function && typeof o.function === 'object' ? (o.function as Record<string, unknown>) : o) as Record<string, unknown>;
    const name = typeof fn.name === 'string' ? fn.name : typeof o.tool === 'string' ? (o.tool as string) : undefined;
    let args = fn.arguments ?? fn.parameters ?? o.args ?? o.input ?? {};
    if (typeof args === 'string') args = parseJsonLoose(args) ?? {};
    if (name && offered.has(name) && args && typeof args === 'object' && !Array.isArray(args)) out.push({ name, arguments: args as Record<string, unknown> });
  }
  return out;
}

/** Balanced JSON object/array starting at index i. */
function sliceJson(s: string, i: number): string | null {
  const open = s[i];
  if (open !== '{' && open !== '[') return null;
  const stack: string[] = [];
  let inStr = false;
  for (let k = i; k < s.length; k++) {
    const c = s[k]!;
    if (inStr) {
      if (c === '\\') k++;
      else if (c === '"') inStr = false;
      continue;
    }
    if (c === '"') inStr = true;
    else if (c === '{' || c === '[') stack.push(c);
    else if (c === '}' || c === ']') {
      stack.pop();
      if (!stack.length) return s.slice(i, k + 1);
    }
  }
  return null;
}

export function parseTextToolCalls(content: string, offeredNames: string[]): { calls: TextCall[]; rest: string } {
  const offered = new Set(offeredNames);
  if (!content || !offeredNames.length) return { calls: [], rest: content };
  const calls: TextCall[] = [];
  let rest = content;
  const take = (re: RegExp, get: (m: RegExpExecArray) => unknown) => {
    rest = rest.replace(re, (...m) => {
      const found = toCalls(get(m as unknown as RegExpExecArray), offered);
      if (!found.length) return m[0] as string;
      calls.push(...found);
      return '';
    });
  };
  take(/<tool_call>\s*([\s\S]*?)\s*<\/tool_call>/g, (m) => parseJsonLoose(m[1]!));
  take(/<function=([\w.-]+)>\s*([\s\S]*?)\s*<\/function>/g, (m) => ({ name: m[1], arguments: parseJsonLoose(m[2]!) ?? {} }));
  for (const tag of ['[TOOL_CALLS]', '<|python_tag|>']) {
    const at = rest.indexOf(tag);
    if (at >= 0) {
      const j = rest.slice(at + tag.length).search(/[[{]/);
      const start = j >= 0 ? at + tag.length + j : -1;
      const body = start >= 0 ? sliceJson(rest, start) : null;
      const found = body ? toCalls(parseJsonLoose(body), offered) : [];
      if (found.length) (calls.push(...found), (rest = rest.slice(0, at) + rest.slice(start + body!.length)));
    }
  }
  if (!calls.length) take(/```(?:json|tool_call|tool)?\s*\n?([\s\S]*?)```/g, (m) => parseJsonLoose(m[1]!.trim()));
  if (!calls.length) {
    const t = rest.trim();
    if ((t.startsWith('{') || t.startsWith('[')) && sliceJson(t, 0) === t) {
      const found = toCalls(parseJsonLoose(t), offered);
      if (found.length) (calls.push(...found), (rest = ''));
    }
  }
  return { calls, rest: rest.trim() };
}
