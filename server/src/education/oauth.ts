import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import http from 'node:http';
import { redact } from '../lib/redact.js';

/**
 * Google OAuth 2.0 for an installed app: loopback on 127.0.0.1 and PKCE.
 * The user opens the URL; they never paste a token. Tokens stay in TokenStore.
 *
 * Auth:  https://accounts.google.com/o/oauth2/v2/auth
 * Token: https://oauth2.googleapis.com/token
 * Docs:  https://developers.google.com/identity/protocols/oauth2/native-app
 */

export const CLASSROOM_SCOPES = [
  'https://www.googleapis.com/auth/classroom.courses.readonly',
  'https://www.googleapis.com/auth/classroom.coursework.me.readonly',
  'https://www.googleapis.com/auth/classroom.student-submissions.me.readonly',
  'https://www.googleapis.com/auth/classroom.announcements.readonly',
  'https://www.googleapis.com/auth/classroom.courseworkmaterials.readonly',
] as const;

const SCOPE_SET = new Set<string>(CLASSROOM_SCOPES);
export const AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
export const TOKEN_URL = 'https://oauth2.googleapis.com/token';
export const TOKEN_SECRET = 'google-classroom-token';
export const CLIENT_SECRET_NAME = 'google-oauth-client-secret';

const TOKEN_RE = /ya29\.[0-9A-Za-z_~+./-]+=*/g;
const REFRESH_RE = /1\/\/[0-9A-Za-z_~+./-]+/g;

/** Strip access tokens, refresh tokens, and any extra secrets before a string can be logged or shown. */
export function scrubSecrets(text: string, extra: string[] = []): string {
  let s = redact(text).replace(TOKEN_RE, 'ya29.***').replace(REFRESH_RE, '1//***');
  for (const secret of extra) {
    if (secret && secret.length >= 8) s = s.split(secret).join('***');
  }
  return s;
}

export function buildAuthUrl(opts: { clientId: string; redirectUri: string; state: string; codeChallenge: string; scopes?: readonly string[]; authUrl?: string }): string {
  const scopes = opts.scopes ?? CLASSROOM_SCOPES;
  for (const s of scopes) {
    if (!SCOPE_SET.has(s)) throw new Error(`Scope не разрешён: ${s}`);
  }
  const u = new URL(opts.authUrl ?? AUTH_URL);
  if (u.origin !== 'https://accounts.google.com' && u.hostname !== '127.0.0.1' && u.hostname !== 'localhost') {
    throw new Error('Адрес авторизации Google подменён');
  }
  u.searchParams.set('client_id', opts.clientId);
  u.searchParams.set('redirect_uri', opts.redirectUri);
  u.searchParams.set('response_type', 'code');
  u.searchParams.set('scope', scopes.join(' '));
  u.searchParams.set('code_challenge', opts.codeChallenge);
  u.searchParams.set('code_challenge_method', 'S256');
  u.searchParams.set('state', opts.state);
  u.searchParams.set('access_type', 'offline');
  u.searchParams.set('prompt', 'consent');
  return u.toString();
}

const b64url = (buf: Buffer) => buf.toString('base64url');

export interface SecretStore {
  protection: 'dpapi' | 'file-key';
  has(name?: string): boolean;
  save(secret: string, name?: string): Promise<void>;
  load(name?: string): Promise<string | null>;
  clear(name?: string): void;
}

interface Vault {
  accessToken: string;
  refreshToken: string | null;
  expiresAt: number;
  scope: string;
  obtainedAt: number;
}

export type FlowState = 'pending' | 'success' | 'error' | 'expired' | 'cancelled';

interface Flow {
  id: string;
  state: string;
  verifier: string;
  redirectUri: string;
  status: FlowState;
  error?: string;
  busy?: boolean;
  server?: http.Server;
  timer?: NodeJS.Timeout;
}

function safeEqual(a: string, b: string) {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  if (x.length !== y.length) return false;
  return timingSafeEqual(x, y);
}

const PAGE = (text: string) => {
  const safe = text.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]!);
  return `<!doctype html><meta charset="utf-8"><title>Kovrelon</title><body style="font-family:system-ui;padding:24px"><p>${safe}</p></body>`;
};

export class GoogleAuth {
  private flows = new Map<string, Flow>();
  constructor(private o: { store: SecretStore; clientId: () => string; tokenUrl?: string; authUrl?: string; fetchImpl?: typeof fetch; log?: (line: string) => void }) {}

  private log(line: string, secrets: string[] = []) {
    this.o.log?.(scrubSecrets(line, secrets));
  }

  clientId() {
    return this.o.clientId().trim();
  }

