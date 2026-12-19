import { describe, expect, it } from 'vitest';
import { desktopContinueNudge } from '../../src/cu/continue.js';

const launch = { role: 'tool', tool_name: 'computer_launch', content: 'Проверка: появились окна — «Класс» (chrome.exe).' };

describe('desktop continuation', () => {
  it('asks for a real click when the model only describes the next step after opening a window', () => {
    const nudge = desktopContinueNudge([launch], 'Открыл Classroom. Сейчас нажму на тест.', 0);
    expect(nudge).toMatch(/computer_click/);
  });

  it('stops asking after a finished report and after three reminders', () => {
    expect(desktopContinueNudge([launch], 'Готово, окно открыто.', 0)).toBeNull();
    expect(desktopContinueNudge([launch], 'Сейчас нажму дальше.', 3)).toBeNull();
  });

  it('asks again when a click did not change the window', () => {
    const missed = { role: 'tool', tool_name: 'computer_click', content: 'Проверка: видимых изменений нет.' };
    expect(desktopContinueNudge([missed], 'Попробую ещё раз.', 0)).toMatch(/computer_click/);
  });

  it('does not continue a click that already changed the window', () => {
    const hit = { role: 'tool', tool_name: 'computer_click', content: 'Проверка: окно изменилось.' };
    expect(desktopContinueNudge([hit], 'Кнопка нажалась.', 0)).toBeNull();
  });
});
