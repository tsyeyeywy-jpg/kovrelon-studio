import { describe, it, expect } from 'vitest';
import { readNdjson, NdjsonParseError } from '../../src/ollama/ndjson.js';

function streamOf(parts: (string | Uint8Array)[]) {
  const enc = new TextEncoder();
  return new ReadableStream<Uint8Array>({
    start(c) {
      for (const p of parts) c.enqueue(typeof p === 'string' ? enc.encode(p) : p);
      c.close();
    },
  });
}
async function collect(s: ReadableStream<Uint8Array>) {
  const out: unknown[] = [];
  for await (const o of readNdjson(s)) out.push(o);
  return out;
}

describe('NDJSON decoder', () => {
  it('reassembles objects split across chunks and handles several per chunk', async () => {
    expect(await collect(streamOf(['{"a":', '1}\n{"b":2}\n{"c"', ':3}\n']))).toEqual([{ a: 1 }, { b: 2 }, { c: 3 }]);
  });
  it('handles CRLF, blank lines and a final line without newline', async () => {
    expect(await collect(streamOf(['{"a":1}\r\n\r\n', '{"b":2}']))).toEqual([{ a: 1 }, { b: 2 }]);
  });
  it('handles a multi-byte UTF-8 character split between chunks', async () => {
    const bytes = new TextEncoder().encode('{"t":"Привет 🙂"}\n');
    const cut = 9; // inside the Cyrillic text
    expect(await collect(streamOf([bytes.slice(0, cut), bytes.slice(cut)]))).toEqual([{ t: 'Привет 🙂' }]);
  });
  it('throws a typed error for invalid lines', async () => {
    await expect(collect(streamOf(['{"a":1}\nnot json\n']))).rejects.toBeInstanceOf(NdjsonParseError);
  });
});

it('cancels an unfinished response when a consumer leaves after the first token', async () => {
  let cancelled = false;
  const source = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new TextEncoder().encode('{"n":1}\n'));
    },
    cancel() {
      cancelled = true;
    },
  });
  for await (const item of readNdjson(source)) {
    expect(item).toEqual({ n: 1 });
    break;
  }
  expect(cancelled).toBe(true);
  expect(source.locked).toBe(false);
});
