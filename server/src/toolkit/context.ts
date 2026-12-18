import path from 'node:path';
import { IGNORED_DIRS, type Workspace } from '../projects/workspace.js';

/**
 * Project context engine: a compact, budgeted description of a project built
 * from the real files (manifests, build configs, entry points, imports), so a
 * small local model can orient itself without loading the whole repository.
 */
const MANIFESTS: Record<string, string> = {
  'package.json': 'Node.js / npm',
  'tsconfig.json': 'TypeScript',
  'vite.config.ts': 'Vite',
  'vite.config.js': 'Vite',
  'CMakeLists.txt': 'CMake (C/C++)',
  'Makefile': 'Make',
  'meson.build': 'Meson',
  'pyproject.toml': 'Python (pyproject)',
  'requirements.txt': 'Python (pip)',
  'setup.py': 'Python (setuptools)',
  'Cargo.toml': 'Rust (Cargo)',
  'go.mod': 'Go modules',
  'pom.xml': 'Java (Maven)',
  'build.gradle': 'Gradle',
  'build.gradle.kts': 'Gradle (Kotlin)',
  'composer.json': 'PHP (Composer)',
  'Gemfile': 'Ruby (Bundler)',
  'vcpkg.json': 'vcpkg (C/C++)',
  'conanfile.txt': 'Conan (C/C++)',
  'index.html': 'HTML',
  'Dockerfile': 'Docker',
};
const EXT_LANG: Record<string, string> = {
  '.ts': 'TypeScript', '.tsx': 'TypeScript/React', '.js': 'JavaScript', '.jsx': 'JavaScript/React', '.mjs': 'JavaScript', '.cjs': 'JavaScript',
  '.py': 'Python', '.c': 'C', '.h': 'C/C++ header', '.cpp': 'C++', '.cc': 'C++', '.cxx': 'C++', '.hpp': 'C++ header', '.cs': 'C#', '.java': 'Java',
  '.kt': 'Kotlin', '.rs': 'Rust', '.go': 'Go', '.php': 'PHP', '.rb': 'Ruby', '.swift': 'Swift', '.lua': 'Lua', '.html': 'HTML', '.css': 'CSS',
  '.scss': 'SCSS', '.vue': 'Vue', '.svelte': 'Svelte', '.json': 'JSON', '.md': 'Markdown', '.sql': 'SQL', '.sh': 'Shell', '.ps1': 'PowerShell',
  '.glsl': 'GLSL', '.hlsl': 'HLSL', '.uproject': 'Unreal', '.uplugin': 'Unreal', '.gd': 'GDScript', '.xml': 'XML', '.yaml': 'YAML', '.yml': 'YAML',
};
const ENTRY = /(^|\/)(main|index|app|server|program|game)\.(c|cc|cpp|cxx|cs|go|rs|py|js|mjs|ts|tsx|jsx|java|kt|html)$|(^|\/)__main__\.py$|(^|\/)src\/lib\.rs$|(^|\/)Program\.cs$/i;
const EXTRA_SKIP = new Set(['.git', 'node_modules']);

export interface Overview {
  root: string;
  files: number;
  dirs: number;
  bytes: number;
  languages: { lang: string; files: number; bytes: number }[];
  stack: string[];
  manifests: { path: string; kind: string; summary: string }[];
  entryPoints: string[];
  topDirs: { path: string; files: number }[];
  relations: { from: string; to: string[] }[];
  truncated: boolean;
}

async function manifestSummary(ws: Workspace, rel: string, name: string): Promise<string> {
  try {
    const f = await ws.read(rel, 256 * 1024);
    const t = f.content;
    if (name === 'package.json') {
      const j = JSON.parse(t) as Record<string, Record<string, string> | string | undefined>;
      const deps = Object.keys((j.dependencies as Record<string, string>) ?? {});
      const dev = Object.keys((j.devDependencies as Record<string, string>) ?? {});
      const scripts = Object.entries((j.scripts as Record<string, string>) ?? {}).map(([k, v]) => `${k}: ${v}`);
      return [`name=${j.name ?? '?'}`, j.main ? `main=${j.main}` : '', deps.length ? `deps: ${deps.slice(0, 25).join(', ')}` : '', dev.length ? `devDeps: ${dev.slice(0, 15).join(', ')}` : '', scripts.length ? `scripts: ${scripts.slice(0, 10).join('; ')}` : ''].filter(Boolean).join(' | ');
    }
    if (name === 'CMakeLists.txt') {
      const pick = (re: RegExp) => [...t.matchAll(re)].map((m) => m[1]!.trim().replace(/\s+/g, ' ')).slice(0, 10);
      return [`project: ${pick(/project\s*\(([^)]*)\)/gi).join('; ')}`, `targets: ${pick(/add_(?:executable|library)\s*\(([^)]*)\)/gi).join('; ')}`, `packages: ${pick(/find_package\s*\(([^)]*)\)/gi).join('; ')}`, `standard: ${pick(/CMAKE_CXX_STANDARD\s+(\d+)/gi).join(',')}`].filter((x) => !/: $/.test(x)).join(' | ');
    }
    if (name === 'requirements.txt') return t.split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('#')).slice(0, 30).join(', ');
    return t.split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('#') && !l.startsWith('//')).slice(0, 12).join(' ⏎ ').slice(0, 600);
  } catch (e) {
    return `(не прочитан: ${(e as Error).message})`;
  }
}

