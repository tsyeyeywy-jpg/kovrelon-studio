import { z } from 'zod';
import type { DB } from '../db.js';
import { tx } from '../db.js';
import { newId, now } from '../lib/ids.js';

export const MODES = ['chat', 'plan', 'code', 'build', 'review', 'optimization', 'vision', 'media'] as const;
export type Mode = (typeof MODES)[number];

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
export type ConvOptions = z.infer<typeof OptionsSchema>;

export interface Conversation {
  id: string;
  title: string;
  model: string | null;
  mode: Mode;
  systemPrompt: string | null;
  options: ConvOptions;
  folder: string | null;
  archived: boolean;
  pinned: boolean;
  createdAt: number;
  updatedAt: number;
  parentId: string | null;
  forkedFromSeq: number | null;
  /** Project whose folder is this chat's workspace; null = the chat's own files folder. */
  projectId: string | null;
}

export interface AttachmentRow {
  id: string;
  messageId: string | null;
  kind: string;
  mime: string;
  originalName: string | null;
  originalMime: string | null;
  size: number;
  width: number | null;
  height: number | null;
  sha256: string;
  fileName: string;
  createdAt: number;
  /** Kind-specific metadata (e.g. document page count, extraction info). */
  meta: Record<string, unknown> | null;
}

export interface Message {
  id: string;
  conversationId: string;
  seq: number;
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string;
  thinking: string | null;
  toolCalls: unknown[] | null;
  model: string | null;
  status: 'complete' | 'streaming' | 'stopped' | 'error' | 'interrupted';
  error: string | null;
  metrics: Record<string, number> | null;
  /** App-level verification passes (Ultra/Max): earlier drafts/critiques, the final answer is `content`. */
  workflow: WorkflowStep[] | null;
  /** Ordered text and tool steps of an answer that used tools. */
  steps: MessageStep[] | null;
  /** Files created or changed by tools in this answer. */
  artifacts: unknown[] | null;
  createdAt: number;
  attachments: AttachmentRow[];
}
export type MessageStep =
  | { kind: 'text'; content: string; thinking?: string | null }
  | {
      kind: 'tool';
      callId: string;
      name: string;
      args: Record<string, unknown>;
      source: 'native' | 'text';
      risk?: string;
      reason?: string;
      status: 'running' | 'awaiting_approval' | 'rejected' | 'ok' | 'error' | 'invalid';
      output?: string;
      ms?: number;
      approval?: { diff?: string; newFile?: boolean; command?: string };
      note?: string;
      artifacts?: unknown[];
    };
export interface WorkflowStep {
  phase: 'draft' | 'review' | 'stage' | 'sources';
  content: string;
  thinking?: string | null;
  metrics?: Record<string, number> | null;
  /** Pipeline stages (Phase 101). */
  stage?: 'plan' | 'code' | 'review' | 'verify';
  model?: string | null;
  status?: 'done' | 'skipped' | 'error';
  /** Where the background came from (Phases 103–104): knowledge-base passages and web pages. */
  sources?: { engine?:string;fetchedAt?:number;cached?:boolean; kind: 'kb' | 'web'; title: string; url?: string; ref?: string; snippet: string; fetched?: boolean; error?: string; n?: number; site?: string; published?: string; modified?: string; author?: string; quality?: { tier: number; kind: string; label: string }; outdated?: boolean; passages?: string[] }[];
  /** 0.9 research summary (Phases 133–138): provider actually used, queries, limits, citation check. */
  research?: { keyless?:boolean;evidence?:number;searxng?:boolean; provider: string; engine: string; mode: string; level: string; queries: string[]; requests: number; ms: number; domains: number; notes: string[]; check?: { cited: number[]; invalid: number[]; weak: { sentence: string; n: number }[]; unverifiedApis: string[]; uncited: number[] } };
}

const j = <T>(s: unknown, d: T): T => {
  if (typeof s !== 'string') return d;
  try {
    return JSON.parse(s) as T;
  } catch {
    return d;
  }
};

