import { z } from 'zod';
import { tx } from '../db.js';
import { newId, now } from '../lib/ids.js';
export const MODES = ['chat', 'plan', 'code', 'build', 'review', 'optimization', 'vision', 'media'];
export const OptionsSchema = z
    .object({
    temperature: z.number().min(0).max(2).optional(),
    top_p: z.number().min(0).max(1).optional(),
    top_k: z.number().int().min(0).max(1000).optional(),
    num_ctx: z.number().int().min(256).max(1_048_576).optional(),
    num_predict: z.number().int().min(-2).max(131_072).optional(),
    repeat_penalty: z.number().min(0).max(5).optional(),
    seed: z.number().int().optional(),
    think: z.union([z.boolean(), z.enum(['low', 'medium', 'high'])]).optional(),
    /** Reasoning effort; takes precedence over `think` when set. */
    reasoning: z.enum(['off', 'low', 'medium', 'high', 'ultra', 'max']).optional(),
    keep_alive: z.union([z.string().regex(/^-?\d+(\.\d+)?[smh]?$/), z.number()]).optional(),
    preset: z.string().max(64).optional(),
    /** Tool calling in chat: off, ask before every change, or auto-apply routine edits (with history). Reading never asks; deleting and commands always ask. */
    tools: z.enum(['off', 'ask', 'auto']).optional(),
    /** Phase 101: plan → code → review → verify with the models from Settings → Routing. */
    pipeline: z.boolean().optional(),
    /** Phase 103: add matching passages from the local knowledge base. */
    knowledge: z.boolean().optional(),
    /** Phase 104: search the web / official docs for this chat (needs Settings → Network → Web search). */
    web: z.boolean().optional(),
    /** 0.9: research mode for this chat (globe menu). `web: true` without a mode means automatic. */
    webMode: z.enum(['off', 'auto', 'google', 'deep', 'docs']).optional(),
    researchLevel: z.enum(['quick', 'standard', 'deep', 'maximum']).optional(),
    /** Education skill for this chat. Omitted follows the global skill switch. */
    education: z.boolean().optional(),
    educationMode: z.enum(['short', 'lesson', 'steps']).optional(),
    /** Per-chat privacy. Omitted follows Settings → AI providers. */
    privacy: z.enum(['local_only', 'hybrid', 'cloud']).optional(),
    /** Context Engine performance profile for this chat; omitted follows the model's own (Models page) or Settings. */
    contextProfile: z.enum(['auto', 'eco', 'fast', 'balanced', 'deep', 'long']).optional(),
})
    .strict();
