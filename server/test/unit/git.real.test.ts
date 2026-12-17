// REAL git CLI on temp repositories; MOCK GitHub REST API (local HTTP server) for token/PR tests.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { execFileSync } from 'node:child_process';
import type { FastifyInstance } from 'fastify';
import type { AddressInfo } from 'node:net';
import { buildApp } from '../../src/app.js';
import { loadConfig } from '../../src/config.js';
import { githubSlug, validRef } from '../../src/projects/git.js';

let app: FastifyInstance;
let dir: string;
let repo: string;
let pid: string;
let gh: http.Server;
const ghRequests: { method: string; url: string; auth?: string; body: string }[] = [];
const TOKEN = 'ghp_' + 'a1B2c3D4e5'.repeat(4);
let H: Record<string, string> = {};
const api = async (method: string, url: string, body?: unknown) => {
  const r = await app.inject({ method: method as 'GET', url, headers: H, payload: body === undefined ? undefined : JSON.stringify(body) });
  return { status: r.statusCode, json: r.json() as any, raw: r.body };
};
const sh = (cwd: string, ...a: string[]) => execFileSync('git', a, { cwd, encoding: 'utf8', env: { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' } });

beforeAll(async () => {
  gh = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      ghRequests.push({ method: req.method!, url: req.url!, auth: req.headers.authorization, body });
      if (req.headers.authorization !== `Bearer ${TOKEN}`) return res.writeHead(401).end(JSON.stringify({ message: 'Bad credentials' }));
      res.setHeader('content-type', 'application/json');
      if (req.url === '/user') return res.writeHead(200, { 'x-oauth-scopes': 'repo' }).end(JSON.stringify({ login: 'niki-dev' }));
      if (req.url?.startsWith('/repos/acme/engine/pulls') && req.method === 'POST') return res.writeHead(201).end(JSON.stringify({ number: 7, html_url: 'https://github.com/acme/engine/pull/7' }));
      res.writeHead(404).end('{}');
    });
  });
  await new Promise<void>((r) => gh.listen(0, '127.0.0.1', r));
  process.env.NEXUS_GITHUB_API = `http://127.0.0.1:${(gh.address() as AddressInfo).port}`;
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-git-'));
  repo = path.join(dir, 'engine');
  fs.mkdirSync(repo);
  sh(repo, 'init', '-q', '-b', 'main');
  sh(repo, 'config', 'user.email', 't@t');
  sh(repo, 'config', 'user.name', 'Tester');
  fs.writeFileSync(path.join(repo, 'a.cpp'), 'int a = 1;\n');
  sh(repo, 'add', '.');
  sh(repo, 'commit', '-qm', 'init');
  sh(dir, 'init', '-q', '--bare', 'remote.git');
  sh(repo, 'remote', 'add', 'origin', path.join(dir, 'remote.git'));
  const cfg = loadConfig({ dataDir: path.join(dir, 'data'), logLevel: 'silent' });
  H = { 'content-type': 'application/json', 'x-nexus-client': '1', host: `127.0.0.1:${cfg.port}` };
  ({ app } = await buildApp(cfg));
  pid = (await api('POST', '/api/projects', { path: repo })).json.id;
});
afterAll(async () => {
  await app.close();
  gh.close();
  delete process.env.NEXUS_GITHUB_API;
  fs.rmSync(dir, { recursive: true, force: true });
});

