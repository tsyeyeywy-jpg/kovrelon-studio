import type { FastifyReply, FastifyRequest } from 'fastify';

export interface SseChannel {
  send(event: string, data: unknown): void;
  close(): void;
  closed: boolean;
  /** Aborted when the browser disconnects. */
  signal: AbortSignal;
}

export function openSse(req: FastifyRequest, reply: FastifyReply): SseChannel {
  reply.hijack();
  const raw = reply.raw;
  raw.writeHead(200, {
    'content-type': 'text/event-stream; charset=utf-8',
    'cache-control': 'no-cache, no-transform',
    connection: 'keep-alive',
    'x-content-type-options': 'nosniff',
    'x-accel-buffering': 'no',
  });
  raw.flushHeaders?.();
  const ac = new AbortController();
  const ch: SseChannel = {
    closed: false,
    signal: ac.signal,
    send(event, data) {
      if (ch.closed) return;
      raw.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    },
    close() {
      if (ch.closed) return;
      ch.closed = true;
      clearInterval(ping);
      raw.end();
    },
  };
  const ping = setInterval(() => !ch.closed && raw.write(': ping\n\n'), 15_000);
  // Note: listen on the *response*: IncomingMessage 'close' fires as soon as
  // the request body has been consumed, not when the client disconnects.
  raw.on('close', () => {
    clearInterval(ping);
    if (!raw.writableFinished) {
      ch.closed = true;
      ac.abort();
    }
  });
  void req;
  return ch;
}
