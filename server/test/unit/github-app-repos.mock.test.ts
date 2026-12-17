import http from 'node:http';
import net from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { GitHubService, type TokenStore } from '../../src/services/github.js';

// [mock github.com] A GitHub App user token (ghu_…) sees private repos only through its installations.
const TOKEN = 'ghu_' + 'A'.repeat(36);
let gh: http.Server;
let apiBase = '';
let installs: { id: number; repository_selection: string; account: { login: string } }[] = [];
const repo = (name: string, priv: boolean) => ({ id: name.length, name, full_name: `niki/${name}`, private: priv, default_branch: 'main', pushed_at: '2026-12-01T00:00:00Z', html_url: `https://github.com/niki/${name}`, owner: { login: 'niki' } });

function fakeStore(scopes: string[], token = TOKEN): TokenStore {
  let blob: string | null = JSON.stringify({ version: 2, active: 'niki', accounts: [{ login: 'niki', name: null, avatarUrl: null, scopes, token, method: 'device', createdAt: 0, expiresAt: null, needsReauth: false }] });
  return { protection: 'file-key', has: () => !!blob, load: async () => blob, save: async (s: string) => void (blob = s), clear: () => void (blob = null) } as unknown as TokenStore;
}

beforeAll(async () => {
  gh = http.createServer((req, res) => {
    const json = (o: unknown) => res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(o));
    const u = req.url ?? '';
    if (u.startsWith('/user/repos')) return json([repo('site', false)]);
    if (u.startsWith('/user/installations?')) return json({ total_count: installs.length, installations: installs });
    if (u.startsWith('/user/installations/7/repositories')) return json({ total_count: 2, repositories: [repo('site', false), repo('secret-engine', true)] });
    res.writeHead(404).end('{}');
  });
  await new Promise<void>((r) => gh.listen(0, '127.0.0.1', r));
  apiBase = `http://127.0.0.1:${(gh.address() as net.AddressInfo).port}`;
});
afterAll(() => gh.close());

describe('[mock github.com] repository list for GitHub App tokens', () => {
  it('explains that the app is not installed when there are no installations', async () => {
    installs = [];
    const s = new GitHubService(fakeStore([]), { clientId: () => 'x', apiBase, webBase: 'https://github.com' });
    const r = await s.repos();
    expect(r.repos.map((x) => x.fullName)).toEqual(['niki/site']);
    expect(r.hint).toMatchObject({ kind: 'app_not_installed', url: 'https://github.com/settings/apps' });
  });
  it('adds private repositories from the installation and flags a selected-repos install', async () => {
    installs = [{ id: 7, repository_selection: 'selected', account: { login: 'niki' } }];
    const s = new GitHubService(fakeStore([]), { clientId: () => 'x', apiBase });
    const r = await s.repos();
    expect(r.repos.map((x) => x.fullName).sort()).toEqual(['niki/secret-engine', 'niki/site']);
    expect(r.repos.find((x) => x.name === 'secret-engine')?.private).toBe(true);
    expect(r.hint).toMatchObject({ kind: 'app_selected', url: 'https://github.com/settings/installations/7' });
    installs = [{ id: 7, repository_selection: 'all', account: { login: 'niki' } }];
    expect((await s.repos()).hint).toBeNull();
  });
  it('tells an OAuth sign-in without the repo scope to sign in again', async () => {
    const s = new GitHubService(fakeStore(['read:user', 'public_repo'], 'gho_' + 'B'.repeat(36)), { clientId: () => 'x', apiBase });
    expect((await s.repos()).hint).toMatchObject({ kind: 'no_repo_scope' });
  });
});
