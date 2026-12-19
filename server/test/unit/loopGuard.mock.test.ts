import { describe, expect, it } from 'vitest';
import { reasoningLoop, samePlan } from '../../src/cu/loopGuard.js';
import { rewriteComputerCall } from '../../src/cu/aliases.js';

const plan = '1. Открыть меню Пуск и найти Chrome.\n2. Переместить курсор на иконку.\n3. Нажать на приложение и дождаться окна.';

describe('reasoning loop', () => {
  it('flags the same sentence three times', () => {
    const line = 'Сначала я вызову computer_status, затем открою окно и только потом нажму.';
    const hit = reasoningLoop(`${line}\n${line}\n${line}`);
    expect(hit.loop).toBe(true);
    expect(hit.reason).toBe('repeat-sentence');
  });

  it('flags a numbered plan that is copied again', () => {
    const hit = reasoningLoop(`${plan}\n\nПовтор:\n${plan}\n\nЕщё раз:\n${plan}`);
    expect(hit.loop).toBe(true);
    expect(['repeat-plan', 'repeat-sentence']).toContain(hit.reason);
  });

  it('does not treat one short plan as a loop', () => {
    expect(reasoningLoop(plan).loop).toBe(false);
  });

  it('stops a reasoning budget before an action', () => {
    expect(reasoningLoop('думаю '.repeat(800)).reason).toBe('budget');
  });

  it('sees two generations as the same plan', () => {
    expect(samePlan(plan + ' Дальше проверю результат и сообщу пользователю.', plan + ' Дальше проверю результат снова.')).toBe(true);
    expect(samePlan('Открыл блокнот.', plan)).toBe(false);
  });
});

describe('computer tool aliases', () => {
  it('turns mouse and key names into executable tools', () => {
    expect(rewriteComputerCall('computer_mouse_double_click', { x: 10, y: 12 })).toEqual({ name: 'computer_click', args: { x: 10, y: 12, button: 'left', double: true } });
    expect(rewriteComputerCall('computer_hotkey', { hotkey: 'ctrl+l' }).name).toBe('computer_key');
    expect(rewriteComputerCall('computer_hotkey', { hotkey: 'ctrl+l' }).args.keys).toBe('ctrl+l');
    expect(rewriteComputerCall('computer_click', { element: 1 })).toBeNull();
  });
});
