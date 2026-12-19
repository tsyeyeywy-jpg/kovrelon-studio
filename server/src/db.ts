import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';

export type DB = DatabaseSync;

const MIGRATIONS: string[] = [
  // 1: initial schema
  `
  CREATE TABLE conversations (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    model TEXT,
    mode TEXT NOT NULL DEFAULT 'chat',
    system_prompt TEXT,
    options TEXT NOT NULL DEFAULT '{}',
    folder TEXT,
    archived INTEGER NOT NULL DEFAULT 0,
    pinned INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );
  CREATE INDEX idx_conv_updated ON conversations(updated_at DESC);
  CREATE TABLE messages (
    id TEXT PRIMARY KEY,
    conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
    seq INTEGER NOT NULL,
    role TEXT NOT NULL CHECK (role IN ('system','user','assistant','tool')),
    content TEXT NOT NULL DEFAULT '',
    thinking TEXT,
    tool_calls TEXT,
    model TEXT,
    status TEXT NOT NULL DEFAULT 'complete',
    error TEXT,
    metrics TEXT,
    created_at INTEGER NOT NULL
  );
  CREATE UNIQUE INDEX idx_msg_seq ON messages(conversation_id, seq);
  CREATE TABLE attachments (
    id TEXT PRIMARY KEY,
    message_id TEXT REFERENCES messages(id) ON DELETE CASCADE,
    kind TEXT NOT NULL,
    mime TEXT NOT NULL,
    original_name TEXT,
    original_mime TEXT,
    size INTEGER NOT NULL,
    width INTEGER,
    height INTEGER,
    sha256 TEXT NOT NULL,
    file_name TEXT NOT NULL,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX idx_att_msg ON attachments(message_id);
  CREATE TABLE settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );
  CREATE TABLE model_overrides (
    model TEXT PRIMARY KEY,
    capabilities TEXT NOT NULL,
    updated_at INTEGER NOT NULL
  );
  CREATE TABLE model_cache (
    model TEXT PRIMARY KEY,
    digest TEXT NOT NULL,
    show_json TEXT NOT NULL,
    updated_at INTEGER NOT NULL
  );
  `,
  // 2: conversation branching
  `
  ALTER TABLE conversations ADD COLUMN parent_id TEXT;
  ALTER TABLE conversations ADD COLUMN forked_from_seq INTEGER;
  ALTER TABLE attachments ADD COLUMN meta TEXT;
  `,
  // 3: user presets and per-model default options
  `
  CREATE TABLE presets (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    options TEXT NOT NULL,
    created_at INTEGER NOT NULL
  );
  CREATE TABLE model_settings (
    model TEXT PRIMARY KEY,
    options TEXT NOT NULL,
    updated_at INTEGER NOT NULL
  );
  `,
  // 4: media workspace
  `
  CREATE TABLE media (
    id TEXT PRIMARY KEY,
    kind TEXT NOT NULL,
    original_name TEXT NOT NULL,
    file_name TEXT NOT NULL,
    size INTEGER NOT NULL,
    info TEXT NOT NULL,
    created_at INTEGER NOT NULL
  );
  CREATE TABLE media_analyses (
    id TEXT PRIMARY KEY,
    media_id TEXT NOT NULL REFERENCES media(id) ON DELETE CASCADE,
    model TEXT NOT NULL,
    params TEXT NOT NULL,
    observations TEXT NOT NULL,
    report TEXT NOT NULL,
    created_at INTEGER NOT NULL
  );
  `,
  // 5: app-level reasoning workflow (Ultra/Max verification passes) per message
  `
  ALTER TABLE messages ADD COLUMN workflow TEXT;
  `,
  // 6: projects (local folders) and agent runs
  `
  CREATE TABLE projects (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    root TEXT NOT NULL UNIQUE,
    settings TEXT NOT NULL DEFAULT '{}',
    created_at INTEGER NOT NULL,
    opened_at INTEGER NOT NULL
  );
  ALTER TABLE conversations ADD COLUMN project_id TEXT REFERENCES projects(id) ON DELETE SET NULL;
  CREATE TABLE agent_runs (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    conversation_id TEXT,
    mode TEXT NOT NULL,
    task TEXT NOT NULL,
    status TEXT NOT NULL,
    settings TEXT NOT NULL,
    events TEXT NOT NULL DEFAULT '[]',
    changes TEXT NOT NULL DEFAULT '[]',
    created_at INTEGER NOT NULL,
    finished_at INTEGER
  );
  `,
  // 7: Performance Lab — model benchmarks and frametime sessions
  `
  CREATE TABLE benchmarks (
    id TEXT PRIMARY KEY,
    model TEXT NOT NULL,
    settings TEXT NOT NULL,
    result TEXT NOT NULL,
    ollama_version TEXT,
    mock INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL
  );
  CREATE TABLE perf_sessions (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    notes TEXT NOT NULL DEFAULT '',
    file TEXT NOT NULL,
    meta TEXT NOT NULL,
    stats TEXT NOT NULL,
    created_at INTEGER NOT NULL
  );
  `,
  // 8: tool calling in chat — ordered steps (text/tool) and file artifacts per message; file version history
  `
  ALTER TABLE messages ADD COLUMN steps TEXT;
  ALTER TABLE messages ADD COLUMN artifacts TEXT;
  CREATE TABLE file_versions (
    id TEXT PRIMARY KEY,
    ws_root TEXT NOT NULL,
    path TEXT NOT NULL,
    sha256 TEXT,
    content BLOB,
    source TEXT NOT NULL,
    label TEXT,
    conversation_id TEXT,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX file_versions_path ON file_versions(ws_root, path, created_at);
  CREATE TABLE tool_tests (
    model TEXT NOT NULL,
    digest TEXT NOT NULL,
    result TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (model, digest)
  );
  `,
  // 9 (0.7): long-term memory, project index (files, symbols, dependencies), capability probes
  `
  CREATE TABLE memories (
    id TEXT PRIMARY KEY,
    kind TEXT NOT NULL,
    scope TEXT NOT NULL,
    project_id TEXT REFERENCES projects(id) ON DELETE CASCADE,
    content TEXT NOT NULL,
    source TEXT NOT NULL DEFAULT 'user',
    pinned INTEGER NOT NULL DEFAULT 0,
    uses INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );
  CREATE INDEX memories_scope ON memories(scope, project_id);
  CREATE TABLE index_files (
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    path TEXT NOT NULL,
    lang TEXT NOT NULL,
    size INTEGER NOT NULL,
    mtime INTEGER NOT NULL,
    lines INTEGER NOT NULL,
    PRIMARY KEY (project_id, path)
  );
  CREATE TABLE index_symbols (
    project_id TEXT NOT NULL,
    path TEXT NOT NULL,
    name TEXT NOT NULL,
    kind TEXT NOT NULL,
    line INTEGER NOT NULL,
    signature TEXT NOT NULL
  );
  CREATE INDEX index_symbols_name ON index_symbols(project_id, name);
  CREATE INDEX index_symbols_path ON index_symbols(project_id, path);
  CREATE TABLE index_deps (
    project_id TEXT NOT NULL,
    path TEXT NOT NULL,
    target TEXT NOT NULL,
    resolved TEXT
  );
  CREATE INDEX index_deps_path ON index_deps(project_id, path);
  CREATE VIRTUAL TABLE index_chunks USING fts5(project_id UNINDEXED, path UNINDEXED, start_line UNINDEXED, content, tokenize = 'unicode61');
  CREATE TABLE capability_probes (
    model TEXT NOT NULL,
    digest TEXT NOT NULL,
    result TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (model, digest)
  );
  `,
  // 0.8 — summaries (smart context), checkpoints, knowledge base, prompt library, model arena.
  `
  CREATE TABLE conversation_summaries (
    conversation_id TEXT PRIMARY KEY REFERENCES conversations(id) ON DELETE CASCADE,
    upto_seq INTEGER NOT NULL,
    text TEXT NOT NULL,
    model TEXT NOT NULL,
    created_at INTEGER NOT NULL
  );
  CREATE TABLE checkpoints (
    id TEXT PRIMARY KEY,
    ws_root TEXT NOT NULL,
    conversation_id TEXT,
    message_id TEXT,
    label TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    rolled_back_at INTEGER
  );
  CREATE INDEX checkpoints_ws ON checkpoints(ws_root, created_at);
  CREATE TABLE checkpoint_files (
    checkpoint_id TEXT NOT NULL REFERENCES checkpoints(id) ON DELETE CASCADE,
    path TEXT NOT NULL,
    version_id TEXT NOT NULL,
    PRIMARY KEY (checkpoint_id, path)
  );
  CREATE TABLE kb_docs (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    kind TEXT NOT NULL,
    source TEXT NOT NULL,
    bytes INTEGER NOT NULL,
    chunks INTEGER NOT NULL,
    embed_model TEXT NOT NULL,
    dims INTEGER NOT NULL,
    created_at INTEGER NOT NULL
  );
  CREATE TABLE kb_chunks (
    doc_id TEXT NOT NULL REFERENCES kb_docs(id) ON DELETE CASCADE,
    idx INTEGER NOT NULL,
    page INTEGER,
    text TEXT NOT NULL,
    vec BLOB NOT NULL,
    PRIMARY KEY (doc_id, idx)
  );
  CREATE TABLE prompt_library (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    category TEXT NOT NULL,
    body TEXT NOT NULL,
    builtin INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );
  CREATE TABLE arena_runs (
    id TEXT PRIMARY KEY,
    prompt TEXT NOT NULL,
    result TEXT NOT NULL,
    vote TEXT,
    created_at INTEGER NOT NULL
  );
  `,
  // 0.9 (Phases 132–143): web research history (queries only; deletable from Settings → Web search)
  `
  CREATE TABLE research_history (
    id TEXT PRIMARY KEY,
    at INTEGER NOT NULL,
    query TEXT NOT NULL,
    provider TEXT NOT NULL,
    mode TEXT NOT NULL,
    level TEXT NOT NULL,
    sources INTEGER NOT NULL DEFAULT 0,
    conversation_id TEXT
  );
  CREATE INDEX research_history_at ON research_history(at);
  `,
  // Existing projects retain a stable first root without moving files or history.
  `
  ALTER TABLE projects ADD COLUMN analysis TEXT;
  CREATE TABLE project_roots (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    path TEXT NOT NULL,
    label TEXT,
    enabled INTEGER NOT NULL DEFAULT 1,
    UNIQUE(project_id, path)
  );
  INSERT INTO project_roots (id, project_id, path) SELECT id, id, root FROM projects;
  `,
  // Context Engine: per-model token calibration and a journal of runtime events (crashes, recoveries, loads).
  `
  CREATE TABLE token_calibration (
    model TEXT PRIMARY KEY,
    factor REAL NOT NULL,
    samples INTEGER NOT NULL DEFAULT 0,
    updated_at INTEGER NOT NULL
  );
  CREATE TABLE runtime_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    at INTEGER NOT NULL,
    model TEXT NOT NULL,
    kind TEXT NOT NULL,
    num_ctx INTEGER,
    num_gpu INTEGER,
    conversation_id TEXT,
    detail TEXT
  );
  CREATE INDEX runtime_events_model ON runtime_events(model, at);
  `,
  // Multi-root order, skill settings and Computer Use step log.
  `
  ALTER TABLE project_roots ADD COLUMN sort_order INTEGER NOT NULL DEFAULT 0;
  UPDATE project_roots SET sort_order = rowid;
  CREATE TABLE skill_settings (
    skill_id TEXT NOT NULL,
    project_id TEXT NOT NULL DEFAULT '',
    enabled INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (skill_id, project_id)
  );
  CREATE TABLE skill_runs (
    id TEXT PRIMARY KEY,
    skill_id TEXT NOT NULL,
    project_id TEXT,
    conversation_id TEXT,
    status TEXT NOT NULL,
    timeline TEXT NOT NULL DEFAULT '[]',
    created_at INTEGER NOT NULL,
    finished_at INTEGER
  );
  CREATE TABLE cu_step_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    conversation_id TEXT NOT NULL,
    at INTEGER NOT NULL,
    tool TEXT NOT NULL,
    args TEXT NOT NULL,
    duration_ms INTEGER NOT NULL,
    result TEXT NOT NULL,
    error TEXT,
    screenshot_hash TEXT
  );
  CREATE INDEX cu_step_log_conv ON cu_step_log(conversation_id, at);
  `,
  `ALTER TABLE agent_runs ADD COLUMN runtime_state TEXT;`,
  `CREATE TABLE web_page_cache(url TEXT PRIMARY KEY, snippet TEXT NOT NULL, fetched_at INTEGER NOT NULL, content_hash TEXT NOT NULL, page TEXT NOT NULL);`,
];

export function openDb(dataDir: string, file = 'nexus.db'): DB {
  fs.mkdirSync(dataDir, { recursive: true });
  const db = new DatabaseSync(file === ':memory:' ? ':memory:' : path.join(dataDir, file));
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 3000;');
  migrate(db);
  return db;
}

export function migrate(db: DB): void {
  db.exec('CREATE TABLE IF NOT EXISTS schema_version (version INTEGER NOT NULL)');
  const row = db.prepare('SELECT version FROM schema_version').get() as { version: number } | undefined;
  let current = row?.version ?? 0;
  if (!row) db.prepare('INSERT INTO schema_version (version) VALUES (0)').run();
  while (current < MIGRATIONS.length) {
    const sql = MIGRATIONS[current]!;
    db.exec('BEGIN');
    try {
      db.exec(sql);
      current += 1;
      db.prepare('UPDATE schema_version SET version = ?').run(current);
      db.exec('COMMIT');
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
  }
}

export function tx<T>(db: DB, fn: () => T): T {
  db.exec('BEGIN');
  try {
    const r = fn();
    db.exec('COMMIT');
    return r;
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}
