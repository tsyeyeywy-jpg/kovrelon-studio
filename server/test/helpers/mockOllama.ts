/**
 * MOCK Ollama server for automated tests. It imitates the native Ollama HTTP
 * API (NDJSON streaming, error shapes, 404 page for unknown routes). Tests
 * using it are MOCK tests, not integration tests against real Ollama.
 */
import http from 'node:http';
import type { AddressInfo } from 'node:net';

export interface MockModel {
  name: string;
  capabilities?: string[];
  family?: string;
  contextLength?: number;
  template?: string;
  modelInfo?: Record<string, unknown>;
  /** Bytes reported by /api/tags (default 1e9 × position). */
  size?: number;
  /** Newer Ollama /api/show `thinking` metadata. */
  thinking?: { values: (boolean | string)[]; default?: boolean | string };
}

export interface MockState {
  models: MockModel[];
  loaded: string[];
  /** MOCK: errors for the next /api/chat requests, one per request (e.g. a real Ollama error text). */
  errorQueue?: string[];
  /** MOCK: done_reason for a request (default "stop"). */
  doneReasonFor?: (body: any) => string;
  /** num_ctx each model was last asked for (reported by /api/ps like real Ollama). */
  ctxOf?: Record<string, number>;
  requests: { path: string; body: any }[];
  /** Tokens streamed by /api/chat. */
  reply: string[];
  /** Optional per-request reply (e.g. to tell verification passes apart). */
  replyFor?: (body: any) => string[];
  /** Optional tool calls to emit for a request (agent tests). */
  toolCallsFor?: (body: any) => { function: { name: string; arguments: Record<string, unknown> } }[] | null;
  thinking?: string[];
  tokenDelayMs: number;
  /** If set, the server destroys the socket after this many chunks. */
  dropAfter?: number;
  aborts: number;
  chatError?: string;
  /** Fail this many upcoming /api/chat requests with HTTP 500, then answer normally. */
  failNext?: number;
  /** MOCK only: /api/chat waits on this promise after the body is recorded and before the first token. */
  hold?: Promise<void>;
}

