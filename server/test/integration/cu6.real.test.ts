// Real local inference. No user windows, pages, or screenshots leave the test fixture.
import { it, expect } from 'vitest';
import { OllamaClient } from '../../src/ollama/client.js';
import { ChatComputer } from '../../src/cu/chatComputer.js';
import { runToolLoop } from '../../src/services/chatTools.js';
import { FakeDesktop } from '../helpers/fakeDesktop.js';

it.skipIf(!process.env.NEXUS_TEST_MODEL)(
  'Ollama native tool → verified test tab → final answer',
  async () => {
    const model = process.env.NEXUS_TEST_MODEL!;
    const client = new OllamaClient({ baseUrl: process.env.OLLAMA_URL ?? 'http://127.0.0.1:11434', timeoutMs: 90000 });
    const d = new FakeDesktop(),
      cc = new ChatComputer(d),
      ac = new AbortController(),
      conversationId = 'ollama';
    const url = 'https://www.youtube.com/',
      goal = 'Open ' + url + ' in Chrome';
    const e = cc.arm(conversationId, ac, { goal, browser: 'chrome' });
    try {
      const r = await runToolLoop({
        client,
        request: {
          model,
          think: false,
          options: { temperature: 0, num_ctx: 4096, num_predict: 100 },
          messages: [
            { role: 'system', content: 'You are a tool dispatcher. Output only a tool call. No reasoning. /no_think' },
            { role: 'user', content: goal + ' /no_think' },
          ],
        },
        signal: ac.signal,
        tools: [],
        policy: 'ask',
        maxSteps: 5,
        numCtx: 4096,
        streamId: 'local',
        computer: {
          cc,
          conversationId,
          desktopRequested: true,
          vision: false,
          confirm: 'task',
          profile: { browser: true, small: true, openOnly: url },
          opts: {
            confirm: 'task',
            openOnly: url,
            apps: ['chrome.exe'],
            maxActions: 5,
            maxMinutes: 3,
            maxSide: 1280,
            format: 'png',
            quality: 70,
            retries: 2,
          },
        },
        approvals: { wait: async () => ({ approve: true }) },
        ev: { delta() {}, step() {} },
        onFlush() {},
      } as any);
      expect(
        r.steps.some((s) => s.kind === 'tool' && s.source === 'native' && s.status === 'ok'),
        JSON.stringify(r.steps).slice(0, 400),
      ).toBe(true);
      expect(d.tabs.at(-1)?.url).toBe('www.youtube.com/');
      expect(e.state).toBe('COMPLETED');
      expect(r.metrics.tool_calls).toBe(1);
    } finally {
      cc.finish(conversationId);
    }
  },
  150000,
);
