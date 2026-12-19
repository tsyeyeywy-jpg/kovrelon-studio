// Skill enable/disable persistence and capability warnings. Mock models, real SQLite.
import { afterAll, beforeAll, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildMockApp as buildApp } from '../helpers/buildMockApp.js';
import { loadConfig } from '../../src/config.js';
import { startMockOllama } from '../helpers/mockOllama.js';
import { modelCapabilityWarning } from '../../src/services/skills.js';
import { openDb } from '../../src/db.js';

const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-skills-'));
let mock: Awaited<ReturnType<typeof startMockOllama>>;
let app: Awaited<ReturnType<typeof buildApp>>['app'];
let ctx: Awaited<ReturnType<typeof buildApp>>['ctx'];
const api = async (method: string, url: string, body?: unknown) => {
  const r = await app.inject({ method: method as 'GET', url, headers: {
    host: `127.0.0.1:${ctx.cfg.port}`, 'x-nexus-client': '1', ...(body ? { 'content-type': 'application/json' } : {}),
  }, payload: body ? JSON.stringify(body) : undefined });
  return { status: r.statusCode, data: r.json() };
};

beforeAll(async () => {
  mock = await startMockOllama({ tokenDelayMs: 0 });
  ({ app, ctx } = await buildApp(loadConfig({ dataDir: path.join(temp, 'db'), ollamaUrl: mock.url, logLevel: 'silent' })));
});
afterAll(async () => {
  await app.close();
  await mock.close();
  fs.rmSync(temp, { recursive: true, force: true });
});

it('persists skill enable/disable in SQLite', async () => {
  expect((await api('PUT', '/api/skills/image-analysis', { enabled: false })).status).toBe(200);
  const listed = await api('GET', '/api/skills');
  expect(listed.data.skills.find((s: { id: string }) => s.id === 'image-analysis').enabled).toBe(false);
  const row = ctx.db.prepare('SELECT enabled FROM skill_settings WHERE skill_id = ? AND project_id = ?').get('image-analysis', '') as { enabled: number };
  expect(row.enabled).toBe(0);
  const again = openDb(path.join(temp, 'db'));
  const stored = again.prepare('SELECT enabled FROM skill_settings WHERE skill_id = ? AND project_id = ?').get('image-analysis', '') as { enabled: number };
  expect(stored.enabled).toBe(0);
  again.close();
});

it('warns when the current model lacks a required capability', async () => {
  expect(modelCapabilityWarning({ capabilities: ['vision'], requires: ['vision'] }, { name: 'text-only', capabilities: ['completion'] })).toMatch(/vision/);
  const listed = await api('GET', '/api/skills?model=gemma3:12b');
  const image = listed.data.skills.find((s: { id: string }) => s.id === 'image-analysis');
  expect(image.category).toBeTruthy();
  expect(image.capabilities).toContain('vision');
  const test = await api('POST', '/api/skills/image-analysis/test', { model: 'gemma3:12b' });
  expect(test.status).toBe(200);
  expect(test.data.timeline.length).toBeGreaterThan(2);
  expect(test.data.timeline.some((s: { detail: string }) => /файл|окон|вход/i.test(s.detail))).toBe(true);
});
