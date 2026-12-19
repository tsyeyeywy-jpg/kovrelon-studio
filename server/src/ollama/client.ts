import { readNdjson } from './ndjson.js';
import { OllamaError, classifyFetchError, classifyHttpError, HINTS_RU } from './errors.js';
import type { ChatChunk, ChatRequest, PsModel, PullProgress, ShowResponse, TagModel } from './types.js';

export interface OllamaClientOptions {
  baseUrl: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

/**
 * Thin client for the native Ollama API. Every method surfaces failures as
 * OllamaError with a kind that the diagnostics UI can explain.
 */
export class OllamaClient {
  readonly baseUrl: string;
  private timeoutMs: number;
  private fetchImpl: typeof fetch;

  constructor(opts: OllamaClientOptions) {
    this.baseUrl = opts.baseUrl.replace(/\/+$/, '');
    this.timeoutMs = opts.timeoutMs ?? 15_000;
    this.fetchImpl = opts.fetchImpl ?? fetch;
  }

  /**
   * Requests are retried only when the connection was refused (nothing was
   * sent), which covers the few seconds while Ollama restarts.
   */
  private async request(path: string, init: RequestInit & { timeoutMs?: number | null; retries?: number } = {}): Promise<Response> {
    const delays = [400, 1200].slice(0, init.retries ?? 2);
    for (let attempt = 0; ; attempt++) {
      try {
        return await this.requestOnce(path, init);
      } catch (e) {
        const refused = e instanceof OllamaError && e.kind === 'unreachable' && /ECONNREFUSED/.test(e.message);
        if (!refused || attempt >= delays.length || init.signal?.aborted) throw e;
        await new Promise((r) => setTimeout(r, delays[attempt]));
      }
    }
  }

  private async requestOnce(path: string, init: RequestInit & { timeoutMs?: number | null } = {}): Promise<Response> {
    const url = `${this.baseUrl}${path}`;
    const signals: AbortSignal[] = [];
    if (init.signal) signals.push(init.signal);
    // Streaming calls pass timeoutMs:null; a timeout would cut long generations.
    if (init.timeoutMs !== null) signals.push(AbortSignal.timeout(init.timeoutMs ?? this.timeoutMs));
    let res: Response;
    try {
      res = await this.fetchImpl(url, {
        ...init,
        signal: signals.length ? AbortSignal.any(signals) : undefined,
        headers: { 'content-type': 'application/json', ...(init.headers ?? {}) },
      });
    } catch (e) {
      throw classifyFetchError(e, this.baseUrl);
    }
    if (!res.ok) {
      const body = await res.text().catch(() => '');
      throw classifyHttpError(res.status, body);
    }
    return res;
  }

  private async json<T>(path: string, init?: RequestInit & { timeoutMs?: number | null; retries?: number }): Promise<T> {
    const res = await this.request(path, init);
    const text = await res.text();
    try {
      return JSON.parse(text) as T;
    } catch {
      throw new OllamaError('bad_response', `Non-JSON response from ${path}: ${text.slice(0, 200)}`, res.status, HINTS_RU.bad_response);
    }
  }

  version(signal?: AbortSignal) {
    return this.json<{ version: string }>('/api/version', { signal, timeoutMs: 4000, retries: 0 });
  }

  async tags(signal?: AbortSignal): Promise<TagModel[]> {
    const r = await this.json<{ models?: TagModel[] }>('/api/tags', { signal });
    return r.models ?? [];
  }

  async ps(signal?: AbortSignal): Promise<PsModel[]> {
    const r = await this.json<{ models?: PsModel[] }>('/api/ps', { signal });
    return r.models ?? [];
  }

  show(model: string, signal?: AbortSignal) {
    return this.json<ShowResponse>('/api/show', { method: 'POST', body: JSON.stringify({ model }), signal });
  }

  delete(model: string) {
    return this.request('/api/delete', { method: 'DELETE', body: JSON.stringify({ model }) }).then(() => undefined);
  }

  embed(model: string, input: string | string[], signal?: AbortSignal) {
    return this.json<{ embeddings: number[][] }>('/api/embed', {
      method: 'POST',
      body: JSON.stringify({ model, input }),
      signal,
      timeoutMs: 120_000,
    });
  }

  /** Unload a model from RAM/VRAM (keep_alive: 0). */
  async unload(model: string, isEmbeddingOnly = false,signal?:AbortSignal): Promise<void> {
    if (isEmbeddingOnly) {
      await this.request('/api/embed', { method: 'POST',signal, body: JSON.stringify({ model, input: [], keep_alive: 0 }), timeoutMs: 30_000 });
      return;
    }
    await this.request('/api/generate', { method: 'POST',signal, body: JSON.stringify({ model, keep_alive: 0 }), timeoutMs: 30_000 });
  }

