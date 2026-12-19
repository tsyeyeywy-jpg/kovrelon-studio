import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import type { DB } from '../db.js';
import { tx } from '../db.js';
import { IGNORED_DIRS, Workspace } from './workspace.js';

/**
 * Project intelligence (Phase 73): an incremental index of an approved project
 * folder in SQLite — files, symbols (regex-based, per language), include/import
 * dependencies and full-text chunks for context retrieval. Only files inside the
 * project's Workspace are read; links that lead outside are skipped.
 */
const LANG: Record<string, string> = {
  '.c': 'c', '.h': 'cpp', '.cpp': 'cpp', '.cc': 'cpp', '.cxx': 'cpp', '.hpp': 'cpp', '.hh': 'cpp', '.inl': 'cpp', '.ixx': 'cpp',
  '.cs': 'csharp', '.java': 'java', '.kt': 'kotlin', '.go': 'go', '.rs': 'rust', '.py': 'python', '.js': 'js', '.mjs': 'js', '.cjs': 'js', '.jsx': 'js', '.ts': 'ts', '.tsx': 'ts', '.mts': 'ts',
  '.lua': 'lua', '.hlsl': 'hlsl', '.hlsli': 'hlsl', '.glsl': 'glsl', '.vert': 'glsl', '.frag': 'glsl', '.comp': 'glsl', '.shader': 'hlsl', '.fx': 'hlsl',
  '.json': 'json', '.md': 'md', '.txt': 'text', '.toml': 'toml', '.yaml': 'yaml', '.yml': 'yaml', '.cmake': 'cmake', '.html': 'html', '.css': 'css', '.sql': 'sql', '.ps1': 'powershell', '.sh': 'sh', '.bat': 'bat', '.cmd': 'bat', '.xml': 'xml', '.ini': 'ini', '.uproject': 'json', '.uplugin': 'json', '.csproj': 'xml', '.vcxproj': 'xml', '.sln': 'text',
};
const SPECIAL: Record<string, string> = { 'cmakelists.txt': 'cmake', makefile: 'make', dockerfile: 'docker', 'package.json': 'json' };
export function fileLanguage(file:string){
  const base=path.basename(file).toLowerCase();
  return SPECIAL[base]??LANG[path.extname(base)]??'text';
}
const MAX_FILE = 512 * 1024;
const MAX_FILES = 20_000;
const CHUNK_LINES = 40;

