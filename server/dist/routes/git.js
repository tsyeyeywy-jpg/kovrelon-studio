import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import * as G from '../projects/git.js';
import { GitHubError } from '../services/github.js';
import { sendWsError } from './projects.js';
import { WorkspaceError, forbiddenRoot } from '../projects/workspace.js';
const fail = (reply, e) => {
    if (e instanceof G.GitError)
        return reply.code(e.code === 'invalid' ? 400 : e.code === 'dirty' ? 409 : 422).send({ error: e.message, kind: e.code });
    if (e instanceof GitHubError)
        return reply.code(e.status).send({ error: e.message });
    if (e instanceof WorkspaceError || e instanceof z.ZodError)
        return sendWsError(reply, e);
    return reply.code(500).send({ error: e.message });
};
export async function gitRoutes(app, ctx) {
    const { projects, github } = ctx;
    const W = (req) => projects.workspace(req.params.id);
    const h = (fn) => async (req, reply) => {
        try {
            return await fn(req);
        }
        catch (e) {
            return fail(reply, e);
        }
    };
    const Paths = z.object({ paths: z.array(z.string().min(1).max(1024)).min(1).max(5000) }).strict();
    app.get('/api/projects/:id/git/status', h(async (req) => ({ ...(await G.status(W(req))), remotes: await G.remotes(W(req)) })));
    app.get('/api/projects/:id/git/diff', h(async (req) => {
        const q = z.object({ path: z.string().max(1024).optional(), staged: z.enum(['0', '1']).optional() }).parse(req.query);
        return { diff: await G.diff(W(req), { path: q.path, staged: q.staged === '1' }) };
    }));
    app.get('/api/projects/:id/git/log', h(async (req) => ({ commits: await G.log(W(req), Number(req.query.n ?? 50) || 50) })));
    app.get('/api/projects/:id/git/branches', h(async (req) => ({ branches: await G.branches(W(req)) })));
    app.post('/api/projects/:id/git/stage', h(async (req) => (await G.stage(W(req), Paths.parse(req.body).paths), { ok: true })));
    app.post('/api/projects/:id/git/unstage', h(async (req) => (await G.unstage(W(req), Paths.parse(req.body).paths), { ok: true })));
    app.post('/api/projects/:id/git/commit', h(async (req) => ({ commit: await G.commit(W(req), z.object({ message: z.string().min(1).max(5000) }).strict().parse(req.body).message) })));
    app.post('/api/projects/:id/git/branch', h(async (req) => {
        const b = z.object({ name: z.string().min(1).max(200), checkout: z.boolean().default(true) }).strict().parse(req.body);
        await G.createBranch(W(req), b.name, b.checkout);
        return { ok: true };
    }));
    app.post('/api/projects/:id/git/switch', h(async (req) => (await G.switchBranch(W(req), z.object({ name: z.string().min(1).max(200) }).strict().parse(req.body).name), { ok: true })));
    /** Remote changes require an explicit confirmation flag set by the UI's confirm dialog. */
    app.post('/api/projects/:id/git/push', h(async (req) => {
        const b = z.object({ remote: z.string().regex(/^[A-Za-z0-9._-]{1,100}$/), branch: z.string().min(1).max(200), setUpstream: z.boolean().default(false), confirm: z.literal(true) }).strict().parse(req.body);
        if (!G.validRef(b.branch))
            throw new G.GitError('Недопустимое имя ветки', 'invalid');
        return github.push(W(req), b.remote, b.branch, b.setUpstream);
    }));
    app.get('/api/github/status', async () => github.status());
    // Sign in with GitHub: OAuth device flow. The device code stays on the server.
    app.post('/api/github/device', h(async (req) => {
        const b = z.object({ privateRepos: z.boolean().default(true) }).strict().parse(req.body ?? {});
        return github.startDevice(b);
    }));
    app.get('/api/github/device/:id', async (req, reply) => github.deviceStatus(req.params.id) ?? reply.code(404).send({ error: 'Вход не найден или уже завершён' }));
    app.delete('/api/github/device/:id', async (req) => ({ ok: github.cancelDevice(req.params.id) }));
    app.post('/api/github/accounts/:login/activate', h(async (req) => (await github.activate(req.params.login), github.status())));
    app.delete('/api/github/accounts/:login', h(async (req) => (await github.remove(req.params.login), github.status())));
    app.get('/api/github/avatar/:login', async (req, reply) => {
        const a = await github.avatar(req.params.login).catch(() => null);
        if (!a)
            return reply.code(404).send({ error: 'Not found' });
        return reply.header('content-type', a.type).header('cache-control', 'private, max-age=86400').send(a.data);
    });
    // Advanced fallback: personal access token (hidden in the UI under "Другие способы").
    app.post('/api/github/token', async (req, reply) => {
        const b = z.object({ token: z.string().min(10).max(300) }).strict().safeParse(req.body);
        if (!b.success)
            return reply.code(400).send({ error: 'Нужен токен' });
        try {
            await github.connect(b.data.token.trim());
            return github.status();
        }
        catch (e) {
            return fail(reply, e);
        }
    });
    app.delete('/api/github/token', async () => (await github.disconnect(), github.status()));
    // Repository workspace (read-only GitHub API calls).
    const RP = (req) => req.params;
    const Ref = z.string().min(1).max(250).regex(/^[^\s~^:?*[\\]+$/, 'invalid ref');
    app.get('/api/github/repos', h(async () => github.repos()));
    app.get('/api/github/repos/:owner/:repo', h(async (req) => github.repo(RP(req).owner, RP(req).repo)));
    app.get('/api/github/repos/:owner/:repo/commits', h(async (req) => ({ commits: await github.commits(RP(req).owner, RP(req).repo, req.query.ref ? Ref.parse(req.query.ref) : undefined) })));
    app.get('/api/github/repos/:owner/:repo/tree', h(async (req) => github.tree(RP(req).owner, RP(req).repo, Ref.parse(req.query.ref))));
    app.get('/api/github/repos/:owner/:repo/file', h(async (req) => {
        const q = z.object({ path: z.string().min(1).max(1024).refine((p) => !p.split('/').includes('..'), 'invalid path'), ref: Ref }).parse(req.query);
        return github.file(RP(req).owner, RP(req).repo, q.path, q.ref);
    }));
    app.get('/api/github/repos/:owner/:repo/compare', h(async (req) => {
        const q = z.object({ base: Ref, head: Ref }).parse(req.query);
        return github.compare(RP(req).owner, RP(req).repo, q.base, q.head);
    }));
    app.get('/api/github/repos/:owner/:repo/pulls/:n', h(async (req) => github.pull(RP(req).owner, RP(req).repo, z.coerce.number().int().min(1).parse(req.params.n))));
    /** Clone into <parent>/<repo> and open it as a project. A network action: requires confirm. */
    app.post('/api/github/clone', h(async (req) => {
        const b = z.object({ owner: z.string().min(1).max(100).regex(/^[A-Za-z0-9_.-]+$/), repo: z.string().min(1).max(100).regex(/^[A-Za-z0-9_.-]+$/), parent: z.string().min(1).max(1024), confirm: z.literal(true) }).strict().parse(req.body);
        const parent = path.resolve(b.parent);
        const why = forbiddenRoot(path.join(parent, b.repo));
        if (why)
            throw new G.GitError(why, 'invalid');
        if (!fs.existsSync(parent) || !fs.statSync(parent).isDirectory())
            throw new G.GitError(`Папка не найдена: ${parent}`, 'invalid');
        const target = path.join(parent, b.repo);
        const out = await github.clone(b.owner, b.repo, target);
        const project = projects.add(target);
        return { project, output: out.output };
    }));
    app.get('/api/projects/:id/github/pulls', h(async (req) => {
        const slug = await repoSlug(W(req));
        return { repo: slug, pulls: await github.listPulls(slug.owner, slug.repo) };
    }));
    app.post('/api/projects/:id/github/pulls', h(async (req) => {
        const b = z.object({ title: z.string().min(1).max(256), body: z.string().max(60_000).default(''), head: z.string().min(1).max(200), base: z.string().min(1).max(200), draft: z.boolean().default(true), remote: z.string().max(100).default('origin'), confirm: z.literal(true) }).strict().parse(req.body);
        const slug = await repoSlug(W(req), b.remote);
        return github.createPull(slug.owner, slug.repo, { title: b.title, body: b.body, head: b.head, base: b.base, draft: b.draft });
    }));
    // Phase 77: issues of the project's GitHub remote. Creating one is a remote change: confirm required.
    app.get('/api/projects/:id/github/issues', h(async (req) => {
        const slug = await repoSlug(W(req));
        const state = z.enum(['open', 'closed', 'all']).default('open').parse(req.query.state);
        return { repo: slug, issues: await github.listIssues(slug.owner, slug.repo, state) };
    }));
    app.get('/api/projects/:id/github/issues/:n', h(async (req) => {
        const slug = await repoSlug(W(req));
        return github.issue(slug.owner, slug.repo, z.coerce.number().int().min(1).parse(req.params.n));
    }));
    app.post('/api/projects/:id/github/issues', h(async (req) => {
        const b = z.object({ title: z.string().trim().min(1).max(256), body: z.string().max(60_000).default(''), labels: z.array(z.string().min(1).max(50)).max(10).default([]), remote: z.string().max(100).default('origin'), confirm: z.literal(true) }).strict().parse(req.body);
        const slug = await repoSlug(W(req), b.remote);
        return github.createIssue(slug.owner, slug.repo, { title: b.title, body: b.body, labels: b.labels });
    }));
}
async function repoSlug(ws, remote = 'origin') {
    const r = (await G.remotes(ws)).find((x) => x.name === remote);
    const slug = r && G.githubSlug(r.url);
    if (!slug)
        throw new G.GitError(`Удалённый репозиторий «${remote}» не указывает на GitHub`, 'invalid');
    return slug;
}
//# sourceMappingURL=git.js.map