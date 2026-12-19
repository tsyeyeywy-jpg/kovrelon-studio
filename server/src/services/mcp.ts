import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { CfWorkerJsonSchemaValidator } from '@modelcontextprotocol/sdk/validation/cfworker-provider.js';
import { CallToolResultSchema, type Tool } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import { TokenStore } from './github.js';
import { redact } from '../lib/redact.js';
import type { ToolDefinition } from '../ollama/types.js';

const id = z.string().regex(/^[a-z][a-z0-9-]{0,29}$/);
const common = {
  id,
  enabled: z.boolean().default(false),
  timeoutMs: z.int().min(1000).max(120000).default(15000),
  allow: z.array(z.string().min(1).max(128)).max(64).default([]),
};
const config = z.discriminatedUnion('transport', [
  z.strictObject({
    ...common,
    transport: z.literal('stdio'),
    command: z.string().trim().min(1).max(500),
    args: z.array(z.string().max(2048)).max(40).default([]),
    env: z.record(z.string().regex(/^[a-zA-Z_][a-zA-Z0-9_]*$/), z.string().max(8192)).default({}),
  }),
  z.strictObject({
    ...common,
    transport: z.literal('http'),
    url: z.url().refine((s) => {
      const u = new URL(s);
      return (
        !u.username &&
        !u.password &&
        !u.search &&
        !u.hash &&
        (u.protocol === 'https:' || (u.protocol === 'http:' && ['127.0.0.1', '[::1]', 'localhost'].includes(u.hostname)))
      );
    }),
    token: z
      .string()
      .max(8192)
      .regex(/^[^\r\n]*$/)
      .optional(),
  }),
]);
type Server = z.infer<typeof config>;
type Connection = { client: Client; tools: Tool[]; online: boolean };
const validator = new CfWorkerJsonSchemaValidator();
export function createMcpClient(){return new Client({ name: 'kovrelon-studio', version: '6.0.0' }, { jsonSchemaValidator: validator });}
function clean(s: string, c: Server) {
  const secrets = c.transport === 'stdio' ? Object.values(c.env) : [c.token];
  for (const secret of secrets) if (secret) s = s.replaceAll(secret, '[hidden]');
  return redact(s);
}
export class McpHub {
  private servers = new Map<string, Server>();
  private links = new Map<string, Connection>();
  private logs = new Map<string, string[]>();
  private readonly vault: TokenStore;
  private busy = false;
  constructor(dir: string) {
    this.vault = new TokenStore(dir);
  }
  async init() {
    if (!this.vault.has('mcp-servers')) return;
    const data = await this.vault.load('mcp-servers');
    if (!data) throw Error('MCP vault unavailable');
    for (const c of z.array(config).max(24).parse(JSON.parse(data))) this.servers.set(c.id, c);
  }
  private log(key: string, message: string) {
    this.logs.set(key, [...(this.logs.get(key) ?? []), new Date().toISOString() + ' ' + message].slice(-60));
  }
  list() {
    return [...this.servers.values()].map((c) => {
      const link = this.links.get(c.id);
      return {
        id: c.id,
        enabled: c.enabled,
        transport: c.transport,
        allow: c.allow,
        timeoutMs: c.timeoutMs,
        endpoint: c.transport === 'http' ? new URL(c.url).origin : c.command,
        online: !!link?.online,
        tools:
          link?.tools.map((t) => ({
            name: t.name,
            description: t.description,
            inputSchema: t.inputSchema,
            outputSchema: t.outputSchema,
          })) ?? [],
        logs: this.logs.get(c.id) ?? [],
      };
    });
  }
  private async disconnect(key: string) {
    const link = this.links.get(key);
    this.links.delete(key);
    await link?.client.close().catch(() => {});
  }
  async close() {
    await Promise.all([...this.links.keys()].map((k) => this.disconnect(k)));
  }
  async manage(input: unknown) {
    const b = z
      .strictObject({
        action: z.enum(['save', 'remove', 'enable', 'disable', 'restart', 'test', 'allow']),
        id,
        config: config.optional(),
        allow: common.allow.optional(),
        approved: z.literal(true),
      })
      .parse(input);
    if (this.busy) throw Error('MCP занят');
    this.busy = true;
    try {
      const old = this.servers.get(b.id);
      if (b.action === 'test' || b.action === 'restart') {
        if (!old?.enabled) throw Error('Сервер отключён');
        await this.connect(old);
        return this.list();
      }
      const next = new Map(this.servers);
      if (b.action === 'save') {
        if (!b.config || b.config.id !== b.id) throw Error('Проверьте id');
        next.set(b.id, { ...b.config, enabled: false, allow: [] });
      } else if (!old) throw Error('Нет сервера');
      else if (b.action === 'remove') next.delete(b.id);
      else if (b.action === 'allow') next.set(b.id, { ...old, allow: b.allow ?? [] });
      else next.set(b.id, { ...old, enabled: b.action === 'enable' });
      if (next.size > 24) throw Error('Лимит серверов');
      await this.vault.save(
        JSON.stringify([...next.values()]).replace(/[^\x00-\x7F]/g, (c) => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0')),
        'mcp-servers',
      );
      this.servers = next;
      if (b.action !== 'allow') await this.disconnect(b.id);
      if (b.action === 'remove') this.logs.delete(b.id);
      else this.log(b.id, b.action);
      return this.list();
    } finally {
      this.busy = false;
    }
  }
  private async connect(c: Server) {
    await this.disconnect(c.id);
    const client = createMcpClient();
    const link: Connection = { client, tools: [], online: false };
    this.links.set(c.id, link);
    client.onclose = () => {
      link.online = false;
      this.log(c.id, 'Отключён');
    };
    client.onerror = () => this.log(c.id, 'Ошибка транспорта');
    const signal = AbortSignal.timeout(c.timeoutMs);
    const options = { signal, timeout: c.timeoutMs };
    try {
      const transport =
        c.transport === 'stdio'
          ? new StdioClientTransport({ command: c.command, args: c.args, env: c.env, stderr: 'ignore' })
          : new StreamableHTTPClientTransport(new URL(c.url), {
              requestInit: { redirect: 'error', headers: c.token ? { Authorization: 'Bearer ' + c.token } : {} },
              fetch: (url, init) =>
                fetch(url, {
                  ...init,
                  redirect: 'error',
                  signal: AbortSignal.any([...(init?.signal ? [init.signal] : []), AbortSignal.timeout(c.timeoutMs)]),
                }),
            });
      await client.connect(transport, options);
      let cursor: string | undefined;
      for (let page = 0; page < 10; page++) {
        const res = await client.listTools({ cursor }, options);
        for (const t of res.tools) {
          const raw = JSON.stringify(t);
          if (
            raw.length > 32768 ||
            link.tools.length >= 128 ||
            link.tools.some((x) => x.name === t.name) ||
            !/^[\w.-]{1,128}$/.test(t.name) ||
            clean(raw, c) !== raw
          )
            continue;
          link.tools.push(t);
        }
        cursor = res.nextCursor;
        if (!cursor) break;
      }
      await client.ping(options);
      link.online = true;
      this.log(c.id, 'Подключено · ' + link.tools.length + ' инструментов');
    } catch {
      await this.disconnect(c.id);
      this.log(c.id, signal.aborted ? 'Тайм-аут' : 'Не удалось подключиться. Проверьте транспорт и авторизацию.');
      throw Error('MCP connection failed');
    }
  }

  // Only a user-selected server can contribute schemas to this turn.
  tools(key: string) {
    const c = this.servers.get(key),
      link = this.links.get(key);
    if (!c?.enabled || !link?.online) return [];
    return link.tools
      .filter((t) => c.allow.includes(t.name))
      .map((t, i) => {
        const def: ToolDefinition = {
          type: 'function',
          function: {
            name: 'mcp_' + key.replaceAll('-', '_') + '_' + i,
            description: (t.name + ' ' + (t.description ?? '')).slice(0, 450),
            parameters: t.inputSchema,
          },
        };
        return {
          def,
          label: c.id + ' / ' + t.name,
          run: async (args: Record<string, unknown>, signal: AbortSignal) => {
            if (this.servers.get(key) !== c || this.links.get(key) !== link || !link.online)
              throw Error('MCP configuration changed');
            signal.throwIfAborted();
            if (JSON.stringify(args).length > 16000 || !validator.getValidator(t.inputSchema)(args).valid)
              throw Error('Invalid MCP arguments');
            this.log(key, 'Вызов ' + t.name);
            try {
              const raw = await link.client.callTool({ name: t.name, arguments: args }, CallToolResultSchema, {
                signal,
                timeout: c.timeoutMs,
              });
              const result = CallToolResultSchema.parse(raw);
              if (result.isError) throw Error('MCP error');
              const text = result.content
                .filter((x) => x.type === 'text')
                .map((x) => x.text)
                .join('\n');
              const output = clean((text || JSON.stringify(result.structuredContent ?? {})).slice(0, 32000), c).slice(0, 8000);
              this.log(key, 'OK ' + t.name);
              return output;
            } catch {
              this.log(key, 'Ошибка ' + t.name);
              throw Error('Ошибка MCP или тайм-аут');
            }
          },
        };
      });
  }
}
export type ExtraTool = ReturnType<McpHub['tools']>[number];
