import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { CallToolResultSchema } from '@modelcontextprotocol/sdk/types.js';
import { setTimeout as wait } from 'node:timers/promises';
import path from 'node:path';
import fs from 'node:fs/promises';
import { createMcpClient } from '../services/mcp.js';
import { trustedRoots, publicURL } from './publicFetch.js';
import { normalizeUrl } from './research.js';

export const EMBEDDED = 'http://127.0.0.1:11888';
type Client = ReturnType<typeof createMcpClient>;
export type Hit = { title: string; url: string; content: string; engine: string; date?: string };
export function parseResults(raw: unknown, engine = 'SearXNG', limit = 5) {
  const rows = Array.isArray(raw) ? raw : (raw as { results?: unknown })?.results;
  if (!Array.isArray(rows)) throw Error('Некорректный ответ поиска');
  const unique = new Map<string, Hit>();
  for (const item of rows.slice(0, 100)) {
    if (typeof item?.url !== 'string') continue;
    try {
      const parsed = publicURL(item.url);
      parsed.hash = '';
      const key = normalizeUrl(parsed.href);
      const url = parsed.pathname.endsWith('/') ? parsed.href : key;
      if (unique.has(key)) continue;
      unique.set(key, {
        url,
        title: String(item.title || url).slice(0, 200),
        engine: String(item.engine || engine).slice(0, 100),
        content: String(item.content || item.snippet || '').slice(0, 500),
        date: typeof item.publishedDate === 'string' ? item.publishedDate.slice(0, 40) : undefined,
      });
      if (unique.size >= limit) break;
    } catch {
      continue;
    }
  }
  return [...unique.values()];
}
export function parseFree(text: string, limit: number) {
  const parts = text
    .slice(0, 100000)
    .split(/^## \d+\. /m)
    .slice(1);
  return parseResults(
    parts.map((p) => ({
      title: p.split('\n')[0],
      url: /^<(https?:\/\/[^>]+)>/m.exec(p)?.[1],
      content: /^> (.*)/m.exec(p)?.[1],
      engine: /^_([^\n]+?)_ ·/m.exec(p)?.[1],
    })),
    'free-search-mcp',
    limit,
  );
}

export class LocalBackends {
  private clients = new Map<string, Promise<Client>>();
  private timer?: NodeJS.Timeout;
  private closing = new AbortController();
  constructor(
    private dir: string,
    private request: typeof fetch = fetch,
  ) {}
  private start(kind: 'sx' | 'free', signal: AbortSignal) {
    const cached = this.clients.get(kind);
    if (cached) return cached;
    const c = createMcpClient();
    const startup = (async () => {
      const ca = path.resolve(this.dir, 'search-trust-' + kind + '.pem');
      await fs.mkdir(this.dir, { recursive: true });
      await fs.writeFile(ca, trustedRoots().join('\n'));
      signal.throwIfAborted();
      const args =
        kind === 'sx'
          ? ['easy-searxng-mcp-server==2026.11.30.0', '--embedded', '--sxng-host', '127.0.0.1', '--sxng-port', '11888']
          : ['free-search-mcp==0.18.2'];
      const transport = new StdioClientTransport({
        command: 'uvx',
        args: ['--python', '3.12', ...args],
        stderr: 'ignore',
        env: { PYTHONUTF8: '1', SSL_CERT_FILE: ca, SEARCH_MCP_AGENT_ENGINES: 'off' },
      });
      await c.connect(transport, { timeout: 90000, signal });
      const list = await c.listTools(undefined, { timeout: 15000, signal });
      if (kind === 'free' && !list.tools.some((t) => t.name === 'search')) throw Error('MCP search недоступен');
      return c;
    })().catch(async (e) => {
      await c.close().catch(() => {});
      throw e;
    });
    this.clients.set(kind, startup);
    const reset = () => {
      if (this.clients.get(kind) === startup) this.clients.delete(kind);
    };
    c.onclose = reset;
    startup.catch(reset);
    return startup;
  }
  private touch() {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.stop(), 300000);
    this.timer.unref();
  }
  private async stop() {
    clearTimeout(this.timer);
    const clients = [...this.clients.values()];
    this.clients.clear();
    await Promise.allSettled(clients.map(async (c) => (await c).close()));
  }
  async close() {
    this.closing.abort();
    await this.stop();
  }
  private base(raw: string) {
    const u = new URL(raw || EMBEDDED);
    if (
      !['127.0.0.1', 'localhost', '[::1]'].includes(u.hostname) ||
      u.protocol !== 'http:' ||
      u.username ||
      u.password ||
      u.pathname !== '/' ||
      u.search ||
      u.hash
    )
      throw Error('Укажите локальный HTTP-адрес SearXNG');
    return u.origin;
  }
  async health(raw: string, signal = AbortSignal.timeout(1200)) {
    try {
      const response = await this.request(this.base(raw) + '/healthz', {
        redirect: 'error',
        signal: AbortSignal.any([signal, AbortSignal.timeout(1200)]),
      });
      return response.ok && (await response.text()).trim().toLowerCase() === 'ok';
    } catch {
      return false;
    }
  }
  async searx(raw: string, query: string, n: number, signal: AbortSignal) {
    const base = this.base(raw);
    this.touch();
    signal = AbortSignal.any([signal, this.closing.signal, AbortSignal.timeout(115000)]);
    if (base === EMBEDDED && !(await this.health(base, signal))) {
      await this.start('sx', signal);
      for (let i = 0; i < 20 && !(await this.health(base, signal)); i++) await wait(300, undefined, { signal });
    }
    const params = new URLSearchParams({ q: query, format: 'json', engines: 'google,bing,duckduckgo,wikipedia,github' });
    signal.throwIfAborted();
    const r = await this.request(base + '/search?' + params, {
      signal: AbortSignal.any([signal, AbortSignal.timeout(22000)]),
      redirect: 'error',
    });
    if (!r.ok) {
      await r.body?.cancel();
      throw Error(r.status === 403 ? 'SearXNG 403 · включите search.formats [html, json]' : 'SearXNG HTTP ' + r.status);
    }
    const body = r.body?.getReader();
    if (!body) throw Error('SearXNG empty');
    const chunks: Buffer[] = [];
    let bytes = 0;
    for (;;) {
      const part = await body.read();
      if (part.done) break;
      if ((bytes += part.value.length) > 2000000) {
        await body.cancel();
        throw Error('SearXNG response too large');
      }
      chunks.push(Buffer.from(part.value));
    }
    return parseResults(JSON.parse(Buffer.concat(chunks).toString('utf8')), 'SearXNG', n);
  }
  async free(query: string, n: number, signal: AbortSignal) {
    this.touch();
    signal = AbortSignal.any([signal, this.closing.signal, AbortSignal.timeout(120000)]);
    const c = await this.start('free', signal);
    const result = await c.callTool(
      { name: 'search', arguments: { query, engines: ['duckduckgo', 'mojeek', 'bing', 'googlenews'], max_results: n, use_cache: false } },
      CallToolResultSchema,
      { signal, timeout: 30000 },
    );
    if (result.isError) throw Error('Ошибка free-search-mcp');
    const text = CallToolResultSchema.parse(result)
      .content.filter((c) => c.type === 'text')
      .map((c) => c.text)
      .join('\n');
    return parseFree(text, n);
  }
}
