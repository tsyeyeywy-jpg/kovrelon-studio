import { describe, it, expect } from 'vitest';
import { profileFromShow, buildCompatibleRequest } from '../../src/ollama/capabilities.js';
import { planReasoning, NATIVE_UNAVAILABLE } from '../../src/ollama/reasoning.js';
import { estimateContext, kvCacheBytes, HARDWARE_PRESETS } from '../../src/services/hardware.js';

const show = (o: Record<string, unknown>) => ({ details: { family: 'qwen3' }, model_info: { 'general.architecture': 'qwen3' }, ...o }) as any;
const qwen = profileFromShow(show({ capabilities: ['completion', 'thinking'] }));
const gptoss = profileFromShow({ details: { family: 'gptoss' }, model_info: { 'general.architecture': 'gptoss' }, capabilities: ['completion', 'thinking'] } as any);
const gemma = profileFromShow({ details: { family: 'gemma3' }, model_info: { 'general.architecture': 'gemma3' }, capabilities: ['completion', 'vision'] } as any);
const meta = profileFromShow(show({ capabilities: ['completion'], thinking: { values: [false, 'low', 'high'], default: 'low' } }));

describe('think metadata and family rules', () => {
  it('prefers /api/show thinking metadata', () => {
    expect(meta.thinkStyle).toBe('levels');
    expect(meta.thinkLevels).toEqual(['low', 'high']);
    expect(meta.thinkCanDisable).toBe(true);
    expect(meta.thinkSource).toBe('ollama');
    expect(meta.capabilities).toContain('thinking');
  });
  it('values [false] means no thinking', () => {
    expect(profileFromShow(show({ capabilities: ['completion'], thinking: { values: [false] } })).thinkStyle).toBe('none');
  });
  it('falls back to family rules: gpt-oss levels and cannot disable; qwen3 boolean', () => {
    expect(gptoss).toMatchObject({ thinkStyle: 'levels', thinkCanDisable: false, thinkSource: 'family' });
    expect(qwen).toMatchObject({ thinkStyle: 'boolean', thinkCanDisable: true });
    expect(gemma.thinkStyle).toBe('none');
  });
});

describe('reasoning effort mapping', () => {
  it('boolean models: on/off only, levels differ by budget and app passes', () => {
    expect(planReasoning('off', qwen).think).toBe(false);
    const low = planReasoning('low', qwen);
    expect(low).toMatchObject({ think: true, passes: 0, numPredict: 4096 });
    expect(planReasoning('medium', qwen)).toMatchObject({ think: true, passes: 0, numPredict: 8192 });
    expect(planReasoning('high', qwen).numPredict).toBe(12288);
    expect(planReasoning('off', qwen).numPredict).toBeUndefined();
    expect(planReasoning('ultra', qwen).passes).toBe(1);
    expect(planReasoning('max', qwen).passes).toBe(2);
    expect(planReasoning('max', qwen).notes.join(' ')).toMatch(/в 3 раза дольше/);
  });
  it('level models map to native levels; ultra/max cap at the native top and say so', () => {
    expect(planReasoning('low', gptoss).think).toBe('low');
    expect(planReasoning('medium', gptoss).think).toBe('medium');
    expect(planReasoning('high', gptoss).think).toBe('high');
    const ultra = planReasoning('ultra', gptoss);
    expect(ultra.think).toBe('high');
    expect(ultra.notes.join(' ')).toMatch(/Нативный максимум модели — «high»/);
    const off = planReasoning('off', gptoss);
    expect(off.think).toBe('low');
    expect(off.notes.join(' ')).toMatch(/не отключает/);
    expect(planReasoning('medium', meta).think).toBe('high'); // low and high are equally near medium: ties go up
  });
  it('models without thinking never receive think and get the explicit notice', () => {
    const p = planReasoning('high', gemma);
    expect(p.think).toBeUndefined();
    expect(p.notes).toContain(NATIVE_UNAVAILABLE);
    expect(planReasoning('max', gemma).passes).toBe(2);
  });
  it('compat never sends unsupported parameters', () => {
    const base = { model: 'm', messages: [{ role: 'user' as const, content: 'x' }] };
    expect(buildCompatibleRequest({ ...base, profile: gemma, think: true }).request.think).toBeUndefined();
    expect(buildCompatibleRequest({ ...base, profile: gemma, think: false }).request.think).toBeUndefined();
    const g = buildCompatibleRequest({ ...base, profile: gptoss, think: false });
    expect(g.request.think).toBe('low');
    expect(g.adjustments.join(' ')).toMatch(/не умеет полностью отключать/);
    const bad = buildCompatibleRequest({ ...base, profile: meta, think: 'medium' });
    expect(bad.request.think).toBe('high');
    expect(bad.adjustments.join(' ')).toMatch(/не поддерживается/);
    expect(buildCompatibleRequest({ ...base, profile: qwen, think: 'high' }).request.think).toBe(true);
  });
});

describe('hardware presets and KV estimate', () => {
  const p = profileFromShow({
    details: { family: 'qwen3' },
    model_info: { 'general.architecture': 'qwen3', 'qwen3.block_count': 36, 'qwen3.attention.head_count': 32, 'qwen3.attention.head_count_kv': 8, 'qwen3.attention.key_length': 128, 'qwen3.context_length': 40960 },
    capabilities: ['completion'],
  } as any);
  it('computes f16 KV cache from model geometry', () => {
    // 2 * 36 * 8 * 128 * 8192 * 2 bytes = 1.125 GiB
    expect(kvCacheBytes(p, 8192)).toBe(2 * 36 * 8 * 128 * 8192 * 2);
  });
  it('warns when a context does not fit a 6 GB laptop GPU', () => {
    const rtx4050 = HARDWARE_PRESETS.find((x) => x.id === 'rtx4050-6gb')!;
    const size = 2.5 * 1024 ** 3;
    expect(estimateContext(p, size, 4096, rtx4050).fit).toBe('gpu');
    expect(estimateContext(p, size, 32768, rtx4050).fit).toBe('spill');
    expect(estimateContext(p, size, 65536, rtx4050).exceedsModel).toBe(true);
    expect(estimateContext(gemma, size, 8192, rtx4050).fit).toBe('unknown');
  });
});
