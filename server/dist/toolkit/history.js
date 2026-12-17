import fs from 'node:fs';
import path from 'node:path';
import { newId } from '../lib/ids.js';
import { sha } from '../projects/workspace.js';
import { unifiedDiff } from '../lib/diff.js';
const MAX_BYTES = 4 * 1024 * 1024;
const KEEP = 50;
export class FileHistory {
    db;
    constructor(db) {
        this.db = db;
    }
    /** Phase 100: the AI's changes in one answer form one checkpoint (opened lazily on the first change). */
    open = new Map();
    beginCheckpoint(conversationId, messageId, label) {
        this.open.set(conversationId, { id: null, wsRoot: null, label, messageId });
    }
    endCheckpoint(conversationId) {
        this.open.delete(conversationId);
    }
    attach(ws, conversationId, p, versionId) {
        const o = conversationId ? this.open.get(conversationId) : undefined;
        if (!o || !versionId)
            return;
        if (!o.id || o.wsRoot !== ws.root) {
            o.id = newId();
            o.wsRoot = ws.root;
            this.db.prepare('INSERT INTO checkpoints (id, ws_root, conversation_id, message_id, label, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(o.id, ws.root, conversationId, o.messageId, o.label, Date.now());
        }
        // The first state of a file within the checkpoint is its "before"; later edits keep it.
        this.db.prepare('INSERT OR IGNORE INTO checkpoint_files (checkpoint_id, path, version_id) VALUES (?, ?, ?)').run(o.id, p, versionId);
    }
    checkpoints(ws, limit = 50) {
        const rows = this.db.prepare('SELECT id, label, conversation_id, message_id, created_at, rolled_back_at FROM checkpoints WHERE ws_root = ? ORDER BY created_at DESC LIMIT ?').all(ws.root, limit);
        return rows.map((r) => ({
            id: r.id,
            label: r.label,
            conversationId: r.conversation_id ?? null,
            messageId: r.message_id ?? null,
            createdAt: Number(r.created_at),
            rolledBackAt: r.rolled_back_at == null ? null : Number(r.rolled_back_at),
            files: this.db.prepare('SELECT f.path, f.version_id, v.sha256 FROM checkpoint_files f LEFT JOIN file_versions v ON v.id = f.version_id WHERE f.checkpoint_id = ? ORDER BY f.path').all(r.id).map((f) => ({
                path: f.path,
                versionId: f.version_id,
                existedBefore: f.sha256 != null,
            })),
        }));
    }
    /** Before/after text of one file of a checkpoint (after = the file as it is now). */
    checkpointDiff(ws, checkpointId, rel) {
        const f = this.db.prepare('SELECT f.version_id FROM checkpoint_files f JOIN checkpoints c ON c.id = f.checkpoint_id WHERE f.checkpoint_id = ? AND f.path = ? AND c.ws_root = ?').get(checkpointId, rel, ws.root);
        if (!f)
            throw new Error('Файл не входит в эту контрольную точку');
        const v = this.content(ws, f.version_id);
        if (!v)
            throw new Error('Сохранённая версия удалена (хранится не больше 50 версий файла)');
        const abs = ws.resolve(rel);
        const now = fs.existsSync(abs) && fs.statSync(abs).isFile() ? fs.readFileSync(abs) : null;
        const bin = (b) => !!b && b.subarray(0, 8000).includes(0);
        const before = v.content ? v.content.toString('utf8') : null;
        const after = now ? now.toString('utf8') : null;
        const binary = bin(v.content) || bin(now);
        return { path: rel, before, after, binary, diff: binary ? '' : unifiedDiff(before ?? '', after ?? '', rel) };
    }
    /** Roll back a whole checkpoint, or one file of it. Each current state is saved first, so this can be undone too. */
    rollback(ws, checkpointId, onlyPath) {
        const cp = this.db.prepare('SELECT id FROM checkpoints WHERE id = ? AND ws_root = ?').get(checkpointId, ws.root);
        if (!cp)
            throw new Error('Контрольная точка не найдена');
        const files = this.db.prepare('SELECT path, version_id FROM checkpoint_files WHERE checkpoint_id = ?').all(checkpointId);
        const out = { restored: [], deleted: [], missing: [] };
        for (const f of files) {
            if (onlyPath && f.path !== onlyPath)
                continue;
            if (!this.content(ws, f.version_id)) {
                out.missing.push(f.path);
                continue;
            }
            const r = this.restore(ws, f.version_id);
            (r.deleted ? out.deleted : out.restored).push(r.path);
        }
        if (!onlyPath)
            this.db.prepare('UPDATE checkpoints SET rolled_back_at = ? WHERE id = ?').run(Date.now(), checkpointId);
        return out;
    }
    /** Store the current state of `rel` (content, or "did not exist"). Skips when identical to the latest stored version. */
    snapshot(ws, rel, source, label, conversationId) {
        const abs = ws.resolve(rel);
        const p = ws.rel(abs);
        let content = null;
        if (fs.existsSync(abs)) {
            const st = fs.statSync(abs);
            if (!st.isFile() || st.size > MAX_BYTES)
                return null;
            content = fs.readFileSync(abs);
        }
        const hash = content ? sha(content) : null;
        const last = this.db.prepare('SELECT id, sha256 FROM file_versions WHERE ws_root = ? AND path = ? ORDER BY created_at DESC, rowid DESC LIMIT 1').get(ws.root, p);
        if (last && last.sha256 === hash) {
            if (source === 'ai')
                this.attach(ws, conversationId, p, last.id);
            return null;
        }
        const id = newId();
        const t = Date.now();
        this.db
            .prepare('INSERT INTO file_versions (id, ws_root, path, sha256, content, source, label, conversation_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
            .run(id, ws.root, p, hash, content, source, label ?? null, conversationId ?? null, t);
        const old = this.db.prepare('SELECT id FROM file_versions WHERE ws_root = ? AND path = ? ORDER BY created_at DESC, rowid DESC LIMIT -1 OFFSET ?').all(ws.root, p, KEEP);
        for (const o of old)
            this.db.prepare('DELETE FROM file_versions WHERE id = ?').run(o.id);
        if (source === 'ai')
            this.attach(ws, conversationId, p, id);
        return { id, path: p, sha256: hash, size: content?.length ?? null, exists: !!content, source, label: label ?? null, conversationId: conversationId ?? null, createdAt: t };
    }
    list(ws, rel) {
        const p = ws.rel(ws.resolve(rel));
        return this.db.prepare('SELECT id, path, sha256, length(content) AS size, source, label, conversation_id, created_at FROM file_versions WHERE ws_root = ? AND path = ? ORDER BY created_at DESC, rowid DESC').all(ws.root, p).map((r) => ({ id: r.id, path: r.path, sha256: r.sha256 ?? null, size: r.size == null ? null : Number(r.size), exists: r.sha256 != null, source: r.source, label: r.label ?? null, conversationId: r.conversation_id ?? null, createdAt: Number(r.created_at) }));
    }
    /** Files of a workspace that have history, newest first. */
    files(ws, limit = 200) {
        return this.db.prepare('SELECT path, COUNT(*) AS n, MAX(created_at) AS t FROM file_versions WHERE ws_root = ? GROUP BY path ORDER BY t DESC LIMIT ?').all(ws.root, limit).map((r) => ({ path: r.path, versions: Number(r.n), lastAt: Number(r.t) }));
    }
    content(ws, id) {
        const r = this.db.prepare('SELECT path, content, sha256 FROM file_versions WHERE id = ? AND ws_root = ?').get(id, ws.root);
        if (!r)
            return null;
        return { path: r.path, content: r.sha256 == null || !r.content ? null : Buffer.from(r.content) };
    }
    /** Put a stored version back. The current state is saved first, so a restore can itself be undone. */
    restore(ws, id) {
        const v = this.content(ws, id);
        if (!v)
            throw new Error('Версия не найдена');
        ws.assertWritable(v.path);
        this.snapshot(ws, v.path, 'restore', 'перед восстановлением');
        const abs = ws.resolve(v.path);
        if (v.content === null) {
            if (fs.existsSync(abs))
                fs.rmSync(abs);
            return { path: v.path, deleted: true };
        }
        fs.mkdirSync(path.dirname(abs), { recursive: true });
        fs.writeFileSync(abs, v.content);
        return { path: v.path, deleted: false };
    }
}
//# sourceMappingURL=history.js.map