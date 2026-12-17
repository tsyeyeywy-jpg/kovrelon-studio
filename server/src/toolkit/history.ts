import fs from 'node:fs';
import path from 'node:path';
import type { DB } from '../db.js';
import { newId } from '../lib/ids.js';
import { sha, type Workspace } from '../projects/workspace.js';

export interface FileVersion {
  id: string;
  path: string;
  sha256: string | null;
  size: number | null;
  exists: boolean;
  source: 'ai' | 'editor' | 'restore' | 'user';
  label: string | null;
  conversationId: string | null;
  createdAt: number;
}

const MAX_BYTES = 4 * 1024 * 1024;
const KEEP = 50;

/**
 * Version history of workspace files. Before Nexus (AI tools, the editor or a
 * restore) changes a file, the previous content is stored here, so any AI
 * change can be undone even after the chat ended.
 */
export class FileHistory {
  constructor(private db: DB) {}

  /** Store the current state of `rel` (content, or "did not exist"). Skips when identical to the latest stored version. */
  snapshot(ws: Workspace, rel: string, source: FileVersion['source'], label?: string, conversationId?: string): FileVersion | null {
    const abs = ws.resolve(rel);
    const p = ws.rel(abs);
    let content: Buffer | null = null;
    if (fs.existsSync(abs)) {
      const st = fs.statSync(abs);
      if (!st.isFile() || st.size > MAX_BYTES) return null;
      content = fs.readFileSync(abs);
    }
    const hash = content ? sha(content) : null;
    const last = this.db.prepare('SELECT sha256 FROM file_versions WHERE ws_root = ? AND path = ? ORDER BY created_at DESC, rowid DESC LIMIT 1').get(ws.root, p) as { sha256: string | null } | undefined;
    if (last && last.sha256 === hash) return null;
    const id = newId();
    const t = Date.now();
    this.db
      .prepare('INSERT INTO file_versions (id, ws_root, path, sha256, content, source, label, conversation_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(id, ws.root, p, hash, content, source, label ?? null, conversationId ?? null, t);
    const old = this.db.prepare('SELECT id FROM file_versions WHERE ws_root = ? AND path = ? ORDER BY created_at DESC, rowid DESC LIMIT -1 OFFSET ?').all(ws.root, p, KEEP) as { id: string }[];
    for (const o of old) this.db.prepare('DELETE FROM file_versions WHERE id = ?').run(o.id);
    return { id, path: p, sha256: hash, size: content?.length ?? null, exists: !!content, source, label: label ?? null, conversationId: conversationId ?? null, createdAt: t };
  }

  list(ws: Workspace, rel: string): FileVersion[] {
    const p = ws.rel(ws.resolve(rel));
    return (this.db.prepare('SELECT id, path, sha256, length(content) AS size, source, label, conversation_id, created_at FROM file_versions WHERE ws_root = ? AND path = ? ORDER BY created_at DESC, rowid DESC').all(ws.root, p) as Record<string, unknown>[]).map(
      (r) => ({ id: r.id as string, path: r.path as string, sha256: (r.sha256 as string) ?? null, size: r.size == null ? null : Number(r.size), exists: r.sha256 != null, source: r.source as FileVersion['source'], label: (r.label as string) ?? null, conversationId: (r.conversation_id as string) ?? null, createdAt: Number(r.created_at) }),
    );
  }

  /** Files of a workspace that have history, newest first. */
  files(ws: Workspace, limit = 200): { path: string; versions: number; lastAt: number }[] {
    return (this.db.prepare('SELECT path, COUNT(*) AS n, MAX(created_at) AS t FROM file_versions WHERE ws_root = ? GROUP BY path ORDER BY t DESC LIMIT ?').all(ws.root, limit) as Record<string, unknown>[]).map((r) => ({ path: r.path as string, versions: Number(r.n), lastAt: Number(r.t) }));
  }

  content(ws: Workspace, id: string): { path: string; content: Buffer | null } | null {
    const r = this.db.prepare('SELECT path, content, sha256 FROM file_versions WHERE id = ? AND ws_root = ?').get(id, ws.root) as { path: string; content: Uint8Array | null; sha256: string | null } | undefined;
    if (!r) return null;
    return { path: r.path, content: r.sha256 == null || !r.content ? null : Buffer.from(r.content) };
  }

  /** Put a stored version back. The current state is saved first, so a restore can itself be undone. */
  restore(ws: Workspace, id: string): { path: string; deleted: boolean } {
    const v = this.content(ws, id);
    if (!v) throw new Error('Версия не найдена');
    ws.assertWritable(v.path);
    this.snapshot(ws, v.path, 'restore', 'перед восстановлением');
    const abs = ws.resolve(v.path);
    if (v.content === null) {
      if (fs.existsSync(abs)) fs.rmSync(abs);
      return { path: v.path, deleted: true };
    }
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, v.content);
    return { path: v.path, deleted: false };
  }
}
