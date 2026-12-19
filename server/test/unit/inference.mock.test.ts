// Mock tests: they classify error text and compute a context ceiling. They do not load Gemma or talk to CUDA.
import { describe, expect, it } from 'vitest';
import { classifyHttpError } from '../../src/ollama/errors.js';
import { contextCeiling } from '../../src/services/contextBudget.js';
import { isRepeating } from '../../src/services/guard.js';
import { buildCompatibleRequest, profileFromShow } from '../../src/ollama/capabilities.js';

const GB = 1024 ** 3;

describe('[mock] runner crashes and context ceiling', () => {
  it('classifies a llama-server CUDA death separately from a generic HTTP error', () => {
    const e = classifyHttpError(500, 'llama-server process has terminated: exit status 0xc0000409: CUDA error: shared object initialization failed');
    expect(e.kind).toBe('runner_crash');
    expect(e.hint).toMatch(/не перезапускает/);
    expect(classifyHttpError(500, 'model not found').kind).toBe('model_not_found');
  });

  it('caps a 18 GB model on a 12 GB GPU at 2048 and leaves a small model alone', () => {
    const big = contextCeiling({ modelBytes: 18 * GB, vramTotal: 12 * GB, requested: 32768 });
    expect(big.spill).toBe(true);
    expect(big.ctx).toBe(2048);
    expect(big.note).toMatch(/2048/);
    const mild = contextCeiling({ modelBytes: 14 * GB, vramTotal: 12 * GB });
    expect(mild.ctx).toBe(4096);
    const small = contextCeiling({ modelBytes: 5 * GB, vramTotal: 12 * GB, requested: 8192 });
    expect(small.spill).toBe(false);
    expect(small.ctx).toBe(8192);
  });

  it('stops a repeated long span and keeps a short repeated API name', () => {
    const span = 'I will simulate the result of a precise search against the documentation. ';
    expect(isRepeating(span.repeat(4))).toBe(true);
    expect(isRepeating('ID3D12Device::CreateCommittedResource '.repeat(8))).toBe(false);
  });

  it('does not attach an image to a model without vision', () => {
    const profile = profileFromShow({ details: { family: 'qwen3' }, capabilities: ['completion'], model_info: { 'general.architecture': 'qwen3' } } as never);
    expect(() => buildCompatibleRequest({ model: 'qwen3:8b', profile, messages: [{ role: 'user', content: 'look', images: ['abc'] }] })).toThrow(/vision/);
  });
});
