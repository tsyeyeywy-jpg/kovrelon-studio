import { expect, it } from 'vitest';
import { parseFastCuTask } from '../../src/cu/fastPath.js';

it('recognises a simple Google search and scroll request', () => {
  expect(parseFastCuTask('Открой гугл и введи в поиск Kovrelon Studio в новой вкладке, потом покрути страницы.')).toMatchObject({
    openGoogle: true,
    query: 'Kovrelon Studio',
    newTab: true,
    scroll: 'down',
  });
  expect(parseFastCuTask('Напиши функцию сортировки')).toBeNull();
});
