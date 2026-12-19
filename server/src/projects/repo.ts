import fs from 'node:fs';
import path from 'node:path';
import { tx, type DB } from '../db.js';
import { newId } from '../lib/ids.js';
import { ProjectIndexer } from './indexer.js';
import { isInside, type ProjectRoot, forbiddenRoot, Workspace, WorkspaceError } from './workspace.js';

export interface Project {
  id: string;
  name: string;
  root: string;
  roots: ProjectRoot[];
  analysis: string | null;
  settings: Record<string, unknown>;
  createdAt: number;
  openedAt: number;
  exists: boolean;
}

const row = (r: Record<string, unknown>, roots: ProjectRoot[]): Project => ({
  id: r.id as string,
  name: r.name as string,
  root: (roots.find((x) => x.enabled) ?? roots[0])?.path ?? '',
  roots,
  analysis: r.analysis as string | null,
  settings: JSON.parse((r.settings as string) || '{}'),
  createdAt: Number(r.created_at),
  openedAt: Number(r.opened_at),
  exists: roots.some((x) => x.enabled && fs.existsSync(x.path)),
});

export class ProjectRepo {
  private cache = new Map<string, Workspace[]>();
  private active = new Map<string, string>();
  setActive(id: string, key: string | null) {
    if (!key) return this.active.delete(id);
    const { ws, rel } = this.workspace(id).target(key);
    ws.resolve(rel, { mustExist: true });
    this.active.set(id, ws.key(rel));
  }
  activeFile(id: string) { return this.active.get(id); }
  private roots(id: string): ProjectRoot[] {
    const rows = this.db.prepare('SELECT * FROM project_roots WHERE project_id = ? ORDER BY sort_order, rowid').all(id);
    return rows.map((r) => ({ id: String(r.id), name: String(r.label || path.basename(String(r.path))), path: String(r.path), enabled: !!r.enabled, order: Number(r.sort_order ?? 0) }));
  }
  private nextOrder(id: string) {
    const row = this.db.prepare('SELECT COALESCE(MAX(sort_order), 0) AS n FROM project_roots WHERE project_id = ?').get(id) as { n: number };
    return Number(row.n) + 1;
  }
  constructor(private db: DB) {}