describe('[real git] status, stage, commit, branches', () => {
  it('reports modified and untracked files, stages and commits', async () => {
    fs.writeFileSync(path.join(repo, 'a.cpp'), 'int a = 2;\n');
    fs.writeFileSync(path.join(repo, 'new file.h'), '#pragma once\n');
    const st = (await api('GET', `/api/projects/${pid}/git/status`)).json;
    expect(st).toMatchObject({ repo: true, branch: 'main' });
    expect(st.files).toEqual(expect.arrayContaining([expect.objectContaining({ path: 'a.cpp', worktree: 'M' }), expect.objectContaining({ path: 'new file.h', index: '?' })]));
    expect((await api('GET', `/api/projects/${pid}/git/diff?path=a.cpp`)).json.diff).toContain('+int a = 2;');
    expect((await api('POST', `/api/projects/${pid}/git/stage`, { paths: ['../outside'] })).status).toBe(403);
    await api('POST', `/api/projects/${pid}/git/stage`, { paths: ['a.cpp', 'new file.h'] });
    const c = (await api('POST', `/api/projects/${pid}/git/commit`, { message: 'Тени: bias' })).json.commit;
    expect(c.subject).toBe('Тени: bias');
    expect((await api('GET', `/api/projects/${pid}/git/log`)).json.commits.map((x: any) => x.subject)).toEqual(['Тени: bias', 'init']);
  });
  it('creates branches, refuses to switch with uncommitted changes, rejects bad names', async () => {
    expect((await api('POST', `/api/projects/${pid}/git/branch`, { name: 'feature/shadows' })).json.ok).toBe(true);
    expect((await api('GET', `/api/projects/${pid}/git/branches`)).json.branches.find((b: any) => b.current).name).toBe('feature/shadows');
    fs.writeFileSync(path.join(repo, 'a.cpp'), 'int a = 3;\n');
    expect((await api('POST', `/api/projects/${pid}/git/switch`, { name: 'main' })).status).toBe(409);
    sh(repo, 'checkout', '--', 'a.cpp');
    expect((await api('POST', `/api/projects/${pid}/git/branch`, { name: '--upload-pack=evil' })).status).toBe(400);
    expect(validRef('a..b')).toBe(false);
    expect(validRef('feature/x')).toBe(true);
  });
  it('push requires explicit confirmation, then really pushes', async () => {
    expect((await api('POST', `/api/projects/${pid}/git/push`, { remote: 'origin', branch: 'feature/shadows' })).status).toBe(400);
    const r = await api('POST', `/api/projects/${pid}/git/push`, { remote: 'origin', branch: 'feature/shadows', setUpstream: true, confirm: true });
    expect(r.status).toBe(200);
    expect(sh(path.join(dir, 'remote.git'), 'branch', '--list')).toContain('feature/shadows');
  });
});

describe('[mock GitHub API] token handling and pull requests', () => {
  it('validates, stores encrypted, and never returns the token', async () => {
    expect((await api('POST', '/api/github/token', { token: 'not-a-token-at-all' })).status).toBe(400);
    const r = await api('POST', '/api/github/token', { token: TOKEN });
    expect(r.json).toMatchObject({ connected: true, login: 'niki-dev', scopes: ['repo'] });
    expect(r.raw).not.toContain(TOKEN);
    const files = fs.readdirSync(path.join(dir, 'data/secrets'));
    for (const f of files) expect(fs.readFileSync(path.join(dir, 'data/secrets', f)).toString('latin1')).not.toContain(TOKEN);
    expect(JSON.stringify((await api('GET', '/api/github/status')).json)).not.toContain(TOKEN);
    const log = fs.existsSync(path.join(dir, 'data/logs/nexus.log')) ? fs.readFileSync(path.join(dir, 'data/logs/nexus.log'), 'utf8') : '';
    expect(log).not.toContain(TOKEN);
  });
  it('creates a PR only with confirmation, using the stored token server-side', async () => {
    sh(repo, 'remote', 'add', 'gh', 'https://github.com/acme/engine.git');
    const body = { title: 'Shadows', head: 'feature/shadows', base: 'main', remote: 'gh' };
    expect((await api('POST', `/api/projects/${pid}/github/pulls`, body)).status).toBe(400);
    const r = await api('POST', `/api/projects/${pid}/github/pulls`, { ...body, confirm: true });
    expect(r.json).toEqual({ number: 7, url: 'https://github.com/acme/engine/pull/7' });
    expect(ghRequests.at(-1)).toMatchObject({ method: 'POST', auth: `Bearer ${TOKEN}` });
    expect(JSON.parse(ghRequests.at(-1)!.body)).toMatchObject({ draft: true, head: 'feature/shadows' });
    expect(githubSlug('git@github.com:acme/engine.git')).toEqual({ owner: 'acme', repo: 'engine' });
  });
  it('disconnect removes the stored token', async () => {
    expect((await api('DELETE', '/api/github/token', {})).json.connected).toBe(false);
    expect(fs.readdirSync(path.join(dir, 'data/secrets')).filter((f) => f.startsWith('github'))).toEqual([]);
  });
});
