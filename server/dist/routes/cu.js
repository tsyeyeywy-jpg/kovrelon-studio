import { z } from 'zod';
import { openSse } from '../lib/sse.js';
export async function cuRoutes(app, ctx) {
    const cu = ctx.cu;
    app.get('/api/cu/status', async () => ({ platform: process.platform, available: cu.available, ...cu.status(), chat: ctx.computer.status(), enabled: ctx.settings.get().computerUse.enabled }));
    /** Forget windows approved in chats (all, or one chat). */
    app.post('/api/cu/revoke', async (req) => {
        const b = z.object({ conversationId: z.string().max(64).optional() }).strict().parse(req.body ?? {});
        ctx.computer.revoke(b.conversationId);
        return ctx.computer.status();
    });
    /** Settings → Computer Use → "Проверить подключение". */
    app.post('/api/cu/check', async () => ctx.computer.check());
    /** Window list for the picker. The UI calls this only when the user opens it; nothing goes to a model. */
    app.get('/api/cu/windows', async (_req, reply) => {
        if (!cu.available.ok)
            return reply.code(501).send({ error: cu.available.reason });
        try {
            return { windows: await cu.windows() };
        }
        catch (e) {
            return reply.code(500).send({ error: e.message });
        }
    });
    /** Last image of the approved window, only while the session runs (shown in the Nexus UI). */
    app.get('/api/cu/image', async (_req, reply) => {
        const png = cu.image();
        if (!png)
            return reply.code(404).send({ error: 'Нет активного снимка' });
        reply.header('cache-control', 'no-store');
        return reply.type('image/png').send(Buffer.from(png, 'base64'));
    });
    app.post('/api/cu/session', async (req, reply) => {
        const b = z
            .object({
            mode: z.enum(['observe', 'assist', 'task']),
            model: z.string().min(1).max(200),
            task: z.string().max(4000).default(''),
            windows: z.array(z.string().regex(/^\d{1,20}$/)).min(1).max(5),
            maxSteps: z.number().int().min(1).max(100).optional(),
            maxMinutes: z.number().int().min(1).max(120).optional(),
        })
            .strict()
            .parse(req.body);
        if (b.mode !== 'observe' && !b.task.trim())
            return reply.code(400).send({ error: 'Опишите задачу' });
        try {
            return await cu.start({ mode: b.mode, model: b.model, task: b.task, hwnds: b.windows, maxSteps: b.maxSteps, maxMinutes: b.maxMinutes });
        }
        catch (e) {
            return reply.code(409).send({ error: e.message });
        }
    });
    app.post('/api/cu/observe', async (req, reply) => {
        const b = z.object({ question: z.string().min(1).max(2000) }).strict().parse(req.body);
        try {
            return { answer: await cu.observe(b.question) };
        }
        catch (e) {
            return reply.code(409).send({ error: e.message });
        }
    });
    app.post('/api/cu/decide', async (req, reply) => {
        const b = z.object({ id: z.string().uuid(), approve: z.boolean(), note: z.string().max(500).optional() }).strict().parse(req.body);
        return cu.decideAction(b.id, b.approve, b.note) ? { ok: true } : reply.code(409).send({ error: 'Нет такого ожидающего действия' });
    });
    /** Emergency stop. Also called by the desktop app's global shortcut. */
    app.post('/api/cu/stop', async () => {
        const a = cu.stop();
        const b = ctx.computer.stopAll();
        return { stopped: a || b };
    });
    app.post('/api/cu/pause', async (_req, reply) => (cu.pause() ? { ok: true } : reply.code(409).send({ error: 'Сессия не выполняется' })));
    app.post('/api/cu/resume', async (_req, reply) => (cu.resumeSession() ? { ok: true } : reply.code(409).send({ error: 'Сессия не на паузе' })));
    app.get('/api/cu/stream', async (req, reply) => {
        const sse = openSse(req, reply);
        sse.send('status', cu.status());
        const onLog = (e) => sse.send('log', e);
        const onStatus = (s) => sse.send('session', s);
        const onSnap = (s) => sse.send('snapshot', s);
        cu.on('log', onLog);
        cu.on('status', onStatus);
        cu.on('snapshot', onSnap);
        sse.signal.addEventListener('abort', () => (cu.off('log', onLog), cu.off('status', onStatus), cu.off('snapshot', onSnap)));
    });
}
//# sourceMappingURL=cu.js.map