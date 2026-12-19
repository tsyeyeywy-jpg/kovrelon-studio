/**
 * Incremental NDJSON decoder. Handles objects split across network chunks,
 * multiple objects in one chunk, CRLF line endings and multi-byte UTF-8
 * characters split across chunk boundaries.
 */
export async function* readNdjson<T = unknown>(
  body: ReadableStream<Uint8Array>,
  signal?: AbortSignal,
): AsyncGenerator<T> {
  const reader = body.getReader();
  const decoder = new TextDecoder('utf-8');
  let buf = '';
  const onAbort = () => {
    reader.cancel().catch(() => {});
  };
  signal?.addEventListener('abort', onAbort, { once: true });
  try {
    while (true) {
      if (signal?.aborted) return;
      const { value, done } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
      let nl: number;
      while ((nl = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, nl).trim();
        buf = buf.slice(nl + 1);
        if (line) yield parseLine<T>(line);
      }
    }
    buf += decoder.decode();
    const rest = buf.trim();
    if (rest) yield parseLine<T>(rest);
  } finally {
    signal?.removeEventListener('abort', onAbort);
    // A budget or an early consumer return may end iteration before the server closes.
    // Releasing the lock alone would leave the generation running in Ollama.
    void reader.cancel().catch(() => {});
    try {
      reader.releaseLock();
    } catch {
      /* already released */
    }
  }
}

function parseLine<T>(line: string): T {
  try {
    return JSON.parse(line) as T;
  } catch {
    throw new NdjsonParseError(line);
  }
}

export class NdjsonParseError extends Error {
  constructor(public line: string) {
    super(`Invalid NDJSON line from Ollama: ${line.slice(0, 200)}`);
  }
}
