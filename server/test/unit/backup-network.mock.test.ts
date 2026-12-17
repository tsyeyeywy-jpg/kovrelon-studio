import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { openDb } from '../../src/db.js';
import { BackupService, applyPendingRestore } from '../../src/services/backup.js';
import { GitHubService, type TokenStore } from '../../src/services/github.js';

function fakeStore(): TokenStore {
  let blob: string | null = JSON.stringify({ version: 2, active: 'niki', accounts: [{ login: 'niki', name: null, avatarUrl: null, scopes: ['repo'], token: 'gho_' + 'C'.repeat(36), method: 'device', createdAt: 0, expiresAt: null, needsReauth: false }] });
  return { protection: 'file-key', has: () => !!blob, load: async () => blob, save: async (s: string) => void (blob = s), clear: () => void (blob = null) } as unknown as TokenStore;
}

describe('[real sqlite] Phase 84 backups', () => {
  it('makes a consistent copy with VACUUM INTO, prunes old ones and restores at the next start', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-bk-'));
    let db = openDb(dir);
    db.prepare("INSERT INTO settings (key, value) VALUES ('probe', '\"one\"')").run();
    const svc = new BackupService(db, dir, { everyHours: () => 24, keep: () => 2 });
    const first = svc.create('manual');
    expect(fs.existsSync(path.join(dir, 'backups', first.name))).toBe(true);
    const copy = new DatabaseSync(path.join(dir, 'backups', first.name), { readOnly: true });
    expect((copy.prepare("SELECT value FROM settings WHERE key = 'probe'").get() as { value: string }).value).toBe('"one"');
    copy.close();

    svc.create('manual');
    svc.create('manual');
    expect(svc.list().filter((b) => b.kind === 'manual')).toHaveLength(2);
    expect(() => svc.stageRestore('../nexus.db')).toThrow(/Недопустимое/);

    // Change the live data, then restore the oldest remaining copy at "restart".
    const keep = svc.list().at(-1)!;
    db.prepare("UPDATE settings SET value = '\"two\"' WHERE key = 'probe'").run();
    svc.stageRestore(keep.name);
    expect(svc.pending()).toBe(true);
    db.close();
    const saved = applyPendingRestore(dir);
    expect(saved).toMatch(/^nexus-pre-restore-/);
    db = openDb(dir);
    expect((db.prepare("SELECT value FROM settings WHERE key = 'probe'").get() as { value: string }).value).toBe('"one"');
    const svc2 = new BackupService(db, dir, { everyHours: () => 24, keep: () => 2 });
    expect(svc2.pending()).toBe(false);
    expect(svc2.list().some((b) => b.kind === 'pre-restore')).toBe(true);
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
});

describe('[mock github.com] Phase 85 network switch and Phase 77 issues', () => {
  let gh: http.Server;
  let apiBase = '';
  let hits = 0;
  let created: unknown = null;
  beforeAll(async () => {
    gh = http.createServer((req, res) => {
      hits++;
      const json = (o: unknown, code = 200) => res.writeHead(code, { 'content-type': 'application/json' }).end(JSON.stringify(o));
      const u = req.url ?? '';
      if (req.method === 'POST' && u === '/repos/niki/engine/issues') {
        let b = '';
        req.on('data', (c) => (b += c));
        req.on('end', () => ((created = JSON.parse(b)), json({ number: 12, html_url: 'https://github.com/niki/engine/issues/12' }, 201)));
        return;
      }
      if (u.startsWith('/repos/niki/engine/issues?')) return json([
        { number: 3, title: 'Shadow acne', state: 'open', html_url: 'x', user: { login: 'niki' }, labels: [{ name: 'bug' }], comments: 1, updated_at: '2026-12-01' },
        { number: 4, title: 'A pull request', state: 'open', html_url: 'y', user: { login: 'niki' }, labels: [], comments: 0, updated_at: '2026-12-01', pull_request: {} },
      ]);
      if (u === '/repos/niki/engine/issues/3') return json({ number: 3, title: 'Shadow acne', state: 'open', body: 'Bias too low', html_url: 'x', user: { login: 'niki' }, labels: [], comments: 1 });
      if (u.startsWith('/repos/niki/engine/issues/3/comments')) return json([{ id: 1, user: { login: 'bob' }, body: 'Try 0.005', created_at: '2026-12-02' }]);
      res.writeHead(404).end('{}');
    });
    await new Promise<void>((r) => gh.listen(0, '127.0.0.1', r));
    apiBase = `http://127.0.0.1:${(gh.address() as net.AddressInfo).port}`;
  });
  afterAll(() => gh.close());

  it('lists issues without pull requests, reads one with comments and creates one', async () => {
    const s = new GitHubService(fakeStore(), { clientId: () => 'x', apiBase, online: () => true });
    const list = await s.listIssues('niki', 'engine');
    expect(list.map((i) => i.number)).toEqual([3]);
    expect(list[0]).toMatchObject({ title: 'Shadow acne', labels: ['bug'], comments: 1 });
    const one = await s.issue('niki', 'engine', 3);
    expect(one.body).toBe('Bias too low');
    expect(one.comments[0]).toMatchObject({ author: 'bob', body: 'Try 0.005' });
    expect(await s.createIssue('niki', 'engine', { title: 'New', body: 'b', labels: [] })).toEqual({ number: 12, url: 'https://github.com/niki/engine/issues/12' });
    expect(created).toEqual({ title: 'New', body: 'b', labels: [] });
  });

  it('makes no request at all when GitHub is switched off', async () => {
    const before = hits;
    const s = new GitHubService(fakeStore(), { clientId: () => 'x', apiBase, online: () => false });
    await expect(s.listIssues('niki', 'engine')).rejects.toMatchObject({ kind: 'network_disabled', status: 403 });
    await expect(s.repos()).rejects.toMatchObject({ kind: 'network_disabled' });
    expect(hits).toBe(before);
  });
});
