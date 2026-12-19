import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { z } from 'zod';
import { analyzeWorkspace } from '../toolkit/context.js';
import { WorkspaceError } from '../projects/workspace.js';
export function sendWsError(reply, e) {
    if (e instanceof WorkspaceError) {
        const code = { outside: 403, denied: 403, not_found: 404, invalid: 400, too_large: 413, conflict: 409, binary: 415 }[e.code];
        return reply.code(code).send({ error: e.message, kind: e.code });
    }
    if (e instanceof z.ZodError)
        return reply.code(400).send({ error: 'Validation failed', issues: e.issues });
    return reply.code(500).send({ error: e.message });
}
export async function projectRoutes(app, ctx) {
    const { projects } = ctx;
    const P = (req) => req.params.id;
    app.get('/api/projects', async () => ({ projects: projects.list() }));
    app.post('/api/projects', async (req, reply) => {
        try {
            const b = z.object({ path: z.string().min(1).max(1024), name: z.string().max(120).optional() }).strict().parse(req.body);
            return projects.add(b.path, b.name);
        }
        catch (e) {
            return sendWsError(reply, e);
        }
    });
    app.patch('/api/projects/:id', async (req, reply) => {
        try {
            const b = z.object({ name: z.string().min(1).max(120).optional(), settings: z.record(z.string(), z.unknown()).optional() }).strict().parse(req.body);
            return projects.update(P(req), b) ?? reply.code(404).send({ error: 'Not found' });
        }
        catch (e) {
            return sendWsError(reply, e);
        }
    });
    app.post('/api/projects/:id/open', async (req, reply) => projects.touch(P(req)) ?? reply.code(404).send({ error: 'Not found' }));
    app.delete('/api/projects/:id', async (req) => {
        for (const root of projects.get(P(req))?.roots ?? [])
            ctx.terminal.stopRoot(root.id);
        projects.remove(P(req));
        return { ok: true };
    });
    const rootFields = { rootId: z.string().uuid().optional(), rootName: z.string().min(1).optional() };
    const fileRef = z.object({ ...rootFields, path: z.string().min(1).max(1062).optional(), relativePath: z.string().min(1).max(1024).optional() });
    const file = (id, ref) => {
        const input = ref.relativePath ?? ref.path;
        if (!input)
            throw new WorkspaceError('invalid', 'Укажите relativePath');
        return projects.workspace(id).target(input, ref);
    };
    app.post('/api/projects/:id/roots', async (req, reply) => {
        try {
            const b = z.object({ path: z.string().min(1).max(1024).optional(), paths: z.array(z.string().min(1).max(1024)).min(1).max(16).optional() }).strict().parse(req.body);
            const paths = b.paths ?? (b.path ? [b.path] : []);
            if (!paths.length)
                throw new WorkspaceError('invalid', 'Укажите path или paths');
            return projects.addRoots(P(req), paths);
        }
        catch (e) {
            return sendWsError(reply, e);
        }
    });
    const changeRoot = (id, rootId, enabled) => {
        const project = projects.changeRoot(id, rootId, enabled);
        if (!enabled)
            ctx.terminal.stopRoot(rootId);
        return project;
    };
    app.patch('/api/projects/:id/roots/:rootId', async (req, reply) => {
        try {
            return changeRoot(P(req), req.params.rootId, z.object({ enabled: z.boolean() }).parse(req.body).enabled);
        }
        catch (e) {
            return sendWsError(reply, e);
        }
    });
    app.delete('/api/projects/:id/roots/:rootId', async (req, reply) => {
        try {
            return changeRoot(P(req), req.params.rootId, null);
        }
        catch (e) {
            return sendWsError(reply, e);
        }
    });
    app.put('/api/projects/:id/active', async (req, reply) => {
        try {
            projects.setActive(P(req), z.object({ path: z.string().max(1062).nullable() }).parse(req.body).path);
            return { ok: true };
        }
        catch (e) {
            return sendWsError(reply, e);
        }
    });
    app.post('/api/projects/:id/analyze', async (req, reply) => {
        try {
            const id = P(req);
            const ws = projects.workspace(id);
            return ctx.jobs.add('workspace', 'Анализ рабочей области', async (job) => {
                const summary = await analyzeWorkspace(ws, job);
                job.signal.throwIfAborted();
                ws.check();
                projects.saveAnalysis(id, summary);
                return summary;
            }, { lane: 'analysis', ref: id });
        }
        catch (e) {
            return sendWsError(reply, e);
        }
    });
    app.get('/api/projects/:id/tree', async (req, reply) => {
        try {
            const q = fileRef.extend({ depth: z.coerce.number().int().min(1).max(12).default(1) }).parse(req.query);
            const start = q.relativePath ?? q.path ?? '.';
            const first = projects.workspace(P(req));
            const targets = start === '.' && !q.rootId && !q.rootName ? first.roots.map((ws) => ({ ws, rel: '.' })) : [first.target(start, q)];
            const groups = await Promise.all(targets.map(async ({ ws, rel }) => (await ws.list(rel, q.depth)).map((e) => ({ ...e, ...ws.describe(e.path) }))));
            return { entries: groups.flat() };
        }
        catch (e) {
            return sendWsError(reply, e);
        }
    });
    app.get('/api/projects/:id/file', async (req, reply) => {
        try {
            const { ws, rel } = file(P(req), fileRef.parse(req.query));
            const f = await ws.read(rel, 5 * 1024 * 1024);
            return { ...f, ...ws.describe(f.path) };
        }
        catch (e) {
            return sendWsError(reply, e);
        }
    });
    /** Editor save. expectedSha256 = hash of the version the editor opened (null for a new file). */
    app.put('/api/projects/:id/file', async (req, reply) => {
        try {
            const b = fileRef.extend({ content: z.string().max(10 * 1024 * 1024), expectedSha256: z.string().length(64).nullable().optional() }).strict().parse(req.body);
            const { ws, rel } = file(P(req), b);
            ctx.fileHistory.snapshot(ws, rel, 'editor', 'сохранение в редакторе');
            const r = await ws.write(rel, b.content, b.expectedSha256);
            const { before: _b, ...info } = r;
            return { ...info, ...ws.describe(info.path) };
        }
        catch (e) {
            return sendWsError(reply, e);
        }
    });
    app.get('/api/projects/:id/search', async (req, reply) => {
        try {
            const q = z.object({ q: z.string().min(1).max(200), glob: z.string().max(50).optional() }).parse(req.query);
            return { hits: await projects.search(P(req), q.q, q.glob) };
        }
        catch (e) {
            return sendWsError(reply, e);
        }
    });
    /**
     * Folder picker for the user (UI only; the agent has no access to this).
     * Lists directory names only, never file contents.
     */
    app.get('/api/fs/browse', async (req, reply) => {
        const q = z.object({ path: z.string().max(1024).optional() }).safeParse(req.query);
        if (!q.success)
            return reply.code(400).send({ error: 'Bad path' });
        if (!q.data.path) {
            if (process.platform === 'win32') {
                const drives = 'CDEFGHIJKLMNOPQRSTUVWXYZ'.split('').map((d) => `${d}:\\`).filter((d) => fs.existsSync(d));
                return { path: '', parent: null, dirs: drives.map((d) => ({ name: d, path: d })) };
            }
            q.data.path = os.homedir();
        }
        const dir = path.resolve(q.data.path);
        try {
            const dirs = fs
                .readdirSync(dir, { withFileTypes: true })
                .filter((e) => e.isDirectory() && !e.name.startsWith('$') && e.name !== 'System Volume Information')
                .map((e) => ({ name: e.name, path: path.join(dir, e.name) }))
                .sort((a, b) => a.name.localeCompare(b.name))
                .slice(0, 1000);
            const parent = path.dirname(dir) === dir ? (process.platform === 'win32' ? '' : null) : path.dirname(dir);
            return { path: dir, parent, dirs };
        }
        catch {
            return reply.code(404).send({ error: 'Папка недоступна' });
        }
    });
}
//# sourceMappingURL=projects.js.map