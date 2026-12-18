import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { spawn } from 'node:child_process';
import { z } from 'zod';
import { forbiddenRoot, WorkspaceError } from '../projects/workspace.js';
import { artifactFor, mimeOf, zipFolder } from '../toolkit/registry.js';
import { sendWsError } from './projects.js';
/** A random per-start token in preview URLs: a foreign page cannot guess them. */
export const PREVIEW_TOKEN = randomBytes(16).toString('hex');
/** Console/error bridge injected into previewed HTML: forwards messages to the Kovrelon window (postMessage only). */
const CONSOLE_BRIDGE = `<script>(function(){var P=function(t,a){try{parent.postMessage({__nexusPreview:1,type:t,args:[].slice.call(a).map(function(x){try{return typeof x==='string'?x:x instanceof Error?(x.stack||String(x)):JSON.stringify(x)}catch(e){return String(x)}}),t:Date.now()},'*')}catch(e){}};['log','info','warn','error','debug'].forEach(function(k){var o=console[k];console[k]=function(){P(k,arguments);return o&&o.apply(console,arguments)}});addEventListener('error',function(e){P('error',[e.message+(e.filename?' ('+e.filename.split('/').pop()+':'+e.lineno+')':'')])});addEventListener('unhandledrejection',function(e){P('error',['Unhandled promise rejection: '+(e.reason&&e.reason.message||e.reason)])});addEventListener('load',function(){P('ready',[location.pathname])})})();</script>`;
export async function workspaceRoutes(app, ctx) {
    const { projects, workspaces, fileHistory, repo } = ctx;
    const wsOf = (kind, id) => {
        if (kind === 'project')
            return projects.workspace(id);
        if (kind === 'chat') {
            const conv = repo.get(id);
            if (!conv)
                throw new WorkspaceError('not_found', 'Чат не найден');
            return workspaces.scopeFor({ id, projectId: null }).ws;
        }
        throw new WorkspaceError('invalid', 'Неизвестный тип рабочей папки');
    };
    const selected = new WeakMap();
    const W = (req) => {
        const chosen = selected.get(req);
        if (chosen)
            return chosen;
        const p = req.params;
        return wsOf(p.kind, p.id);
    };
    const h = (fn) => async (req, reply) => {
        try {
            const p = req.params;
            if (p.kind === 'project') {
                const first = W(req);
                const input = (req.body ?? req.query);
                if (p.vid || p.cid) {
                    const sql = p.vid ? 'SELECT ws_root FROM file_versions WHERE id = ?' : 'SELECT ws_root FROM checkpoints WHERE id = ?';
                    const row = ctx.db.prepare(sql).get((p.vid ?? p.cid));
                    const root = first.roots.find((w) => w.root === row?.ws_root);
                    if (!root)
                        throw new WorkspaceError('not_found', 'Версия недоступна');
                    selected.set(req, root);
                }
                if (typeof input.path === 'string' && !(input.path === '.' && /\/(tree|zip)$/.test(req.routeOptions.url ?? ''))) {
                    const { ws, rel } = first.target(input.path, { ...input, rootId: selected.get(req)?.rootId ?? input.rootId });
                    selected.set(req, ws);
                    input.path = rel;
                }
                else if (input.rootId || input.rootName) {
                    selected.set(req, first.target('.', input).ws);
                }
                delete input.rootId;
                delete input.rootName;
            }
            return await fn(req, reply);
        }
        catch (e) {
            return sendWsError(reply, e);
        }
    };
    const Q = z.object({ path: z.string().min(1).max(1024) });
    app.get('/api/ws/:kind/:id/info', h(async (req) => {
        const ws = W(req);
        return { root: ws.root, name: ws.roots.map((w) => w.rootName).join(' · '), roots: ws.roots.map((w) => ({ id: w.rootId, name: w.rootName })), previewBase: `/preview/${PREVIEW_TOKEN}/${req.params.kind}/${req.params.id}/` };
    }));
    app.get('/api/ws/:kind/:id/tree', h(async (req) => {
        const q = z.object({ path: z.string().max(1024).default('.'), depth: z.coerce.number().int().min(1).max(12).default(2) }).parse(req.query);
        const ws = W(req);
        if (ws.multi && !selected.has(req) && q.path === '.') {
            const groups = await Promise.all(ws.roots.map(async (root) => (await root.list('.', q.depth, 5000)).map((e) => ({ ...e, ...root.describe(e.path) }))));
            return { entries: groups.flat() };
        }
        if (!fs.existsSync(ws.resolve(q.path)))
            return { entries: [] };
        const entries = await ws.list(q.path, q.depth, 5000);
        return { entries: ws.multi ? entries.map((e) => ({ ...e, ...ws.describe(e.path) })) : entries };
    }));
    app.get('/api/ws/:kind/:id/stat', h(async (req) => artifactFor(W(req), Q.parse(req.query).path, 'create')));
    app.get('/api/ws/:kind/:id/text', h(async (req) => W(req).read(Q.parse(req.query).path, 5 * 1024 * 1024)));
    /** Raw bytes. Active content never runs here: everything except PDF is served under a CSP sandbox without scripts. */
    app.get('/api/ws/:kind/:id/raw', h(async (req, reply) => {
        const q = Q.extend({ download: z.enum(['0', '1']).optional() }).parse(req.query);
        const ws = W(req);
        const abs = ws.resolve(q.path, { mustExist: true });
        const st = await fsp.stat(abs);
        if (!st.isFile())
            throw new WorkspaceError('invalid', 'Не файл');
        const { mime } = mimeOf(abs);
        const name = path.basename(abs);
        reply.header('content-type', /^text\/|json|xml|svg/.test(mime) ? `${mime}; charset=utf-8` : mime);
        reply.header('content-length', st.size);
        reply.header('cache-control', 'no-store');
        if (q.download === '1')
            reply.header('content-disposition', `attachment; filename*=UTF-8''${encodeURIComponent(name)}`);
        else
            reply.header('content-disposition', `inline; filename*=UTF-8''${encodeURIComponent(name)}`);
        if (mime !== 'application/pdf')
            reply.header('content-security-policy', "sandbox; default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'; frame-ancestors 'self'");
        else
            reply.header('content-security-policy', "default-src 'none'; frame-ancestors 'self'");
        reply.header('x-frame-options', 'SAMEORIGIN');
        return reply.send(fs.createReadStream(ws.resolve(q.path, { mustExist: true })));
    }));
    app.get('/api/ws/:kind/:id/zip', h(async (req, reply) => {
        const q = z.object({ path: z.string().max(1024).default('.') }).parse(req.query);
        const ws = W(req);
        const { data, count } = await zipFolder(ws, q.path, undefined, undefined, !selected.has(req) && q.path === '.');
        const base = ws.multi && !selected.has(req) ? 'workspace' : q.path === '.' ? path.basename(ws.root) : path.basename(ws.resolve(q.path));
        reply.header('content-type', 'application/zip');
        reply.header('content-disposition', `attachment; filename*=UTF-8''${encodeURIComponent(`${base}.zip`)}`);
        reply.header('x-nexus-files', String(count));
        return reply.send(data);
    }));
    /** Save text from the chat (manual workflow for models without tools, or the editor in a chat folder). */
    app.post('/api/ws/:kind/:id/file', h(async (req, reply) => {
        const b = z.object({ path: z.string().min(1).max(1024), content: z.string().max(10 * 1024 * 1024), overwrite: z.boolean().default(false) }).strict().parse(req.body);
        const ws = W(req);
        const abs = ws.resolve(b.path);
        if (fs.existsSync(abs) && !b.overwrite)
            return reply.code(409).send({ error: `Файл ${b.path} уже существует`, kind: 'exists' });
        fileHistory.snapshot(ws, b.path, 'user', 'сохранено из чата');
        await ws.write(b.path, b.content);
        const result = artifactFor(ws, b.path, 'create');
        return { ...result, ...ws.describe(result.path) };
    }));
    app.post('/api/ws/:kind/:id/mkdir', h(async (req) => {
        const b = z.object({ path: z.string().min(1).max(1024) }).strict().parse(req.body);
        const ws = W(req);
        ws.assertWritable(b.path);
        await fsp.mkdir(ws.resolve(b.path), { recursive: true });
        return { ok: true };
    }));
    /** Show a file in Windows Explorer (or the platform's file manager). Fixed programs, a path inside the workspace. */
    app.post('/api/ws/:kind/:id/reveal', h(async (req, reply) => {
        const b = Q.strict().parse(req.body);
        const abs = W(req).resolve(b.path, { mustExist: true });
        const isDir = fs.statSync(abs).isDirectory();
        let cmd;
        let args;
        if (process.platform === 'win32')
            (cmd = 'explorer.exe'), (args = isDir ? [abs] : [`/select,${abs}`]);
        else if (process.platform === 'darwin')
            (cmd = 'open'), (args = isDir ? [abs] : ['-R', abs]);
        else
            (cmd = 'xdg-open'), (args = [isDir ? abs : path.dirname(abs)]);
        try {
            const child = spawn(cmd, args, { detached: true, stdio: 'ignore', windowsHide: false, shell: false });
            child.on('error', () => undefined);
            child.unref();
        }
        catch {
            return reply.code(501).send({ error: 'Файловый менеджер недоступен на этой системе' });
        }
        return { ok: true };
    }));
    // ---- File history (AI changes, editor saves, restores) ----
    app.get('/api/ws/:kind/:id/history', h(async (req) => {
        const q = z.object({ path: z.string().max(1024).optional() }).parse(req.query);
        const ws = W(req);
        return q.path ? { versions: fileHistory.list(ws, q.path).map((v) => ({ ...v, ...ws.describe(v.path) })) }
            : { files: ws.roots.flatMap((w) => fileHistory.files(w).map((f) => ({ ...f, ...w.describe(f.path) }))) };
    }));
    app.get('/api/ws/:kind/:id/history/:vid', h(async (req, reply) => {
        const v = fileHistory.content(W(req), req.params.vid);
        if (!v)
            return reply.code(404).send({ error: 'Версия не найдена' });
        const text = v.content && !v.content.subarray(0, 8192).includes(0) ? v.content.toString('utf8') : null;
        return { path: v.path, exists: v.content !== null, binary: v.content !== null && text === null, content: text };
    }));
    app.post('/api/ws/:kind/:id/history/:vid/restore', h(async (req) => fileHistory.restore(W(req), req.params.vid)));
    // ---- Phase 100: checkpoints (one per AI answer that changed files) ----
    app.get('/api/ws/:kind/:id/checkpoints', h(async (req) => ({ checkpoints: W(req).roots.flatMap((w) => fileHistory.checkpoints(w).map((cp) => ({
            ...cp, files: cp.files.map((f) => ({ ...f, ...w.describe(f.path) })),
        }))) })));
    app.get('/api/ws/:kind/:id/checkpoints/:cid/diff', h(async (req) => {
        const q = z.object({ path: z.string().min(1).max(1024) }).parse(req.query);
        return fileHistory.checkpointDiff(W(req), req.params.cid, q.path);
    }));
    /** Rollback is a user action: the UI asks first and sends confirm:true. */
    app.post('/api/ws/:kind/:id/checkpoints/:cid/rollback', h(async (req, reply) => {
        const b = z.object({ confirm: z.literal(true), path: z.string().min(1).max(1024).optional() }).strict().safeParse(req.body ?? {});
        if (!b.success)
            return reply.code(400).send({ error: 'Нужно подтверждение пользователя (confirm: true)' });
        return fileHistory.rollback(W(req), req.params.cid, b.data.path);
    }));
    // ---- Create a new project folder ----
    app.post('/api/projects/create', h(async (req, reply) => {
        const b = z.object({ parent: z.string().min(1).max(1024), name: z.string().min(1).max(120).regex(/^[^\\/:*?"<>|]+$/, 'Недопустимое имя папки'), template: z.enum(['empty', 'web', 'cpp', 'python', 'node']).default('empty') }).strict().parse(req.body);
        if (!path.isAbsolute(b.parent) || !fs.existsSync(b.parent))
            return reply.code(404).send({ error: 'Родительская папка не найдена' });
        const dir = path.join(fs.realpathSync.native(b.parent), b.name.trim());
        const bad = forbiddenRoot(dir);
        if (bad)
            return reply.code(403).send({ error: bad });
        if (fs.existsSync(dir))
            return reply.code(409).send({ error: 'Папка с таким именем уже существует' });
        fs.mkdirSync(dir);
        const files = TEMPLATES[b.template](b.name.trim());
        for (const [rel, content] of Object.entries(files)) {
            fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
            fs.writeFileSync(path.join(dir, rel), content);
        }
        return projects.add(dir, b.name.trim());
    }));
    // ---- Preview: workspace files in a sandboxed frame (opaque origin, no access to the Kovrelon API) ----
    app.get('/preview/:token/:kind/:id/*', async (req, reply) => {
        const p = req.params;
        if (p.token !== PREVIEW_TOKEN)
            return reply.code(404).send('Not found');
        try {
            const first = wsOf(p.kind, p.id);
            const raw = decodeURIComponent(p['*'] || '');
            // A separate URL segment keeps relative HTML resources in the same root.
            const { ws, rel: filePath } = first.target(raw.replace(/^@([a-f0-9-]{36})\//i, '$1:'));
            let rel = filePath;
            if (!rel || rel.endsWith('/'))
                rel += 'index.html';
            const abs = ws.resolve(rel, { mustExist: true });
            const st = await fsp.stat(abs);
            const file = st.isDirectory() ? ws.resolve(path.join(rel, 'index.html'), { mustExist: true }) : abs;
            const { mime } = mimeOf(file);
            reply.header('cache-control', 'no-store');
            reply.header('content-type', /^text\/|json|xml|svg|javascript/.test(mime) ? `${mime}; charset=utf-8` : mime);
            if (mime === 'text/html') {
                const html = await fsp.readFile(file, 'utf8');
                const at = html.search(/<head[^>]*>/i);
                const out = at >= 0 ? html.replace(/<head[^>]*>/i, (m) => `${m}${CONSOLE_BRIDGE}`) : `${CONSOLE_BRIDGE}${html}`;
                void at;
                return reply.send(out);
            }
            return reply.send(fs.createReadStream(file));
        }
        catch (e) {
            if (e instanceof WorkspaceError && e.code === 'not_found')
                return reply.code(404).type('text/plain; charset=utf-8').send(`Файл не найден: ${p['*']}`);
            return sendWsError(reply, e);
        }
    });
}
const TEMPLATES = {
    empty: (name) => ({ 'README.md': `# ${name}\n` }),
    web: (name) => ({
        'index.html': `<!doctype html>\n<html lang="ru">\n<head>\n  <meta charset="utf-8">\n  <meta name="viewport" content="width=device-width, initial-scale=1">\n  <title>${name}</title>\n  <link rel="stylesheet" href="style.css">\n</head>\n<body>\n  <h1>${name}</h1>\n  <script src="script.js"></script>\n</body>\n</html>\n`,
        'style.css': 'body { font-family: system-ui, sans-serif; margin: 2rem; }\n',
        'script.js': "console.log('ready');\n",
    }),
    cpp: (name) => ({
        'CMakeLists.txt': `cmake_minimum_required(VERSION 3.16)\nproject(${name.replace(/[^\w]/g, '_')} CXX)\nset(CMAKE_CXX_STANDARD 17)\nadd_executable(app src/main.cpp)\n`,
        'src/main.cpp': '#include <iostream>\n\nint main() {\n    std::cout << "Hello" << std::endl;\n    return 0;\n}\n',
        'README.md': `# ${name}\n\nСборка: \`cmake -S . -B build\` и \`cmake --build build\`\n`,
    }),
    python: (name) => ({ 'main.py': 'def main():\n    print("Hello")\n\n\nif __name__ == "__main__":\n    main()\n', 'README.md': `# ${name}\n` }),
    node: (name) => ({ 'package.json': JSON.stringify({ name: name.toLowerCase().replace(/[^a-z0-9-]/g, '-'), version: '0.1.0', type: 'module', main: 'index.js', scripts: { start: 'node index.js' } }, null, 2) + '\n', 'index.js': "console.log('Hello');\n" }),
};
//# sourceMappingURL=workspace.js.map