  /** Public view. Never includes an access token, refresh token, auth code, or client secret. */
  async status(): Promise<{ configured: boolean; hasSecret: boolean; hasToken: boolean; grantedScope: string | null; expiresAt: number | null; protection: 'dpapi' | 'file-key' }> {
    const vault = await this.vault();
    return {
      configured: !!this.clientId(),
      hasSecret: this.o.store.has(CLIENT_SECRET_NAME),
      hasToken: !!vault,
      grantedScope: vault?.scope ?? null,
      expiresAt: vault?.expiresAt ?? null,
      protection: this.o.store.protection,
    };
  }

  private async vault(): Promise<Vault | null> {
    const raw = await this.o.store.load(TOKEN_SECRET);
    if (!raw) return null;
    try {
      const j = JSON.parse(raw) as Vault;
      if (!j || typeof j.accessToken !== 'string' || !j.accessToken) return null;
      return j;
    } catch {
      return null;
    }
  }

  async saveClientSecret(secret: string | null) {
    if (!secret?.trim()) {
      this.o.store.clear(CLIENT_SECRET_NAME);
      return;
    }
    await this.o.store.save(secret.trim(), CLIENT_SECRET_NAME);
  }

  async disconnect() {
    this.o.store.clear(TOKEN_SECRET);
  }

  async start(): Promise<{ id: string; url: string; redirectUri: string; scopes: string[] }> {
    const clientId = this.clientId();
    if (!clientId) throw new Error('OAuth client не указан. Создайте Desktop client в Google Cloud Console и вставьте его client id.');
    for (const f of this.flows.values()) this.finish(f, 'cancelled');
    const verifier = b64url(randomBytes(32));
    const challenge = b64url(createHash('sha256').update(verifier).digest());
    const state = b64url(randomBytes(16));
    const id = randomUUID();
    const flow: Flow = { id, state, verifier, redirectUri: '', status: 'pending' };
    const server = http.createServer((req, res) => void this.onCallback(flow, req, res));
    await new Promise<void>((resolve, reject) => {
      const onErr = (e: Error) => reject(e);
      server.once('error', onErr);
      server.listen(0, '127.0.0.1', () => {
        server.removeListener('error', onErr);
        resolve();
      });
    });
    const addr = server.address();
    if (!addr || typeof addr === 'string') {
      server.close();
      throw new Error('Не удалось открыть loopback 127.0.0.1');
    }
    flow.redirectUri = `http://127.0.0.1:${addr.port}`;
    flow.server = server;
    flow.timer = setTimeout(() => this.finish(flow, 'expired', 'Время входа истекло'), 3 * 60 * 1000);
    flow.timer.unref?.();
    this.flows.set(id, flow);
    const url = buildAuthUrl({ clientId, redirectUri: flow.redirectUri, state, codeChallenge: challenge, authUrl: this.o.authUrl });
    this.log('oauth start: loopback открыт, токен не запрашивался');
    return { id, url, redirectUri: flow.redirectUri, scopes: [...CLASSROOM_SCOPES] };
  }

  flow(id: string): { id: string; status: FlowState; error?: string } | null {
    const f = this.flows.get(id);
    if (!f) return null;
    return { id: f.id, status: f.status, error: f.error };
  }

  cancel(id: string) {
    const f = this.flows.get(id);
    if (!f) return false;
    this.finish(f, 'cancelled');
    return true;
  }

  stopAll() {
    for (const f of this.flows.values()) this.finish(f, 'cancelled');
  }

  private finish(flow: Flow, status: FlowState, error?: string) {
    if (flow.status === 'pending') flow.status = status;
    if (error && !flow.error) flow.error = scrubSecrets(error, [flow.verifier]);
    if (flow.timer) clearTimeout(flow.timer);
    flow.server?.close();
    flow.server = undefined;
  }

