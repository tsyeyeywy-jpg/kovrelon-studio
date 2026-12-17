import fs from 'node:fs';
import path from 'node:path';
import { newId } from '../lib/ids.js';
import { forbiddenRoot, Workspace, WorkspaceError } from './workspace.js';
const row = (r) => ({
    id: r.id,
    name: r.name,
    root: r.root,
    settings: JSON.parse(r.settings || '{}'),
    createdAt: Number(r.created_at),
    openedAt: Number(r.opened_at),
    exists: fs.existsSync(r.root),
});
export class ProjectRepo {
    db;
    cache = new Map();
    constructor(db) {
        this.db = db;
    }
    list() {
        return this.db.prepare('SELECT * FROM projects ORDER BY opened_at DESC').all().map(row);
    }
    get(id) {
        const r = this.db.prepare('SELECT * FROM projects WHERE id = ?').get(id);
        return r ? row(r) : null;
    }
    add(dir, name) {
        if (!path.isAbsolute(dir))
            throw new WorkspaceError('invalid', 'Укажите полный путь к папке');
        if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory())
            throw new WorkspaceError('not_found', 'Папка не найдена');
        const real = fs.realpathSync.native(dir);
        const bad = forbiddenRoot(real);
        if (bad)
            throw new WorkspaceError('denied', bad);
        const existing = this.db.prepare('SELECT * FROM projects WHERE root = ?').get(real);
        if (existing)
            return this.touch(existing.id);
        const id = newId();
        const now = Date.now();
        this.db.prepare('INSERT INTO projects (id, name, root, settings, created_at, opened_at) VALUES (?, ?, ?, ?, ?, ?)').run(id, (name || path.basename(real)).slice(0, 120), real, '{}', now, now);
        return this.get(id);
    }
    touch(id) {
        this.db.prepare('UPDATE projects SET opened_at = ? WHERE id = ?').run(Date.now(), id);
        return this.get(id);
    }
    update(id, patch) {
        const p = this.get(id);
        if (!p)
            return null;
        this.db.prepare('UPDATE projects SET name = ?, settings = ? WHERE id = ?').run(patch.name ?? p.name, JSON.stringify(patch.settings ?? p.settings), id);
        return this.get(id);
    }
    /** Forget a project. Never touches files on disk. */
    remove(id) {
        this.cache.delete(id);
        this.db.prepare('DELETE FROM projects WHERE id = ?').run(id);
    }
    workspace(id) {
        const p = this.get(id);
        if (!p)
            throw new WorkspaceError('not_found', 'Проект не найден');
        let w = this.cache.get(id);
        if (!w || w.root !== p.root)
            (w = new Workspace(p.root)), this.cache.set(id, w);
        return w;
    }
}
//# sourceMappingURL=repo.js.map