type Sym = { name: string; kind: string; line: number; signature: string };
const RULES: Record<string, { re: RegExp; kind: string }[]> = {
  html:[{re:/\bid\s*=\s*["']([\w:-]+)["']/i,kind:'id'}],
  css:[{re:/^\s*[.#]([\w-]+)\b/,kind:'selector'}],
  json:[{re:/^\s*["]([^"]+)["]\s*:/,kind:'property'}],
  cpp: [
    { re: /^\s*(?:template\s*<[^>]*>\s*)?(class|struct|union)\s+(?:[A-Z_][A-Z0-9_]+\s+)?([A-Za-z_]\w*)\s*(?:final\s*)?[:{]/, kind: '$1' },
    { re: /^\s*enum\s+(?:class\s+|struct\s+)?([A-Za-z_]\w*)/, kind: 'enum' },
    { re: /^\s*namespace\s+([A-Za-z_][\w:]*)\s*\{/, kind: 'namespace' },
    { re: /^\s*#define\s+([A-Za-z_]\w*)/, kind: 'macro' },
    { re: /^\s*(?:using\s+([A-Za-z_]\w*)\s*=|typedef\s+.+?\b([A-Za-z_]\w*)\s*;)/, kind: 'type' },
    { re: /^(?!\s*(?:if|for|while|switch|return|else|do|case|catch)\b)\s*(?:[\w:<>,*&\s]+?\s+)?\**&?\s*((?:[A-Za-z_]\w*::)*~?[A-Za-z_]\w*)\s*\([^;]*\)\s*(?:const\s*)?(?:noexcept\s*)?(?:override\s*)?(?:\{|$)/, kind: 'function' },
  ],
  csharp: [
    { re: /^\s*(?:public|internal|private|protected|static|sealed|abstract|partial|\s)*\s*(class|struct|interface|enum|record)\s+([A-Za-z_]\w*)/, kind: '$1' },
    { re: /^\s*(?:public|private|protected|internal|static|virtual|override|async|\s)+[\w<>,\[\]?]+\s+([A-Za-z_]\w*)\s*\(/, kind: 'method' },
  ],
  java: [{ re: /^\s*(?:public|private|protected|static|final|abstract|\s)*\s*(class|interface|enum|record)\s+([A-Za-z_]\w*)/, kind: '$1' }, { re: /^\s*(?:public|private|protected|static|final|synchronized|\s)+[\w<>,\[\]]+\s+([a-z_]\w*)\s*\(/, kind: 'method' }],
  kotlin: [{ re: /^\s*(?:data\s+|sealed\s+|open\s+|abstract\s+)?(class|interface|object)\s+([A-Za-z_]\w*)/, kind: '$1' }, { re: /^\s*(?:private\s+|public\s+|internal\s+)?fun\s+(?:<[^>]+>\s*)?([A-Za-z_]\w*)/, kind: 'function' }],
  go: [{ re: /^func\s+(?:\([^)]*\)\s*)?([A-Za-z_]\w*)/, kind: 'function' }, { re: /^type\s+([A-Za-z_]\w*)\s+(struct|interface)/, kind: 'type' }],
  rust: [{ re: /^\s*(?:pub(?:\([^)]*\))?\s+)?(fn|struct|enum|trait|mod|type)\s+([A-Za-z_]\w*)/, kind: '$1' }, { re: /^\s*impl(?:<[^>]*>)?\s+(?:[\w:]+\s+for\s+)?([A-Za-z_]\w*)/, kind: 'impl' }],
  python: [{ re: /^\s*(class|def|async def)\s+([A-Za-z_]\w*)/, kind: '$1' }],
  js: [
    { re: /^\s*(?:export\s+)?(?:default\s+)?(?:async\s+)?function\*?\s+([A-Za-z_$][\w$]*)/, kind: 'function' },
    { re: /^\s*(?:export\s+)?(?:default\s+)?class\s+([A-Za-z_$][\w$]*)/, kind: 'class' },
    { re: /^\s*(?:export\s+)?const\s+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s*)?(?:\([^)]*\)|[A-Za-z_$][\w$]*)\s*=>/, kind: 'function' },
  ],
  lua: [{ re: /^\s*(?:local\s+)?function\s+([\w.:]+)/, kind: 'function' }],
  hlsl: [{ re: /^\s*(?:struct|cbuffer)\s+([A-Za-z_]\w*)/, kind: 'struct' }, { re: /^\s*[\w]+\d?\s+([A-Za-z_]\w*)\s*\([^;]*\)\s*(?::\s*\w+)?\s*(?:\{|$)/, kind: 'function' }],
};
RULES.c = RULES.cpp!;
RULES.ts = [
  ...RULES.js!,
  { re: /^\s*(?:export\s+)?(?:declare\s+)?(interface|type|enum)\s+([A-Za-z_$][\w$]*)/, kind: '$1' },
];
RULES.glsl = RULES.hlsl!;
const KEYWORDS = new Set(['if', 'for', 'while', 'switch', 'return', 'sizeof', 'catch', 'else', 'new', 'delete', 'throw', 'static_assert', 'decltype', 'alignas', 'defined']);

export function extractSymbols(lang: string, text: string): Sym[] {
  const rules = RULES[lang];
  if (!rules) return [];
  const out: Sym[] = [];
  const lines = text.split(/\r?\n/);
  let inBlockComment = false;
  for (let i = 0; i < lines.length && out.length < 2000; i++) {
    let l = lines[i]!;
    if (inBlockComment) {
      const e = l.indexOf('*/');
      if (e < 0) continue;
      l = l.slice(e + 2);
      inBlockComment = false;
    }
    if (/^\s*(\/\/|#(?!define)|--|\*)/.test(l) && !(lang === 'python' && /^\s*(def|class)/.test(l))) continue;
    if (/\/\*/.test(l) && !/\*\//.test(l)) inBlockComment = true;
    if (l.length > 400) continue;
    for (const r of rules) {
      const m = r.re.exec(l);
      if (!m) continue;
      const groups = m.slice(1).filter(Boolean);
      const name = r.kind === '$1' ? groups[1] : groups[0];
      if (!name || KEYWORDS.has(name)) continue;
      const kind = r.kind === '$1' ? groups[0]!.replace('async def', 'def') : r.kind;
      out.push({ name, kind, line: i + 1, signature: l.trim().slice(0, 160) });
      break;
    }
  }
  return out;
}

export function extractDeps(lang: string, text: string): string[] {
  const out = new Set<string>();
  const add = (s?: string) => s && out.size < 300 && out.add(s);
  if (lang === 'cpp' || lang === 'c' || lang === 'hlsl' || lang === 'glsl') for (const m of text.matchAll(/^\s*#\s*include\s*[<"]([^>"]+)[>"]/gm)) add(m[1]);
  if (lang === 'js' || lang === 'ts') for (const m of text.matchAll(/(?:import\s[^'"]*?from\s*|import\s*\(\s*|require\s*\(\s*|^\s*import\s+)['"]([^'"]+)['"]/gm)) add(m[1]);
  if (lang === 'python') for (const m of text.matchAll(/^\s*(?:from\s+([\w.]+)\s+import|import\s+([\w.]+))/gm)) add(m[1] ?? m[2]);
  if (lang === 'csharp') for (const m of text.matchAll(/^\s*using\s+([\w.]+)\s*;/gm)) add(m[1]);
  if (lang === 'go') for (const m of text.matchAll(/^\s*(?:import\s+)?"([\w./-]+)"/gm)) add(m[1]);
  if (lang === 'rust') for (const m of text.matchAll(/^\s*(?:use|mod)\s+([\w:]+)/gm)) add(m[1]);
  if (lang === 'java') for (const m of text.matchAll(/^\s*import\s+(?:static\s+)?([\w.*]+);/gm)) add(m[1]);
  if (lang === 'html') for (const m of text.matchAll(/<(?:script|link)\b[^>]*\b(?:src|href)=["']([^'"]+)["']/gi)) add(m[1]);
  if (lang === 'css') for (const m of text.matchAll(/@import\s+(?:url\()?["']([^'"]+)/g)) add(m[1]);
  if (lang === 'json') {
    try {
      const pkg=JSON.parse(text);
      for(const deps of [pkg?.dependencies,pkg?.devDependencies,pkg?.peerDependencies])
        if(deps && typeof deps==='object')for(const name of Object.keys(deps))add(name);
    }catch { /* Incomplete JSON is still available for inspection. */ }
  }
  if (lang === 'lua') for (const m of text.matchAll(/require\s*\(?\s*['"]([^'"]+)['"]/g)) add(m[1]);
  return [...out];
}

export interface IndexStats { files: number; indexed: number; unchanged: number; removed: number; skipped: number; symbols: number; ms: number; truncated: boolean }

export class ProjectIndexer {
  private running = new Map<string, Promise<IndexStats>>();
  constructor(private db: DB) {}

  status(projectId: string) {
    const f = this.db.prepare('SELECT COUNT(*) AS n, COALESCE(SUM(lines),0) AS lines, MAX(mtime) AS newest FROM index_files WHERE project_id = ?').get(projectId) as { n: number; lines: number; newest: number | null };
    const s = this.db.prepare('SELECT COUNT(*) AS n FROM index_symbols WHERE project_id = ?').get(projectId) as { n: number };
    const langs = this.db.prepare('SELECT lang, COUNT(*) AS n FROM index_files WHERE project_id = ? GROUP BY lang ORDER BY n DESC LIMIT 12').all(projectId) as { lang: string; n: number }[];
    return { files: Number(f.n), lines: Number(f.lines), symbols: Number(s.n), languages: langs.map((l) => ({ lang: l.lang, files: Number(l.n) })), running: this.running.has(projectId) };
  }

  /** Incremental: files whose size and mtime did not change are not re-read. */
  index(projectId: string, root: Workspace | string): Promise<IndexStats> {
    const cur = this.running.get(projectId);
    if (cur) return cur;
    const p = this.run(projectId, root).finally(() => this.running.delete(projectId));
    this.running.set(projectId, p);
    return p;
  }

  private async run(projectId: string, root: Workspace | string): Promise<IndexStats> {
    const t0 = Date.now();
    const first = typeof root === 'string' ? new Workspace(root) : root;
    let truncated = false;
    const files = [];
    for (const ws of first.roots) {
      const listed = await ws.list('.', 12, MAX_FILES + 1);
      if (listed.length > MAX_FILES) truncated = true;
      for (const f of listed.slice(0, MAX_FILES)) {
        if (f.type === 'file' && !f.path.split('/').some((s) => IGNORED_DIRS.has(s)))
          files.push({ ...f, ws, ...ws.describe(f.path) });
      }
    }
    const known = new Map((this.db.prepare('SELECT path, size, mtime FROM index_files WHERE project_id = ?').all(projectId) as { path: string; size: number; mtime: number }[]).map((r) => [r.path, r]));
    const stats: IndexStats = { files: 0, indexed: 0, unchanged: 0, removed: 0, skipped: 0, symbols: 0, ms: 0, truncated };
    const seen = new Set<string>();
    const del = (rel: string) => {
      this.db.prepare('DELETE FROM index_files WHERE project_id = ? AND path = ?').run(projectId, rel);
      this.db.prepare('DELETE FROM index_symbols WHERE project_id = ? AND path = ?').run(projectId, rel);
      this.db.prepare('DELETE FROM index_deps WHERE project_id = ? AND path = ?').run(projectId, rel);
      this.db.prepare('DELETE FROM index_chunks WHERE project_id = ? AND path = ?').run(projectId, rel);
    };
    const batch: (() => void)[] = [];
    const flush = () => {
      first.check();
      if (!batch.length) return;
      tx(this.db, () => batch.splice(0).forEach((f) => f()));
    };
    for (const f of files) {
      const { ws, relativePath } = f;
      ws.check();
      const base = path.basename(relativePath).toLowerCase();
      const lang = SPECIAL[base] ?? LANG[path.extname(base)];
      if (!lang || (f.size ?? 0) > MAX_FILE) {
        stats.skipped++;
        continue;
      }
      let abs: string;
      try {
        abs = ws.resolve(relativePath, { mustExist: true });
      } catch {
        stats.skipped++;
        continue;
      }
      const st = await fsp.stat(abs).catch(() => null);
      if (!st?.isFile()) continue;
      seen.add(f.path);
      stats.files++;
      const k = known.get(f.path);
      if (k && k.size === st.size && k.mtime === Math.floor(st.mtimeMs)) {
        stats.unchanged++;
        continue;
      }
      const buf = await fsp.readFile(abs).catch(() => null);
      if (!buf || buf.subarray(0, 8000).includes(0)) {
        stats.skipped++;
        continue;
      }
      const text = buf.toString('utf8');
      const lines = text.split(/\r?\n/);
      const syms = extractSymbols(lang, text);
      const deps = extractDeps(lang, text);
      stats.indexed++;
      stats.symbols += syms.length;
      const rel = f.path;
      batch.push(() => {
        del(rel);
        this.db.prepare('INSERT INTO index_files (project_id, path, lang, size, mtime, lines) VALUES (?, ?, ?, ?, ?, ?)').run(projectId, rel, lang, st.size, Math.floor(st.mtimeMs), lines.length);
        const iS = this.db.prepare('INSERT INTO index_symbols (project_id, path, name, kind, line, signature) VALUES (?, ?, ?, ?, ?, ?)');
        for (const s of syms) iS.run(projectId, rel, s.name, s.kind, s.line, s.signature);
        const iD = this.db.prepare('INSERT INTO index_deps (project_id, path, target, resolved) VALUES (?, ?, ?, ?)');
        for (const d of deps) iD.run(projectId, rel, d, resolveDep(ws, relativePath, d));
        const iC = this.db.prepare('INSERT INTO index_chunks (project_id, path, start_line, content) VALUES (?, ?, ?, ?)');
        for (let i = 0; i < lines.length; i += CHUNK_LINES) iC.run(projectId, rel, i + 1, lines.slice(i, i + CHUNK_LINES).join('\n'));
      });
      if (batch.length >= 50) flush();
    }
    flush();
    const gone = [...known.keys()].filter((p) => !seen.has(p));
    if (gone.length) tx(this.db, () => gone.forEach(del));
    stats.removed = gone.length;
    stats.ms = Date.now() - t0;
    return stats;
  }

  clear(projectId: string) {
    for (const t of ['index_files', 'index_symbols', 'index_deps', 'index_chunks']) this.db.prepare(`DELETE FROM ${t} WHERE project_id = ?`).run(projectId);
  }

  symbols(projectId: string, q: string, limit = 50) {
    const like = `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    return this.db
      .prepare(`SELECT path, name, kind, line, signature FROM index_symbols WHERE project_id = ? AND name LIKE ? ESCAPE '\\' ORDER BY (name = ?) DESC, length(name), name LIMIT ?`)
      .all(projectId, like, q, limit) as { path: string; name: string; kind: string; line: number; signature: string }[];
  }

  fileSymbols(projectId: string, rel: string) {
    return this.db.prepare('SELECT path, name, kind, line, signature FROM index_symbols WHERE project_id = ? AND path = ? ORDER BY line').all(projectId, rel) as { path: string; name: string; kind: string; line: number; signature: string }[];
  }

  deps(projectId: string, rel: string) {
    const out = this.db.prepare('SELECT target, resolved FROM index_deps WHERE project_id = ? AND path = ?').all(projectId, rel) as { target: string; resolved: string | null }[];
    const usedBy = this.db.prepare('SELECT DISTINCT path FROM index_deps WHERE project_id = ? AND resolved = ? LIMIT 200').all(projectId, rel) as { path: string }[];
    return { imports: out, importedBy: usedBy.map((u) => u.path) };
  }

  /** Most relevant chunks for a question (FTS5 bm25), for chat context. */
  search(projectId: string, query: string, limit = 8) {
    const terms = [...new Set((query.toLowerCase().match(/[\p{L}\p{N}_]{3,}/gu) ?? []).slice(0, 12))];
    if (!terms.length) return [];
    const match = terms.map((t) => `"${t.replace(/"/g, '')}"`).join(' OR ');
    try {
      return this.db
        .prepare('SELECT path, start_line AS line, content, bm25(index_chunks) AS score FROM index_chunks WHERE index_chunks MATCH ? AND project_id = ? ORDER BY score LIMIT ?')
        .all(match, projectId, limit) as { path: string; line: number; content: string; score: number }[];
    } catch {
      return [];
    }
  }

  /** Project summary built from the index (no model involved). */
  summary(projectId: string) {
    const st = this.status(projectId);
    const topDirs = this.db.prepare("SELECT CASE WHEN instr(path, '/') > 0 THEN substr(path, 1, instr(path, '/') - 1) ELSE '.' END AS dir, COUNT(*) AS n FROM index_files WHERE project_id = ? GROUP BY dir ORDER BY n DESC LIMIT 10").all(projectId) as { dir: string; n: number }[];
    const hubs = this.db.prepare('SELECT resolved AS path, COUNT(*) AS n FROM index_deps WHERE project_id = ? AND resolved IS NOT NULL GROUP BY resolved ORDER BY n DESC LIMIT 8').all(projectId) as { path: string; n: number }[];
    const ext = this.db.prepare('SELECT target, COUNT(*) AS n FROM index_deps WHERE project_id = ? AND resolved IS NULL GROUP BY target ORDER BY n DESC LIMIT 12').all(projectId) as { target: string; n: number }[];
    const types = this.db.prepare("SELECT kind, COUNT(*) AS n FROM index_symbols WHERE project_id = ? GROUP BY kind ORDER BY n DESC").all(projectId) as { kind: string; n: number }[];
    return { ...st, topDirs: topDirs.map((d) => ({ dir: d.dir, files: Number(d.n) })), mostIncluded: hubs.map((h) => ({ path: h.path, by: Number(h.n) })), external: ext.map((e) => ({ name: e.target, uses: Number(e.n) })), symbolKinds: types.map((t) => ({ kind: t.kind, count: Number(t.n) })) };
  }
}

/** Resolves a relative include/import to a project file when it exists; external ones stay null. */
function resolveDep(ws: Workspace, from: string, target: string): string | null {
  if (!/^[.\w]/.test(target) || target.includes('\0')) return null;
  const dir = path.posix.dirname(from);
  const base = target.startsWith('.') ? [path.posix.join(dir, target)] : [path.posix.join(dir, target), target];
  const cands = base.flatMap((c) => (/\.m?js$/.test(c) ? [c, c.replace(/\.m?js$/, '.ts'), c.replace(/\.m?js$/, '.tsx')] : [c]));
  for (const c of cands) {
    for (const ext of ['', '.ts', '.tsx', '.js', '.mjs', '.py', '/index.ts', '/index.js', '.h', '.hpp']) {
      const rel = path.posix.normalize(c + ext);
      if (rel.startsWith('..')) continue;
      try {
        if (fs.statSync(ws.resolve(rel, { mustExist: true })).isFile()) return ws.describe(rel).path;
      } catch {
        /* next */
      }
    }
  }
  return null;
}