const j = (s, d) => {
    if (typeof s !== 'string')
        return d;
    try {
        return JSON.parse(s);
    }
    catch {
        return d;
    }
};
function rowToConv(r) {
    return {
        id: r.id,
        title: r.title,
        model: r.model ?? null,
        mode: r.mode,
        systemPrompt: r.system_prompt ?? null,
        options: j(r.options, {}),
        folder: r.folder ?? null,
        archived: !!r.archived,
        pinned: !!r.pinned,
        createdAt: Number(r.created_at),
        updatedAt: Number(r.updated_at),
        parentId: r.parent_id ?? null,
        forkedFromSeq: r.forked_from_seq == null ? null : Number(r.forked_from_seq),
        projectId: r.project_id ?? null,
    };
}
function rowToAtt(r) {
    return {
        id: r.id,
        messageId: r.message_id ?? null,
        kind: r.kind,
        mime: r.mime,
        originalName: r.original_name ?? null,
        originalMime: r.original_mime ?? null,
        size: Number(r.size),
        width: r.width == null ? null : Number(r.width),
        height: r.height == null ? null : Number(r.height),
        sha256: r.sha256,
        fileName: r.file_name,
        createdAt: Number(r.created_at),
        meta: j(r.meta, null),
    };
}
export class ConversationRepo {
    db;
    constructor(db) {
        this.db = db;
    }
    create(input) {
        const id = newId();
        const t = now();
        this.db
            .prepare('INSERT INTO conversations (id, title, model, mode, system_prompt, options, folder, created_at, updated_at, project_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
            .run(id, input.title ?? 'Новый чат', input.model ?? null, input.mode ?? 'chat', input.systemPrompt ?? null, JSON.stringify(input.options ?? {}), input.folder ?? null, t, t, input.projectId ?? null);
        return this.get(id);
    }
    /**
     * Branch a conversation: copy every message with seq <= uptoSeq into a new
     * conversation (same model, mode, prompt, options). Attachment files are
     * duplicated so either branch can be deleted independently.
     */
    fork(id, uptoSeq, copyFile) {
        const src = this.get(id);
        if (!src)
            return null;
        return tx(this.db, () => {
            const nid = newId();
            const t = now();
            this.db
                .prepare('INSERT INTO conversations (id, title, model, mode, system_prompt, options, folder, created_at, updated_at, parent_id, forked_from_seq, project_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
                .run(nid, `${src.title} ⑂`, src.model, src.mode, src.systemPrompt, JSON.stringify(src.options), src.folder, t, t, id, uptoSeq, src.projectId);
            const insM = this.db.prepare('INSERT INTO messages (id, conversation_id, seq, role, content, thinking, tool_calls, model, status, error, metrics, workflow, steps, artifacts, created_at) SELECT ?, ?, seq, role, content, thinking, tool_calls, model, status, error, metrics, workflow, steps, artifacts, created_at FROM messages WHERE id = ?');
            const insA = this.db.prepare('INSERT INTO attachments (id, message_id, kind, mime, original_name, original_mime, size, width, height, sha256, file_name, created_at, meta) SELECT ?, ?, kind, mime, original_name, original_mime, size, width, height, sha256, ?, created_at, meta FROM attachments WHERE id = ?');
            for (const m of this.messages(id).filter((m) => m.seq <= uptoSeq)) {
                const mid = newId();
                insM.run(mid, nid, m.id);
                for (const a of m.attachments)
                    insA.run(newId(), mid, copyFile(a.fileName), a.id);
            }
            return this.get(nid);
        });
    }
    get(id) {
        const r = this.db.prepare('SELECT * FROM conversations WHERE id = ?').get(id);
        return r ? rowToConv(r) : null;
    }
    list(opts = {}) {
        const where = ['archived = ?'];
        const params = [opts.archived ? 1 : 0];
        if (opts.projectId) {
            where.push('project_id = ?');
            params.push(opts.projectId);
        }
        if (opts.folder !== undefined) {
            if (opts.folder === null)
                where.push('folder IS NULL');
            else {
                where.push('folder = ?');
                params.push(opts.folder);
            }
        }
        let sql;
        if (opts.q && opts.q.trim()) {
            const like = `%${opts.q.trim().replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
            sql = `SELECT c.*, (SELECT substr(m.content, max(1, instr(lower(m.content), lower(?)) - 40), 120) FROM messages m WHERE m.conversation_id = c.id AND m.content LIKE ? ESCAPE '\\' ORDER BY m.seq LIMIT 1) AS snippet
             FROM conversations c WHERE ${where.join(' AND ')} AND (c.title LIKE ? ESCAPE '\\' OR EXISTS (SELECT 1 FROM messages m WHERE m.conversation_id = c.id AND m.content LIKE ? ESCAPE '\\'))
             ORDER BY c.pinned DESC, c.updated_at DESC LIMIT ?`;
            params.unshift(opts.q.trim(), like);
            params.push(like, like);
        }
        else {
            sql = `SELECT c.* FROM conversations c WHERE ${where.join(' AND ')} ORDER BY c.pinned DESC, c.updated_at DESC LIMIT ?`;
        }
        params.push(opts.limit ?? 500);
        const rows = this.db.prepare(sql).all(...params);
        return rows.map((r) => ({ ...rowToConv(r), snippet: r.snippet ?? undefined }));
    }
    folders() {
        return this.db.prepare('SELECT DISTINCT folder FROM conversations WHERE folder IS NOT NULL ORDER BY folder').all().map((r) => r.folder);
    }
    update(id, patch) {
        const cur = this.get(id);
        if (!cur)
            return null;
        const n = { ...cur, ...patch };
        this.db
            .prepare('UPDATE conversations SET title = ?, model = ?, mode = ?, system_prompt = ?, options = ?, folder = ?, archived = ?, pinned = ?, project_id = ?, updated_at = ? WHERE id = ?')
            .run(n.title, n.model, n.mode, n.systemPrompt, JSON.stringify(n.options ?? {}), n.folder, n.archived ? 1 : 0, n.pinned ? 1 : 0, n.projectId, now(), id);
        return this.get(id);
    }
    touch(id) {
        this.db.prepare('UPDATE conversations SET updated_at = ? WHERE id = ?').run(now(), id);
    }
    /** Returns file names of attachments so the caller can delete them from disk. */
    delete(id) {
        const files = this.db.prepare('SELECT a.file_name FROM attachments a JOIN messages m ON m.id = a.message_id WHERE m.conversation_id = ?').all(id).map((r) => r.file_name);
        this.db.prepare('DELETE FROM conversations WHERE id = ?').run(id);
        return files;
    }
    messages(conversationId) {
        const rows = this.db.prepare('SELECT * FROM messages WHERE conversation_id = ? ORDER BY seq').all(conversationId);
        const atts = this.db
            .prepare('SELECT a.* FROM attachments a JOIN messages m ON m.id = a.message_id WHERE m.conversation_id = ? ORDER BY a.created_at')
            .all(conversationId);
        const byMsg = new Map();
        for (const a of atts.map(rowToAtt)) {
            const list = byMsg.get(a.messageId) ?? [];
            list.push(a);
            byMsg.set(a.messageId, list);
        }
        return rows.map((r) => this.rowToMsg(r, byMsg.get(r.id) ?? []));
    }
    message(id) {
        const r = this.db.prepare('SELECT * FROM messages WHERE id = ?').get(id);
        if (!r)
            return null;
        const atts = this.db.prepare('SELECT * FROM attachments WHERE message_id = ?').all(id).map(rowToAtt);
        return this.rowToMsg(r, atts);
    }
    rowToMsg(r, attachments) {
        return {
            id: r.id,
            conversationId: r.conversation_id,
            seq: Number(r.seq),
            role: r.role,
            content: r.content,
            thinking: r.thinking ?? null,
            toolCalls: j(r.tool_calls, null),
            model: r.model ?? null,
            status: r.status,
            error: r.error ?? null,
            metrics: j(r.metrics, null),
            workflow: j(r.workflow, null),
            steps: j(r.steps, null),
            artifacts: j(r.artifacts, null),
            createdAt: Number(r.created_at),
            attachments,
        };
    }
    addMessage(conversationId, m) {
        return tx(this.db, () => {
            const seqRow = this.db.prepare('SELECT COALESCE(MAX(seq), 0) + 1 AS s FROM messages WHERE conversation_id = ?').get(conversationId);
            const id = newId();
            this.db
                .prepare('INSERT INTO messages (id, conversation_id, seq, role, content, model, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
                .run(id, conversationId, seqRow.s, m.role, m.content, m.model ?? null, m.status ?? 'complete', now());
            if (m.attachmentIds?.length) {
                const stmt = this.db.prepare('UPDATE attachments SET message_id = ? WHERE id = ? AND message_id IS NULL');
                for (const a of m.attachmentIds) {
                    const r = stmt.run(id, a);
                    if (Number(r.changes) !== 1)
                        throw new Error(`Attachment ${a} not found or already used`);
                }
            }
            this.touch(conversationId);
            return this.message(id);
        });
    }
    updateMessage(id, patch) {
        const cur = this.message(id);
        if (!cur)
            return null;
        const steps = patch.steps !== undefined ? patch.steps : cur.steps;
        const artifacts = patch.artifacts !== undefined ? patch.artifacts : cur.artifacts;
        this.db.prepare('UPDATE messages SET steps = ?, artifacts = ? WHERE id = ?').run(steps ? JSON.stringify(steps) : null, artifacts?.length ? JSON.stringify(artifacts) : null, id);
        this.db
            .prepare('UPDATE messages SET content = ?, thinking = ?, tool_calls = ?, status = ?, error = ?, metrics = ?, workflow = ? WHERE id = ?')
            .run(patch.content ?? cur.content, patch.thinking !== undefined ? patch.thinking : cur.thinking, JSON.stringify(patch.toolCalls !== undefined ? patch.toolCalls : cur.toolCalls), patch.status ?? cur.status, patch.error !== undefined ? patch.error : cur.error, JSON.stringify(patch.metrics !== undefined ? patch.metrics : cur.metrics), (patch.workflow !== undefined ? patch.workflow : cur.workflow) ? JSON.stringify(patch.workflow !== undefined ? patch.workflow : cur.workflow) : null, id);
        return this.message(id);
    }
    /** Delete all messages after `seq` (used for edit and regenerate). Returns orphaned attachment file names. */
    truncateAfter(conversationId, seq) {
        const files = this.db.prepare('SELECT a.file_name FROM attachments a JOIN messages m ON m.id = a.message_id WHERE m.conversation_id = ? AND m.seq > ?').all(conversationId, seq).map((r) => r.file_name);
        this.db.prepare('DELETE FROM conversation_summaries WHERE conversation_id = ?').run(conversationId);
        this.db.prepare('DELETE FROM messages WHERE conversation_id = ? AND seq > ?').run(conversationId, seq);
        return files;
    }
    // ---- attachments ----
    addAttachment(a) {
        const id = newId();
        this.db
            .prepare('INSERT INTO attachments (id, message_id, kind, mime, original_name, original_mime, size, width, height, sha256, file_name, created_at, meta) VALUES (?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
            .run(id, a.kind, a.mime, a.originalName, a.originalMime, a.size, a.width, a.height, a.sha256, a.fileName, now(), a.meta ? JSON.stringify(a.meta) : null);
        return this.attachment(id);
    }
    attachment(id) {
        const r = this.db.prepare('SELECT * FROM attachments WHERE id = ?').get(id);
        return r ? rowToAtt(r) : null;
    }
    /** Unattached uploads older than maxAgeMs (abandoned drafts). */
    staleAttachments(maxAgeMs) {
        return this.db.prepare('SELECT * FROM attachments WHERE message_id IS NULL AND created_at < ?').all(now() - maxAgeMs).map(rowToAtt);
    }
    /** Images that belong to sent messages, newest first, with their conversation. */
    listImages(limit = 200) {
        const rows = this.db
            .prepare(`SELECT a.*, m.conversation_id AS cid, c.title AS ctitle FROM attachments a
         JOIN messages m ON m.id = a.message_id JOIN conversations c ON c.id = m.conversation_id
         WHERE a.kind = 'image' ORDER BY a.created_at DESC LIMIT ?`)
            .all(limit);
        return rows.map((r) => ({ ...rowToAtt(r), conversationId: r.cid, conversationTitle: r.ctitle }));
    }
    deleteAttachment(id) {
        this.db.prepare('DELETE FROM attachments WHERE id = ?').run(id);
    }
}
//# sourceMappingURL=conversations.js.map