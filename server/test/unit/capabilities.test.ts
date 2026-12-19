import { describe, it, expect } from 'vitest';
import { profileFromShow, inferCapabilities, buildCompatibleRequest, CapabilityError } from '../../src/ollama/capabilities.js';

describe('capability discovery', () => {
  it('uses the capabilities array from /api/show when present', () => {
    const p = profileFromShow({ capabilities: ['completion', 'vision', 'bogus'], model_info: { 'general.architecture': 'gemma3', 'gemma3.context_length': 131072 }, details: { family: 'gemma3' } });
    expect(p.capabilities).toEqual(['completion', 'vision']);
    expect(p.source).toBe('ollama');
    expect(p.contextLength).toBe(131072);
    expect(p.thinkStyle).toBe('none');
  });
  it('infers conservatively for older Ollama versions', () => {
    expect(inferCapabilities({ template: '{{ if .Tools }}...{{ end }}', model_info: { 'llama.vision.block_count': 8 } }).sort()).toEqual(['completion', 'tools', 'vision']);
    expect(inferCapabilities({ model_info: { 'bert.pooling_type': 1 } })).toEqual(['embedding']);
    expect(inferCapabilities({ template: '{{ .Prompt }}' })).toEqual(['completion']);
  });
  it('user overrides win and are labelled', () => {
    const p = profileFromShow({ capabilities: ['completion'] }, ['completion', 'vision']);
    expect(p.capabilities).toContain('vision');
    expect(p.source).toBe('override');
  });
  it('detects gpt-oss think levels', () => {
    expect(profileFromShow({ capabilities: ['completion', 'thinking'], details: { family: 'gptoss' } }).thinkStyle).toBe('levels');
    expect(profileFromShow({ capabilities: ['completion', 'thinking'], details: { family: 'qwen3' } }).thinkStyle).toBe('boolean');
  });
});

describe('compatibility layer', () => {
  const text = profileFromShow({ capabilities: ['completion'], model_info: { 'general.architecture': 'llama', 'llama.context_length': 8192 } });
  const vision = profileFromShow({ capabilities: ['completion', 'vision'] });
  const gptoss = profileFromShow({ capabilities: ['completion', 'thinking', 'tools'], details: { family: 'gptoss' } });

  it('refuses images on the current turn for non-vision models (no fake analysis)', () => {
    expect(() => buildCompatibleRequest({ model: 'llama3', profile: text, messages: [{ role: 'user', content: 'what is this', images: ['AAA'] }] })).toThrow(CapabilityError);
  });
  it('strips images from older turns with a visible note', () => {
    const r = buildCompatibleRequest({
      model: 'llama3',
      profile: text,
      messages: [
        { role: 'user', content: 'img', images: ['AAA'] },
        { role: 'assistant', content: 'ok' },
        { role: 'user', content: 'next' },
      ],
    });
    expect(r.request.messages[0]!.images).toBeUndefined();
    expect(r.request.messages[0]!.content).toMatch(/не передано/);
    expect(r.adjustments.length).toBe(1);
  });
  it('keeps images for vision models', () => {
    const r = buildCompatibleRequest({ model: 'gemma3', profile: vision, messages: [{ role: 'user', content: 'x', images: ['AAA'] }] });
    expect(r.request.messages[0]!.images).toEqual(['AAA']);
  });
  it('does not send think or tools to models that lack them', () => {
    const r = buildCompatibleRequest({ model: 'llama3', profile: text, messages: [{ role: 'user', content: 'x' }], think: true, tools: [{ type: 'function', function: { name: 'f', description: '', parameters: {} } }] });
    expect(r.request.think).toBeUndefined();
    expect(r.request.tools).toBeUndefined();
    expect(r.adjustments).toHaveLength(2);
  });
  it('maps think:true to a level for gpt-oss', () => {
    expect(buildCompatibleRequest({ model: 'gpt-oss', profile: gptoss, messages: [{ role: 'user', content: 'x' }], think: true }).request.think).toBe('medium');
    expect(buildCompatibleRequest({ model: 'gpt-oss', profile: gptoss, messages: [{ role: 'user', content: 'x' }], think: 'high' }).request.think).toBe('high');
  });
  it('drops unknown options and clamps num_ctx to the model maximum', () => {
    const r = buildCompatibleRequest({ model: 'llama3', profile: text, messages: [{ role: 'user', content: 'x' }], options: { temperature: 0.5, num_ctx: 65536, mirostat_bogus: 1 } as never });
    expect(r.request.options).toEqual({ temperature: 0.5, num_ctx: 8192 });
  });
  it('rejects chat with an embedding-only model', () => {
    const emb = profileFromShow({ capabilities: ['embedding'] });
    expect(() => buildCompatibleRequest({ model: 'nomic', profile: emb, messages: [{ role: 'user', content: 'x' }] })).toThrow(CapabilityError);
  });
});
