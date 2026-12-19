// Opt-in live smoke test. Only the fixed public query below goes to external search engines.
// Requires npm run build and uvx. Does not touch the user's settings or chat database.
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { LocalBackends } from '../server/dist/research/backends.js';
import { LocalWeb } from '../server/dist/research/local.js';
import { SettingsSchema } from '../server/dist/services/settings.js';
import { openDb } from '../server/dist/db.js';

const dir = await mkdtemp(path.join(tmpdir(), 'kov-local-search-'));
const db = openDb(dir, ':memory:');
const settings = SettingsSchema.parse({ network: { web: true } });
const web = new LocalWeb(db, () => settings, new LocalBackends(dir));
const query = 'Ollama documentation API';
try {
  const result = await web.run(query, 'google', 'standard', AbortSignal.timeout(180000), () => {});
  console.log(result.engine, result.ms, 'ms', result.evidence, 'passages', result.notes);
  console.table(result.sources.map(({ url, engine, error, passages }) => ({ url, engine, error, passages: passages.length })));
  // Port 1 is forbidden by the HTTP client. This exercises the fallback without stopping an existing server.
  settings.research.searxngUrl = 'http://127.0.0.1:1';
  const fallback = await web.search(query);
  console.log(fallback.backend, fallback.results.length, fallback.results.map(hit => hit.engine));
  assert.equal(fallback.backend, 'free-search-mcp');
  assert.ok(fallback.results.length, 'No MCP hits');
  assert.ok(result.engine.includes('SearXNG'), 'SearXNG did not return usable search results');
  assert.ok(result.evidence > 0, 'No passages were retrieved');
} finally {
  await web.close();
  db.close();
  await rm(dir, { recursive: true, force: true });
}
