import { createHash } from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
/**
 * All file access for a project goes through this class. Every path is
 * resolved against the workspace root and then checked with realpath, so
 * `..`, absolute paths, drive letters, UNC paths and symlinks/junctions that
 * point outside the root are all rejected. On Windows the comparison is
 * case-insensitive.
 */
export class WorkspaceError extends Error {
    code;
    constructor(code, message) {
        super(message);
        this.code = code;
    }
}
export const IGNORED_DIRS = new Set([
    '.git', 'node_modules', '.vs', '.vscode-test', '.idea', 'dist', 'build', 'out', 'target', 'bin', 'obj', '__pycache__', '.venv', 'venv',
    'Binaries', 'Intermediate', 'DerivedDataCache', 'Saved', '.cache', '.next', '.turbo', 'coverage',
]);
/** Paths the agent must never write, even inside the workspace. */
const WRITE_DENY = [/^\.git(\/|$)/i, /(^|\/)\.env(\.|$)/i, /(^|\/)id_(rsa|ed25519)(\.pub)?$/i, /\.(pem|pfx|p12|key)$/i];
const isWin = process.platform === 'win32';
const norm = (p) => (isWin ? p.toLowerCase() : p);
export function isInside(root, p) {
    const rel = path.relative(norm(root), norm(p));
    return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}