function rowToConv(r: Record<string, unknown>): Conversation {
  return {
    id: r.id as string,
    title: r.title as string,
    model: (r.model as string) ?? null,
    mode: r.mode as Mode,
    systemPrompt: (r.system_prompt as string) ?? null,
    options: j(r.options, {}),
    folder: (r.folder as string) ?? null,
    archived: !!r.archived,
    pinned: !!r.pinned,
    createdAt: Number(r.created_at),
    updatedAt: Number(r.updated_at),
    parentId: (r.parent_id as string) ?? null,
    forkedFromSeq: r.forked_from_seq == null ? null : Number(r.forked_from_seq),
    projectId: (r.project_id as string) ?? null,
  };
}

function rowToAtt(r: Record<string, unknown>): AttachmentRow {
  return {
    id: r.id as string,
    messageId: (r.message_id as string) ?? null,
    kind: r.kind as string,
    mime: r.mime as string,
    originalName: (r.original_name as string) ?? null,
    originalMime: (r.original_mime as string) ?? null,
    size: Number(r.size),
    width: r.width == null ? null : Number(r.width),
    height: r.height == null ? null : Number(r.height),
    sha256: r.sha256 as string,
    fileName: r.file_name as string,
    createdAt: Number(r.created_at),
    meta: j(r.meta, null),
  };
}

export class ConversationRepo {
  constructor(private db: DB) {}

