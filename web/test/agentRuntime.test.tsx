// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { api, type Project, type AgentSettings } from '../src/lib/api';
import AgentPanel, { RuntimeBar } from '../src/components/AgentPanel';
import { useApp } from '../src/store';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});
it('shows persisted tool evidence and the limits of a past run', () => {
  render(
    <RuntimeBar
      cfg={{ maxSteps: 20 } as AgentSettings}
      events={[
        { type: 'task', seq: 1, t: 1000, goal: 'Demo', plan: [{ tool: 'read_file', title: 'Read', result: 'proof / 1.1' }], maxSteps: 7 },
        { type: 'step', seq: 2, t: 2000, step: 3 },
        { type: 'usage', seq: 3, t: 2300, model: 'local', tokens: 103, context: 40, capacity: 2048 },
        { type: 'phase', seq: 4, t: 3000, phase: 'NO_PROGRESS' },
      ]}
    />,
  );
  expect(screen.getByText('Нет прогресса')).toBeTruthy();
  expect(screen.getByRole('progressbar').getAttribute('max')).toBe('7');
  expect(screen.getByText(/proof/)).toBeTruthy();
  expect(screen.getByText(/40 \/ 2048/)).toBeTruthy();
});
it('skill selection configures the mode without executing anything, then sends explicit role settings', async () => {
  const project = { id: 'example', settings: {} } as Project;
  const start = vi.spyOn(api, 'startAgent').mockImplementation(() => new Promise(() => {}));
  vi.spyOn(api, 'agentRuns').mockResolvedValue({ runs: [] });
  vi.spyOn(api, 'agentServers').mockResolvedValue([]);
  vi.spyOn(api, 'updateProject').mockResolvedValue(project);
  useApp.setState({ models: [{ name: 'qwen', profile: { capabilities: ['completion', 'tools'] } }] as any });
  render(<AgentPanel project={project} onUpdate={() => {}} onChanged={() => {}} onOpenFile={() => {}} selected={[]} openFiles={[]} />);
  fireEvent.change(screen.getByLabelText('Навык агента'), { target: { value: 'D3D12 Diagnostics' } });
  await waitFor(() => expect(screen.getByRole('textbox').getAttribute('disabled')).toBeNull());
  await screen.findByDisplayValue(/D3D12/);
  expect(start).not.toHaveBeenCalled();
  fireEvent.click(screen.getByTitle('Настройки агента'));
  fireEvent.click(screen.getByLabelText(/Planner → Executor/));
  fireEvent.click(screen.getByText('Старт'));
  expect(start.mock.calls[0]?.[2]).toMatchObject({ mode: 'performance', roles: { auto: false } });
});
