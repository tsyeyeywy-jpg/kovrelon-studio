import { expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { planFromTools, splitPlan, TaskPlan } from '../src/components/TaskPlan';
import type { ToolStep } from '../src/lib/api';

it('displays one plan, marks progress and preserves failed steps', () => {
  const plan = { name: 'task_plan', status: 'ok', args: { steps: ['Открыть', 'Прочитать', 'Проверить'] } };
  const tools = [plan, { name: 'task_step_done', status: 'ok', args: { step: 1 } }, plan] as ToolStep[];
  const items = planFromTools(tools, true);
  expect(items.map(x => x.status)).toEqual(['done', 'active', 'pending']);
  expect(renderToStaticMarkup(<TaskPlan items={items}/>)).toContain('1 from 3');
  tools.push({ name: 'task_done', status: 'ok', args: { summary: 'Не удалось' } } as ToolStep);
  expect(planFromTools(tools, false)[1]?.status).toBe('failed');
});
it('preserves ordinary lists, code and surrounding text', () => {
  expect(splitPlan('1. один\n2. два')).toBeNull();
  expect(splitPlan('~~~\nПлан\n1. один\n2. два\n~~~')).toBeNull();
  const p = splitPlan('Начало\n**План:**\n- [x] один\n- два\nИтог');
  expect(p?.items[0]?.status).toBe('done');
  expect(p?.after).toBe('Итог');
});
