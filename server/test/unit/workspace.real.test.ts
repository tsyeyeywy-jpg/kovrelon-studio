// REAL TESTS: real filesystem, real symlinks. Security boundary of project workspaces.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Workspace, WorkspaceError, forbiddenRoot, sha } from '../../src/projects/workspace.js';

let base: string;
let ws: Workspace;
beforeAll(() => {
  base = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-ws-'));
  fs.mkdirSync(path.join(base, 'proj/src'), { recursive: true });
  fs.mkdirSync(path.join(base, 'secret'));
  fs.writeFileSync(path.join(base, 'secret/passwords.txt'), 'hunter2');
  fs.writeFileSync(path.join(base, 'proj/src/main.cpp'), 'int main() {}\n// TODO: shadows\n');
  fs.writeFileSync(path.join(base, 'proj/.env'), 'KEY=1');
  fs.mkdirSync(path.join(base, 'proj/node_modules/x'), { recursive: true });
  fs.writeFileSync(path.join(base, 'proj/node_modules/x/i.js'), '// TODO: shadows');
  const type = process.platform === 'win32' ? 'junction' : 'dir';
  fs.symlinkSync(path.join(base, 'secret'), path.join(base, 'proj/escape-dir'), type);
  try {
    fs.symlinkSync(path.join(base, 'secret/passwords.txt'), path.join(base, 'proj/escape-file'));
  } catch (e) {
    if (process.platform !== 'win32' || (e as NodeJS.ErrnoException).code !== 'EPERM') throw e;
    // Restricted Windows accounts can still create real directory junctions.
    fs.symlinkSync(path.join(base, 'secret'), path.join(base, 'proj/escape-file'), 'junction');
  }
  fs.symlinkSync(path.join(base, 'proj/src'), path.join(base, 'proj/inner-link'), type);
  ws = new Workspace(path.join(base, 'proj'));
});
afterAll(() => fs.rmSync(base, { recursive: true, force: true }));

const code = async (p: Promise<unknown>) => {
  try {
    await p;
    return 'ok';
  } catch (e) {
    return (e as WorkspaceError).code;
  }
};

describe('[real] workspace boundary', () => {
  it('rejects .. traversal, absolute paths outside, and NUL bytes', async () => {
    expect(await code(ws.read('../secret/passwords.txt'))).toBe('outside');
    expect(await code(ws.read('src/../../secret/passwords.txt'))).toBe('outside');
    expect(await code(ws.read('..\\secret\\passwords.txt'))).toBe('outside');
    expect(await code(ws.read(path.join(base, 'secret/passwords.txt')))).toBe('outside');
    expect(await code(ws.read('src/main.cpp\0.txt'))).toBe('invalid');
    expect(await code(ws.write('../evil.txt', 'x'))).toBe('outside');
  });
  it('rejects symlinks that escape, for reads and writes, including through new subpaths', async () => {
    expect(await code(ws.read('escape-file'))).toBe('outside');
    expect(await code(ws.read('escape-dir/passwords.txt'))).toBe('outside');
    expect(await code(ws.write('escape-dir/new.txt', 'x'))).toBe('outside');
    expect(fs.existsSync(path.join(base, 'secret/new.txt'))).toBe(false);
    expect(await code(ws.list('escape-dir'))).toBe('outside');
  });
  it('allows absolute paths and links that stay inside', async () => {
    expect((await ws.read(path.join(base, 'proj/src/main.cpp'))).content).toContain('int main');
    expect((await ws.read('inner-link/main.cpp')).content).toContain('int main');
  });
  it('hides escaping links from listings and skips ignored folders in search', async () => {
    const names = (await ws.list('.', 2)).map((e) => e.path);
    expect(names).not.toContain('escape-dir');
    expect(names).not.toContain('escape-file');
    expect(names).toContain('src/main.cpp');
    const hits = await ws.search('todo: shadows');
    expect(hits.map((h) => h.path)).toEqual(['src/main.cpp']);
  });
  it('protects .git, .env and keys from writes', async () => {
    expect(await code(ws.write('.env', 'X=2'))).toBe('denied');
    expect(await code(ws.write('.git/config', 'x'))).toBe('denied');
    expect(await code(ws.write('keys/server.pem', 'x'))).toBe('denied');
  });
  it('detects edit conflicts by hash and writes atomically', async () => {
    const f = await ws.read('src/main.cpp');
    fs.appendFileSync(path.join(base, 'proj/src/main.cpp'), '// changed outside\n');
    expect(await code(ws.write('src/main.cpp', 'new', f.sha256))).toBe('conflict');
    const now = await ws.read('src/main.cpp');
    const w = await ws.write('src/main.cpp', 'new', now.sha256);
    expect(w.sha256).toBe(sha('new'));
    expect(await code(ws.write('src/created.h', '#pragma once', 'f'.repeat(64)))).toBe('conflict');
    expect((await ws.write('src/created.h', '#pragma once', null)).created).toBe(true);
  });
  it('refuses system folders, drive roots and the whole home folder as workspaces', () => {
    expect(forbiddenRoot('/')).toMatch(/корень/);
    expect(forbiddenRoot(process.platform === 'win32' ? 'C:/Windows/System32' : '/etc/nginx')).toMatch(/Системные/);
    expect(forbiddenRoot(os.homedir())).toMatch(/домашнюю/);
    expect(forbiddenRoot(path.join(os.homedir(), '.ssh'))).toMatch(/учётные/);
    expect(forbiddenRoot(path.join(base, 'proj'))).toBeNull();
  });
});
