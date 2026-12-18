import { describe, expect, it } from 'vitest';
import { splitMessage } from '../src/lib/splitMessage';

describe('splitMessage', () => {
  it('prefers paragraphs and keeps all whitespace', () => {
    const text = 'абвг\n\nд еж з\n test  ';
    const parts = splitMessage(text, 9);
    expect(parts[0]).toBe('абвг\n\n');
    expect(parts.join('')).toBe(text);
  });
  it('keeps surrogate pairs intact on hard boundaries', () => {
    const text = '1234🙂'.repeat(20);
    const parts = splitMessage(text, 5);
    expect(parts.join('')).toBe(text);
    expect(parts.every(p => p.length <= 5 && !/[\uD800-\uDBFF]$/.test(p))).toBe(true);
  });
});