  create(input: { title?: string; model?: string | null; mode?: Mode; systemPrompt?: string | null; options?: ConvOptions; folder?: string | null; projectId?: string | null }): Conversation {
    const id = newId();
    const t = now();
    this.db
      .prepare('INSERT INTO conversations (id, title, model, mode, system_prompt, options, folder, created_at, updated_at, project_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(id, input.title ?? 'Новый чат', input.model ?? null, input.mode ?? 'chat', input.systemPrompt ?? null, JSON.stringify(input.options ?? {}), input.folder ?? null, t, t, input.projectId ?? null);
    return this.get(id)!;
  }

  /**
   * Branch a conversation: copy every message with seq <= uptoSeq into a new
   * conversation (same model, mode, prompt, options). Attachment files are
   * duplicated so either branch can be deleted independently.
   */
  fork(id: string, uptoSeq: number, copyFile: (fileName: string) => string): Conversation | null {
    const src = this.get(id);
    if (!src) return null;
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
        for (const a of m.attachments) insA.run(newId(), mid, copyFile(a.fileName), a.id);
      }
      return this.get(nid)!;
    });
  }

  get(id: string): Conversation | null {
    const r = this.db.prepare('SELECT * FROM conversations WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    return r ? rowToConv(r) : null;
  }

  list(opts: { archived?: boolean; q?: string; folder?: string | null; limit?: number; projectId?: string } = {}): (Conversation & { snippet?: string })[] {
    const where: string[] = ['archived = ?'];
    const params: (string | number | null)[] = [opts.archived ? 1 : 0];
    if (opts.projectId) {
      where.push('project_id = ?');
      params.push(opts.projectId);
    }
    if (opts.folder !== undefined) {
      if (opts.folder === null) where.push('folder IS NULL');
      else {
        where.push('folder = ?');
        params.push(opts.folder);
      }
    }
    let sql: string;
    if (opts.q && opts.q.trim()) {
      const like = `%${opts.q.trim().replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
      sql = `SELECT c.*, (SELECT substr(m.content, max(1, instr(lower(m.content), lower(?)) - 40), 120) FROM messages m WHERE m.conversation_id = c.id AND m.content LIKE ? ESCAPE '\\' ORDER BY m.seq LIMIT 1) AS snippet
             FROM conversations c WHERE ${where.join(' AND ')} AND (c.title LIKE ? ESCAPE '\\' OR EXISTS (SELECT 1 FROM messages m WHERE m.conversation_id = c.id AND m.content LIKE ? ESCAPE '\\'))
             ORDER BY c.pinned DESC, c.updated_at DESC LIMIT ?`;
      params.unshift(opts.q.trim(), like);
      params.push(like, like);
    } else {
      sql = `SELECT c.* FROM conversations c WHERE ${where.join(' AND ')} ORDER BY c.pinned DESC, c.updated_at DESC LIMIT ?`;
    }
    params.push(opts.limit ?? 500);
    const rows = this.db.prepare(sql).all(...params) as Record<string, unknown>[];
    return rows.map((r) => ({ ...rowToConv(r), snippet: (r.snippet as string) ?? undefined }));
  }

  folders(): string[] {
    return (this.db.prepare('SELECT DISTINCT folder FROM conversations WHERE folder IS NOT NULL ORDER BY folder').all() as { folder: string }[]).map((r) => r.folder);
  }

  update(id: string, patch: Partial<Pick<Conversation, 'title' | 'model' | 'mode' | 'systemPrompt' | 'options' | 'folder' | 'archived' | 'pinned' | 'projectId'>>): Conversation | null {
    const cur = this.get(id);
    if (!cur) return null;
    const n = { ...cur, ...patch };
    this.db
      .prepare('UPDATE conversations SET title = ?, model = ?, mode = ?, system_prompt = ?, options = ?, folder = ?, archived = ?, pinned = ?, project_id = ?, updated_at = ? WHERE id = ?')
      .run(n.title, n.model, n.mode, n.systemPrompt, JSON.stringify(n.options ?? {}), n.folder, n.archived ? 1 : 0, n.pinned ? 1 : 0, n.projectId, now(), id);
    return this.get(id);
  }

  touch(id: string) {
    this.db.prepare('UPDATE conversations SET updated_at = ? WHERE id = ?').run(now(), id);
  }

  /** Returns file names of attachments so the caller can delete them from disk. */
  delete(id: string): string[] {
    const files = (this.db.prepare('SELECT a.file_name FROM attachments a JOIN messages m ON m.id = a.message_id WHERE m.conversation_id = ?').all(id) as { file_name: string }[]).map((r) => r.file_name);
    this.db.prepare('DELETE FROM conversations WHERE id = ?').run(id);
    return files;
  }

  messages(conversationId: string): Message[] {
    const rows = this.db.prepare('SELECT * FROM messages WHERE conversation_id = ? ORDER BY seq').all(conversationId) as Record<string, unknown>[];
    const atts = this.db
      .prepare('SELECT a.* FROM attachments a JOIN messages m ON m.id = a.message_id WHERE m.conversation_id = ? ORDER BY a.created_at')
      .all(conversationId) as Record<string, unknown>[];
    const byMsg = new Map<string, AttachmentRow[]>();
    for (const a of atts.map(rowToAtt)) {
      const list = byMsg.get(a.messageId!) ?? [];
      list.push(a);
      byMsg.set(a.messageId!, list);
    }
    return rows.map((r) => this.rowToMsg(r, byMsg.get(r.id as string) ?? []));
  }

  message(id: string): Message | null {
    const r = this.db.prepare('SELECT * FROM messages WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    if (!r) return null;
    const atts = (this.db.prepare('SELECT * FROM attachments WHERE message_id = ?').all(id) as Record<string, unknown>[]).map(rowToAtt);
    return this.rowToMsg(r, atts);
  }

  private rowToMsg(r: Record<string, unknown>, attachments: AttachmentRow[]): Message {
    return {
      id: r.id as string,
      conversationId: r.conversation_id as string,
      seq: Number(r.seq),
      role: r.role as Message['role'],
      content: r.content as string,
      thinking: (r.thinking as string) ?? null,
      toolCalls: j(r.tool_calls, null),
      model: (r.model as string) ?? null,
      status: r.status as Message['status'],
      error: (r.error as string) ?? null,
      metrics: j(r.metrics, null),
      workflow: j(r.workflow, null),
      steps: j(r.steps, null),
      artifacts: j(r.artifacts, null),
      createdAt: Number(r.created_at),
      attachments,
    };
  }

  addMessage(conversationId: string, m: { role: Message['role']; content: string; model?: string | null; status?: Message['status']; attachmentIds?: string[] }): Message {
    return tx(this.db, () => {
      const seqRow = this.db.prepare('SELECT COALESCE(MAX(seq), 0) + 1 AS s FROM messages WHERE conversation_id = ?').get(conversationId) as { s: number };
      const id = newId();
      this.db
        .prepare('INSERT INTO messages (id, conversation_id, seq, role, content, model, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
        .run(id, conversationId, seqRow.s, m.role, m.content, m.model ?? null, m.status ?? 'complete', now());
      if (m.attachmentIds?.length) {
        const stmt = this.db.prepare('UPDATE attachments SET message_id = ? WHERE id = ? AND message_id IS NULL');
        for (const a of m.attachmentIds) {
          const r = stmt.run(id, a);
          if (Number(r.changes) !== 1) throw new Error(`Attachment ${a} not found or already used`);
        }
      }
      this.touch(conversationId);
      return this.message(id)!;
    });
  }

  updateMessage(id: string, patch: { content?: string; thinking?: string | null; toolCalls?: unknown[] | null; status?: Message['status']; error?: string | null; metrics?: Record<string, number> | null; workflow?: WorkflowStep[] | null; steps?: MessageStep[] | null; artifacts?: unknown[] | null }) {
    const cur = this.message(id);
    if (!cur) return null;
    const steps = patch.steps !== undefined ? patch.steps : cur.steps;
    const artifacts = patch.artifacts !== undefined ? patch.artifacts : cur.artifacts;
    this.db.prepare('UPDATE messages SET steps = ?, artifacts = ? WHERE id = ?').run(steps ? JSON.stringify(steps) : null, artifacts?.length ? JSON.stringify(artifacts) : null, id);
    this.db
      .prepare('UPDATE messages SET content = ?, thinking = ?, tool_calls = ?, status = ?, error = ?, metrics = ?, workflow = ? WHERE id = ?')
      .run(
        patch.content ?? cur.content,
        patch.thinking !== undefined ? patch.thinking : cur.thinking,
        JSON.stringify(patch.toolCalls !== undefined ? patch.toolCalls : cur.toolCalls),
        patch.status ?? cur.status,
        patch.error !== undefined ? patch.error : cur.error,
        JSON.stringify(patch.metrics !== undefined ? patch.metrics : cur.metrics),
        (patch.workflow !== undefined ? patch.workflow : cur.workflow) ? JSON.stringify(patch.workflow !== undefined ? patch.workflow : cur.workflow) : null,
        id,
      );
    return this.message(id);
  }

  /** Delete all messages after `seq` (used for edit and regenerate). Returns orphaned attachment file names. */
  truncateAfter(conversationId: string, seq: number): string[] {
    const files = (
      this.db.prepare('SELECT a.file_name FROM attachments a JOIN messages m ON m.id = a.message_id WHERE m.conversation_id = ? AND m.seq > ?').all(conversationId, seq) as { file_name: string }[]
    ).map((r) => r.file_name);
    this.db.prepare('DELETE FROM conversation_summaries WHERE conversation_id = ?').run(conversationId);
    this.db.prepare('DELETE FROM messages WHERE conversation_id = ? AND seq > ?').run(conversationId, seq);
    return files;
  }

  // ---- attachments ----
  addAttachment(a: Omit<AttachmentRow, 'id' | 'createdAt' | 'messageId' | 'meta'> & { meta?: Record<string, unknown> | null }): AttachmentRow {
    const id = newId();
    this.db
      .prepare('INSERT INTO attachments (id, message_id, kind, mime, original_name, original_mime, size, width, height, sha256, file_name, created_at, meta) VALUES (?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(id, a.kind, a.mime, a.originalName, a.originalMime, a.size, a.width, a.height, a.sha256, a.fileName, now(), a.meta ? JSON.stringify(a.meta) : null);
    return this.attachment(id)!;
  }

  attachment(id: string): AttachmentRow | null {
    const r = this.db.prepare('SELECT * FROM attachments WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    return r ? rowToAtt(r) : null;
  }

  /** Unattached uploads older than maxAgeMs (abandoned drafts). */
  staleAttachments(maxAgeMs: number): AttachmentRow[] {
    return (this.db.prepare('SELECT * FROM attachments WHERE message_id IS NULL AND created_at < ?').all(now() - maxAgeMs) as Record<string, unknown>[]).map(rowToAtt);
  }

  /** Images that belong to sent messages, newest first, with their conversation. */
  listImages(limit = 200): (AttachmentRow & { conversationId: string; conversationTitle: string })[] {
    const rows = this.db
      .prepare(
        `SELECT a.*, m.conversation_id AS cid, c.title AS ctitle FROM attachments a
         JOIN messages m ON m.id = a.message_id JOIN conversations c ON c.id = m.conversation_id
         WHERE a.kind = 'image' ORDER BY a.created_at DESC LIMIT ?`,
      )
      .all(limit) as Record<string, unknown>[];
    return rows.map((r) => ({ ...rowToAtt(r), conversationId: r.cid as string, conversationTitle: r.ctitle as string }));
  }

  deleteAttachment(id: string) {
    this.db.prepare('DELETE FROM attachments WHERE id = ?').run(id);
  }
}