  private async onCallback(flow: Flow, req: http.IncomingMessage, res: http.ServerResponse) {
    if (req.method !== 'GET') {
      res.writeHead(405, { 'content-type': 'text/plain; charset=utf-8' }).end('Method not allowed');
      return;
    }
    const url = new URL(req.url ?? '/', flow.redirectUri);
    if (url.pathname === '/favicon.ico') {
      res.writeHead(404).end();
      return;
    }
    const code = url.searchParams.get('code') ?? '';
    const state = url.searchParams.get('state') ?? '';
    const err = url.searchParams.get('error');
    const send = (status: number, text: string) => {
      res.writeHead(status, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' }).end(PAGE(text));
    };
    if (flow.status !== 'pending' || flow.busy) {
      send(409, 'Это окно входа уже закрыто.');
      return;
    }
    flow.busy = true;
    if (!safeEqual(state, flow.state)) {
      send(400, 'Вход отклонён: state не совпал.');
      this.finish(flow, 'error', 'state не совпал');
      return;
    }
    if (err) {
      const desc = scrubSecrets(url.searchParams.get('error_description') ?? err, [code, flow.verifier]);
      this.log(`oauth callback error: ${desc}`, [code, flow.verifier]);
      send(200, `Google вернул ошибку: ${desc}`);
      this.finish(flow, 'error', desc);
      return;
    }
    if (!code || code.length > 2048) {
      send(400, 'Google не передал код авторизации.');
      this.finish(flow, 'error', 'Нет authorization code');
      return;
    }
    try {
      await this.exchangeCode({ code, redirectUri: flow.redirectUri, codeVerifier: flow.verifier });
      this.log('oauth token exchange: успех, тело ответа не записывалось');
      send(200, 'Kovrelon сохранил доступ к Classroom на этом ПК. Окно можно закрыть. Токен в страницу не выводится.');
      this.finish(flow, 'success');
    } catch (e) {
      const msg = scrubSecrets((e as Error).message, [code, flow.verifier]);
      this.log(`oauth token exchange failed: ${msg}`, [code, flow.verifier]);
      send(200, `Не удалось обменять код: ${msg}`);
      this.finish(flow, 'error', msg);
    }
  }

  private async exchangeCode(opts: { code: string; redirectUri: string; codeVerifier: string; refresh?: boolean }) {
    const clientId = this.clientId();
    const secret = (await this.o.store.load(CLIENT_SECRET_NAME).catch(() => null))?.trim() || '';
    const body = new URLSearchParams({
      client_id: clientId,
      grant_type: opts.refresh ? 'refresh_token' : 'authorization_code',
    });
    if (opts.refresh) body.set('refresh_token', opts.code);
    else {
      body.set('code', opts.code);
      body.set('code_verifier', opts.codeVerifier);
      body.set('redirect_uri', opts.redirectUri);
    }
    if (secret) body.set('client_secret', secret);
    const fetchImpl = this.o.fetchImpl ?? fetch;
    const tokenUrl = this.o.tokenUrl ?? TOKEN_URL;
    let res: Response;
    try {
      res = await fetchImpl(tokenUrl, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
        body,
      });
    } catch (e) {
      throw new Error(`Сервер токенов Google недоступен: ${scrubSecrets((e as Error).message, [opts.code, opts.codeVerifier, secret])}`);
    }
    const text = await res.text();
    let json: Record<string, unknown> = {};
    try {
      json = text ? (JSON.parse(text) as Record<string, unknown>) : {};
    } catch {
      throw new Error(`Ответ токена не JSON (HTTP ${res.status})`);
    }
    if (!res.ok || typeof json.access_token !== 'string') {
      const desc = typeof json.error_description === 'string' ? json.error_description : typeof json.error === 'string' ? json.error : `HTTP ${res.status}`;
      throw new Error(scrubSecrets(desc, [opts.code, opts.codeVerifier, secret, typeof json.access_token === 'string' ? json.access_token : '']));
    }
    const prev = await this.vault();
    const vault: Vault = {
      accessToken: json.access_token,
      refreshToken: typeof json.refresh_token === 'string' ? json.refresh_token : prev?.refreshToken ?? null,
      expiresAt: Date.now() + (typeof json.expires_in === 'number' ? json.expires_in : 3600) * 1000,
      scope: typeof json.scope === 'string' ? json.scope : CLASSROOM_SCOPES.join(' '),
      obtainedAt: Date.now(),
    };
    await this.o.store.save(JSON.stringify(vault), TOKEN_SECRET);
  }

  /** Exchange the refresh token even when the access token has not expired (revoked or HTTP 401). */
  async forceRefresh() {
    const v = await this.vault();
    if (!v?.refreshToken) throw new Error('Нет refresh token. Войдите через Google снова.');
    await this.exchangeCode({ code: v.refreshToken, redirectUri: '', codeVerifier: '', refresh: true });
  }

  /** Access token for a server-side Classroom call. Null when the user has not signed in. */
  async accessToken(): Promise<string | null> {
    const v = await this.vault();
    if (!v) return null;
    if (v.expiresAt > Date.now() + 60_000) return v.accessToken;
    if (!v.refreshToken) return null;
    try {
      await this.exchangeCode({ code: v.refreshToken, redirectUri: '', codeVerifier: '', refresh: true });
    } catch (e) {
      this.log(`oauth refresh failed: ${scrubSecrets((e as Error).message, [v.accessToken, v.refreshToken])}`, [v.accessToken, v.refreshToken]);
      throw e;
    }
    return (await this.vault())?.accessToken ?? null;
  }
}