  /** Load a model into memory without generating (empty prompt). */
  async load(model: string, keepAlive?: string | number): Promise<void> {
    await this.request('/api/generate', {
      method: 'POST',
      body: JSON.stringify({ model, ...(keepAlive !== undefined ? { keep_alive: keepAlive } : {}) }),
      timeoutMs: 300_000,
    });
  }

  /**
   * Streaming chat. Yields NDJSON chunks. Aborting `signal` cancels the HTTP
   * request, which makes Ollama stop generating.
   */
  async *chat(req: ChatRequest, signal?: AbortSignal): AsyncGenerator<ChatChunk> {
    const res = await this.request('/api/chat', {
      method: 'POST',
      body: JSON.stringify({ ...req, stream: true }),
      signal,
      timeoutMs: null,
    });
    if (!res.body) throw new OllamaError('bad_response', 'Empty body from /api/chat');
    let sawDone = false;
    try {
      for await (const chunk of readNdjson<ChatChunk>(res.body, signal)) {
        if (chunk.error) throw classifyHttpError(500, JSON.stringify({ error: chunk.error }));
        yield chunk;
        if (chunk.done) {
          sawDone = true;
          return;
        }
      }
    } catch (e) {
      if (signal?.aborted) throw new OllamaError('aborted', 'Generation stopped by user');
      if (e instanceof OllamaError) throw e;
      throw new OllamaError('stream_interrupted', `Stream interrupted: ${(e as Error).message}`, undefined, HINTS_RU.stream_interrupted);
    }
    if (signal?.aborted) throw new OllamaError('aborted', 'Generation stopped by user');
    if (!sawDone) throw new OllamaError('stream_interrupted', 'Stream ended before done:true', undefined, HINTS_RU.stream_interrupted);
  }

  /** Non-chat completion stream (used by benchmarks later). */
  async *generate(req: { model: string; prompt: string; images?: string[]; options?: object; think?: unknown; keep_alive?: string | number }, signal?: AbortSignal): AsyncGenerator<ChatChunk & { response?: string; thinking?: string }> {
    const res = await this.request('/api/generate', { method: 'POST', body: JSON.stringify({ ...req, stream: true }), signal, timeoutMs: null });
    if (!res.body) throw new OllamaError('bad_response', 'Empty body from /api/generate');
    for await (const chunk of readNdjson<ChatChunk & { response?: string }>(res.body, signal)) {
      if (chunk.error) throw classifyHttpError(500, JSON.stringify({ error: chunk.error }));
      yield chunk;
      if (chunk.done) return;
    }
    if (signal?.aborted) throw new OllamaError('aborted', 'Generation stopped by user');
    throw new OllamaError('stream_interrupted', 'Stream ended before done:true');
  }

  /** Streaming pull with progress. Abort to cancel (Ollama resumes partial downloads later). */
  async *pull(model: string, signal?: AbortSignal): AsyncGenerator<PullProgress> {
    const res = await this.request('/api/pull', { method: 'POST', body: JSON.stringify({ model, stream: true }), signal, timeoutMs: null });
    if (!res.body) throw new OllamaError('bad_response', 'Empty body from /api/pull');
    try {
      for await (const p of readNdjson<PullProgress>(res.body, signal)) {
        if (p.error) throw classifyHttpError(500, JSON.stringify({ error: p.error }));
        yield p;
      }
    } catch (e) {
      if (signal?.aborted) throw new OllamaError('aborted', 'Download cancelled');
      throw e;
    }
    if (signal?.aborted) throw new OllamaError('aborted', 'Download cancelled');
  }

  /**
   * Probe whether a POST endpoint exists without side effects, by calling it
   * with a model name that cannot exist. A JSON "model not found" error means
   * the route exists; Go's plain "404 page not found" means it doesn't.
   */
  async probeEndpoint(path: string, method: 'POST' | 'DELETE' = 'POST'): Promise<'available' | 'missing' | 'unknown'> {
    try {
      await this.request(path, { method, body: JSON.stringify({ model: '__nexus_probe_nonexistent__', name: '__nexus_probe_nonexistent__' }), timeoutMs: 5000 });
      return 'available';
    } catch (e) {
      if (e instanceof OllamaError) {
        if (e.kind === 'endpoint_missing') return 'missing';
        if (e.kind === 'model_not_found' || e.kind === 'http' || e.kind === 'unsupported') return 'available';
      }
      return 'unknown';
    }
  }
}
