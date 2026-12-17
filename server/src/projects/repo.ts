import fs from 'node:fs';
import path from 'node:path';
import type { DB } from '../db.js';
import { newId } from '../lib/ids.js';
import { forbiddenRoot, Workspace, WorkspaceError } from './workspace.js';

export interface Project {
  id: string;
  name: string;
  root: string;
  settings: Record<string, unknown>;
  createdAt: number;
  openedAt: number;
  exists: boolean;
}

const row = (r: Record<string, unknown>): Project => ({
  id: r.id as string,
  name: r.name as string,
  root: r.root as string,
  settings: JSON.parse((r.settings as string) || '{}'),
  createdAt: Number(r.created_at),
  openedAt: Number(r.opened_at),
  exists: fs.existsSync(r.root as string),
});

export class ProjectRepo {
  private cache = new Map<string, Workspace>();
  constructor(private db: DB) {}

  list(): Project[] {
    return (this.db.prepare('SELECT * FROM projects ORDER BY opened_at DESC').all() as Record<string, unknown>[]).map(row);
  }
  get(id: string): Project | null {
    const r = this.db.prepare('SELECT * FROM projects WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    return r ? row(r) : null;
  }
  add(dir: string, name?: string): Project {
    if (!path.isAbsolute(dir)) throw new WorkspaceError('invalid', 'Укажите полный путь к папке');
    if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) throw new WorkspaceError('not_found', 'Папка не найдена');
    const real = fs.realpathSync.native(dir);
    const bad = forbiddenRoot(real);
    if (bad) throw new WorkspaceError('denied', bad);
    const existing = this.db.prepare('SELECT * FROM projects WHERE root = ?').get(real) as Record<string, unknown> | undefined;
    if (existing) return this.touch(existing.id as string)!;
    const id = newId();
    const now = Date.now();
    this.db.prepare('INSERT INTO projects (id, name, root, settings, created_at, opened_at) VALUES (?, ?, ?, ?, ?, ?)').run(id, (name || path.basename(real)).slice(0, 120), real, '{}', now, now);
    return this.get(id)!;
  }
  touch(id: string) {
    this.db.prepare('UPDATE projects SET opened_at = ? WHERE id = ?').run(Date.now(), id);
    return this.get(id);
  }
  update(id: string, patch: { name?: string; settings?: Record<string, unknown> }) {
    const p = this.get(id);
    if (!p) return null;
    this.db.prepare('UPDATE projects SET name = ?, settings = ? WHERE id = ?').run(patch.name ?? p.name, JSON.stringify(patch.settings ?? p.settings), id);
    return this.get(id);
  }
  /** Forget a project. Never touches files on disk. */
  remove(id: string) {
    this.cache.delete(id);
    this.db.prepare('DELETE FROM projects WHERE id = ?').run(id);
  }
  workspace(id: string): Workspace {
    const p = this.get(id);
    if (!p) throw new WorkspaceError('not_found', 'Проект не найден');
    let w = this.cache.get(id);
    if (!w || w.root !== p.root) (w = new Workspace(p.root)), this.cache.set(id, w);
    return w;
  }
}
