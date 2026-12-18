import { z } from 'zod';
import { openSse } from '../lib/sse.js';
import { availableShells } from '../services/terminal.js';
import { sendWsError } from './projects.js';
export async function terminalRoutes(app, ctx) {
    const { terminal, projects, workspaces, repo } = ctx;
    app.get('/api/terminal/shells', async () => ({ shells: availableShells(), platform: process.platform, pty: false }));
    app.get('/api/terminal', async () => ({ processes: terminal.list() }));
    app.post('/api/terminal', async (req, reply) => {
        try {
            const b = z
                .object({ kind: z.enum(['project', 'chat']), id: z.string().uuid(), shell: z.enum(['powershell', 'pwsh', 'cmd', 'sh']), command: z.string().min(1).max(4000), rootId: z.string().uuid().optional(), rootName: z.string().optional(), relativePath: z.string().max(1024).optional(), cwd: z.string().max(1024).optional() })
                .strict()
                .parse(req.body);
            let ws;
            let label;
            if (b.kind === 'project') {
                const p = projects.get(b.id);
                if (!p)
                    return reply.code(404).send({ error: 'Проект не найден' });
                const target = projects.workspace(b.id).target(b.relativePath ?? b.cwd ?? '.', b);
                ws = target.ws;
                b.cwd = target.rel;
                label = `${p.name} [${ws.rootName}]`;
            }
            else {
                if (!repo.get(b.id))
                    return reply.code(404).send({ error: 'Чат не найден' });
                ws = workspaces.scopeFor({ id: b.id, projectId: null }).ws;
                label = 'файлы чата';
            }
            return terminal.run(ws, label, b.shell, b.command, b.cwd);
        }
        catch (e) {
            return sendWsError(reply, e);
        }
    });
    app.get('/api/terminal/:id/stream', async (req, reply) => {
        const p = terminal.get(req.params.id);
        if (!p)
            return reply.code(404).send({ error: 'Not found' });
        const after = Number(req.query.after ?? 0);
        const sse = openSse(req, reply);
        sse.send('info', p.info);
        for (const c of p.chunks)
            if (c.seq > after)
                sse.send('chunk', c);
        if (p.info.status !== 'running') {
            sse.send('exit', p.info);
            return sse.close();
        }
        const onChunk = (c) => sse.send('chunk', c);
        const onExit = (i) => (sse.send('exit', i), sse.close());
        p.on('chunk', onChunk);
        p.once('exit', onExit);
        sse.signal.addEventListener('abort', () => (p.off('chunk', onChunk), p.off('exit', onExit)));
    });
    app.post('/api/terminal/:id/input', async (req, reply) => {
        const b = z.object({ text: z.string().max(10_000) }).strict().parse(req.body);
        return terminal.input(req.params.id, b.text) ? { ok: true } : reply.code(409).send({ error: 'Процесс не принимает ввод' });
    });
    app.post('/api/terminal/:id/stop', async (req) => ({ stopped: terminal.stop(req.params.id) }));
    app.delete('/api/terminal/:id', async (req) => ({ removed: terminal.remove(req.params.id) }));
}
//# sourceMappingURL=terminal.js.map