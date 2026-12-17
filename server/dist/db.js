import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
const MIGRATIONS = [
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
];
export function openDb(dataDir, file = 'nexus.db') {
    fs.mkdirSync(dataDir, { recursive: true });
    const db = new DatabaseSync(file === ':memory:' ? ':memory:' : path.join(dataDir, file));
    db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 3000;');
    migrate(db);
    return db;
}
export function migrate(db) {
    db.exec('CREATE TABLE IF NOT EXISTS schema_version (version INTEGER NOT NULL)');
    const row = db.prepare('SELECT version FROM schema_version').get();
    let current = row?.version ?? 0;
    if (!row)
        db.prepare('INSERT INTO schema_version (version) VALUES (0)').run();
    while (current < MIGRATIONS.length) {
        const sql = MIGRATIONS[current];
        db.exec('BEGIN');
        try {
            db.exec(sql);
            current += 1;
            db.prepare('UPDATE schema_version SET version = ?').run(current);
            db.exec('COMMIT');
        }
        catch (e) {
            db.exec('ROLLBACK');
            throw e;
        }
    }
}
export function tx(db, fn) {
    db.exec('BEGIN');
    try {
        const r = fn();
        db.exec('COMMIT');
        return r;
    }
    catch (e) {
        db.exec('ROLLBACK');
        throw e;
    }
}
//# sourceMappingURL=db.js.map