import http from 'node:http';
import https from 'node:https';
import tls from 'node:tls';
import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import ipaddr from 'ipaddr.js';

export function publicIP(host: string) {
  const ip = ipaddr.parse(host);
  return ip.range() === 'unicast' && (ip.kind() === 'ipv4' || (ip as ipaddr.IPv6).match(ipaddr.parse('2000::') as ipaddr.IPv6, 3));
}
export function publicURL(raw: string) {
  const u = new URL(raw);
  const host = u.hostname.replace(/^\[|\]$|\.$/g, '');
  if (
    raw.length > 2048 ||
    !['http:', 'https:'].includes(u.protocol) ||
    u.username ||
    u.password ||
    u.port ||
    (isIP(host) ? !publicIP(host) : !host.includes('.') || /(^|\.)(localhost|internal|local|lan|home|arpa|onion)$/i.test(host)) ||
    /(^|\.)(?:google\.[a-z.]+|bing\.com|customsearch\.googleapis\.com)$/i.test(host)
  )
    throw Error('BLOCKED: адреса локальной сети, служебные URL и поисковые страницы не открываются');
  return u;
}

let certificates: string[] | undefined;
export function trustedRoots() {
  return (certificates ??= [...tls.rootCertificates, ...(tls.getCACertificates?.('system') ?? [])]);
}

const resolveAll = (host: string) => lookup(host, { all: true, verbatim: true });

// One hop only. Pin the socket to a validated DNS answer while preserving TLS and the Host header.
export const publicFetch: typeof fetch = async (input, init) => {
  const url = publicURL(String(input));
  const host = url.hostname.replace(/^\[|\]$/g, '');
  init?.signal?.throwIfAborted();
  const answers = await new Promise<Awaited<ReturnType<typeof resolveAll>>>((resolve, reject) => {
    const signal = init?.signal;
    const cancel = () => reject(signal?.reason);
    signal?.addEventListener('abort', cancel, { once: true });
    resolveAll(host)
      .then(resolve, reject)
      .finally(() => signal?.removeEventListener('abort', cancel));
  });
  if (!answers.length || !answers.every((x) => publicIP(x.address))) throw Error('BLOCKED: private DNS');
  init?.signal?.throwIfAborted();
  const secure = url.protocol === 'https:';
  return new Promise<Response>((resolve, reject) => {
    const req = (secure ? https : http).request(
      {
        hostname: answers[0]!.address,
        servername: isIP(host) ? undefined : host,
        ca: secure ? trustedRoots() : undefined,
        path: url.pathname + url.search,
        agent: false,
        signal: init?.signal ?? undefined,
        headers: { ...Object.fromEntries(new Headers(init?.headers)), host: url.host, 'accept-encoding': 'identity' },
      },
      (res) => {
        const chunks: Buffer[] = [];
        let bytes = 0;
        res.on('error', reject);
        res.on('data', (chunk: Buffer) => {
          if ((bytes += chunk.length) > 4_000_000) res.destroy(Error('BLOCKED: page too large'));
          else chunks.push(chunk);
        });
        res.on('end', () => {
          try {
            const status = res.statusCode ?? 500;
            resolve(
              new Response([204, 205, 304].includes(status) ? null : new Uint8Array(Buffer.concat(chunks)), {
                status,
                headers: { 'content-type': res.headers['content-type'] ?? '', location: res.headers.location ?? '' },
              }),
            );
          } catch (e) {
            reject(e);
          }
        });
      },
    );
    req.on('error', reject);
    req.end();
  });
};
