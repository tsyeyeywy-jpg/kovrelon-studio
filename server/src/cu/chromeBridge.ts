import { randomBytes, randomUUID } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import { z } from 'zod';

export type TabCommand = { op: 'navigate' | 'read' | 'status' | 'scroll'; url?: string; dy?: number };
const result = z.object({
  id: z.string().uuid(), ok: z.boolean(), text: z.string().max(16000).optional(),
  url: z.string().max(4000).optional(), title: z.string().max(500).optional(),
});
type Result = z.infer<typeof result>;
type Pending = { id: string; cmd: TabCommand; sent: boolean; finish: (value?: Result) => void };

// This endpoint is separate from the application API. One explicit pairing, one chat,
// one extension instance. Commands are delivered at most once, even on transport errors.
export class ChromeBridge {
  private server?: Server;
  private owner?: string;
  private pending?: Pending;
  private last = 0;
  private expiry?: NodeJS.Timeout;
  private generation = 0;
  private selected = false;

  status() {
    return { enabled: this.selected, online: !!this.server && Date.now() - this.last < 5000 };
  }
  get session() { return this.selected ? this.generation : 0; }

  close(expired = false) {
    this.selected = expired; // A lost connection must never silently switch to native input.
    this.pending?.finish();
    clearTimeout(this.expiry);
    this.server?.close();
    this.server?.closeAllConnections();
    this.server = undefined;
    this.last = 0;
    this.owner = undefined;
  }

  async pair() {
    this.close();
    const token = randomBytes(32).toString('base64url');
    let origin = '';
    let port = 0;
    const server = createServer({ requestTimeout: 5000, headersTimeout: 5000 }, async (req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      const end = (code: number, value?: unknown) => {
        res.writeHead(code, { 'content-type': 'application/json' });
        res.end(JSON.stringify(value ?? {}));
      };
      const source = req.headers.origin ?? '';
      if (server !== this.server || req.method !== 'POST' || req.url !== '/' ||
          req.headers.host !== '127.0.0.1:' + port || req.headers.authorization !== 'Bearer ' + token ||
          !/^chrome-extension:\/\/[a-p]{32}$/.test(source) || (origin && origin !== source)) return end(403);
      try {
        let raw = '';
        req.setEncoding('utf8');
        for await (const part of req) {
          raw += part;
          if (raw.length > 64000) return end(413);
        }
        if (server !== this.server || (origin && origin !== source)) return end(403);
        const body = JSON.parse(raw);
        origin = source;
        this.last = Date.now();
        const p = this.pending;
        if (body.check) return end(200, { live: !!p && p.sent && p.id === body.check });
        if (body.id) {
          const r = result.parse(body);
          if (p?.sent && r.id === p.id) p.finish(r);
          return end(200);
        }
        if (!p || p.sent) return end(200);
        p.sent = true;
        end(200, { id: p.id, ...p.cmd });
      } catch { end(400); }
    });
    this.server = server;
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', resolve);
    });
    const a = server.address();
    if (server !== this.server || !a || typeof a === 'string') throw new Error('Подключение отменено');
    port = a.port;
    this.selected = true;
    this.generation++;
    this.expiry = setTimeout(() => this.close(true), 30 * 60_000);
    this.expiry.unref();
    return port + ':' + token;
  }

  async send(session: number, owner: string, cmd: TabCommand, signal: AbortSignal): Promise<Result | undefined> {
    if (!session || session !== this.session || !this.status().online || signal.aborted || this.pending ||
        (this.owner && owner !== this.owner)) return;
    this.owner = owner;
    return new Promise(resolve => {
      const id = randomUUID();
      const finish = (r?: Result) => {
        if (this.pending?.id !== id) return;
        clearTimeout(timeout);
        signal.removeEventListener('abort', abort);
        this.pending = undefined;
        resolve(r);
      };
      const abort = () => finish();
      const timeout = setTimeout(abort, 22000);
      this.pending = { id, cmd, sent: false, finish };
      signal.addEventListener('abort', abort, { once: true });
    });
  }
}
