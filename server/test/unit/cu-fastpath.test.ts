import { expect, it } from 'vitest';
import { parseFastCuTask, runFastCuTask, directNavigation } from '../../src/cu/fastPath.js';

it('recognises a simple Google search and scroll request', () => {
  expect(parseFastCuTask('Открой гугл и введи в поиск Kovrelon Studio в новой вкладке, потом покрути страницы.')).toMatchObject({
    openGoogle: true,
    query: 'Kovrelon Studio',
    newTab: true,
    scroll: 'down',
  });
  expect(parseFastCuTask('Напиши функцию сортировки')).toBeNull();
});

it('keeps a direct test URL and does not launch a duplicate tab', async () => {
  const url='https://forms.gle/Case01?key=AbC#part';
  const task=parseFastCuTask('Открой тест в Google в новой вкладке '+url);
  expect(task?.url).toBe(url);
  const result=await runFastCuTask(task!, async ()=>({ok:true,output:'передано'}));
  expect(result.steps).toHaveLength(1);
  expect(result.steps[0]).toMatchObject({name:'computer_launch',args:{url}});
});

it('supports the school portals, distinguishes questions and leaves complex jobs for the agent',()=>{
  expect(directNavigation('Відкрий тест на Всеосвіті')).toBe('https://vseosvita.ua/go');
  expect(directNavigation('Открой тест На Урок')).toBe('https://naurok.com.ua/test/join');
  expect(directNavigation('Как открыть тест наурок?')).toBeNull();
  expect(parseFastCuTask('Открой браузер и нажми на ссылку')).toBeNull();
  expect(parseFastCuTask('Открой Google Classroom и прочитай задание')).toBeNull();
  expect(parseFastCuTask('Открой сайт https://first.example https://second.example')).toBeNull();
});
