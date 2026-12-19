import fs from 'node:fs';
import path from 'node:path';
import type { DB } from '../db.js';

/**
 * Phase 84: local SQLite backups.
 *
 * A backup is a consistent copy made with `VACUUM INTO` while the app keeps running.
 * Restoring a live database in place is not safe, so a restore is staged: the chosen
 * backup is copied to `restore-pending.db` and swapped in at the next start, before the
 * database is opened. The database that was replaced is kept in `backups/` as well.
 */
export interface BackupInfo {
  name: string;
  bytes: number;
  createdAt: number;
  kind: 'auto' | 'manual' | 'pre-restore';
}

const NAME = /^nexus-(auto|manual|pre-restore)-(\d{8}-\d{6})\.db$/;

export class BackupService {
  readonly dir: string;
  private timer: NodeJS.Timeout | null = null;

  constructor(
    private db: DB,
    private dataDir: string,
    private opts: { everyHours: () => number; keep: () => number; dbFile?: string },
  ) {
    this.dir = path.join(dataDir, 'backups');
  }

  /** True when the app uses an on-disk database (tests run on :memory:). */
  get enabled() {
    return this.opts.dbFile !== ':memory:';
  }

  list(): BackupInfo[] {
    if (!fs.existsSync(this.dir)) return [];
    return fs
      .readdirSync(this.dir)
      .map((name) => {
        const m = NAME.exec(name);
        if (!m) return null;
        const st = fs.statSync(path.join(this.dir, name));
        return { name, bytes: st.size, createdAt: st.mtimeMs, kind: m[1] as BackupInfo['kind'] };
      })
      .filter((x): x is BackupInfo => !!x)
      .sort((a, b) => b.createdAt - a.createdAt);
  }

  create(kind: 'auto' | 'manual' = 'manual'): BackupInfo {
    if (!this.enabled) throw new Error('Резервные копии недоступны для базы в памяти');
    fs.mkdirSync(this.dir, { recursive: true });
    let name = `nexus-${kind}-${stamp(new Date())}.db`;
    for (let i = 1; fs.existsSync(path.join(this.dir, name)); i++) name = `nexus-${kind}-${stamp(new Date(Date.now() + i * 1000))}.db`;
    const file = path.join(this.dir, name);
    // VACUUM INTO takes a string literal; the path is ours (data dir + generated name), quotes escaped anyway.
    this.db.exec(`VACUUM INTO '${file.replace(/'/g, "''")}'`);
    this.prune();
    const st = fs.statSync(file);
    return { name, bytes: st.size, createdAt: st.mtimeMs, kind };
  }

  /** Keep the newest N automatic and N manual copies; pre-restore copies are kept until the user deletes them. */
  prune() {
    const keep = Math.max(1, this.opts.keep());
    for (const kind of ['auto', 'manual'] as const) {
      for (const b of this.list().filter((x) => x.kind === kind).slice(keep)) fs.rmSync(path.join(this.dir, b.name), { force: true });
    }
  }

  remove(name: string) {
    const file = this.resolve(name);
    fs.rmSync(file, { force: true });
  }

  /** Stage a restore; it is applied by `applyPendingRestore` at the next start. */
  stageRestore(name: string) {
    const file = this.resolve(name);
    fs.copyFileSync(file, path.join(this.dataDir, 'restore-pending.db'));
    return { pending: name };
  }

  pending(): boolean {
    return fs.existsSync(path.join(this.dataDir, 'restore-pending.db'));
  }

  cancelRestore() {
    fs.rmSync(path.join(this.dataDir, 'restore-pending.db'), { force: true });
  }

  /** Hourly check: make an automatic copy when the newest one is older than the interval. */
  start() {
    if (!this.enabled || this.timer) return;
    const tick = () => {
      const every = this.opts.everyHours();
      if (every <= 0) return;
      const last = this.list().find((b) => b.kind === 'auto');
      if (!last || Date.now() - last.createdAt >= every * 3600_000) {
        try {
          this.create('auto');
        } catch {
          /* disk full or locked: try again next hour */
        }
      }
    };
    setTimeout(tick, 60_000).unref();
    this.timer = setInterval(tick, 3600_000);
    this.timer.unref();
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  private resolve(name: string) {
    if (!NAME.test(name)) throw new Error('Недопустимое имя резервной копии');
    const file = path.join(this.dir, name);
    if (!fs.existsSync(file)) throw new Error('Резервная копия не найдена');
    return file;
  }
}

/** Called before the database is opened. Returns the name of the copy the old database was moved to, if a restore ran. */
export function applyPendingRestore(dataDir: string, file = 'nexus.db'): string | null {
  const pending = path.join(dataDir, 'restore-pending.db');
  if (file === ':memory:' || !fs.existsSync(pending)) return null;
  const live = path.join(dataDir, file);
  const dir = path.join(dataDir, 'backups');
  fs.mkdirSync(dir, { recursive: true });
  let saved: string | null = null;
  if (fs.existsSync(live)) {
    saved = `nexus-pre-restore-${stamp(new Date())}.db`;
    fs.renameSync(live, path.join(dir, saved));
    // The WAL belongs to the database that was moved away; keep it next to that copy.
    for (const ext of ['-wal', '-shm']) if (fs.existsSync(live + ext)) fs.renameSync(live + ext, path.join(dir, saved + ext));
  }
  fs.renameSync(pending, live);
  return saved;
}

function stamp(d: Date) {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}
