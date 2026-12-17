import { readNdjson } from './ndjson.js';
import { OllamaError, classifyFetchError, classifyHttpError, HINTS_RU } from './errors.js';
/**
 * Thin client for the native Ollama API. Every method surfaces failures as
 * OllamaError with a kind that the diagnostics UI can explain.
 */
export class OllamaClient {
    baseUrl;
    timeoutMs;
    fetchImpl;
    constructor(opts) {
        this.baseUrl = opts.baseUrl.replace(/\/+$/, '');
        this.timeoutMs = opts.timeoutMs ?? 15_000;
        this.fetchImpl = opts.fetchImpl ?? fetch;
    }
    /**
     * Requests are retried only when the connection was refused (nothing was
     * sent), which covers the few seconds while Ollama restarts.
     */
    async request(path, init = {}) {
        const delays = [400, 1200].slice(0, init.retries ?? 2);
        for (let attempt = 0;; attempt++) {
            try {
                return await this.requestOnce(path, init);
            }
            catch (e) {
                const refused = e instanceof OllamaError && e.kind === 'unreachable' && /ECONNREFUSED/.test(e.message);
                if (!refused || attempt >= delays.length || init.signal?.aborted)
                    throw e;
                await new Promise((r) => setTimeout(r, delays[attempt]));
            }
        }
    }
    async requestOnce(path, init = {}) {
        const url = `${this.baseUrl}${path}`;
        const signals = [];
        if (init.signal)
            signals.push(init.signal);
        // Streaming calls pass timeoutMs:null; a timeout would cut long generations.
        if (init.timeoutMs !== null)
            signals.push(AbortSignal.timeout(init.timeoutMs ?? this.timeoutMs));
        let res;
        try {
            res = await this.fetchImpl(url, {
                ...init,
                signal: signals.length ? AbortSignal.any(signals) : undefined,
                headers: { 'content-type': 'application/json', ...(init.headers ?? {}) },
            });
        }
        catch (e) {
            throw classifyFetchError(e, this.baseUrl);
        }
        if (!res.ok) {
            const body = await res.text().catch(() => '');
            throw classifyHttpError(res.status, body);
        }
        return res;
    }
    async json(path, init) {
        const res = await this.request(path, init);
        const text = await res.text();
        try {
            return JSON.parse(text);
        }
        catch {
            throw new OllamaError('bad_response', `Non-JSON response from ${path}: ${text.slice(0, 200)}`, res.status, HINTS_RU.bad_response);
        }
    }
    version(signal) {
        return this.json('/api/version', { signal, timeoutMs: 4000, retries: 0 });
    }
    async tags(signal) {
        const r = await this.json('/api/tags', { signal });
        return r.models ?? [];
    }
    async ps(signal) {
        const r = await this.json('/api/ps', { signal });
        return r.models ?? [];
    }
    show(model, signal) {
        return this.json('/api/show', { method: 'POST', body: JSON.stringify({ model }), signal });
    }
    delete(model) {
        return this.request('/api/delete', { method: 'DELETE', body: JSON.stringify({ model }) }).then(() => undefined);
    }
    embed(model, input, signal) {
        return this.json('/api/embed', {
            method: 'POST',
            body: JSON.stringify({ model, input }),
            signal,
            timeoutMs: 120_000,
        });
    }
    /** Unload a model from RAM/VRAM (keep_alive: 0). */
    async unload(model, isEmbeddingOnly = false) {
        if (isEmbeddingOnly) {
            await this.request('/api/embed', { method: 'POST', body: JSON.stringify({ model, input: [], keep_alive: 0 }), timeoutMs: 30_000 });
            return;
        }
        await this.request('/api/generate', { method: 'POST', body: JSON.stringify({ model, keep_alive: 0 }), timeoutMs: 30_000 });
    }
    /** Load a model into memory without generating (empty prompt). */
    async load(model, keepAlive) {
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
    async *chat(req, signal) {
        const res = await this.request('/api/chat', {
            method: 'POST',
            body: JSON.stringify({ ...req, stream: true }),
            signal,
            timeoutMs: null,
        });
        if (!res.body)
            throw new OllamaError('bad_response', 'Empty body from /api/chat');
        let sawDone = false;
        try {
            for await (const chunk of readNdjson(res.body, signal)) {
                if (chunk.error)
                    throw classifyHttpError(500, JSON.stringify({ error: chunk.error }));
                yield chunk;
                if (chunk.done) {
                    sawDone = true;
                    return;
                }
            }
        }
        catch (e) {
            if (signal?.aborted)
                throw new OllamaError('aborted', 'Generation stopped by user');
            if (e instanceof OllamaError)
                throw e;
            throw new OllamaError('stream_interrupted', `Stream interrupted: ${e.message}`, undefined, HINTS_RU.stream_interrupted);
        }
        if (signal?.aborted)
            throw new OllamaError('aborted', 'Generation stopped by user');
        if (!sawDone)
            throw new OllamaError('stream_interrupted', 'Stream ended before done:true', undefined, HINTS_RU.stream_interrupted);
    }
    /** Non-chat completion stream (used by benchmarks later). */
    async *generate(req, signal) {
        const res = await this.request('/api/generate', { method: 'POST', body: JSON.stringify({ ...req, stream: true }), signal, timeoutMs: null });
        if (!res.body)
            throw new OllamaError('bad_response', 'Empty body from /api/generate');
        for await (const chunk of readNdjson(res.body, signal)) {
            if (chunk.error)
                throw classifyHttpError(500, JSON.stringify({ error: chunk.error }));
            yield chunk;
            if (chunk.done)
                return;
        }
        if (signal?.aborted)
            throw new OllamaError('aborted', 'Generation stopped by user');
        throw new OllamaError('stream_interrupted', 'Stream ended before done:true');
    }
    /** Streaming pull with progress. Abort to cancel (Ollama resumes partial downloads later). */
    async *pull(model, signal) {
        const res = await this.request('/api/pull', { method: 'POST', body: JSON.stringify({ model, stream: true }), signal, timeoutMs: null });
        if (!res.body)
            throw new OllamaError('bad_response', 'Empty body from /api/pull');
        try {
            for await (const p of readNdjson(res.body, signal)) {
                if (p.error)
                    throw classifyHttpError(500, JSON.stringify({ error: p.error }));
                yield p;
            }
        }
        catch (e) {
            if (signal?.aborted)
                throw new OllamaError('aborted', 'Download cancelled');
            throw e;
        }
        if (signal?.aborted)
            throw new OllamaError('aborted', 'Download cancelled');
    }
    /**
     * Probe whether a POST endpoint exists without side effects, by calling it
     * with a model name that cannot exist. A JSON "model not found" error means
     * the route exists; Go's plain "404 page not found" means it doesn't.
     */
    async probeEndpoint(path, method = 'POST') {
        try {
            await this.request(path, { method, body: JSON.stringify({ model: '__nexus_probe_nonexistent__', name: '__nexus_probe_nonexistent__' }), timeoutMs: 5000 });
            return 'available';
        }
        catch (e) {
            if (e instanceof OllamaError) {
                if (e.kind === 'endpoint_missing')
                    return 'missing';
                if (e.kind === 'model_not_found' || e.kind === 'http' || e.kind === 'unsupported')
                    return 'available';
            }
            return 'unknown';
        }
    }
}
//# sourceMappingURL=client.js.map