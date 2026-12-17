import zlib from 'node:zlib';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { openDb } from '../../src/db.js';
import { OllamaClient } from '../../src/ollama/client.js';
import { CapabilityProber, solidPng } from '../../src/services/probes.js';
import { startMockOllama } from '../helpers/mockOllama.js';

// [mock ollama] Phase 69 probes: the requests are real HTTP calls; the answers come from the mock.
let mock: Awaited<ReturnType<typeof startMockOllama>>;
beforeAll(async () => {
  mock = await startMockOllama({
    thinking: ['17*3 = 51'],
    replyFor: (b) => (b.messages?.[0]?.images?.length ? ['Red'] : ['51']),
    toolCallsFor: (b) => (b.tools?.length ? [{ function: { name: 'get_weather', arguments: { city: 'Kyiv' } } }] : null),
  });
});
afterAll(() => mock.close());

describe('[mock ollama] capability probes', () => {
  it('encodes a valid PNG for the vision probe', () => {
    const png = solidPng(4, 2, [220, 30, 30]);
    expect(png.subarray(1, 4).toString()).toBe('PNG');
    expect(png.readUInt32BE(16)).toBe(4);
    const idat = png.indexOf('IDAT');
    const len = png.readUInt32BE(idat - 4);
    const raw = zlib.inflateSync(png.subarray(idat + 4, idat + 4 + len));
    expect([...raw.subarray(0, 4)]).toEqual([0, 220, 30, 30]);
  });

  it('runs only the probes a model declares and stores the result per digest', async () => {
    const db = openDb('/tmp', ':memory:');
    const p = new CapabilityProber(db, () => new OllamaClient({ baseUrl: mock.url }));
    const r = await p.run('gemma3:12b', ['completion', 'vision']);
    expect(r.results.map((x) => [x.id, x.status])).toEqual([['vision', 'pass'], ['thinking', 'skipped'], ['tools', 'skipped']]);
    const sent = mock.state.requests.filter((q) => q.path === '/api/chat').at(-1)!.body;
    expect(sent.messages[0].images[0]).toMatch(/^iVBOR/); // base64 PNG
    expect(p.last('gemma3:12b')?.results[0]?.status).toBe('pass');

    const q = await p.run('qwen3:8b', ['completion', 'tools', 'thinking']);
    expect(q.results.map((x) => [x.id, x.status])).toEqual([['vision', 'skipped'], ['thinking', 'pass'], ['tools', 'pass']]);
  });

  it('reports a failure when the model answers in text instead of calling the tool', async () => {
    mock.state.toolCallsFor = () => null;
    const db = openDb('/tmp', ':memory:');
    const p = new CapabilityProber(db, () => new OllamaClient({ baseUrl: mock.url }));
    const r = await p.run('qwen3:8b', ['tools']);
    expect(r.results.find((x) => x.id === 'tools')).toMatchObject({ status: 'fail' });
  });
});
