import fs from 'node:fs';
import path from 'node:path';
const NAME = /^nexus-(auto|manual|pre-restore)-(\d{8}-\d{6})\.db$/;
export class BackupService {
    db;
    dataDir;
    opts;
    dir;
    timer = null;
    constructor(db, dataDir, opts) {
        this.db = db;
        this.dataDir = dataDir;
        this.opts = opts;
        this.dir = path.join(dataDir, 'backups');
    }
    /** True when the app uses an on-disk database (tests run on :memory:). */
    get enabled() {
        return this.opts.dbFile !== ':memory:';
    }
    list() {
        if (!fs.existsSync(this.dir))
            return [];
        return fs
            .readdirSync(this.dir)
            .map((name) => {
            const m = NAME.exec(name);
            if (!m)
                return null;
            const st = fs.statSync(path.join(this.dir, name));
            return { name, bytes: st.size, createdAt: st.mtimeMs, kind: m[1] };
        })
            .filter((x) => !!x)
            .sort((a, b) => b.createdAt - a.createdAt);
    }
    create(kind = 'manual') {
        if (!this.enabled)
            throw new Error('Резервные копии недоступны для базы в памяти');
        fs.mkdirSync(this.dir, { recursive: true });
        let name = `nexus-${kind}-${stamp(new Date())}.db`;
        for (let i = 1; fs.existsSync(path.join(this.dir, name)); i++)
            name = `nexus-${kind}-${stamp(new Date(Date.now() + i * 1000))}.db`;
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
        for (const kind of ['auto', 'manual']) {
            for (const b of this.list().filter((x) => x.kind === kind).slice(keep))
                fs.rmSync(path.join(this.dir, b.name), { force: true });
        }
    }
    remove(name) {
        const file = this.resolve(name);
        fs.rmSync(file, { force: true });
    }
    /** Stage a restore; it is applied by `applyPendingRestore` at the next start. */
    stageRestore(name) {
        const file = this.resolve(name);
        fs.copyFileSync(file, path.join(this.dataDir, 'restore-pending.db'));
        return { pending: name };
    }
    pending() {
        return fs.existsSync(path.join(this.dataDir, 'restore-pending.db'));
    }
    cancelRestore() {
        fs.rmSync(path.join(this.dataDir, 'restore-pending.db'), { force: true });
    }
    /** Hourly check: make an automatic copy when the newest one is older than the interval. */
    start() {
        if (!this.enabled || this.timer)
            return;
        const tick = () => {
            const every = this.opts.everyHours();
            if (every <= 0)
                return;
            const last = this.list().find((b) => b.kind === 'auto');
            if (!last || Date.now() - last.createdAt >= every * 3600_000) {
                try {
                    this.create('auto');
                }
                catch {
                    /* disk full or locked: try again next hour */
                }
            }
        };
        setTimeout(tick, 60_000).unref();
        this.timer = setInterval(tick, 3600_000);
        this.timer.unref();
    }
    stop() {
        if (this.timer)
            clearInterval(this.timer);
        this.timer = null;
    }
    resolve(name) {
        if (!NAME.test(name))
            throw new Error('Недопустимое имя резервной копии');
        const file = path.join(this.dir, name);
        if (!fs.existsSync(file))
            throw new Error('Резервная копия не найдена');
        return file;
    }
}
/** Called before the database is opened. Returns the name of the copy the old database was moved to, if a restore ran. */
export function applyPendingRestore(dataDir, file = 'nexus.db') {
    const pending = path.join(dataDir, 'restore-pending.db');
    if (file === ':memory:' || !fs.existsSync(pending))
        return null;
    const live = path.join(dataDir, file);
    const dir = path.join(dataDir, 'backups');
    fs.mkdirSync(dir, { recursive: true });
    let saved = null;
    if (fs.existsSync(live)) {
        saved = `nexus-pre-restore-${stamp(new Date())}.db`;
        fs.renameSync(live, path.join(dir, saved));
        // The WAL belongs to the database that was moved away; keep it next to that copy.
        for (const ext of ['-wal', '-shm'])
            if (fs.existsSync(live + ext))
                fs.renameSync(live + ext, path.join(dir, saved + ext));
    }
    fs.renameSync(pending, live);
    return saved;
}
function stamp(d) {
    const p = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}
//# sourceMappingURL=backup.js.map