/** Local imports of a source file, resolved to workspace paths where possible. */
function localImports(file: string, text: string, all: Set<string>): string[] {
  const dir = path.posix.dirname(file);
  const specs = new Set<string>();
  for (const m of text.matchAll(/(?:import\s[^'"]*?from\s*|import\s*\(|require\s*\(|export\s[^'"]*?from\s*)['"](\.[^'"]+)['"]/g)) specs.add(m[1]!);
  for (const m of text.matchAll(/#include\s+"([^"]+)"/g)) specs.add(m[1]!.startsWith('.') ? m[1]! : `./${m[1]!}`);
  for (const m of text.matchAll(/<script[^>]+src=["']([^"':]+)["']/g)) specs.add(m[1]!.startsWith('.') || m[1]!.startsWith('/') ? m[1]! : `./${m[1]!}`);
  for (const m of text.matchAll(/<link[^>]+href=["']([^"':]+\.css)["']/g)) specs.add(m[1]!.startsWith('.') ? m[1]! : `./${m[1]!}`);
  for (const m of text.matchAll(/^\s*from\s+(\.+[\w.]*)\s+import/gm)) specs.add(m[1]!.replace(/^\.(?=\w)/, './').replace(/\./g, '/').replace(/^\/+/, './'));
  const out: string[] = [];
  for (const s of specs) {
    const base = path.posix.normalize(path.posix.join(dir, s.replace(/^\//, '')));
    const cands = [base, ...['.ts', '.tsx', '.js', '.jsx', '.mjs', '.py', '.h', '.hpp', '.css'].map((e) => base.replace(/\.js$/, '') + e), `${base}/index.ts`, `${base}/index.js`, `${base}/__init__.py`];
    const hit = cands.find((c) => all.has(c));
    if (hit && hit !== file) out.push(hit);
  }
  return [...new Set(out)];
}

export async function projectOverview(ws: Workspace, opts: { maxFiles?: number; relationFiles?: number } = {}): Promise<Overview> {
  const maxFiles = opts.maxFiles ?? 20_000;
  const entries = await ws.list('.', 12, maxFiles);
  const files = entries.filter((e) => e.type === 'file' && !e.path.split('/').some((s) => IGNORED_DIRS.has(s) || EXTRA_SKIP.has(s)));
  const dirs = entries.filter((e) => e.type === 'dir' && !e.path.split('/').some((s) => IGNORED_DIRS.has(s)));
  const langs = new Map<string, { files: number; bytes: number }>();
  let bytes = 0;
  for (const f of files) {
    bytes += f.size ?? 0;
    const lang = EXT_LANG[path.extname(f.path).toLowerCase()];
    if (!lang) continue;
    const l = langs.get(lang) ?? { files: 0, bytes: 0 };
    l.files++;
    l.bytes += f.size ?? 0;
    langs.set(lang, l);
  }
  const manifests: Overview['manifests'] = [];
  const stack = new Set<string>();
  for (const f of files) {
    const name = path.posix.basename(f.path);
    const depth = f.path.split('/').length;
    const kind = MANIFESTS[name] ?? (/\.(sln|vcxproj|csproj|uproject)$/i.test(name) ? `Visual Studio / ${path.extname(name).slice(1)}` : undefined);
    if (!kind || depth > 3 || manifests.length >= 15) continue;
    stack.add(kind);
    manifests.push({ path: f.path, kind, summary: await manifestSummary(ws, f.path, name) });
  }
  const set = new Set(files.map((f) => f.path));
  const entryPoints = files.filter((f) => ENTRY.test(f.path) && f.path.split('/').length <= 4).map((f) => f.path).slice(0, 15);
  const top = new Map<string, number>();
  for (const f of files) {
    const seg = f.path.includes('/') ? f.path.split('/')[0]! : '.';
    top.set(seg, (top.get(seg) ?? 0) + 1);
  }
  // Relations: local imports of entry points and the largest source files, within a small read budget.
  const src = files.filter((f) => /\.(ts|tsx|js|jsx|mjs|py|c|cc|cpp|h|hpp|html)$/i.test(f.path) && (f.size ?? 0) < 300_000);
  const pick = [...new Set([...entryPoints, ...src.sort((a, b) => (b.size ?? 0) - (a.size ?? 0)).map((f) => f.path)])].slice(0, opts.relationFiles ?? 25);
  const relations: Overview['relations'] = [];
  for (const p of pick) {
    try {
      const text = (await ws.read(p)).content;
      const to = localImports(p, text, set);
      if (to.length) relations.push({ from: p, to: to.slice(0, 12) });
    } catch {
      /* unreadable */
    }
  }
  return {
    root: path.basename(ws.root),
    files: files.length,
    dirs: dirs.length,
    bytes,
    languages: [...langs.entries()].map(([lang, v]) => ({ lang, ...v })).sort((a, b) => b.bytes - a.bytes).slice(0, 10),
    stack: [...stack],
    manifests,
    entryPoints,
    topDirs: [...top.entries()].map(([p, n]) => ({ path: p, files: n })).sort((a, b) => b.files - a.files).slice(0, 15),
    relations,
    truncated: entries.length >= maxFiles,
  };
}

export function overviewText(o: Overview, maxChars = 6000): string {
  const kb = (n: number) => (n > 1048576 ? `${(n / 1048576).toFixed(1)} МБ` : `${Math.ceil(n / 1024)} КБ`);
  const lines = [
    `Проект «${o.root}»: ${o.files} файлов, ${o.dirs} папок, ${kb(o.bytes)}${o.truncated ? ' (список обрезан)' : ''}.`,
    o.stack.length ? `Стек: ${o.stack.join(', ')}.` : 'Сборочные манифесты не найдены.',
    o.languages.length ? `Языки: ${o.languages.map((l) => `${l.lang} ${l.files} ф.`).join(', ')}.` : '',
    o.entryPoints.length ? `Точки входа: ${o.entryPoints.join(', ')}.` : 'Явных точек входа не найдено.',
    `Папки верхнего уровня: ${o.topDirs.map((d) => `${d.path} (${d.files})`).join(', ')}.`,
    ...o.manifests.map((m) => `• ${m.path} [${m.kind}]: ${m.summary}`),
    o.relations.length ? 'Связи (локальные импорты):' : '',
    ...o.relations.map((r) => `  ${r.from} → ${r.to.join(', ')}`),
  ].filter(Boolean);
  const text = lines.join('\n');
  return text.length > maxChars ? `${text.slice(0, maxChars)}\n… [обзор обрезан под контекст модели]` : text;
}

/** Metadata only. Count directory entries while walking, then report completed roots. */
export async function analyzeWorkspace(ws: Workspace, job: import('../services/jobs.js').JobCtx) {
  const summaries: string[] = [];
  for (const root of ws.roots) {
    const entries = await root.list('.', Number.MAX_SAFE_INTEGER, Infinity, {
      signal: job.signal,
      progress: (count) => job.progress(summaries.length / ws.roots.length, `[${root.rootName}] ${count} файлов и папок`),
    });
    const counts = new Map<string, number>();
    const keys: string[] = [];
    let files = 0;
    for (const e of entries) {
      if (e.type !== 'file') continue;
      files++;
      const lang = EXT_LANG[path.extname(e.path).toLowerCase()];
      if (lang) counts.set(lang, (counts.get(lang) ?? 0) + 1);
      const name = path.posix.basename(e.path);
      if (Object.hasOwn(MANIFESTS, name) || ENTRY.test(e.path) || /^(README\b|.*\.(sln|vcxproj|uproject)$)/i.test(name)) keys.push(e.path);
    }
    const languages = [...counts].sort((a, b) => b[1] - a[1]).slice(0, 10).map(([lang, n]) => `${lang} × ${n}`);
    summaries.push(`[${root.rootName}] ${files} файлов\n${languages.join(', ')}\n${keys.sort((a, b) => a.length - b.length).slice(0, 12).join(', ')}`);
    job.progress(summaries.length / ws.roots.length, `${summaries.length} / ${ws.roots.length}`);
  }
  return summaries.join('\n\n');
}
