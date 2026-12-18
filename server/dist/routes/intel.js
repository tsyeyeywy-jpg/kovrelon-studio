import { z } from 'zod';
import { MEMORY_KINDS } from '../services/memory.js';
import { sendWsError } from './projects.js';
const P = (req) => req.params.id;
const MemBody = z.object({ kind: z.enum(MEMORY_KINDS), content: z.string().trim().min(1).max(4000), projectId: z.string().max(64).nullable().optional(), pinned: z.boolean().optional() }).strict();
/** Memory, project index, global search and bookmarks (Phases 72–74). Everything stays in the local database. */
export async function intelRoutes(app, ctx) {
    const { memory, indexer, projects, repo, settings } = ctx;
    // ---------- Memory ----------
    app.get('/api/memories', async (req) => {
        const q = req.query;
        return { memories: memory.list({ projectId: q.projectId === undefined ? undefined : q.projectId || null, q: q.q }), settings: settings.get().memory };
    });
    app.post('/api/memories', async (req, reply) => {
        const b = MemBody.safeParse(req.body);
        if (!b.success)
            return reply.code(400).send({ error: b.error.issues[0]?.message });
        if (b.data.projectId && !projects.get(b.data.projectId))
            return reply.code(404).send({ error: 'Проект не найден' });
        return memory.add({ ...b.data, source: 'user' });
    });
    app.patch('/api/memories/:id', async (req, reply) => {
        const b = MemBody.omit({ projectId: true }).partial().strict().safeParse(req.body);
        if (!b.success)
            return reply.code(400).send({ error: b.error.issues[0]?.message });
        return memory.update(P(req), b.data) ?? reply.code(404).send({ error: 'Не найдено' });
    });
    app.delete('/api/memories/:id', async (req, reply) => (memory.delete(P(req)) ? { ok: true } : reply.code(404).send({ error: 'Не найдено' })));
    app.post('/api/memories/clear', async (req) => {
        const b = z.object({ projectId: z.string().max(64).nullable().optional(), confirm: z.literal(true) }).strict().parse(req.body);
        return { deleted: memory.clear(b.projectId) };
    });
    /** Ask the chat's model for a short summary and store it as a memory. A real model call; nothing is invented on failure. */
    app.post('/api/conversations/:id/remember', async (req, reply) => {
        const conv = repo.get(P(req));
        if (!conv?.model)
            return reply.code(404).send({ error: 'Чат или модель не найдены' });
        const msgs = repo.messages(conv.id).filter((m) => m.role === 'user' || m.role === 'assistant').slice(-30);
        if (!msgs.length)
            return reply.code(422).send({ error: 'В чате нет сообщений' });
        const transcript = msgs.map((m) => `${m.role === 'user' ? 'Пользователь' : 'Ассистент'}: ${m.content.slice(0, 2000)}`).join('\n\n').slice(-24_000);
        try {
            let out = '';
            for await (const ch of ctx.client().chat({ model: conv.model, stream: true, messages: [{ role: 'system', content: 'Summarize the conversation for long-term memory in 3-6 short bullet points: decisions made, facts about the user\'s project, open issues. Write in the language of the conversation. Do not invent anything that is not in the transcript.' }, { role: 'user', content: transcript }], options: { temperature: 0.2, num_predict: 400 }, think: false }))
                out += ch.message?.content ?? '';
            out = out.trim();
            if (!out)
                return reply.code(502).send({ error: 'Модель вернула пустой ответ' });
            return memory.add({ kind: 'summary', content: `${conv.title}: ${out}`.slice(0, 4000), projectId: conv.projectId ?? null, source: 'summary' });
        }
        catch (e) {
            return reply.code(502).send({ error: `Модель не ответила: ${e.message}` });
        }
    });
    // ---------- Project index ----------
    app.get('/api/projects/:id/index', async (req, reply) => (projects.get(P(req)) ? indexer.summary(P(req)) : reply.code(404).send({ error: 'Проект не найден' })));
    app.post('/api/projects/:id/index', async (req, reply) => {
        const p = projects.get(P(req));
        if (!p)
            return reply.code(404).send({ error: 'Проект не найден' });
        try {
            return { stats: await indexer.index(p.id, projects.workspace(p.id)), summary: indexer.summary(p.id) };
        }
        catch (e) {
            return sendWsError(reply, e);
        }
    });
    app.delete('/api/projects/:id/index', async (req) => (indexer.clear(P(req)), { ok: true }));
    app.get('/api/projects/:id/symbols', async (req) => {
        const q = z.object({ q: z.string().max(200).default(''), path: z.string().max(1024).optional() }).parse(req.query);
        return { symbols: q.path ? indexer.fileSymbols(P(req), q.path) : q.q ? indexer.symbols(P(req), q.q) : [] };
    });
    app.get('/api/projects/:id/deps', async (req) => indexer.deps(P(req), z.object({ path: z.string().min(1).max(1024) }).parse(req.query).path));
    app.get('/api/projects/:id/context', async (req) => ({ chunks: indexer.search(P(req), z.object({ q: z.string().max(2000) }).parse(req.query).q) }));
    // ---------- Bookmarks ----------
    app.get('/api/bookmarks', async () => {
        const out = [];
        for (const b of settings.get().bookmarks) {
            const m = repo.message(b.messageId);
            if (!m)
                continue;
            const c = repo.get(b.conversationId);
            out.push({ ...b, title: c?.title ?? '—', role: m.role, snippet: m.content.replace(/\s+/g, ' ').slice(0, 160), seq: m.seq });
        }
        return { bookmarks: out.reverse() };
    });
    app.put('/api/bookmarks/:id', async (req, reply) => {
        const m = repo.message(P(req));
        if (!m)
            return reply.code(404).send({ error: 'Сообщение не найдено' });
        const note = z.object({ note: z.string().max(200).default('') }).parse(req.body ?? {}).note;
        const list = settings.get().bookmarks.filter((b) => b.messageId !== m.id);
        list.push({ messageId: m.id, conversationId: m.conversationId, note, at: Date.now() });
        return settings.update({ bookmarks: list.slice(-500) }).bookmarks;
    });
    app.delete('/api/bookmarks/:id', async (req) => settings.update({ bookmarks: settings.get().bookmarks.filter((b) => b.messageId !== P(req)) }).bookmarks);
    // ---------- Global search ----------
    app.get('/api/search', async (req, reply) => {
        const q = z.object({ q: z.string().trim().min(2).max(200) }).parse(req.query).q;
        const like = `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
        const messages = ctx.db
            .prepare(`SELECT m.id, m.conversation_id AS conversationId, m.seq, m.role, c.title,
                substr(m.content, max(1, instr(lower(m.content), lower(?)) - 50), 160) AS snippet
           FROM messages m JOIN conversations c ON c.id = m.conversation_id
          WHERE m.content LIKE ? ESCAPE '\\' AND m.role IN ('user','assistant')
          ORDER BY m.created_at DESC LIMIT 30`)
            .all(q, like);
        const conversations = repo.list({ q, limit: 15 }).map((c) => ({ id: c.id, title: c.title, model: c.model }));
        const ql = q.toLowerCase();
        const all = projects.list();
        const projs = all.filter((p) => p.name.toLowerCase().includes(ql) || p.roots.some((r) => r.enabled && r.path.toLowerCase().includes(ql))).slice(0, 10).map((p) => ({ id: p.id, name: p.name, root: p.root }));
        const files = [];
        const symbols = [];
        const controller = new AbortController();
        reply.raw.once('close', () => controller.abort());
        for (const p of all) {
            if (!p.exists || controller.signal.aborted)
                continue;
            try {
                const first = projects.workspace(p.id);
                const hits = await projects.search(p.id, q, undefined, 20, controller.signal);
                files.push(...hits.map((h) => ({ ...h, projectId: p.id, project: p.name })));
                for (const s of indexer.symbols(p.id, q, 8)) {
                    const { ws, rel } = first.target(s.path);
                    symbols.push({ ...s, ...ws.describe(rel), projectId: p.id, project: p.name });
                }
            }
            catch { /* A disconnected folder must not block other projects. */ }
        }
        const memories = memory.list({ q }).slice(0, 10).map((m) => ({ id: m.id, kind: m.kind, content: m.content.slice(0, 160) }));
        return { messages, conversations, projects: projs, files, symbols, memories };
    });
}
//# sourceMappingURL=intel.js.map