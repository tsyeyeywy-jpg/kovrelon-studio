import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { googleSearchUrl } from '../research/providers.js';
/** Phases 132–142: provider settings, encrypted keys, check, history, export of a cited report. */
export async function researchRoutes(app, ctx) {
    const r = ctx.research;
    const Provider = z.enum(['google', 'google_cse', 'serpapi', 'brave', 'searxng', 'duckduckgo']);
    app.get('/api/research/info', async () => r.info());
    /** Keys are written to data/secrets (DPAPI on Windows) and never sent back. Empty key deletes it. */
    app.post('/api/research/key', async (req) => {
        const b = z.object({ provider: Provider, key: z.string().max(500) }).strict().parse(req.body);
        await r.setKey(b.provider, b.key.trim() || null);
        return r.info();
    });
    app.post('/api/research/test', async (req, reply) => {
        const b = z.object({ q: z.string().min(1).max(300).optional() }).strict().parse(req.body ?? {});
        try {
            return await r.test(b.q);
        }
        catch (e) {
            return reply.code(502).send({ error: e.message });
        }
    });
    /** "Google in your browser": the URL only; the desktop shell opens it in the user's default browser. */
    app.post('/api/research/google-url', async (req) => ({ url: googleSearchUrl(z.object({ q: z.string().min(1).max(400) }).strict().parse(req.body).q) }));
    app.get('/api/research/history', async () => ({ items: r.history() }));
    app.post('/api/research/history/clear', async () => ({ deleted: r.clearHistory() }));
    /** Export the research behind one answer: a real file in data/exports, then downloadable. */
    app.post('/api/research/export', async (req, reply) => {
        const b = z.object({ messageId: z.string().max(64), format: z.enum(['md', 'html', 'txt', 'docx', 'pdf']) }).strict().parse(req.body);
        const msg = ctx.repo.message(b.messageId);
        if (!msg || msg.role !== 'assistant')
            return reply.code(404).send({ error: 'Сообщение не найдено' });
        const src = msg.workflow?.find((w) => w.phase === 'sources');
        if (!src?.sources?.some((s) => s.kind === 'web'))
            return reply.code(409).send({ error: 'У этого ответа нет веб-источников' });
        const conv = ctx.repo.get(msg.conversationId);
        const all = ctx.repo.messages(msg.conversationId);
        const question = [...all].reverse().find((m) => m.role === 'user' && m.createdAt <= msg.createdAt)?.content ?? '';
        const out = await r.export({ title: conv?.title ? `Исследование: ${conv.title}` : 'Исследование', question, answer: msg.content, sources: src.sources, research: src.research, format: b.format });
        return { ...out, url: `/api/research/exports/${encodeURIComponent(out.name)}` };
    });
    app.get('/api/research/exports/:name', async (req, reply) => {
        const { name } = z.object({ name: z.string().regex(/^research-[\w.-]+\.(md|html|txt|docx|pdf)$/) }).parse(req.params);
        const file = path.join(ctx.cfg.dataDir, 'exports', name);
        if (!fs.existsSync(file))
            return reply.code(404).send({ error: 'Файл не найден' });
        const type = { md: 'text/markdown; charset=utf-8', html: 'text/html; charset=utf-8', txt: 'text/plain; charset=utf-8', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', pdf: 'application/pdf' }[name.split('.').pop()];
        reply.header('content-disposition', `attachment; filename="${name}"`);
        return reply.type(type).send(fs.readFileSync(file));
    });
}
//# sourceMappingURL=research.js.map