export class Workspace {
    root;
    constructor(root) {
        const real = fs.realpathSync.native(root);
        if (!fs.statSync(real).isDirectory())
            throw new WorkspaceError('invalid', 'Корень проекта не является папкой');
        this.root = real;
    }
    /** Resolve a user/model supplied path. Throws unless it stays inside the root after following links. */
    resolve(rel, opts = {}) {
        if (typeof rel !== 'string' || rel.length > 1024 || rel.includes('\0'))
            throw new WorkspaceError('invalid', 'Недопустимый путь');
        const cleaned = rel.replace(/\\/g, '/').trim();
        if (/^[a-zA-Z]:/.test(cleaned) || cleaned.startsWith('//') || cleaned.startsWith('/')) {
            // Absolute paths are accepted only if they point inside the workspace.
            const abs = path.resolve(cleaned);
            if (!isInside(this.root, abs))
                throw new WorkspaceError('outside', `Путь вне рабочей папки: ${rel}`);
        }
        const abs = path.resolve(this.root, cleaned || '.');
        if (!isInside(this.root, abs))
            throw new WorkspaceError('outside', `Путь вне рабочей папки: ${rel}`);
        // Follow links on the longest existing prefix: a symlink/junction inside the root may point elsewhere.
        let probe = abs;
        const tail = [];
        while (!fs.existsSync(probe)) {
            if (opts.mustExist)
                throw new WorkspaceError('not_found', `Не найдено: ${rel}`);
            tail.unshift(path.basename(probe));
            const up = path.dirname(probe);
            if (up === probe)
                break;
            probe = up;
        }
        const real = path.join(fs.realpathSync.native(probe), ...tail);
        if (!isInside(this.root, real))
            throw new WorkspaceError('outside', `Ссылка ведёт за пределы рабочей папки: ${rel}`);
        return real;
    }
    rel(abs) {
        return path.relative(this.root, abs).split(path.sep).join('/') || '.';
    }
    async list(rel = '.', depth = 1, limit = 2000) {
        const start = this.resolve(rel, { mustExist: true });
        const out = [];
        const walk = async (dir, d) => {
            if (out.length >= limit)
                return;
            let entries;
            try {
                entries = await fsp.readdir(dir, { withFileTypes: true });
            }
            catch {
                return;
            }
            entries.sort((a, b) => Number(b.isDirectory()) - Number(a.isDirectory()) || a.name.localeCompare(b.name));
            for (const e of entries) {
                if (out.length >= limit)
                    return;
                const abs = path.join(dir, e.name);
                if (e.isSymbolicLink()) {
                    // Show links only when they resolve inside the root.
                    try {
                        const r = fs.realpathSync.native(abs);
                        if (!isInside(this.root, r))
                            continue;
                    }
                    catch {
                        continue;
                    }
                }
                const isDir = e.isDirectory() || (e.isSymbolicLink() && fs.statSync(abs).isDirectory());
                if (isDir) {
                    out.push({ path: this.rel(abs), type: 'dir' });
                    // Do not walk into links: avoids loops and duplicate results.
                    if (d > 1 && !IGNORED_DIRS.has(e.name) && !e.isSymbolicLink())
                        await walk(abs, d - 1);
                }
                else if (e.isFile() || e.isSymbolicLink()) {
                    out.push({ path: this.rel(abs), type: 'file', size: fs.statSync(abs).size });
                }
            }
        };
        await walk(start, Math.max(1, Math.min(depth, 12)));
        return out;
    }
    async read(rel, maxBytes = 2 * 1024 * 1024) {
        const abs = this.resolve(rel, { mustExist: true });
        const st = await fsp.stat(abs);
        if (!st.isFile())
            throw new WorkspaceError('invalid', `Не файл: ${rel}`);
        if (st.size > maxBytes)
            throw new WorkspaceError('too_large', `Файл ${rel} слишком большой (${st.size} байт, лимит ${maxBytes})`);
        const buf = await fsp.readFile(abs);
        if (buf.subarray(0, 8192).includes(0))
            throw new WorkspaceError('binary', `Файл ${rel} двоичный`);
        return { path: this.rel(abs), size: st.size, mtimeMs: st.mtimeMs, sha256: sha(buf), content: buf.toString('utf8') };
    }
    async info(rel) {
        const abs = this.resolve(rel);
        if (!fs.existsSync(abs))
            return null;
        const buf = await fsp.readFile(abs);
        const st = await fsp.stat(abs);
        return { path: this.rel(abs), size: st.size, mtimeMs: st.mtimeMs, sha256: sha(buf) };
    }
    assertWritable(rel) {
        const r = rel.replace(/\\/g, '/').replace(/^\.\//, '');
        if (WRITE_DENY.some((re) => re.test(r)))
            throw new WorkspaceError('denied', `Запись в ${rel} запрещена политикой (служебные файлы, ключи и .env)`);
    }
    /**
     * Write with optimistic concurrency: if `expectedSha256` is given and the file
     * changed on disk since it was read, nothing is written ('conflict').
     */
    async write(rel, content, expectedSha256) {
        this.assertWritable(rel);
        const abs = this.resolve(rel);
        const exists = fs.existsSync(abs);
        const before = exists ? await fsp.readFile(abs) : null;
        if (expectedSha256 !== undefined && (before ? sha(before) : null) !== expectedSha256)
            throw new WorkspaceError('conflict', `Файл ${rel} изменён на диске после открытия. Обновите его, чтобы не потерять чужие правки.`);
        await fsp.mkdir(path.dirname(abs), { recursive: true });
        // Re-check after mkdir: a racing junction could have appeared.
        this.resolve(rel);
        const tmp = `${abs}.nexus-tmp-${process.pid}`;
        await fsp.writeFile(tmp, content, 'utf8');
        await fsp.rename(tmp, abs);
        const st = await fsp.stat(abs);
        return { path: this.rel(abs), size: st.size, mtimeMs: st.mtimeMs, sha256: sha(Buffer.from(content, 'utf8')), created: !exists, before: before ? before.toString('utf8') : null };
    }
    async remove(rel) {
        this.assertWritable(rel);
        const abs = this.resolve(rel, { mustExist: true });
        if (abs === this.root)
            throw new WorkspaceError('denied', 'Нельзя удалить корень проекта');
        const st = await fsp.stat(abs);
        if (st.isDirectory())
            throw new WorkspaceError('denied', 'Удаление папок агентом не поддерживается');
        const before = await fsp.readFile(abs, 'utf8');
        await fsp.rm(abs);
        return { before };
    }
    /** Plain-text search (case-insensitive) over text files, skipping ignored and large files. */
    async search(query, opts = {}) {
        const q = query.toLowerCase();
        if (!q)
            return [];
        const limit = opts.limit ?? 200;
        const ext = opts.glob?.match(/^\*\.([\w]+)$/)?.[1]?.toLowerCase();
        const hits = [];
        const files = (await this.list('.', 12, 20000)).filter((f) => f.type === 'file' && (f.size ?? 0) <= (opts.maxFileBytes ?? 1024 * 1024) && !f.path.split('/').some((s) => IGNORED_DIRS.has(s)));
        for (const f of files) {
            if (ext && !f.path.toLowerCase().endsWith(`.${ext}`))
                continue;
            let text;
            try {
                const buf = await fsp.readFile(path.join(this.root, f.path));
                if (buf.subarray(0, 4096).includes(0))
                    continue;
                text = buf.toString('utf8');
            }
            catch {
                continue;
            }
            if (!text.toLowerCase().includes(q))
                continue;
            const lines = text.split(/\r?\n/);
            for (let i = 0; i < lines.length && hits.length < limit; i++)
                if (lines[i].toLowerCase().includes(q))
                    hits.push({ path: f.path, line: i + 1, text: lines[i].slice(0, 300) });
            if (hits.length >= limit)
                break;
        }
        return hits;
    }
}
export const sha = (b) => createHash('sha256').update(b).digest('hex');
/** Folders that must never become a workspace (system and drive roots). */
export function forbiddenRoot(p) {
    const r = path.resolve(p);
    if (path.parse(r).root === r)
        return 'Нельзя открыть корень диска как проект';
    const lower = r.toLowerCase().replace(/\\/g, '/');
    const sys = ['c:/windows', 'c:/program files', 'c:/program files (x86)', 'c:/programdata', '/etc', '/usr', '/bin', '/sbin', '/boot', '/proc', '/sys', '/dev', '/var', '/system', '/library'];
    if (sys.some((s) => lower === s || lower.startsWith(s + '/')))
        return 'Системные папки нельзя открывать как проект';
    const home = (process.env.USERPROFILE ?? process.env.HOME ?? '').toLowerCase().replace(/\\/g, '/');
    if (home && lower === home)
        return 'Откройте папку конкретного проекта, а не всю домашнюю папку';
    if (/\/(\.ssh|\.gnupg|appdata)(\/|$)/.test(lower))
        return 'Эта папка содержит учётные данные или настройки системы';
    return null;
}
//# sourceMappingURL=workspace.js.map