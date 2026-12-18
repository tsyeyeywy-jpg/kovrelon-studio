import fs from 'node:fs';
import path from 'node:path';
import type { DB } from '../db.js';
import { newId } from '../lib/ids.js';
import { sha, type Workspace } from '../projects/workspace.js';
import { unifiedDiff } from '../lib/diff.js';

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
 * Version history of workspace files. Before Kovrelon (AI tools, the editor or a
 * restore) changes a file, the previous content is stored here, so any AI
 * change can be undone even after the chat ended.
 */
export interface Checkpoint {
  id: string;
  label: string;
  conversationId: string | null;
  messageId: string | null;
  createdAt: number;
  rolledBackAt: number | null;
  files: { path: string; versionId: string; existedBefore: boolean }[];
}

export class FileHistory {
  constructor(private db: DB) {}

  /** Phase 100: the AI's changes in one answer form one checkpoint (opened lazily on the first change). */
  private open = new Map<string, { id: string | null; wsRoot: string | null; label: string; messageId: string | null }>();

  beginCheckpoint(conversationId: string, messageId: string, label: string) {
    this.open.set(conversationId, { id: null, wsRoot: null, label, messageId });
  }
  endCheckpoint(conversationId: string) {
    this.open.delete(conversationId);
  }

  private attach(ws: Workspace, conversationId: string | undefined, p: string, versionId: string | null) {
    const o = conversationId ? this.open.get(conversationId) : undefined;
    if (!o || !versionId) return;
    if (!o.id || o.wsRoot !== ws.root) {
      o.id = newId();
      o.wsRoot = ws.root;
      this.db.prepare('INSERT INTO checkpoints (id, ws_root, conversation_id, message_id, label, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(o.id, ws.root, conversationId!, o.messageId, o.label, Date.now());
    }
    // The first state of a file within the checkpoint is its "before"; later edits keep it.
    this.db.prepare('INSERT OR IGNORE INTO checkpoint_files (checkpoint_id, path, version_id) VALUES (?, ?, ?)').run(o.id, p, versionId);
  }

  checkpoints(ws: Workspace, limit = 50): Checkpoint[] {
    const rows = this.db.prepare('SELECT id, label, conversation_id, message_id, created_at, rolled_back_at FROM checkpoints WHERE ws_root = ? ORDER BY created_at DESC LIMIT ?').all(ws.root, limit) as Record<string, unknown>[];
    return rows.map((r) => ({
      id: r.id as string,
      label: r.label as string,
      conversationId: (r.conversation_id as string) ?? null,
      messageId: (r.message_id as string) ?? null,
      createdAt: Number(r.created_at),
      rolledBackAt: r.rolled_back_at == null ? null : Number(r.rolled_back_at),
      files: (this.db.prepare('SELECT f.path, f.version_id, v.sha256 FROM checkpoint_files f LEFT JOIN file_versions v ON v.id = f.version_id WHERE f.checkpoint_id = ? ORDER BY f.path').all(r.id as string) as Record<string, unknown>[]).map((f) => ({
        path: f.path as string,
        versionId: f.version_id as string,
        existedBefore: f.sha256 != null,
      })),
    }));
  }

  /** Before/after text of one file of a checkpoint (after = the file as it is now). */
  checkpointDiff(ws: Workspace, checkpointId: string, rel: string): { path: string; before: string | null; after: string | null; binary: boolean; diff: string } {
    const f = this.db.prepare('SELECT f.version_id FROM checkpoint_files f JOIN checkpoints c ON c.id = f.checkpoint_id WHERE f.checkpoint_id = ? AND f.path = ? AND c.ws_root = ?').get(checkpointId, rel, ws.root) as { version_id: string } | undefined;
    if (!f) throw new Error('Файл не входит в эту контрольную точку');
    const v = this.content(ws, f.version_id);
    if (!v) throw new Error('Сохранённая версия удалена (хранится не больше 50 версий файла)');
    const abs = ws.resolve(rel);
    const now = fs.existsSync(abs) && fs.statSync(abs).isFile() ? fs.readFileSync(abs) : null;
    const bin = (b: Buffer | null) => !!b && b.subarray(0, 8000).includes(0);
    const before = v.content ? v.content.toString('utf8') : null;
    const after = now ? now.toString('utf8') : null;
    const binary = bin(v.content) || bin(now);
    return { path: rel, before, after, binary, diff: binary ? '' : unifiedDiff(before ?? '', after ?? '', rel) };
  }

  /** Roll back a whole checkpoint, or one file of it. Each current state is saved first, so this can be undone too. */
  rollback(ws: Workspace, checkpointId: string, onlyPath?: string): { restored: string[]; deleted: string[]; missing: string[] } {
    const cp = this.db.prepare('SELECT id FROM checkpoints WHERE id = ? AND ws_root = ?').get(checkpointId, ws.root);
    if (!cp) throw new Error('Контрольная точка не найдена');
    const files = this.db.prepare('SELECT path, version_id FROM checkpoint_files WHERE checkpoint_id = ?').all(checkpointId) as { path: string; version_id: string }[];
    const out = { restored: [] as string[], deleted: [] as string[], missing: [] as string[] };
    for (const f of files) {
      if (onlyPath && f.path !== onlyPath) continue;
      if (!this.content(ws, f.version_id)) {
        out.missing.push(f.path);
        continue;
      }
      const r = this.restore(ws, f.version_id);
      (r.deleted ? out.deleted : out.restored).push(r.path);
    }
    if (!onlyPath) this.db.prepare('UPDATE checkpoints SET rolled_back_at = ? WHERE id = ?').run(Date.now(), checkpointId);
    return out;
  }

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
    const last = this.db.prepare('SELECT id, sha256 FROM file_versions WHERE ws_root = ? AND path = ? ORDER BY created_at DESC, rowid DESC LIMIT 1').get(ws.root, p) as { id: string; sha256: string | null } | undefined;
    if (last && last.sha256 === hash) {
      if (source === 'ai') this.attach(ws, conversationId, p, last.id);
      return null;
    }
    const id = newId();
    const t = Date.now();
    this.db
      .prepare('INSERT INTO file_versions (id, ws_root, path, sha256, content, source, label, conversation_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(id, ws.root, p, hash, content, source, label ?? null, conversationId ?? null, t);
    const old = this.db.prepare('SELECT id FROM file_versions WHERE ws_root = ? AND path = ? ORDER BY created_at DESC, rowid DESC LIMIT -1 OFFSET ?').all(ws.root, p, KEEP) as { id: string }[];
    for (const o of old) this.db.prepare('DELETE FROM file_versions WHERE id = ?').run(o.id);
    if (source === 'ai') this.attach(ws, conversationId, p, id);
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