  list(): Project[] {
    return (this.db.prepare('SELECT * FROM projects ORDER BY opened_at DESC').all() as Record<string, unknown>[]).map((r) => row(r, this.roots(String(r.id))));
  }
  get(id: string): Project | null {
    const r = this.db.prepare('SELECT * FROM projects WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    return r ? row(r, this.roots(id)) : null;
  }
  private canonical(dir: string) {
    if (!path.isAbsolute(dir)) throw new WorkspaceError('invalid', 'Укажите полный путь к папке');
    if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) throw new WorkspaceError('not_found', 'Папка не найдена');
    const real = fs.realpathSync.native(dir);
    const bad = forbiddenRoot(real);
    if (bad) throw new WorkspaceError('denied', bad);
    return real;
  }
  add(dir: string, name?: string): Project {
    const real = this.canonical(dir);
    const existing = this.db.prepare('SELECT * FROM projects WHERE root = ?').get(real) as Record<string, unknown> | undefined;
    if (existing) return this.touch(existing.id as string)!;
    const id = newId();
    const now = Date.now();
    tx(this.db, () => {
      this.db.prepare('INSERT INTO projects (id, name, root, settings, created_at, opened_at) VALUES (?, ?, ?, ?, ?, ?)').run(id, (name || path.basename(real)).slice(0, 120), real, '{}', now, now);
      this.db.prepare('INSERT INTO project_roots (id, project_id, path, sort_order) VALUES (?, ?, ?, ?)').run(id, id, real, 1);
    });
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
  // A root change revokes all previously issued handles, including pending approvals.
  private invalidate(id: string) {
    this.cache.delete(id);
    this.active.delete(id);
    new ProjectIndexer(this.db).clear(id);
    this.db.prepare('UPDATE projects SET analysis = NULL WHERE id = ?').run(id);
  }
  addRoot(id: string, dir: string): Project {
    return this.addRoots(id, [dir]);
  }
  /** Add several folders in one step. Nested or duplicate paths are rejected; already added folders are skipped. */
  addRoots(id: string, dirs: string[]): Project {
    const project = this.get(id);
    if (!project) throw new WorkspaceError('not_found', 'Проект не найден');
    if (!dirs.length) throw new WorkspaceError('invalid', 'Укажите хотя бы одну папку');
    const planned: { real: string; label: string }[] = [];
    const names = project.roots.map((r) => r.name.toLowerCase());
    const paths = project.roots.map((r) => r.path);
    for (const dir of dirs) {
      const real = this.canonical(dir);
      if (paths.some((p) => p === real)) continue;
      if ([...paths, ...planned.map((p) => p.real)].some((p) => isInside(p, real) || isInside(real, p)))
        throw new WorkspaceError('conflict', 'Папки рабочей области не должны совпадать или быть вложенными');
      const base = path.basename(real);
      let label = base;
      for (let i = 2; names.includes(label.toLowerCase()); i++) label = `${base} (${i})`;
      names.push(label.toLowerCase());
      planned.push({ real, label });
    }
    if (!planned.length) return project;
    tx(this.db, () => {
      let order = this.nextOrder(id);
      for (const item of planned) {
        this.db.prepare('INSERT INTO project_roots (id, project_id, path, label, sort_order) VALUES (?, ?, ?, ?, ?)').run(newId(), id, item.real, item.label, order++);
      }
      this.invalidate(id);
    });
    return this.get(id)!;
  }
  changeRoot(id: string, rootId: string, enabled: boolean | null): Project {
    const root = this.roots(id).find((r) => r.id === rootId);
    if (!root) throw new WorkspaceError('not_found', 'Рабочая папка не найдена');
    if (enabled && this.canonical(root.path) !== root.path) throw new WorkspaceError('denied', 'Папка изменилась');
    tx(this.db, () => {
      if (enabled === null) {
        this.db.prepare('DELETE FROM project_roots WHERE id = ?').run(rootId);
        // Release the legacy unique path when the original folder is detached.
        this.db.prepare('UPDATE projects SET root = ? WHERE id = ? AND root = ?').run(`workspace:${id}`, id, root.path);
      } else this.db.prepare('UPDATE project_roots SET enabled = ? WHERE id = ?').run(Number(enabled), rootId);
      this.invalidate(id);
    });
    return this.get(id)!;
  }
  saveAnalysis(id: string, text: string) {
    this.db.prepare('UPDATE projects SET analysis = ? WHERE id = ?').run(text, id);
  }
  remove(id: string) {
    this.invalidate(id);
    this.db.prepare('DELETE FROM projects WHERE id = ?').run(id);
  }
  workspace(id: string): Workspace {
    const cached = this.cache.get(id);
    if (cached) return cached[0]!;
    const project = this.get(id);
    if (!project) throw new WorkspaceError('not_found', 'Проект не найден');
    const roots: Workspace[] = [];
    for (const r of project.roots) {
      if (!r.enabled) continue;
      if (!fs.existsSync(r.path)) throw new WorkspaceError('not_found', `Папка недоступна: ${r.name}`);
      roots.push(new Workspace(r.path, r.id, r.name, roots, () => this.cache.get(id) === roots));
    }
    if (!roots.length) throw new WorkspaceError('denied', 'Нет включённых рабочих папок');
    this.cache.set(id, roots);
    return roots[0]!;
  }
  async search(id: string, q: string, glob?: string, limit = 200, signal?: AbortSignal) {
    const roots = this.workspace(id).roots;
    const results = await Promise.all(roots.map(async (w) => {
      const hits = await w.search(q, { glob, limit: Math.ceil(limit / roots.length), names: true, signal });
      w.check();
      return hits.map((h) => ({ ...h, ...w.describe(h.path) }));
    }));
    return results.flat();
  }
}
