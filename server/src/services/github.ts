import { createCipheriv, createDecipheriv, randomBytes, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { run } from '../lib/proc.js';
import { git, safeEnv } from '../agent/tools.js';
import type { Workspace } from '../projects/workspace.js';

/**
 * Encrypted secret storage. Secrets are never returned by any API, never
 * logged and never placed in model context or agent commands.
 *  - Windows: DPAPI (CurrentUser) via PowerShell; the secret goes through stdin, not argv.
 *  - Other OS: AES-256-GCM with a random key file (mode 0600) — weaker, and reported as such.
 */
export class TokenStore {
  private dir: string;
  constructor(dataDir: string) {
    this.dir = path.join(dataDir, 'secrets');
  }
  get protection(): 'dpapi' | 'file-key' {
    return process.platform === 'win32' ? 'dpapi' : 'file-key';
  }
  private file(name: string) {
    return path.join(this.dir, `${name}.${this.protection === 'dpapi' ? 'dpapi' : 'enc'}`);
  }
  has(name = 'github') {
    return fs.existsSync(this.file(name));
  }
  async save(secret: string, name = 'github') {
    fs.mkdirSync(this.dir, { recursive: true, mode: 0o700 });
    let blob: string;
    if (this.protection === 'dpapi') {
      const r = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', "Add-Type -AssemblyName System.Security; $t=[Console]::In.ReadToEnd(); $p=[Security.Cryptography.ProtectedData]::Protect([Text.Encoding]::UTF8.GetBytes($t),$null,'CurrentUser'); [Convert]::ToBase64String($p)"], { input: secret, timeoutMs: 20_000 });
      if (r.code !== 0 || !r.stdout.trim()) throw new Error('Не удалось зашифровать данные через DPAPI');
      blob = r.stdout.trim();
    } else {
      const iv = randomBytes(12);
      const c = createCipheriv('aes-256-gcm', this.key(), iv);
      const enc = Buffer.concat([c.update(secret, 'utf8'), c.final()]);
      blob = Buffer.concat([iv, c.getAuthTag(), enc]).toString('base64');
    }
    // Atomic replace so a crash never leaves a half-written secret.
    const tmp = `${this.file(name)}.${randomUUID()}.tmp`;
    fs.writeFileSync(tmp, blob, { mode: 0o600 });
    fs.renameSync(tmp, this.file(name));
  }
  async load(name = 'github'): Promise<string | null> {
    if (!this.has(name)) return null;
    const blob = fs.readFileSync(this.file(name), 'utf8').trim();
    if (this.protection === 'dpapi') {
      const r = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', "Add-Type -AssemblyName System.Security; $b=[Convert]::FromBase64String([Console]::In.ReadToEnd().Trim()); [Text.Encoding]::UTF8.GetString([Security.Cryptography.ProtectedData]::Unprotect($b,$null,'CurrentUser'))"], { input: blob, timeoutMs: 20_000 });
      return r.code === 0 ? r.stdout.replace(/\r?\n$/, '') : null;
    }
    const raw = Buffer.from(blob, 'base64');
    const d = createDecipheriv('aes-256-gcm', this.key(), raw.subarray(0, 12));
    d.setAuthTag(raw.subarray(12, 28));
    return Buffer.concat([d.update(raw.subarray(28)), d.final()]).toString('utf8');
  }
  clear(name = 'github') {
    for (const ext of ['dpapi', 'enc']) fs.rmSync(path.join(this.dir, `${name}.${ext}`), { force: true });
  }
  private key(): Buffer {
    fs.mkdirSync(this.dir, { recursive: true, mode: 0o700 });
    const f = path.join(this.dir, 'key');
    if (!fs.existsSync(f)) fs.writeFileSync(f, randomBytes(32), { mode: 0o600 });
    return fs.readFileSync(f);
  }
}

export interface GhRelease { tag: string; name: string; prerelease: boolean; publishedAt: string; notes: string; url: string; assets: { id: number; name: string; size: number; digest: string | null }[] }

export class GitHubError extends Error {
  constructor(message: string, public status = 502, public kind?: string) {
    super(message);
  }
}

interface Account {
  login: string;
  name: string | null;
  avatarUrl: string | null;
  token: string;
  scopes: string[];
  method: 'device' | 'pat';
  createdAt: number;
  /** Set only for tokens that expire (GitHub App user tokens). */
  expiresAt: number | null;
  needsReauth: boolean;
}
interface Vault {
  version: 2;
  active: string | null;
  accounts: Account[];
}

export type DeviceFlowState = 'pending' | 'success' | 'denied' | 'expired' | 'error' | 'cancelled';
interface DeviceFlow {
  id: string;
  deviceCode: string;
  userCode: string;
  verificationUri: string;
  expiresAt: number;
  interval: number;
  state: DeviceFlowState;
  error?: string;
  login?: string;
  scopes: string[];
  timer?: NodeJS.Timeout;
}

/** Scopes requested by the device flow (OAuth App). Only what enabled features need. */
export function scopesFor(opts: { privateRepos: boolean }): string[] {
  // read:user — profile and avatar; public_repo / repo — list, clone, push and open PRs.
  return ['read:user', opts.privateRepos ? 'repo' : 'public_repo'];
}

export const SCOPE_INFO: Record<string, string> = {
  'read:user': 'имя, логин и аватар вашего профиля',
  public_repo: 'публичные репозитории: просмотр, клонирование, push и pull request (только после вашего подтверждения в Kovrelon)',
  repo: 'публичные и приватные репозитории: просмотр, клонирование, push и pull request (только после вашего подтверждения в Kovrelon)',
};

const GH_TOKEN_RE = /^(gh[pousr]_[A-Za-z0-9_]{20,255}|github_pat_[A-Za-z0-9_]{20,255})$/;

export class GitHubService {
  private vault: Vault | null = null;
  private flows = new Map<string, DeviceFlow>();

  constructor(
    private store: TokenStore,
    private opts: { clientId: () => string | undefined; apiBase?: string; webBase?: string; avatarDir?: string; online?: () => boolean } = { clientId: () => undefined },
  ) {}
  /** Phase 85: the user can turn off every GitHub network call (API, sign-in, avatars, git push/clone). */
  private ensureOnline() {
    if (this.opts.online && !this.opts.online()) throw new GitHubError('Доступ к GitHub выключен в настройках (Настройки → Сеть).', 403, 'network_disabled');
  }
  private get apiBase() {
    return this.opts.apiBase ?? process.env.NEXUS_GITHUB_API ?? 'https://api.github.com';
  }
  private get webBase() {
    return this.opts.webBase ?? process.env.NEXUS_GITHUB_WEB ?? 'https://github.com';
  }
  clientId(): { id: string | null; source: 'settings' | 'env' | null } {
    const s = this.opts.clientId()?.trim();
    if (s) return { id: s, source: 'settings' };
    const e = process.env.NEXUS_GITHUB_CLIENT_ID?.trim();
    return e ? { id: e, source: 'env' } : { id: null, source: null };
  }

  // ---------------------------------------------------------------- vault
  private async loadVault(): Promise<Vault> {
    if (this.vault) return this.vault;
    const raw = await this.store.load('github-accounts');
    let v: Vault = { version: 2, active: null, accounts: [] };
    if (raw) {
      try {
        const j = JSON.parse(raw) as Vault;
        if (j.version === 2 && Array.isArray(j.accounts)) v = j;
      } catch {
        /* corrupt: start empty */
      }
    }
    // Migrate the single token stored by 0.5.0-beta.
    if (!v.accounts.length && this.store.has('github')) {
      const legacy = await this.store.load('github');
      if (legacy && GH_TOKEN_RE.test(legacy)) {
        try {
          const me = await this.profile(legacy);
          v.accounts.push({ ...me, token: legacy, method: 'pat', createdAt: Date.now(), expiresAt: null, needsReauth: false });
          v.active = me.login;
          this.vault = v;
          await this.persist();
        } catch {
          /* keep legacy file until it can be verified */
        }
      }
      if (v.accounts.length) this.store.clear('github');
    }
    this.vault = v;
    return v;
  }
  private async persist() {
    const v = this.vault!;
    if (!v.accounts.length) this.store.clear('github-accounts');
    else await this.store.save(JSON.stringify(v), 'github-accounts');
  }
  private async active(): Promise<Account | null> {
    const v = await this.loadVault();
    return v.accounts.find((a) => a.login === v.active) ?? v.accounts[0] ?? null;
  }
  private async upsert(a: Account) {
    const v = await this.loadVault();
    v.accounts = [...v.accounts.filter((x) => x.login.toLowerCase() !== a.login.toLowerCase()), a];
    v.active = a.login;
    await this.persist();
  }

  /** Public view: never contains a token. */
  async status() {
    const v = await this.loadVault();
    const act = await this.active();
    const cid = this.clientId();
    const pub = (a: Account) => ({ login: a.login, name: a.name, avatar: a.avatarUrl ? `/api/github/avatar/${encodeURIComponent(a.login)}` : null, scopes: a.scopes, method: a.method, expiresAt: a.expiresAt, needsReauth: a.needsReauth || (a.expiresAt !== null && a.expiresAt < Date.now()), active: a.login === act?.login });
    return {
      configured: !!cid.id,
      clientIdSource: cid.source,
      connected: !!act && !pub(act).needsReauth,
      login: act?.login,
      scopes: act?.scopes,
      account: act ? pub(act) : null,
      accounts: v.accounts.map(pub),
      protection: this.store.protection,
      scopeInfo: SCOPE_INFO,
    };
  }

  // ---------------------------------------------------------------- Releases (Phase 110)
  /** Releases of `repo`. The signed-in account's token is used server-side when there is one (private repos); it never leaves the server. */
  async releases(repo: string): Promise<GhRelease[]> {
    this.ensureOnline();
    const acct = await this.active().catch(() => null);
    let r: Response;
    try {
      r = await fetch(`${this.apiBase}/repos/${repo}/releases?per_page=30`, {
        headers: { ...(acct?.token ? { authorization: `Bearer ${acct.token}` } : {}), accept: 'application/vnd.github+json', 'x-github-api-version': '2022-11-28', 'user-agent': 'kovrelon-studio' },
        signal: AbortSignal.timeout(20_000),
      });
    } catch (e) {
      throw new GitHubError(`GitHub недоступен: ${(e as Error).message}`, 502, 'network');
    }
    if (r.status === 404) throw new GitHubError(acct ? `Репозиторий ${repo} не найден или у аккаунта нет доступа` : `Репозиторий ${repo} не найден. Если он приватный — войдите в GitHub (Настройки → GitHub).`, 404, 'not_found');
    if (!r.ok) throw new GitHubError(`GitHub ответил HTTP ${r.status}`, 502, 'http');
    const j = (await r.json()) as Record<string, any>[];
    return j
      .filter((x) => !x.draft)
      .map((x) => ({
        tag: String(x.tag_name),
        name: String(x.name || x.tag_name),
        prerelease: !!x.prerelease,
        publishedAt: String(x.published_at ?? ''),
        notes: String(x.body ?? ''),
        url: String(x.html_url ?? ''),
        assets: ((x.assets ?? []) as Record<string, any>[]).map((a) => ({ id: Number(a.id), name: String(a.name), size: Number(a.size), digest: typeof a.digest === 'string' ? a.digest : null })),
      }));
  }

  /** Download one release asset to `dest`, hashing it on the way. */
  async downloadAsset(repo: string, assetId: number, dest: string, signal?: AbortSignal): Promise<{ bytes: number; sha256: string }> {
    this.ensureOnline();
    const acct = await this.active().catch(() => null);
    const r = await fetch(`${this.apiBase}/repos/${repo}/releases/assets/${assetId}`, {
      headers: { ...(acct?.token ? { authorization: `Bearer ${acct.token}` } : {}), accept: 'application/octet-stream', 'user-agent': 'kovrelon-studio' },
      redirect: 'follow',
      signal: AbortSignal.any([AbortSignal.timeout(30 * 60_000), ...(signal ? [signal] : [])]),
    });
    if (!r.ok || !r.body) throw new GitHubError(`Не удалось скачать файл: HTTP ${r.status}`, 502, 'http');
    const { createHash } = await import('node:crypto');
    const fsm = await import('node:fs');
    const h = createHash('sha256');
    let bytes = 0;
    const out = fsm.createWriteStream(dest);
    try {
      for await (const chunk of r.body as unknown as AsyncIterable<Uint8Array>) {
        h.update(chunk);
        bytes += chunk.length;
        if (!out.write(chunk)) await new Promise((res) => out.once('drain', res));
      }
    } finally {
      await new Promise((res) => out.end(res));
    }
    return { bytes, sha256: h.digest('hex') };
  }

  // ---------------------------------------------------------------- HTTP
  private async call<T = Record<string, unknown>>(method: string, p: string, body?: unknown, token?: string): Promise<{ j: T; headers: Headers }> {
    this.ensureOnline();
    const acct = token ? null : await this.active();
    const t = token ?? acct?.token;
    if (!t) throw new GitHubError('GitHub не подключён', 401, 'not_connected');
    let r: Response;
    try {
      r = await fetch(this.apiBase + p, {
        method,
        headers: { authorization: `Bearer ${t}`, accept: 'application/vnd.github+json', 'x-github-api-version': '2022-11-28', 'user-agent': 'kovrelon-studio', ...(body ? { 'content-type': 'application/json' } : {}) },
        body: body ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(20_000),
      });
    } catch (e) {
      throw new GitHubError(`GitHub недоступен: ${(e as Error).message}`, 502, 'network');
    }
    const j = (await r.json().catch(() => ({}))) as T & { message?: string };
    if (r.status === 401 && acct) {
      // Revoked or expired: keep the account listed, ask the user to sign in again.
      acct.needsReauth = true;
      await this.persist();
      throw new GitHubError('Сессия GitHub истекла или доступ отозван. Войдите снова.', 401, 'reauth');
    }
    if (r.status === 401) throw new GitHubError('GitHub отклонил учётные данные (401).', 401, 'bad_credentials');
    if (!r.ok) {
      const remaining = r.headers.get('x-ratelimit-remaining');
      if (r.status === 403 && remaining === '0') throw new GitHubError('Исчерпан лимит запросов GitHub API. Попробуйте позже.', 429, 'rate_limit');
      throw new GitHubError(`GitHub ${r.status}: ${String(j.message ?? r.statusText)}`, r.status === 404 ? 404 : r.status === 422 ? 422 : r.status === 403 ? 403 : 502);
    }
    return { j, headers: r.headers };
  }
  private async profile(token: string) {
    const { j, headers } = await this.call<{ login: string; name?: string | null; avatar_url?: string }>('GET', '/user', undefined, token);
    return {
      login: String(j.login),
      name: j.name ?? null,
      avatarUrl: j.avatar_url ?? null,
      scopes: (headers.get('x-oauth-scopes') ?? '').split(',').map((s) => s.trim()).filter(Boolean),
    };
  }
  async verify() {
    const a = await this.active();
    if (!a) throw new GitHubError('GitHub не подключён', 401, 'not_connected');
    return this.profile(a.token);
  }

  // ---------------------------------------------------------------- device flow
  /**
   * OAuth device authorization (RFC 8628, GitHub "device flow"). Needs only the
   * public client ID of an OAuth App with device flow enabled — no client secret.
   * The device_code never leaves the server; the browser gets the user code only.
   */
  async startDevice(opts: { privateRepos: boolean }) {
    const cid = this.clientId().id;
    if (!cid) throw new GitHubError('Не задан Client ID OAuth-приложения GitHub. См. docs/GITHUB_AUTH.md.', 412, 'not_configured');
    for (const f of this.flows.values()) if (f.state === 'pending') this.cancelDevice(f.id);
    const scopes = scopesFor(opts);
    const r = await this.form('/login/device/code', { client_id: cid, scope: scopes.join(' ') });
    if (r.error) throw new GitHubError(deviceError(String(r.error), String(r.error_description ?? '')), r.error === 'device_flow_disabled' ? 412 : 502, String(r.error));
    if (!r.device_code || !r.user_code || !r.verification_uri) throw new GitHubError('GitHub вернул неожиданный ответ на запрос кода устройства', 502);
    const flow: DeviceFlow = {
      id: randomUUID(),
      deviceCode: String(r.device_code),
      userCode: String(r.user_code),
      verificationUri: String(r.verification_uri),
      expiresAt: Date.now() + Number(r.expires_in ?? 900) * 1000,
      interval: Math.max(1, Number(r.interval ?? 5)),
      state: 'pending',
      scopes,
    };
    this.flows.set(flow.id, flow);
    this.schedule(flow);
    return this.flowView(flow);
  }
  private schedule(f: DeviceFlow) {
    f.timer = setTimeout(() => void this.poll(f), f.interval * 1000);
  }
  private async poll(f: DeviceFlow) {
    if (f.state !== 'pending') return;
    if (Date.now() > f.expiresAt) return void ((f.state = 'expired'), (f.error = 'Код истёк. Начните вход заново.'));
    let r: Record<string, unknown>;
    try {
      r = await this.form('/login/oauth/access_token', { client_id: this.clientId().id ?? '', device_code: f.deviceCode, grant_type: 'urn:ietf:params:oauth:grant-type:device_code' });
    } catch (e) {
      // Network hiccup: keep polling until the code expires.
      f.error = (e as Error).message;
      return this.schedule(f);
    }
    if (f.state !== 'pending') return;
    const err = r.error ? String(r.error) : null;
    if (err === 'authorization_pending') return this.schedule(f);
    if (err === 'slow_down') {
      f.interval = Number(r.interval ?? f.interval + 5);
      return this.schedule(f);
    }
    if (err) {
      f.state = err === 'access_denied' ? 'denied' : err === 'expired_token' ? 'expired' : 'error';
      f.error = deviceError(err, String(r.error_description ?? ''));
      return;
    }
    const token = String(r.access_token ?? '');
    if (!token) return void ((f.state = 'error'), (f.error = 'GitHub не вернул токен'));
    try {
      const me = await this.profile(token);
      const granted = String(r.scope ?? '').split(/[ ,]+/).filter(Boolean);
      await this.upsert({
        ...me,
        scopes: me.scopes.length ? me.scopes : granted,
        token,
        method: 'device',
        createdAt: Date.now(),
        expiresAt: r.expires_in ? Date.now() + Number(r.expires_in) * 1000 : null,
        needsReauth: false,
      });
      f.state = 'success';
      f.login = me.login;
      f.deviceCode = '';
    } catch (e) {
      f.state = 'error';
      f.error = `Токен получен, но профиль не прочитан: ${(e as Error).message}`;
    }
  }
  private flowView(f: DeviceFlow) {
    return { id: f.id, userCode: f.userCode, verificationUri: f.verificationUri, expiresAt: f.expiresAt, interval: f.interval, state: f.state, error: f.error, login: f.login, scopes: f.scopes };
  }
  deviceStatus(id: string) {
    const f = this.flows.get(id);
    if (!f) return null;
    if (f.state === 'pending' && Date.now() > f.expiresAt) (f.state = 'expired'), (f.error = 'Код истёк. Начните вход заново.');
    return this.flowView(f);
  }
  cancelDevice(id: string) {
    const f = this.flows.get(id);
    if (!f) return false;
    if (f.timer) clearTimeout(f.timer);
    if (f.state === 'pending') f.state = 'cancelled';
    f.deviceCode = '';
    return true;
  }
  stopAll() {
    for (const f of this.flows.values()) this.cancelDevice(f.id);
  }
  private async form(p: string, params: Record<string, string>): Promise<Record<string, unknown>> {
    this.ensureOnline();
    const r = await fetch(this.webBase + p, {
      method: 'POST',
      headers: { accept: 'application/json', 'content-type': 'application/x-www-form-urlencoded', 'user-agent': 'kovrelon-studio' },
      body: new URLSearchParams(params).toString(),
      signal: AbortSignal.timeout(20_000),
    }).catch((e: Error) => {
      throw new GitHubError(`github.com недоступен: ${e.message}`, 502, 'network');
    });
    const j = (await r.json().catch(() => null)) as Record<string, unknown> | null;
    if (!j) throw new GitHubError(`GitHub ответил ${r.status} без JSON`, 502);
    return j;
  }

  // ---------------------------------------------------------------- accounts
  /** Advanced fallback (e.g. GitHub Enterprise or no OAuth App): a personal access token. */
  async connect(token: string) {
    if (!GH_TOKEN_RE.test(token)) throw new GitHubError('Это не похоже на токен GitHub (ghp_… или github_pat_…)', 400);
    const me = await this.profile(token);
    await this.upsert({ ...me, token, method: 'pat', createdAt: Date.now(), expiresAt: null, needsReauth: false });
    return me;
  }
  async activate(login: string) {
    const v = await this.loadVault();
    const a = v.accounts.find((x) => x.login.toLowerCase() === login.toLowerCase());
    if (!a) throw new GitHubError('Аккаунт не найден', 404);
    v.active = a.login;
    await this.persist();
  }
  /** Signs out locally (the token is deleted from this computer). */
  async remove(login?: string) {
    const v = await this.loadVault();
    const target = login ?? v.active ?? v.accounts[0]?.login;
    v.accounts = v.accounts.filter((x) => x.login !== target);
    if (v.active === target) v.active = v.accounts[0]?.login ?? null;
    await this.persist();
    if (this.opts.avatarDir && target) fs.rmSync(path.join(this.opts.avatarDir, `${safeName(target)}.img`), { force: true });
  }
  async disconnect() {
    await this.remove();
  }

  /** Avatar proxied through the server so the page keeps CSP img-src 'self'. */
  async avatar(login: string): Promise<{ type: string; data: Buffer } | null> {
    const v = await this.loadVault();
    const a = v.accounts.find((x) => x.login === login);
    if (!a?.avatarUrl || !this.opts.avatarDir) return null;
    const file = path.join(this.opts.avatarDir, `${safeName(login)}.img`);
    if (fs.existsSync(file)) {
      const buf = fs.readFileSync(file);
      return { type: sniffImage(buf) ?? 'application/octet-stream', data: buf };
    }
    if (this.opts.online && !this.opts.online()) return null;
    const u = new URL(a.avatarUrl);
    if (u.protocol !== 'https:' || !/(^|\.)githubusercontent\.com$|(^|\.)github\.com$/.test(u.hostname)) {
      if (!process.env.NEXUS_GITHUB_WEB) return null;
    }
    u.searchParams.set('s', '96');
    const r = await fetch(u, { signal: AbortSignal.timeout(10_000) }).catch(() => null);
    if (!r?.ok) return null;
    const buf = Buffer.from(await r.arrayBuffer());
    const type = sniffImage(buf);
    if (!type || buf.length > 1024 * 1024) return null;
    fs.mkdirSync(this.opts.avatarDir, { recursive: true });
    fs.writeFileSync(file, buf);
    return { type, data: buf };
  }

  // ---------------------------------------------------------------- repositories
  async repos(): Promise<{ repos: ReturnType<typeof repoView>[]; hint: RepoHint | null }> {
    const acct = await this.active();
    if (!acct) throw new GitHubError('GitHub не подключён', 401, 'not_connected');
    const seen = new Map<string, Record<string, unknown>>();
    for (let page = 1; page <= 5; page++) {
      const { j } = await this.call<Record<string, unknown>[]>('GET', `/user/repos?per_page=100&page=${page}&sort=updated&affiliation=owner,collaborator,organization_member`);
      for (const r of j) seen.set(String(r.full_name), r);
      if (j.length < 100) break;
    }
    let hint: RepoHint | null = null;
    // A GitHub App user token (ghu_…) sees only repositories where the app is installed.
    const isApp = acct.token.startsWith('ghu_') || (acct.method === 'device' && !acct.scopes.length);
    if (isApp) {
      const inst = await this.call<{ installations: { id: number; app_slug?: string; repository_selection?: string; account?: { login?: string } }[] }>('GET', '/user/installations?per_page=100')
        .then((x) => x.j.installations ?? [])
        .catch(() => null);
      if (inst) {
        for (const i of inst) {
          for (let page = 1; page <= 5; page++) {
            const { j } = await this.call<{ repositories: Record<string, unknown>[] }>('GET', `/user/installations/${i.id}/repositories?per_page=100&page=${page}`).catch(() => ({ j: { repositories: [] } }));
            for (const r of j.repositories ?? []) seen.set(String(r.full_name), r);
            if ((j.repositories ?? []).length < 100) break;
          }
        }
        if (!inst.length)
          hint = { kind: 'app_not_installed', text: 'Приложение GitHub ещё не установлено на ваш аккаунт, поэтому приватные репозитории не видны. Откройте настройки приложения на GitHub → «Install App» → выберите аккаунт и «All repositories» (или нужные репозитории), затем обновите список.', url: `${this.webBase}/settings/apps` };
        else if (inst.some((i) => i.repository_selection === 'selected')) {
          const i = inst.find((x) => x.repository_selection === 'selected')!;
          hint = { kind: 'app_selected', text: `Приложение установлено только на выбранные репозитории${i.account?.login ? ` (${i.account.login})` : ''}. Чтобы видеть остальные, добавьте их в настройках установки или выберите «All repositories».`, url: `${this.webBase}/settings/installations/${i.id}` };
        }
      }
    } else if (acct.scopes.length && !acct.scopes.includes('repo')) {
      hint = { kind: 'no_repo_scope', text: 'У этого входа нет права repo, поэтому приватные репозитории не видны. Войдите снова с галочкой «Доступ к приватным репозиториям».', url: null };
    }
    const repos = [...seen.values()].map(repoView).sort((a, b) => String(b.updatedAt ?? '').localeCompare(String(a.updatedAt ?? '')));
    return { repos, hint };
  }
  async repo(owner: string, repo: string) {
    const R = `/repos/${enc(owner)}/${enc(repo)}`;
    const [{ j: r }, { j: branches }, { j: pulls }] = await Promise.all([
      this.call(`GET`, R),
      this.call<Record<string, unknown>[]>('GET', `${R}/branches?per_page=100`),
      this.call<Record<string, unknown>[]>('GET', `${R}/pulls?state=all&per_page=30`),
    ]);
    return {
      repo: repoView(r),
      branches: branches.map((b) => ({ name: String(b.name), sha: String((b.commit as { sha: string }).sha), protected: !!b.protected })),
      pulls: pulls.map(pullView),
    };
  }
  async commits(owner: string, repo: string, ref?: string) {
    const { j } = await this.call<Record<string, unknown>[]>('GET', `/repos/${enc(owner)}/${enc(repo)}/commits?per_page=40${ref ? `&sha=${enc(ref)}` : ''}`);
    return j.map((c) => {
      const cm = c.commit as { message: string; author?: { name?: string; date?: string } };
      return { sha: String(c.sha), short: String(c.sha).slice(0, 7), message: cm.message.split('\n')[0], author: cm.author?.name ?? (c.author as { login?: string } | null)?.login ?? '', date: cm.author?.date ?? null, url: String(c.html_url) };
    });
  }
  async tree(owner: string, repo: string, ref: string) {
    const { j } = await this.call<{ tree: { path: string; type: string; size?: number }[]; truncated: boolean }>('GET', `/repos/${enc(owner)}/${enc(repo)}/git/trees/${enc(ref)}?recursive=1`);
    return { truncated: j.truncated, entries: j.tree.filter((e) => e.type === 'blob' || e.type === 'tree').slice(0, 20_000).map((e) => ({ path: e.path, type: e.type === 'tree' ? 'dir' : 'file', size: e.size ?? null })) };
  }
  async file(owner: string, repo: string, p: string, ref: string) {
    const { j } = await this.call<{ type: string; size: number; content?: string; encoding?: string; sha: string }>('GET', `/repos/${enc(owner)}/${enc(repo)}/contents/${p.split('/').map(enc).join('/')}?ref=${enc(ref)}`);
    if (j.type !== 'file') throw new GitHubError('Это не файл', 400);
    if (j.size > 1024 * 1024 || !j.content) return { path: p, size: j.size, sha: j.sha, binary: false, tooLarge: true, content: null };
    const buf = Buffer.from(j.content, 'base64');
    const binary = buf.subarray(0, 8000).includes(0);
    return { path: p, size: j.size, sha: j.sha, binary, tooLarge: false, content: binary ? null : buf.toString('utf8') };
  }
  async compare(owner: string, repo: string, base: string, head: string) {
    const { j } = await this.call<Record<string, unknown>>('GET', `/repos/${enc(owner)}/${enc(repo)}/compare/${enc(base)}...${enc(head)}`);
    const files = (j.files as Record<string, unknown>[] | undefined) ?? [];
    return {
      status: String(j.status),
      aheadBy: Number(j.ahead_by),
      behindBy: Number(j.behind_by),
      commits: ((j.commits as Record<string, unknown>[]) ?? []).map((c) => ({ sha: String(c.sha).slice(0, 7), message: String((c.commit as { message: string }).message).split('\n')[0] })),
      files: files.map(fileView),
    };
  }
  async pull(owner: string, repo: string, n: number) {
    const R = `/repos/${enc(owner)}/${enc(repo)}/pulls/${n}`;
    const [{ j }, { j: files }] = await Promise.all([this.call(`GET`, R), this.call<Record<string, unknown>[]>('GET', `${R}/files?per_page=100`)]);
    return { ...pullView(j), body: String(j.body ?? ''), additions: Number(j.additions ?? 0), deletions: Number(j.deletions ?? 0), files: files.map(fileView) };
  }
  async listPulls(owner: string, repo: string) {
    const { j } = await this.call<Record<string, unknown>[]>('GET', `/repos/${enc(owner)}/${enc(repo)}/pulls?state=open&per_page=30`);
    return j.map((p) => ({ number: p.number, title: p.title, url: p.html_url, head: (p.head as { ref: string }).ref, base: (p.base as { ref: string }).ref, draft: p.draft }));
  }
  async createPull(owner: string, repo: string, pr: { title: string; body: string; head: string; base: string; draft: boolean }) {
    const { j } = await this.call('POST', `/repos/${enc(owner)}/${enc(repo)}/pulls`, pr);
    return { number: j.number, url: j.html_url };
  }

  // ---------------------------------------------------------------- issues (Phase 77)
  async listIssues(owner: string, repo: string, state: 'open' | 'closed' | 'all' = 'open') {
    const { j } = await this.call<Record<string, unknown>[]>('GET', `/repos/${enc(owner)}/${enc(repo)}/issues?state=${state}&per_page=50`);
    // The issues endpoint also returns pull requests; keep issues only.
    return j.filter((i) => !i.pull_request).map(issueView);
  }
  async issue(owner: string, repo: string, n: number) {
    const R = `/repos/${enc(owner)}/${enc(repo)}/issues/${n}`;
    const [{ j }, { j: comments }] = await Promise.all([this.call('GET', R), this.call<Record<string, unknown>[]>('GET', `${R}/comments?per_page=50`)]);
    return {
      ...issueView(j),
      body: String(j.body ?? ''),
      comments: comments.map((c) => ({ id: Number(c.id), author: String((c.user as { login?: string } | null)?.login ?? ''), body: String(c.body ?? ''), createdAt: String(c.created_at ?? '') })),
    };
  }
  async createIssue(owner: string, repo: string, issue: { title: string; body: string; labels: string[] }) {
    const { j } = await this.call('POST', `/repos/${enc(owner)}/${enc(repo)}/issues`, issue);
    return { number: Number(j.number), url: String(j.html_url ?? '') };
  }

  /** Environment that lets git authenticate to github.com without putting the token in argv or config. */
  private async gitEnv(): Promise<{ env: NodeJS.ProcessEnv; scrub: (s: string) => string }> {
    const token = (await this.active())?.token;
    const env: NodeJS.ProcessEnv = { ...safeEnv(), GIT_TERMINAL_PROMPT: '0' };
    if (token) {
      env.GIT_CONFIG_COUNT = '1';
      env.GIT_CONFIG_KEY_0 = 'http.https://github.com/.extraheader';
      env.GIT_CONFIG_VALUE_0 = `AUTHORIZATION: basic ${Buffer.from(`x-access-token:${token}`).toString('base64')}`;
    }
    return { env, scrub: (s) => (token ? s.split(token).join('***') : s) };
  }
  async push(ws: Workspace, remote: string, branch: string, setUpstream: boolean) {
    this.ensureOnline();
    const { env, scrub } = await this.gitEnv();
    const r = await run('git', ['--no-pager', 'push', ...(setUpstream ? ['-u'] : []), remote, branch], { cwd: ws.resolve('.', { mustExist: true }), env, timeoutMs: 120_000 });
    if (r.code !== 0) throw new GitHubError(scrub(r.stderr || r.stdout).trim().slice(0, 2000) || 'git push не удался');
    return { output: scrub(r.stderr + r.stdout).trim() };
  }
  /** git clone https://github.com/<owner>/<repo>.git into `target` (which must not exist). */
  async clone(owner: string, repo: string, target: string, cloneBase = process.env.NEXUS_GITHUB_CLONE_BASE ?? 'https://github.com') {
    this.ensureOnline();
    if (fs.existsSync(target)) throw new GitHubError(`Папка уже существует: ${target}`, 409);
    const { env, scrub } = await this.gitEnv();
    const url = `${cloneBase}/${enc(owner)}/${enc(repo)}.git`;
    const r = await run('git', ['clone', '--', url, target], { env, timeoutMs: 30 * 60_000 });
    if (r.code !== 0) {
      fs.rmSync(target, { recursive: true, force: true });
      throw new GitHubError(scrub(r.stderr || r.stdout).trim().slice(0, 2000) || 'git clone не удался');
    }
    return { output: scrub(r.stderr + r.stdout).trim() };
  }
}

function issueView(i: Record<string, unknown>) {
  return {
    number: Number(i.number),
    title: String(i.title ?? ''),
    state: String(i.state ?? ''),
    url: String(i.html_url ?? ''),
    author: String((i.user as { login?: string } | null)?.login ?? ''),
    labels: ((i.labels as { name?: string }[] | undefined) ?? []).map((l) => String(l.name ?? '')).filter(Boolean),
    comments: Number(i.comments ?? 0),
    updatedAt: String(i.updated_at ?? ''),
  };
}

function enc(s: string) {
  return encodeURIComponent(s);
}
function safeName(login: string) {
  return login.replace(/[^A-Za-z0-9_-]/g, '_');
}
function sniffImage(b: Buffer): string | null {
  if (b[0] === 0x89 && b[1] === 0x50) return 'image/png';
  if (b[0] === 0xff && b[1] === 0xd8) return 'image/jpeg';
  if (b.subarray(0, 4).toString() === 'GIF8') return 'image/gif';
  if (b.subarray(8, 12).toString() === 'WEBP') return 'image/webp';
  return null;
}
function deviceError(code: string, desc: string) {
  const m: Record<string, string> = {
    access_denied: 'Вход отменён на странице GitHub.',
    expired_token: 'Код истёк. Начните вход заново.',
    device_flow_disabled: 'В настройках OAuth-приложения GitHub не включён Device Flow (Enable Device Flow).',
    incorrect_client_credentials: 'Неверный Client ID OAuth-приложения.',
    unsupported_grant_type: 'GitHub отклонил тип запроса.',
    incorrect_device_code: 'Неверный код устройства.',
  };
  return m[code] ?? `GitHub: ${code}${desc ? ` — ${desc}` : ''}`;
}
export type RepoHint = { kind: 'app_not_installed' | 'app_selected' | 'no_repo_scope'; text: string; url: string | null };

function repoView(r: Record<string, unknown>) {
  const owner = r.owner as { login: string; avatar_url?: string } | undefined;
  return {
    id: Number(r.id),
    owner: owner?.login ?? String(r.full_name).split('/')[0],
    name: String(r.name),
    fullName: String(r.full_name),
    private: !!r.private,
    visibility: String(r.visibility ?? (r.private ? 'private' : 'public')),
    description: (r.description as string | null) ?? null,
    updatedAt: (r.pushed_at as string) ?? (r.updated_at as string) ?? null,
    defaultBranch: String(r.default_branch ?? 'main'),
    language: (r.language as string | null) ?? null,
    stars: Number(r.stargazers_count ?? 0),
    fork: !!r.fork,
    archived: !!r.archived,
    url: String(r.html_url),
    permissions: (r.permissions as Record<string, boolean> | undefined) ?? null,
  };
}
function pullView(p: Record<string, unknown>) {
  return {
    number: Number(p.number),
    title: String(p.title),
    state: String(p.state),
    draft: !!p.draft,
    merged: !!p.merged_at,
    author: (p.user as { login?: string } | null)?.login ?? '',
    head: (p.head as { ref: string }).ref,
    base: (p.base as { ref: string }).ref,
    updatedAt: (p.updated_at as string) ?? null,
    url: String(p.html_url),
  };
}
function fileView(f: Record<string, unknown>) {
  return { path: String(f.filename), status: String(f.status), additions: Number(f.additions ?? 0), deletions: Number(f.deletions ?? 0), patch: (f.patch as string | undefined) ?? null };
}

export { git };
