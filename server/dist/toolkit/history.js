import fs from 'node:fs';
import path from 'node:path';
import { newId } from '../lib/ids.js';
import { sha } from '../projects/workspace.js';
const MAX_BYTES = 4 * 1024 * 1024;
const KEEP = 50;
/**
 * Version history of workspace files. Before Nexus (AI tools, the editor or a
 * restore) changes a file, the previous content is stored here, so any AI
 * change can be undone even after the chat ended.
 */
export class FileHistory {
    db;
    constructor(db) {
        this.db = db;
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
        const last = this.db.prepare('SELECT sha256 FROM file_versions WHERE ws_root = ? AND path = ? ORDER BY created_at DESC, rowid DESC LIMIT 1').get(ws.root, p);
        if (last && last.sha256 === hash)
            return null;
        const id = newId();
        const t = Date.now();
        this.db
            .prepare('INSERT INTO file_versions (id, ws_root, path, sha256, content, source, label, conversation_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
            .run(id, ws.root, p, hash, content, source, label ?? null, conversationId ?? null, t);
        const old = this.db.prepare('SELECT id FROM file_versions WHERE ws_root = ? AND path = ? ORDER BY created_at DESC, rowid DESC LIMIT -1 OFFSET ?').all(ws.root, p, KEEP);
        for (const o of old)
            this.db.prepare('DELETE FROM file_versions WHERE id = ?').run(o.id);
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