export async function startMockOllama(init: Partial<MockState> = {}) {
  const state: MockState = {
    models: [
      { name: 'qwen3:8b', capabilities: ['completion', 'tools', 'thinking'], family: 'qwen3', contextLength: 40960, modelInfo: { 'qwen3.block_count': 36, 'qwen3.attention.head_count': 32, 'qwen3.attention.head_count_kv': 8, 'qwen3.attention.key_length': 128 } },
      { name: 'gemma3:12b', capabilities: ['completion', 'vision'], family: 'gemma3', contextLength: 131072 },
      { name: 'nomic-embed-text:latest', capabilities: ['embedding'], family: 'nomic-bert', contextLength: 2048 },
      { name: 'gpt-oss:20b', capabilities: ['completion', 'tools', 'thinking'], family: 'gptoss', contextLength: 131072 },
    ],
    loaded: [],
    requests: [],
    reply: ['Привет', ', ', 'мир', '!'],
    tokenDelayMs: 5,
    aborts: 0,
    ...init,
  };

  const readBody = (req: http.IncomingMessage) =>
    new Promise<any>((resolve) => {
      let d = '';
      req.on('data', (c) => (d += c));
      req.on('end', () => {
        try {
          resolve(d ? JSON.parse(d) : {});
        } catch {
          resolve({});
        }
      });
    });

  const find = (n: string) => state.models.find((m) => m.name === n || m.name === `${n}:latest`);
  const notFound = (res: http.ServerResponse, n: string) => {
    res.writeHead(404, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ error: `model '${n}' not found` }));
  };
  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

  const server = http.createServer(async (req, res) => {
    const url = req.url ?? '';
    const body = req.method === 'GET' ? {} : await readBody(req);
    state.requests.push({ path: url, body });
    const json = (o: unknown) => {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify(o));
    };
    if (url === '/api/version') return json({ version: '0.0.0-nexus-mock' });
    if (url === '/api/tags')
      return json({
        models: state.models.map((m, i) => ({
          name: m.name,
          model: m.name,
          modified_at: '2026-01-01T00:00:00Z',
          size: m.size ?? 1e9 * (i + 1),
          digest: `sha256:${i}`.padEnd(71, '0'),
          details: { format: 'gguf', family: m.family, parameter_size: '8B', quantization_level: 'Q4_K_M' },
        })),
      });
    if (url === '/api/ps')
      return json({
        models: state.loaded.map((n) => ({ name: n, model: n, size: 6e9, size_vram: 4.5e9, digest: 'x', expires_at: '2026-01-01T00:05:00Z', context_length: state.ctxOf?.[n] ?? 4096 })),
      });
    if (url === '/api/show') {
      const m = find(body.model);
      if (!m) return notFound(res, body.model);
      const arch = m.family ?? 'llama';
      return json({
        template: m.template ?? '{{ .Prompt }}',
        details: { family: m.family, families: [m.family], parameter_size: '8B', quantization_level: 'Q4_K_M' },
        model_info: { 'general.architecture': arch, [`${arch}.context_length`]: m.contextLength ?? 4096, 'general.parameter_count': 8e9, ...(m.modelInfo ?? {}) },
        ...(m.capabilities ? { capabilities: m.capabilities } : {}),
        ...(m.thinking ? { thinking: m.thinking } : {}),
      });
    }
    if (url === '/api/delete' && req.method === 'DELETE') {
      const m = find(body.model);
      if (!m) return notFound(res, body.model);
      state.models = state.models.filter((x) => x !== m);
      res.writeHead(200);
      return res.end();
    }
    if (url === '/api/embed') {
      const m = find(body.model);
      if (!m) return notFound(res, body.model);
      if (body.keep_alive === 0) state.loaded = state.loaded.filter((n) => n !== m.name);
      // MOCK embeddings: a hashed bag of words (64 dims, L2-normalised). Deterministic, not semantic.
      const vec = (t: string) => {
        const v = new Array(64).fill(0);
        for (const w of String(t).toLowerCase().match(/[\p{L}\p{N}_]+/gu) ?? []) {
          let h = 0;
          for (const ch of w) h = (h * 31 + ch.codePointAt(0)!) >>> 0;
          v[h % 64] += 1;
        }
        const n = Math.hypot(...v) || 1;
        return v.map((x) => x / n);
      };
      return json({ model: m.name, embeddings: (Array.isArray(body.input) ? body.input : [body.input]).map(vec) });
    }
    if (url === '/api/generate') {
      const m = find(body.model);
      if (!m) return notFound(res, body.model);
      if (body.keep_alive === 0) state.loaded = state.loaded.filter((n) => n !== m.name);
      else if (!state.loaded.includes(m.name)) state.loaded.push(m.name);
      if (!body.prompt) return json({ model: m.name, created_at: new Date().toISOString(), response: '', done: true, done_reason: body.keep_alive === 0 ? 'unload' : 'load' });
      if (body.stream === false) return json({ model: m.name, response: 'ok', done: true });
      // Streaming completion (benchmarks): one token per reply entry, Ollama-style counters at the end.
      res.writeHead(200, { 'content-type': 'application/x-ndjson' });
      const out = (o: object) => res.write(JSON.stringify(o) + '\n');
      const toks = body.options?.num_predict === 1 ? ['ok'] : state.reply;
      for (const t of toks) {
        out({ model: m.name, created_at: new Date().toISOString(), response: t, done: false });
        await sleep(state.tokenDelayMs);
      }
      out({ model: m.name, created_at: new Date().toISOString(), response: '', done: true, done_reason: 'stop', total_duration: 1_500_000_000, load_duration: 50_000_000, prompt_eval_count: 100, prompt_eval_duration: 250_000_000, eval_count: toks.length, eval_duration: 500_000_000 });
      return res.end();
    }
    if (url === '/api/pull') {
      res.writeHead(200, { 'content-type': 'application/x-ndjson' });
      let closed = false;
      res.on('close', () => {
        if (!res.writableEnded) (closed = true), state.aborts++;
      });
      if (body.model === 'missing:model') {
        res.end(JSON.stringify({ error: 'pull model manifest: file does not exist' }) + '\n');
        return;
      }
      res.write(JSON.stringify({ status: 'pulling manifest' }) + '\n');
      for (let c = 0; c <= 100 && !closed; c += 20) {
        res.write(JSON.stringify({ status: 'pulling abc', digest: 'sha256:abc', total: 100, completed: c }) + '\n');
        await sleep(state.tokenDelayMs);
      }
      if (closed) return;
      res.write(JSON.stringify({ status: 'verifying sha256 digest' }) + '\n');
      res.write(JSON.stringify({ status: 'success' }) + '\n');
      state.models.push({ name: body.model, capabilities: ['completion'] });
      return res.end();
    }
    if (url === '/api/chat') {
      const m = find(body.model);
      if (!m) return notFound(res, body.model);
      if (typeof body.options?.num_ctx === 'number') (state.ctxOf ??= {})[body.model] = body.options.num_ctx;
      if (state.failNext && state.failNext > 0) {
        state.failNext--;
        res.writeHead(500, { 'content-type': 'application/json' });
        return res.end(JSON.stringify({ error: 'mock: model runner crashed' }));
      }
      if (state.errorQueue?.length) {
        res.writeHead(500, { 'content-type': 'application/json' });
        return res.end(JSON.stringify({ error: state.errorQueue.shift() }));
      }
      if (state.chatError) {
        res.writeHead(500, { 'content-type': 'application/json' });
        return res.end(JSON.stringify({ error: state.chatError }));
      }
      if (body.think !== undefined && !(m.capabilities ?? []).includes('thinking')) {
        res.writeHead(400, { 'content-type': 'application/json' });
        return res.end(JSON.stringify({ error: `"${m.name}" does not support thinking` }));
      }
      if (body.messages?.some((x: any) => x.images?.length) && !(m.capabilities ?? []).includes('vision')) {
        res.writeHead(400, { 'content-type': 'application/json' });
        return res.end(JSON.stringify({ error: `"${m.name}" does not support images` }));
      }
      if (state.hold) await state.hold;
      if (!state.loaded.includes(m.name)) state.loaded.push(m.name);
      res.writeHead(200, { 'content-type': 'application/x-ndjson' });
      let closed = false;
      res.on('close', () => {
        if (!res.writableEnded) (closed = true), state.aborts++;
      });
      let n = 0;
      const send = (o: object) => {
        // Split each object across two writes to exercise the NDJSON reassembly.
        const s = JSON.stringify(o) + '\n';
        const cut = Math.floor(s.length / 2);
        res.write(s.slice(0, cut));
        res.write(s.slice(cut));
      };
      if (body.think) for (const t of state.thinking ?? []) send({ model: m.name, created_at: '', message: { role: 'assistant', content: '', thinking: t }, done: false });
      for (const tok of state.replyFor?.(body) ?? state.reply) {
        if (closed) return;
        if (state.dropAfter !== undefined && n >= state.dropAfter) {
          res.socket?.destroy();
          return;
        }
        send({ model: m.name, created_at: new Date().toISOString(), message: { role: 'assistant', content: tok }, done: false });
        n++;
        await sleep(state.tokenDelayMs);
      }
      if (closed) return;
      const tc = state.toolCallsFor?.(body);
      if (tc?.length) send({ model: m.name, created_at: new Date().toISOString(), message: { role: 'assistant', content: '', tool_calls: tc }, done: false });
      send({
        model: m.name,
        created_at: new Date().toISOString(),
        message: { role: 'assistant', content: '' },
        done: true,
        done_reason: state.doneReasonFor?.(body) ?? 'stop',
        total_duration: 2_000_000_000,
        load_duration: 100_000_000,
        prompt_eval_count: 42,
        prompt_eval_duration: 200_000_000,
        eval_count: state.reply.length,
        eval_duration: 1_000_000_000,
      });
      return res.end();
    }
    res.writeHead(404, { 'content-type': 'text/plain' });
    res.end('404 page not found');
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const port = (server.address() as AddressInfo).port;
  return {
    url: `http://127.0.0.1:${port}`,
    port,
    state,
    close: () => new Promise<void>((r) => { server.closeAllConnections(); server.close(() => r()); }),
  };
}
