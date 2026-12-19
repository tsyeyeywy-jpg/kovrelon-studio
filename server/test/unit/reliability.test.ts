import { OllamaError } from '../../src/ollama/errors.js';
import { expect, it, vi } from 'vitest';
import { clockIntent, compareCalendar, getCurrentDatetime } from '../../src/services/runtimeContext.js';
import { parseFastCuTask, runFastCuTask } from '../../src/cu/fastPath.js';
import { outdated } from '../../src/research/freshness.js';
import { verifiedAnswer } from '../../src/research/answer.js';
import { verifyCitations } from '../../src/research/research.js';
import { assess } from '../../src/research/quality.js';
import { searchProvider } from '../../src/research/providers.js';
import { ChatComputer } from '../../src/cu/chatComputer.js';
import { desktopJSON, runToolLoop, ApprovalHub } from '../../src/services/chatTools.js';
import { FakeDesktop } from '../helpers/fakeDesktop.js';

const day = new Date(2026, 11, 20, 0, 2, 1);
it('uses local calendar boundaries and leaves unrelated requests to the router', () => {
  expect(getCurrentDatetime(day)).toMatchObject({ date: '2026-12-20', time: '00:02:01' });
  expect(clockIntent('Какая сегодня дата?')).toBe('date');
  expect(clockIntent('Сколько сейчас времени?')).toBe('time');
  expect(clockIntent('Какой у меня часовой пояс?')).toBe('zone');
  expect(clockIntent('Какая сегодня погода?')).toBeNull();
  expect(clockIntent('Сколько сейчас времени в Токио?')).toBeNull();
  expect(clockIntent('Какая дата релиза?')).toBeNull();
});
it('distinguishes matching, conflicting and insufficient date evidence', () => {
  expect(compareCalendar(['20 декабря 2026 года'], day)).toContain('совпадает');
  expect(compareCalendar(['20.12.2026', '2019-09-15'], day)).toContain('несколько');
  expect(compareCalendar(['https://example.org/2026-12-20 2026'], day)).toContain('не удалось');
  expect(outdated('сегодня', { published: '2026-12-19' }, day)).toBe(true);
  expect(outdated('сегодня', { published: '2020-02-03', modified: '2026-12-20' }, day)).toBe(false);
});
it('evaluates an absolute timestamp in the local calendar, preserving date-only values', () => {
  const local = new Date(2023, 1, 1, 0, 2);
  expect(outdated('today', { published: local.toISOString() }, local)).toBe(false);
  expect(outdated('today', { published: '2023-02-01' }, local)).toBe(false);
  expect(outdated('today', { modified: 'unknown', published: '2023-01-31' }, local)).toBe(true);
});
const task = parseFastCuTask('Открой Google через Computer Use, найди сегодняшнюю дату и назови её.')!;
it('checks the address, reads Google, and never adopts a stale date', async () => {
  expect(task).toMatchObject({ query: 'какая сегодня дата', calendar: true });
  const result = await runFastCuTask(task, async (name, args) => ({
    ok: true,
    output:
      name === 'computer_launch'
        ? 'Проверка: страница загружена. Адрес: ' + args.url + '; заголовок: Google'
        : 'Текст страницы\nСегодня 1 января 2001',
  }));
  expect(result.steps.map((s) => s.name)).toEqual(['computer_launch', 'browser_read_page']);
  expect(result.summary).toContain('отличается');
  expect(result.summary).not.toContain('2001');
});
it('does not read a captcha or treat navigation alone as verification', async () => {
  const r = await runFastCuTask(task, async () => ({
    ok: true,
    output: 'Проверка: страница загружена. Адрес: https://www.google.com/sorry/index; заголовок: Google',
  }));
  expect(r.ok).toBe(false);
  expect(r.steps).toHaveLength(1);
  expect(r.summary).toContain('проверку пользователя');
  expect(r.summary).toContain('Местное время');
});
it('rejects unsupported numbers even for a valid URL', () => {
  const url = 'https://example.org/';
  const src = {
    kind: 'web' as const,
    n: 1,
    url,
    site: 'example.org',
    quality: assess(url),
    query: 'gpu',
    snippet: '',
    title: 'GPU 48 GB',
    fetched: true,
    passages: ['GPU 12 GB'],
  };
  expect(verifiedAnswer('GPU 48 GB [1]', [src])).toBe('NO_DATA');
  expect(verifyCitations('GPU 48 GB. [1]', [src]).weak).toHaveLength(1);
  expect(verifiedAnswer('GPU 12 GB [1]', [src])).toContain(url);
});
it('sends Tavily key only in the header and handles rate limits', async () => {
  const f = vi.fn(async (url: string, init: RequestInit) => {
    expect(url).toBe('https://api.tavily.com/search');
    expect(init.body).not.toContain('key-example');
    expect(init.headers).toMatchObject({ authorization: 'Bearer key-example' });
    return Response.json({ results: [{ url: 'https://example.org', title: 'Title', content: 'Passage' }] });
  });
  const run = () => searchProvider('tavily', 'query', { key: 'key-example' }, AbortSignal.timeout(500), { fetchImpl: f as never });
  expect((await run())[0]).toMatchObject({ snippet: 'Passage' });
  f.mockResolvedValueOnce(new Response('', { status: 429 }));
  await expect(run()).rejects.toThrow(/429/);
});
it('never extracts embedded commands or ambiguous multi-action arrays', () => {
  const call = { name: 'computer_status', arguments: '{}' };
  const parse = (text: string) => desktopJSON(text, [call.name]).calls;
  expect(parse(JSON.stringify([{ function: call }]))).toHaveLength(1);
  expect(parse('prefix ' + JSON.stringify(call))).toEqual([]);
  expect(parse(JSON.stringify([call, call]))).toEqual([]);
});
it('repairs malformed output using constrained decoding, with one actual tool call', async () => {
  const d = new FakeDesktop(),
    cc = new ChatComputer(d),
    ac = new AbortController();
  const engine = cc.arm('repair', ac, { goal: 'List windows' });
  let count = 0;
  const client = {
    async *chat(request: any) {
      count++;
      if (count === 3) expect(request.format.oneOf.length).toBeGreaterThan(0);
      yield {
        done: true,
        message: {
          content: ['{broken', '', JSON.stringify({ name: 'computer_status', arguments: {} }), 'Получен список окон.'][count - 1],
        },
      };
    },
  };
  try {
    const result = await runToolLoop({
      client,
      request: { model: 'fixture', messages: [] },
      tools: [],
      maxSteps: 6,
      numCtx: 4096,
      signal: ac.signal,
      computer: { cc, conversationId: 'repair', confirm: 'observe', vision: false, desktopRequested: true },
      ev: { step() {}, delta() {} },
      onFlush() {},
    } as any);
    expect(engine.state).toBe('COMPLETED');
    expect(engine.repairCount).toBe(2);
    expect(engine.history.filter((h) => h.state === 'RECOVERING')[0]?.reason).toContain('JSON');
    expect(result.metrics.tool_calls).toBe(1);
    expect(d.acts).toEqual([]);
  } finally {
    cc.finish('repair');
  }
});
it('blocks credential input and resolves an already-cancelled approval immediately', async () => {
  const cc = new ChatComputer(new FakeDesktop());
  expect(cc.validate('computer_type', { text: 'token=abcd1234' }).ok).toBe(false);
  expect(cc.validate('browser_type', { field: 'API key', text: 'example' }).ok).toBe(false);
  expect(await new ApprovalHub().wait('s', 't', AbortSignal.abort())).toMatchObject({ approve: false });
});

it('switches to a strict text adapter when an advertised native tool is unsupported', async () => {
  const cc = new ChatComputer(new FakeDesktop()),
    ac = new AbortController();
  const engine = cc.arm('adapter', ac, { goal: 'List windows' });
  let count = 0;
  const client = {
    async *chat(request: any) {
      count++;
      if (count === 1) throw new OllamaError('unsupported', 'does not support tools', 400);
      expect(request.tools).toBeUndefined();
      yield { done: true, message: { content: count === 2 ? '{"name":"computer_status","arguments":{}}' : 'Получен список окон.' } };
    },
  };
  try {
    const r = await runToolLoop({
      client,
      request: { model: 'fixture', messages: [] },
      tools: [],
      maxSteps: 5,
      numCtx: 4096,
      signal: ac.signal,
      computer: { cc, conversationId: 'adapter', confirm: 'observe', vision: false, desktopRequested: true },
      ev: { step() {}, delta() {} },
      onFlush() {},
    } as any);
    expect(engine.state).toBe('COMPLETED');
    expect(engine.repairCount).toBe(1);
    expect(r.metrics.tool_calls).toBe(1);
  } finally {
    cc.finish('adapter');
  }
});
