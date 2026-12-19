// MOCK TESTS: run against test/helpers/mockOllama.ts, not a real Ollama server.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import net from 'node:net';
import { OllamaClient } from '../../src/ollama/client.js';
import { OllamaError } from '../../src/ollama/errors.js';
import { startMockOllama } from '../helpers/mockOllama.js';

let mock: Awaited<ReturnType<typeof startMockOllama>>;
let client: OllamaClient;
beforeAll(async () => {
  mock = await startMockOllama();
  client = new OllamaClient({ baseUrl: mock.url });
});
afterAll(() => mock.close());

async function freePort() {
  return new Promise<number>((r) => {
    const s = net.createServer().listen(0, '127.0.0.1', () => {
      const p = (s.address() as net.AddressInfo).port;
      s.close(() => r(p));
    });
  });
}

describe('[mock] OllamaClient', () => {
  it('lists models (/api/tags), running models (/api/ps) and show', async () => {
    expect((await client.tags()).map((m) => m.name)).toContain('qwen3:8b');
    expect(await client.ps()).toEqual([]);
    const show = await client.show('gemma3:12b');
    expect(show.capabilities).toContain('vision');
  });

  it('streams chat NDJSON (split across writes) to completion with metrics', async () => {
    let text = '';
    let last;
    for await (const c of client.chat({ model: 'qwen3:8b', messages: [{ role: 'user', content: 'hi' }] })) {
      text += c.message?.content ?? '';
      last = c;
    }
    expect(text).toBe('Привет, мир!');
    expect(last?.done).toBe(true);
    expect(last?.eval_count).toBe(4);
  });

  it('cancels a stream: aborting closes the HTTP connection to Ollama', async () => {
    mock.state.reply = Array.from({ length: 200 }, (_, i) => `t${i} `);
    mock.state.tokenDelayMs = 10;
    const before = mock.state.aborts;
    const ac = new AbortController();
    let n = 0;
    await expect(
      (async () => {
        for await (const _ of client.chat({ model: 'qwen3:8b', messages: [{ role: 'user', content: 'long' }] }, ac.signal)) {
          if (++n === 3) ac.abort();
        }
      })(),
    ).rejects.toMatchObject({ kind: 'aborted' });
    await new Promise((r) => setTimeout(r, 50));
    expect(mock.state.aborts).toBe(before + 1);
    expect(n).toBeLessThan(10);
    mock.state.reply = ['Привет', ', ', 'мир', '!'];
    mock.state.tokenDelayMs = 5;
  });

  it('reports stream_interrupted when Ollama dies mid-stream', async () => {
    mock.state.dropAfter = 2;
    const err = await (async () => {
      try {
        for await (const _ of client.chat({ model: 'qwen3:8b', messages: [{ role: 'user', content: 'x' }] })) {
          /* consume */
        }
      } catch (e) {
        return e as OllamaError;
      }
    })();
    mock.state.dropAfter = undefined;
    expect(err).toBeInstanceOf(OllamaError);
    expect(err!.kind).toBe('stream_interrupted');
  });

  it('classifies errors: unreachable, model not found, endpoint missing, OOM', async () => {
    const dead = new OllamaClient({ baseUrl: `http://127.0.0.1:${await freePort()}` });
    await expect(dead.version()).rejects.toMatchObject({ kind: 'unreachable' });
    await expect(client.show('nope:1b')).rejects.toMatchObject({ kind: 'model_not_found' });
    await expect((client as any).json('/api/does-not-exist')).rejects.toMatchObject({ kind: 'endpoint_missing' });
    mock.state.chatError = 'model requires more system memory (12 GiB) than is available (8 GiB)';
    await expect(client.chat({ model: 'qwen3:8b', messages: [] }).next()).rejects.toMatchObject({ kind: 'out_of_memory' });
    mock.state.chatError = undefined;
  });

  it('retries while Ollama is restarting (connection refused) and then succeeds', async () => {
    const port = await freePort();
    const c = new OllamaClient({ baseUrl: `http://127.0.0.1:${port}` });
    const http = await import('node:http');
    const srv = http.createServer((_q, r) => (r.writeHead(200, { 'content-type': 'application/json' }), r.end('{"models":[]}')));
    setTimeout(() => srv.listen(port, '127.0.0.1'), 250);
    expect(await c.tags()).toEqual([]);
    srv.close();
  });

  it('probes endpoint availability without side effects', async () => {
    expect(await client.probeEndpoint('/api/chat')).toBe('available');
    expect(await client.probeEndpoint('/api/show')).toBe('available');
    expect(await client.probeEndpoint('/api/delete', 'DELETE')).toBe('available');
    expect(await client.probeEndpoint('/api/nonexistent')).toBe('missing');
  });

  it('pulls with progress, surfaces pull errors, deletes, embeds, loads/unloads', async () => {
    const statuses: string[] = [];
    for await (const p of client.pull('tinyllama:latest')) statuses.push(p.status);
    expect(statuses.at(-1)).toBe('success');
    await expect((async () => { for await (const _ of client.pull('missing:model')) { /* */ } })()).rejects.toBeInstanceOf(OllamaError);
    await client.delete('tinyllama:latest');
    expect((await client.tags()).map((m) => m.name)).not.toContain('tinyllama:latest');
    expect((await client.embed('nomic-embed-text', ['a', 'b'])).embeddings).toHaveLength(2);
    await client.load('qwen3:8b');
    expect((await client.ps()).map((m) => m.name)).toContain('qwen3:8b');
    await client.unload('qwen3:8b');
    expect((await client.ps()).map((m) => m.name)).not.toContain('qwen3:8b');
  });
});
