// MOCK TESTS: parsers and policy only. No live cloud account is contacted.
import { describe, expect, it } from 'vitest';
import { parseFrames } from '../../src/providers/sse.js';
import { emptyAcc, pendingToolCalls, readListedModels, takeAnthropic, takeGemini, takeOpenAiChat } from '../../src/providers/parse.js';
import { maySend, menuModels, scrub, type MenuProvider } from '../../src/providers/policy.js';
import { redact } from '../../src/lib/redact.js';

const openaiSse = [
  'data: {"choices":[{"delta":{"content":"Привет"}}]}',
  '',
  'data: {"choices":[{"delta":{"reasoning_content":"думаю"}}]}',
  '',
  'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"c1","function":{"name":"read_file","arguments":"{\\"path\\":\\"a.txt\\"}"}}]}}],"usage":{"prompt_tokens":3,"completion_tokens":5}}',
  '',
  'data: [DONE]',
  '',
].join('\n');

describe('[mock] provider parsers', () => {
  it('parses OpenAI-compatible SSE into content, thinking and one tool call', () => {
    const acc = emptyAcc();
    let content = '';
    let thinking = '';
    for (const frame of parseFrames(openaiSse).frames) {
      if (frame.event === 'done') continue;
      const d = takeOpenAiChat(acc, JSON.parse(frame.data));
      content += d.content ?? '';
      thinking += d.thinking ?? '';
    }
    const tools = pendingToolCalls(acc);
    expect(content).toBe('Привет');
    expect(thinking).toBe('думаю');
    expect(tools).toEqual([{ function: { name: 'read_file', arguments: { path: 'a.txt' } } }]);
    expect(tools.some((t) => JSON.stringify(t).includes('думаю'))).toBe(false);
    expect(acc.usage).toEqual({ promptTokens: 3, completionTokens: 5 });
  });

  it('parses an Anthropic message stream without treating thinking as a tool', () => {
    const acc = emptyAcc();
    const frames = [
      { event: 'content_block_delta', data: JSON.stringify({ type: 'content_block_delta', delta: { type: 'thinking_delta', thinking: 'шаг' } }) },
      { event: 'content_block_delta', data: JSON.stringify({ type: 'content_block_delta', delta: { type: 'text_delta', text: 'ответ' } }) },
      { event: 'content_block_start', data: JSON.stringify({ type: 'content_block_start', index: 2, content_block: { type: 'tool_use', id: 'toolu_1', name: 'list_dir' } }) },
      { event: 'content_block_delta', data: JSON.stringify({ type: 'content_block_delta', index: 2, delta: { type: 'input_json_delta', partial_json: '{"path":"."}' } }) },
      { event: 'message_delta', data: JSON.stringify({ type: 'message_delta', usage: { output_tokens: 4 } }) },
    ];
    let content = '';
    let thinking = '';
    for (const f of frames) {
      const d = takeAnthropic(acc, f.event, JSON.parse(f.data));
      content += d.content ?? '';
      thinking += d.thinking ?? '';
    }
    expect(thinking).toBe('шаг');
    expect(content).toBe('ответ');
    expect(pendingToolCalls(acc)).toEqual([{ function: { name: 'list_dir', arguments: { path: '.' } } }]);
    expect(acc.usage.completionTokens).toBe(4);
  });

  it('parses a Gemini SSE part: thought text stays out of tool calls', () => {
    const acc = emptyAcc();
    const payload = {
      candidates: [{ content: { parts: [{ text: 'мысль', thought: true }, { text: 'итог' }, { functionCall: { name: 'f', args: { x: 1 } } }] } }],
      usageMetadata: { promptTokenCount: 2, candidatesTokenCount: 4 },
    };
    const d = takeGemini(acc, payload);
    expect(d.thinking).toBe('мысль');
    expect(d.content).toBe('итог');
    expect(pendingToolCalls(acc)).toEqual([{ function: { name: 'f', arguments: { x: 1 } } }]);
    expect(acc.usage).toEqual({ promptTokens: 2, completionTokens: 4 });
  });

  it('reads only ids that the list payload actually contains', () => {
    expect(readListedModels({ data: [{ id: 'a', owned_by: 'org' }, { name: 'models/b' }] })).toEqual([{ id: 'a', label: 'org' }, { id: 'b' }]);
  });
});

describe('[mock] provider policy', () => {
  it('redacts a stored key from errors and from the public view', () => {
    const key = 'sk-testkeytestkeytestkey12';
    expect(redact(`authorization: Bearer ${key}`)).not.toContain(key);
    expect(scrub(`provider said ${key} in the body`, [key])).toBe('provider said *** in the body');
    const view = { id: 'openai', name: 'OpenAI', hasKey: true, keySource: 'store' as const };
    expect(JSON.stringify(view)).not.toContain(key);
  });

  it('local_only blocks a cloud send and allows a self-hosted server', () => {
    const cloud = maySend('local_only', { selfHost: false, name: 'OpenAI' });
    const local = maySend('local_only', { selfHost: true, name: 'LM Studio' });
    expect(cloud.ok).toBe(false);
    if (!cloud.ok) expect(cloud.message).toMatch(/только локально/);
    expect(local.ok).toBe(true);
  });

  it('omits a provider that has no configured model', () => {
    const rows: MenuProvider[] = [
      { id: 'openai', spec: 'openai', name: 'OpenAI', group: 'cloud', selfHost: false, enabled: true, testOk: true, listOk: true, models: [], manualModel: '', tools: true },
      { id: 'anthropic', spec: 'anthropic', name: 'Anthropic', group: 'cloud', selfHost: false, enabled: true, testOk: false, listOk: false, models: [], manualModel: 'claude', tools: true },
      { id: 'google', spec: 'google', name: 'Google', group: 'cloud', selfHost: false, enabled: false, testOk: true, listOk: true, models: [{ id: 'gemini' }], manualModel: '', tools: true },
      { id: 'lmstudio', spec: 'lmstudio', name: 'LM Studio', group: 'local', selfHost: true, enabled: true, testOk: true, listOk: false, models: [], manualModel: 'local-model', tools: false },
    ];
    const menu = menuModels(rows);
    expect(menu.cloud.map((m) => m.name)).toEqual([]);
    expect(menu.local.map((m) => m.ref)).toEqual(['prov:lmstudio:local-model']);
  });
});
