// MOCK github.com (device flow endpoints) and MOCK GitHub REST API on a local HTTP server; REAL git for clone.
// These tests check the protocol handling. They do not prove that a real GitHub sign-in works.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import http from 'node:http';
import { execFileSync } from 'node:child_process';
import type { FastifyInstance } from 'fastify';
import { buildApp, type AppContext } from '../../src/app.js';
import { loadConfig } from '../../src/config.js';
import { tinyPng } from '../helpers/fixtures.js';

const TOKEN = 'gho_' + 'A'.repeat(36);
let app: FastifyInstance;
let ctx: AppContext;
let gh: http.Server;
let dir: string;
let base: string;
let polls = 0;
let deny = false;
let revoked = false;
const seen: { url: string; body: string; auth?: string }[] = [];
const H = { 'x-nexus-client': '1', 'content-type': 'application/json' };
const api = async (method: string, url: string, body?: unknown) => {
  const r = await fetch(base + url, { method, headers: H, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await r.text();
  return { status: r.status, text, json: (() => { try { return JSON.parse(text); } catch { return null; } })() as any };
};
const freePort = () => new Promise<number>((res) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = (s.address() as net.AddressInfo).port; s.close(() => res(p)); }); });

beforeAll(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-ghauth-'));
  // A bare repo that plays the role of github.com/acme/engine.git for clone.
  const src = path.join(dir, 'src');
  fs.mkdirSync(src);
  const g = (cwd: string, ...a: string[]) => execFileSync('git', a, { cwd, stdio: 'pipe', env: { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' } });
  g(src, 'init', '-q', '-b', 'main');
  fs.writeFileSync(path.join(src, 'README.md'), '# engine\n');
  g(src, 'add', '.');
  g(src, 'commit', '-qm', 'init');
  fs.mkdirSync(path.join(dir, 'remote', 'acme'), { recursive: true });
  g(dir, 'clone', '-q', '--bare', src, path.join(dir, 'remote', 'acme', 'engine.git'));

  gh = http.createServer((req, res) => {
    let body = '';
    req.on('data', (d) => (body += d));
    req.on('end', () => {
      seen.push({ url: req.url ?? '', body, auth: req.headers.authorization });
      const json = (code: number, o: unknown, headers: Record<string, string> = {}) => res.writeHead(code, { 'content-type': 'application/json', ...headers }).end(JSON.stringify(o));
      const u = req.url ?? '';
      if (u === '/login/device/code') {
        const p = new URLSearchParams(body);
        if (p.get('client_id') !== 'Ov23liTESTCLIENT') return json(200, { error: 'incorrect_client_credentials' });
        return json(200, { device_code: 'D'.repeat(40), user_code: 'WDJB-MJHT', verification_uri: 'https://github.com/login/device', expires_in: 900, interval: 1 });
      }
      if (u === '/login/oauth/access_token') {
        const p = new URLSearchParams(body);
        if (p.get('grant_type') !== 'urn:ietf:params:oauth:grant-type:device_code') return json(200, { error: 'unsupported_grant_type' });
        if (deny) return json(200, { error: 'access_denied' });
        polls++;
        if (polls === 1) return json(200, { error: 'authorization_pending' });
        if (polls === 2) return json(200, { error: 'slow_down', interval: 1 });
        return json(200, { access_token: TOKEN, token_type: 'bearer', scope: 'read:user,repo' });
      }
      if (u.startsWith('/avatar.png')) return res.writeHead(200, { 'content-type': 'image/png' }).end(tinyPng());
      if (revoked || req.headers.authorization !== `Bearer ${TOKEN}`) return json(401, { message: 'Bad credentials' });
      if (u === '/user') return json(200, { login: 'niki-dev', name: 'Niki', avatar_url: `http://127.0.0.1:${(gh.address() as net.AddressInfo).port}/avatar.png` }, { 'x-oauth-scopes': 'read:user, repo' });
      if (u.startsWith('/user/repos')) return json(200, [{ id: 1, name: 'engine', full_name: 'acme/engine', private: true, visibility: 'private', description: 'Renderer', pushed_at: '2026-12-01T00:00:00Z', default_branch: 'main', language: 'C++', stargazers_count: 3, html_url: 'https://github.com/acme/engine', owner: { login: 'acme' } }]);
      if (u === '/repos/acme/engine') return json(200, { id: 1, name: 'engine', full_name: 'acme/engine', private: true, default_branch: 'main', html_url: 'https://github.com/acme/engine', owner: { login: 'acme' } });
      if (u.startsWith('/repos/acme/engine/branches')) return json(200, [{ name: 'main', commit: { sha: 'abc1234def' }, protected: true }]);
      if (u.startsWith('/repos/acme/engine/pulls?')) return json(200, [{ number: 5, title: 'Faster shadows', state: 'open', draft: false, user: { login: 'niki-dev' }, head: { ref: 'shadows' }, base: { ref: 'main' }, html_url: 'https://github.com/acme/engine/pull/5' }]);
      if (u.startsWith('/repos/acme/engine/compare/main...shadows')) return json(200, { status: 'ahead', ahead_by: 2, behind_by: 0, commits: [{ sha: 'f00ba12345', commit: { message: 'Tweak bias\n\nbody' } }], files: [{ filename: 'src/shadow.cpp', status: 'modified', additions: 1, deletions: 1, patch: '@@ -1 +1 @@\n-float bias = 0.005f;\n+float bias = 0.0025f;' }] });
      if (u.startsWith('/repos/acme/engine/contents/README.md')) return json(200, { type: 'file', size: 9, sha: 'x', encoding: 'base64', content: Buffer.from('# engine\n').toString('base64') });
      return json(404, { message: 'Not Found' });
    });
  });
  await new Promise<void>((r) => gh.listen(0, '127.0.0.1', r));
  const ghUrl = `http://127.0.0.1:${(gh.address() as net.AddressInfo).port}`;
  process.env.NEXUS_GITHUB_API = ghUrl;
  process.env.NEXUS_GITHUB_WEB = ghUrl;
  process.env.NEXUS_GITHUB_CLONE_BASE = `file://${path.join(dir, 'remote')}`;
  const port = await freePort();
  const cfg = loadConfig({ dataDir: path.join(dir, 'data'), ollamaUrl: 'http://127.0.0.1:9', logLevel: 'silent', port });
  ({ app, ctx } = await buildApp(cfg));
  await app.listen({ host: '127.0.0.1', port });
  base = `http://127.0.0.1:${port}`;
});
afterAll(async () => {
  await app.close();
  gh.close();
  delete process.env.NEXUS_GITHUB_API;
  delete process.env.NEXUS_GITHUB_WEB;
  delete process.env.NEXUS_GITHUB_CLONE_BASE;
  fs.rmSync(dir, { recursive: true, force: true });
});

const waitFlow = async (id: string) => {
  for (let i = 0; i < 100; i++) {
    const f = (await api('GET', `/api/github/device/${id}`)).json;
    if (f.state !== 'pending') return f;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('flow timeout');
};

describe('[mock github.com] Sign in with GitHub (device flow)', () => {
  it('refuses to start without a configured Client ID and explains why', async () => {
    const r = await api('POST', '/api/github/device', {});
    expect(r.status).toBe(412);
    expect(r.json.error).toMatch(/Client ID/);
    expect((await api('GET', '/api/github/status')).json.configured).toBe(false);
  });

  it('runs the flow: pending → slow_down → token; the device code and token never reach the browser', async () => {
    expect((await api('PATCH', '/api/settings', { githubClientId: 'Ov23liTESTCLIENT' })).status).toBe(200);
    const start = await api('POST', '/api/github/device', { privateRepos: true });
    expect(start.status).toBe(200);
    expect(start.json).toMatchObject({ userCode: 'WDJB-MJHT', verificationUri: 'https://github.com/login/device', state: 'pending', scopes: ['read:user', 'repo'] });
    expect(start.text).not.toContain('D'.repeat(40));
    const devReq = seen.find((s) => s.url === '/login/device/code')!;
    expect(new URLSearchParams(devReq.body).get('scope')).toBe('read:user repo');
    expect(devReq.body).not.toMatch(/secret/);
    const done = await waitFlow(start.json.id);
    expect(done.state).toBe('success');
    expect(done.login).toBe('niki-dev');
    expect(polls).toBe(3);
    const st = await api('GET', '/api/github/status');
    expect(st.json).toMatchObject({ connected: true, login: 'niki-dev', account: { name: 'Niki', method: 'device', active: true } });
    for (const t of [st.text, JSON.stringify(done)]) expect(t).not.toContain(TOKEN);
    // Stored encrypted, not in plain text.
    const files = fs.readdirSync(path.join(dir, 'data', 'secrets'));
    for (const f of files) expect(fs.readFileSync(path.join(dir, 'data', 'secrets', f)).toString('latin1')).not.toContain(TOKEN);
  });

  it('proxies the avatar so the page keeps CSP img-src self', async () => {
    const st = (await api('GET', '/api/github/status')).json;
    const r = await fetch(base + st.account.avatar);
    expect(r.status).toBe(200);
    expect(r.headers.get('content-type')).toBe('image/png');
  });

  it('lists repositories, branches, pull requests, files and branch comparisons', async () => {
    const repos = (await api('GET', '/api/github/repos')).json.repos;
    expect(repos[0]).toMatchObject({ fullName: 'acme/engine', private: true, language: 'C++', defaultBranch: 'main' });
    const d = (await api('GET', '/api/github/repos/acme/engine')).json;
    expect(d.branches[0]).toMatchObject({ name: 'main', protected: true });
    expect(d.pulls[0]).toMatchObject({ number: 5, head: 'shadows' });
    const f = (await api('GET', '/api/github/repos/acme/engine/file?path=README.md&ref=main')).json;
    expect(f.content).toBe('# engine\n');
    expect((await api('GET', '/api/github/repos/acme/engine/file?path=../x&ref=main')).status).toBe(400);
    const c = (await api('GET', '/api/github/repos/acme/engine/compare?base=main&head=shadows')).json;
    expect(c).toMatchObject({ aheadBy: 2, commits: [{ message: 'Tweak bias' }] });
    expect(c.files[0].patch).toContain('+float bias = 0.0025f;');
  });

  it('clones only with confirmation, without the token in argv, and opens the clone as a project', async () => {
    const parent = path.join(dir, 'work');
    fs.mkdirSync(parent);
    expect((await api('POST', '/api/github/clone', { owner: 'acme', repo: 'engine', parent })).status).toBe(400);
    const r = await api('POST', '/api/github/clone', { owner: 'acme', repo: 'engine', parent, confirm: true });
    expect(r.status).toBe(200);
    expect(fs.readFileSync(path.join(parent, 'engine', 'README.md'), 'utf8').replace(/\r\n/g, '\n')).toBe('# engine\n');
    expect(r.json.project.name).toBe('engine');
    expect(r.text).not.toContain(TOKEN);
    expect((await api('POST', '/api/github/clone', { owner: 'acme', repo: 'engine', parent, confirm: true })).status).toBe(409);
  });

  it('marks the account for re-authorization when GitHub answers 401, and signs out', async () => {
    // A personal token the mock does not accept is rejected and not stored.
    expect((await api('POST', '/api/github/token', { token: 'ghp_' + 'B'.repeat(36) })).status).toBe(401);
    expect((await api('GET', '/api/github/status')).json.accounts).toHaveLength(1);
    revoked = true; // token revoked on github.com
    const r = await api('GET', '/api/github/repos');
    expect(r.status).toBe(401);
    expect(r.json.error).toMatch(/Войдите снова/);
    let st = (await api('GET', '/api/github/status')).json;
    expect(st).toMatchObject({ connected: false, account: { login: 'niki-dev', needsReauth: true } });
    revoked = false;
    deny = true;
    polls = 0;
    const f = await api('POST', '/api/github/device', { privateRepos: false });
    expect(f.json.scopes).toEqual(['read:user', 'public_repo']);
    const denied = await waitFlow(f.json.id);
    expect(denied.state).toBe('denied');
    expect(denied.error).toMatch(/отменён/);
    st = (await api('DELETE', '/api/github/accounts/niki-dev', {})).json;
    expect(st).toMatchObject({ connected: false, accounts: [] });
    expect(fs.readdirSync(path.join(dir, 'data', 'secrets')).filter((x) => x.startsWith('github'))).toEqual([]);
  });
});
