import { describe, expect, it } from 'vitest';
import { claimsDesktopUnavailable, computerSystemPrompt } from '../../src/cu/prompt.js';
import { assessComputerUse, suggestComputerModels } from '../../src/cu/fit.js';

describe('computer use system prompt', () => {
  it('replaces the refusal prompt when tools are connected', () => {
    const text = computerSystemPrompt({ nativeTools: true, vision: true, helperOk: true, compatibility: 'declared' });
    expect(text).toMatch(/Do not claim that desktop interaction is unavailable/);
    expect(text).toMatch(/computer_screenshot/);
    expect(text).not.toMatch(/You cannot access the user's files/);
    expect(text).toMatch(/not fully verified|Do not describe this model as fully verified/);
  });

  it('says the helper is down only when it is down', () => {
    const text = computerSystemPrompt({ nativeTools: true, vision: false, helperOk: false, helperReason: 'не Windows', compatibility: 'declared' });
    expect(text).toMatch(/not operational/);
    expect(text).not.toMatch(/Connected tools include/);
  });

  it('recognises a false capability refusal and not a failed launch', () => {
    expect(claimsDesktopUnavailable("I can't take screenshots or control the mouse.")).toBe(true);
    expect(claimsDesktopUnavailable('Не могу управлять мышью и делать скриншоты.')).toBe(true);
    expect(claimsDesktopUnavailable('Не удалось открыть Блокнот: окно не появилось.')).toBe(false);
  });
});

describe('computer use fit', () => {
  it('does not mark a declared tool model as verified', () => {
    expect(assessComputerUse(['completion', 'tools', 'vision']).compatibility).toBe('declared');
    expect(assessComputerUse(['completion', 'tools', 'vision'], 'pass').compatibility).toBe('verified');
    expect(assessComputerUse(['completion', 'vision']).compatibility).toBe('text');
    expect(assessComputerUse(['embedding']).compatibility).toBe('unsuitable');
  });

  it('suggests other installed vision tool models', () => {
    expect(suggestComputerModels([
      { name: 'gemma3:4b', capabilities: ['completion', 'vision'] },
      { name: 'qwen3-vl:8b', capabilities: ['completion', 'tools', 'vision'] },
    ], 'gemma3:4b')).toEqual(['qwen3-vl:8b']);
    expect(suggestComputerModels([
      { name: 'gemma3:4b', capabilities: ['completion', 'vision'] },
      { name: 'qwen3:4b', capabilities: ['completion', 'tools', 'thinking'] },
    ], 'gemma3:4b')).toEqual(['qwen3:4b (tools, без vision)']);
  });
});
