import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import type { ToolDefinition } from '../ollama/types.js';
import { privateFile, privateExclusions, IGNORED_DIRS, WorkspaceError, type Workspace } from '../projects/workspace.js';
import { classify as classifyCommand, git, runCommand, type Risk } from '../agent/tools.js';
import { computeMetrics,diagnoseLog } from '../agent/analysis.js';
import { unifiedDiff } from '../lib/diff.js';
import { redact } from '../lib/redact.js';
import type { FileHistory } from './history.js';
import {fileLanguage,extractDeps,extractSymbols} from '../projects/indexer.js';
import { projectOverview, overviewText } from './context.js';
import { makeDocx, makePdf, makeXlsx, parseTable } from './docgen.js';
import { zip } from './zip.js';

/**
 * The shared, model-independent tool set. Every model that reports the
 * "tools" capability gets the same definitions; every call is validated with
 * zod, classified for risk, and executed here against a Workspace that
 * cannot be escaped. Results are always the real outcome of the operation.
 */
export interface ToolScope {
  ws: Workspace;
  kind: 'chat' | 'project';
  label: string;
  projectId?: string;
  conversationId?: string;
  allowCommands: boolean;
  strictArgs?:boolean;
  buildCommands: string[];
}

export type ArtifactKind = 'web' | 'code' | 'document' | 'spreadsheet' | 'image' | 'archive' | 'data' | 'text' | 'other';
export interface Artifact {
  path: string;
  name: string;
  ext: string;
  size: number;
  mime: string;
  kind: ArtifactKind;
  op: 'create' | 'modify' | 'delete' | 'move';
  previewable: boolean;
}
export interface Change {
  path: string;
  before: string | null;
  after: string | null;
}
export interface ToolOutcome {
  ok: boolean;
  output: string;
  artifacts: Artifact[];
  changes: Change[];
}
export interface RunCtx {
  scope: ToolScope;
  signal: AbortSignal;
  history: FileHistory;
  /** Max characters of output returned to the model (derived from its context window). */
  approved?: boolean;
  outputBudget: number;
}
interface ToolSpec<A = Record<string, unknown>> {
  name: string;
  group: 'read' | 'write' | 'document' | 'command' | 'git';
  def: ToolDefinition;
  schema: z.ZodType<A>;
  risk(args: A, scope: ToolScope): { risk: Risk; reason: string };
  preview?(args: A, scope: ToolScope): Promise<{ diff?: string; newFile?: boolean; command?: string }>;
  run(args: A, ctx: RunCtx): Promise<Omit<ToolOutcome, 'ok'> & { ok?: boolean }>;
}

const MIME: Record<string, [string, ArtifactKind]> = {
  '.html': ['text/html', 'web'], '.htm': ['text/html', 'web'], '.css': ['text/css', 'web'], '.js': ['text/javascript', 'code'], '.mjs': ['text/javascript', 'code'],
  '.ts': ['text/plain', 'code'], '.tsx': ['text/plain', 'code'], '.jsx': ['text/plain', 'code'], '.py': ['text/x-python', 'code'], '.c': ['text/x-c', 'code'],
  '.h': ['text/x-c', 'code'], '.cpp': ['text/x-c++', 'code'], '.hpp': ['text/x-c++', 'code'], '.cc': ['text/x-c++', 'code'], '.cs': ['text/plain', 'code'],
  '.java': ['text/plain', 'code'], '.rs': ['text/plain', 'code'], '.go': ['text/plain', 'code'], '.sh': ['text/plain', 'code'], '.ps1': ['text/plain', 'code'],
  '.bat': ['text/plain', 'code'], '.cmd': ['text/plain', 'code'], '.json': ['application/json', 'data'], '.xml': ['application/xml', 'data'], '.yaml': ['text/yaml', 'data'],
  '.yml': ['text/yaml', 'data'], '.toml': ['text/plain', 'data'], '.csv': ['text/csv', 'spreadsheet'], '.md': ['text/markdown', 'text'], '.txt': ['text/plain', 'text'],
  '.svg': ['image/svg+xml', 'image'], '.png': ['image/png', 'image'], '.jpg': ['image/jpeg', 'image'], '.jpeg': ['image/jpeg', 'image'], '.gif': ['image/gif', 'image'],
  '.webp': ['image/webp', 'image'], '.pdf': ['application/pdf', 'document'], '.zip': ['application/zip', 'archive'],
  '.docx': ['application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'document'],
  '.xlsx': ['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'spreadsheet'],
};
export function mimeOf(p: string): { mime: string; kind: ArtifactKind } {
  const m = MIME[path.extname(p).toLowerCase()];
  return m ? { mime: m[0], kind: m[1] } : { mime: 'application/octet-stream', kind: 'other' };
}
const PREVIEWABLE = new Set(['web', 'code', 'text', 'data', 'image', 'document', 'spreadsheet', 'archive']);

export function artifactFor(ws: Workspace, rel: string, op: Artifact['op']): Artifact {
  const abs = ws.resolve(rel);
  const p = ws.rel(abs);
  const size = op === 'delete' || !fs.existsSync(abs) ? 0 : fs.statSync(abs).size;
  const { mime, kind } = mimeOf(p);
  return { path: p, name: path.posix.basename(p), ext: path.extname(p).slice(1).toLowerCase(), size, mime, kind, op, previewable: op !== 'delete' && PREVIEWABLE.has(kind) };
}

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n)}\n… [обрезано: ещё ${s.length - n} символов. Читай частями через start_line/end_line]` : s);
const str = (d: string) => z.string().describe(d);
const relPath = z.string().min(1).max(1024);

/** Write text or bytes through history (previous version is kept) and the workspace checks. */
async function put(ctx: RunCtx, rel: string, data: string | Buffer, label: string,expected?:string|null): Promise<{ change: Change; artifact: Artifact; created: boolean }> {
  const { ws } = ctx.scope;
  ws.assertWritable(rel);
  const abs = ws.resolve(rel);
  if (fs.existsSync(abs) && fs.statSync(abs).isDirectory()) throw new WorkspaceError('invalid', `${rel} — это папка`);
  const existed = fs.existsSync(abs);
  const before = existed ? await readTextOrNull(abs) : null;
  ctx.history.snapshot(ws, rel, 'ai', label, ctx.scope.conversationId);
  await fsp.mkdir(path.dirname(abs), { recursive: true });
  ws.resolve(rel); // re-check after mkdir (a junction could have appeared)
  ctx.signal.throwIfAborted();
  if(expected!==undefined && typeof data==='string')await ws.write(rel,data,expected);
  else await ws.replace(rel, abs, data);
  const after = typeof data === 'string' ? data : null;
  return { change: { path: ws.rel(abs), before, after }, artifact: artifactFor(ws, rel, existed ? 'modify' : 'create'), created: !existed };
}
async function readTextOrNull(abs: string): Promise<string | null> {
  const st = await fsp.stat(abs);
  if (st.size > 2 * 1024 * 1024) return null;
  const b = await fsp.readFile(abs);
  return b.subarray(0, 8192).includes(0) ? null : b.toString('utf8');
}
function globRe(pattern: string): RegExp {
  const p = pattern.replace(/\\/g, '/');
  if (!/[*?]/.test(p)) return new RegExp(p.replace(/[.+^${}()|[\]]/g, '\\$&'), 'i');
  const re = p
    .split('**')
    .map((part) => part.replace(/[.+^${}()|[\]]/g, '\\$&').replace(/\*/g, '[^/]*').replace(/\?/g, '[^/]'))
    .join('.*');
  return new RegExp(`(^|/)${re}$`, 'i');
}
const ok = (output: string, extra: Partial<ToolOutcome> = {}) => ({ output, artifacts: [], changes: [], ...extra });
const safeR = { risk: 'safe' as Risk, reason: 'только чтение' };
const routine = (reason: string) => ({ risk: 'routine' as Risk, reason });

const T = (name: string, description: string, properties: Record<string, unknown>, required: string[] = []): ToolDefinition => ({
  type: 'function',
  function: { name, description, parameters: { type: 'object', required, properties } },
});
const P = (description: string, type = 'string') => ({ type, description });

const analysisOnly = new Set(['inspect_source','diagnose_log','read_perf_log', 'compute_metrics', 'compare_builds', 'propose_patch', 'apply_patch', 'run_build']);
const patchSchema = z.object({ path: relPath, old_text: z.string().min(1).max(50000), new_text: z.string().max(50000) });
type Patch = z.infer<typeof patchSchema> & { expectedSha?: string };

async function patchPreview(ws: Workspace, a: Patch) {
  const before = await ws.read(a.path);
  const after = applyEdits(before.content, [a]).text;
  const diff = unifiedDiff(before.content, after, `[${ws.rootName}] ${before.path}`);
  if (!diff || diff.length > 60000 || !diff.includes('@@ -')) throw new Error('Нужна небольшая правка с полным предпросмотром');
  return { before, after, diff };
}

const SPECS: ToolSpec<any>[] = [
  {
    name:'inspect_source',group:'read',
    def:T('inspect_source','List symbols with line numbers and dependencies in one file. Optional symbol filter.',{path:P('File'),symbol:P('Symbol name')},['path']),
    schema:z.object({path:relPath,symbol:z.string().max(128).optional()}),
    risk:()=>safeR,
    async run(a,{scope:{ws},outputBudget}){
      const file=await ws.read(a.path,512*1024);
      const lang=fileLanguage(file.path);
      const symbols=extractSymbols(lang,file.content).filter(s=>!a.symbol||s.name.toLowerCase().includes(a.symbol.toLowerCase()));
      return ok(JSON.stringify({path:file.path,lang,dependencies:extractDeps(lang,file.content),symbols:symbols.slice(0,100)}).slice(0,outputBudget));
    },
  },
  ...['propose_patch', 'apply_patch'].map((name): ToolSpec<Patch> => ({
    name, group: 'write',
    def: T(name, name === 'propose_patch' ? 'Preview an exact replacement without writing.' : 'Request approval for a single exact replacement with a diff.',
      { path: P('File'), old_text: P('Unique text'), new_text: P('Replacement') }, ['path', 'old_text', 'new_text']),
    schema: patchSchema,
    risk: () => name === 'propose_patch' ? safeR : { risk: 'elevated', reason: 'Применить правку после просмотра диффа' },
    async preview(a, scope) {
      const { before, diff } = await patchPreview(scope.ws, a);
      a.expectedSha = before.sha256;
      return { diff };
    },
    async run(a, ctx) {
      const { ws } = ctx.scope;
      const { before, after, diff } = await patchPreview(ws, a);
      if (name === 'propose_patch') return ok(diff);
      if (!ctx.approved || !a.expectedSha || a.expectedSha !== before.sha256) throw new Error('Требуется подтверждение актуального диффа');
      ctx.history.snapshot(ws, before.path, 'ai', name, ctx.scope.conversationId);
      ctx.signal.throwIfAborted();
      await ws.write(before.path, after, a.expectedSha);
      return ok(`Изменён [${ws.rootName}] ${before.path}`, {
        changes: [{ path: before.path, before: before.content, after }], artifacts: [artifactFor(ws, before.path, 'modify')],
      });
    },
  })),
  ...['diagnose_log','read_perf_log', 'compute_metrics', 'compare_builds'].map((name): ToolSpec<any> => ({
    name, group: 'read',
    def: T(name, name==='diagnose_log'?'Extract cited engine, D3D11/12, Vulkan, shader, CPU, GPU, RAM, VRAM, crash and stack evidence from text.':name === 'compare_builds' ? 'Compare measured before and after game frametime CSV files.' : 'Read measured game telemetry from a workspace file.',
      { path: P('Log path (before)'), ...(name === 'compare_builds' ? { after: P('After log path'), afterRootId: P('Optional second root ID'), afterRootName: P('Optional second root name') } : {}) },
      name === 'compare_builds' ? ['path', 'after'] : ['path']),
    schema: name === 'compare_builds' ? z.object({ path: relPath, after: relPath, afterRootId: z.string().optional(), afterRootName: z.string().optional() }) : z.object({ path: relPath }),
    risk: () => safeR,
    async run(a, { scope: { ws }, outputBudget }) {
      const f = await ws.read(a.path, 16 * 1024 * 1024);
      if(name==='diagnose_log'){
        const report=diagnoseLog(f.content);
        return ok(report.findings.flatMap(item=>item.samples.length?item.samples.map(s=>'['+ws.rootName+'] '+f.path+':'+s.line+': FACT '+item.kind+' · '+s.text):[item.kind+' · NO_DATA']).concat(report.hypotheses,report.truncated?['Partial scan']:[]).join('\n'));
      }
      const lines = f.content.split(/\r?\n/);
      const raw = f.content.slice(0, Math.max(0, outputBudget - 200));
      const header = `[${ws.rootName}] ${f.path} (lines 1–${name === 'read_perf_log' ? raw.split(/\r?\n/).length : lines.length})`;
      if (name === 'read_perf_log') return ok(header + '\n' + raw);
      const before = computeMetrics(f.content);
      if (name === 'compute_metrics') return ok(header + '\n' + JSON.stringify(before));
      const second = a.afterRootId || a.afterRootName ? ws.target(a.after, { rootId: a.afterRootId, rootName: a.afterRootName }) : { ws, rel: a.after };
      const other = await second.ws.read(second.rel, 16 * 1024 * 1024);
      const after = computeMetrics(other.content);
      return ok(`${header}\n[${second.ws.rootName}] ${other.path} (lines 1–${other.content.split('\n').length})\n` +
        JSON.stringify({ before, after, deltaAvgFps: Number((after.avgFps - before.avgFps).toFixed(2)), deltaP99Ms: Number((after.p99Ms - before.p99Ms).toFixed(3)) }));
    },
  })),
  {
    name: 'run_build', group: 'command',
    def: T('run_build', 'Request approval to run one build or test command.', { command: P('Command without shell'), cwd: P('Relative directory') }, ['command']),
    schema: z.object({ command: z.string().trim().min(1).max(500), cwd: relPath.optional() }),
    risk: (a, s) => {
      const r = classifyCommand('run_command', a, s.buildCommands);
      return { ...r, risk: r.risk === 'routine' ? 'elevated' : r.risk };
    },
    async preview(a) { return { command: a.command }; },
    async run(a, ctx) {
      if (!ctx.approved || !ctx.scope.allowCommands) throw new Error('Запуск требует подтверждения');
      return BY_NAME.get('run_command')!.run(a, ctx);
    },
  },
  {
    name: 'list_directory',
    group: 'read',
    def: T('list_directory', 'List files and folders of the workspace. Paths are relative to the workspace root.', { path: P('Folder, default "."'), depth: P('1-6, default 2', 'integer') }),
    schema: z.object({ path: z.string().max(1024).default('.'), depth: z.coerce.number().int().min(1).max(6).default(2) }),
    risk: () => safeR,
    async run(a, { scope }) {
      const entries = await scope.ws.list(a.path, a.depth, 600);
      return ok(entries.map((e) => (e.type === 'dir' ? `${e.path}/` : `${e.path} (${e.size} B)`)).join('\n') || '(папка пуста)');
    },
  },
  {
    name: 'read_file',
    group: 'read',
    def: T('read_file', 'Read a text file. Large files: read a line range.', { path: P('File path'), start_line: P('First line (1-based)', 'integer'), end_line: P('Last line', 'integer') }, ['path']),
    schema: z.object({ path: relPath, start_line: z.coerce.number().int().min(1).optional(), end_line: z.coerce.number().int().min(1).optional() }),
    risk: () => safeR,
    async run(a, { scope, outputBudget }) {
      const f = await scope.ws.read(a.path, 4 * 1024 * 1024);
      const lines = f.content.split('\n');
      const s = a.start_line ?? 1;
      if (s > lines.length) throw new Error(`start_line вне файла (всего ${lines.length} строк)`);
      const e = Math.min(lines.length, a.end_line ?? lines.length);
      const name = `[${scope.ws.rootName}] ${f.path}`;
      const room = Math.max(1, outputBudget - name.length - 110);
      let body = '';
      let last = s;
      for (let i = s; i <= e && body.length < room; i++) {
        body += `${String(i).padStart(5)}| ${lines[i - 1]}\n`;
        last = i;
      }
      return ok(`${name} (lines ${s}–${last})\n${clip(body, room)}`);
    },
  },
  {
    name: 'get_file_info',
    group: 'read',
    def: T('get_file_info', 'Size, type, modification time and line count of a file or folder.', { path: P('Path') }, ['path']),
    schema: z.object({ path: relPath }),
    risk: () => safeR,
    async run(a, { scope }) {
      const abs = scope.ws.resolve(a.path, { mustExist: true });
      const st = await fsp.stat(abs);
      if (st.isDirectory()) {
        const n = (await scope.ws.list(a.path, 6, 5000)).length;
        return ok(JSON.stringify({ path: scope.ws.rel(abs), type: 'directory', entries: n, modified: st.mtime.toISOString() }));
      }
      const text = await readTextOrNull(abs);
      return ok(JSON.stringify({ path: scope.ws.rel(abs), type: 'file', size: st.size, mime: mimeOf(abs).mime, binary: text === null && st.size <= 2 * 1024 * 1024, lines: text?.split('\n').length, modified: st.mtime.toISOString() }));
    },
  },
  {
    name: 'search_files',
    group: 'read',
    def: T('search_files', 'Find files by name or glob, e.g. "*.cpp", "src/**/*.ts", "main".', { pattern: P('Name part or glob'), path: P('Folder to search, default "."') }, ['pattern']),
    schema: z.object({ pattern: z.string().min(1).max(300), path: z.string().max(1024).default('.') }),
    risk: () => safeR,
    async run(a, { scope }) {
      const re = globRe(a.pattern);
      const hits = (await scope.ws.list(a.path, 12, 20000)).filter((e) => !e.path.split('/').some((s) => IGNORED_DIRS.has(s)) && re.test(e.path)).slice(0, 300);
      return ok(hits.length ? hits.map((h) => (h.type === 'dir' ? `${h.path}/` : h.path)).join('\n') : 'Ничего не найдено.');
    },
  },
  {
    name: 'search_in_files',
    group: 'read',
    def: T('search_in_files', 'Case-insensitive text search inside workspace files. Returns path:line: text.', { query: P('Text to find'), glob: P('Optional file filter like *.cpp') }, ['query']),
    schema: z.object({ query: z.string().min(1).max(500), glob: z.string().max(100).optional() }),
    risk: () => safeR,
    async run(a, { scope, outputBudget,signal }) {
      const hits = await scope.ws.search(a.query, { glob: a.glob, limit: 150,signal,protect:scope.strictArgs });
      return ok(clip(hits.length ? hits.map((h) => `[${scope.ws.rootName}] ${h.path}:${h.line}: ${h.text}`).join('\n') : 'Ничего не найдено.', outputBudget));
    },
  },
  {
    name: 'project_overview',
    group: 'read',
    def: T('project_overview', 'Summary of the workspace built from real files: stack, build configs, dependencies, entry points, folders and local imports. Call this first to understand a project.', {}),
    schema: z.object({}).passthrough(),
    risk: () => safeR,
    async run(_a, { scope, outputBudget }) {
      return ok(overviewText(await projectOverview(scope.ws), Math.max(1500, outputBudget)));
    },
  },
  {
    name: 'create_file',
    group: 'write',
    def: T('create_file', 'Create a file with the given content (any text format: html, css, js, ts, py, c, cpp, json, xml, yaml, md, txt, svg…). Folders are created automatically. Set overwrite=true to replace an existing file.', { path: P('File path, e.g. "game/index.html"'), content: P('Complete file content'), overwrite: P('Replace if the file exists', 'boolean') }, ['path', 'content']),
    schema: z.object({ path: relPath, content: z.string().max(5_000_000), overwrite: z.coerce.boolean().default(false) }),
    risk: (a, s) => routine(fs.existsSync(s.ws.resolve(a.path)) ? 'перезапись файла (прежняя версия сохранится в истории)' : 'создание файла'),
    async preview(a, s) {
      const cur = await s.ws.read(a.path).catch(() => null);
      a.expectedSha=cur?.sha256??null;
      return { diff: unifiedDiff(cur?.content ?? '', a.content, a.path), newFile: !cur };
    },
    async run(a, ctx) {
      const abs = ctx.scope.ws.resolve(a.path);
      if (fs.existsSync(abs) && !a.overwrite) throw new Error(`Файл ${a.path} уже существует. Используй edit_file для правки или overwrite=true для замены.`);
      const r = await put(ctx, a.path, a.content, 'create_file',a.expectedSha);
      return ok(`${r.created ? 'Создан' : 'Перезаписан'} ${r.artifact.path} (${r.artifact.size} байт).`, { artifacts: [r.artifact], changes: [r.change] });
    },
  },
  {
    name: 'edit_file',
    group: 'write',
    def: T('edit_file', 'Change part of a text file: each old_text must occur exactly once and is replaced by new_text. Read the file first.', {
      path: P('File path'),
      old_text: P('Exact current text (for a single edit)'),
      new_text: P('Replacement (for a single edit)'),
      edits: { type: 'array', description: 'Several edits: [{old_text, new_text}]', items: { type: 'object', properties: { old_text: P('Exact current text'), new_text: P('Replacement') }, required: ['old_text', 'new_text'] } },
    }, ['path']),
    schema: z
      .object({ path: relPath, old_text: z.string().optional(), new_text: z.string().optional(), edits: z.array(z.object({ old_text: z.string().min(1), new_text: z.string() })).max(50).optional() })
      .refine((a) => (a.edits?.length ?? 0) > 0 || (typeof a.old_text === 'string' && a.old_text.length > 0 && typeof a.new_text === 'string'), 'Нужны old_text и new_text или edits'),
    risk: () => routine('правка файла (прежняя версия сохранится в истории)'),
    async preview(a, s) {
      const cur = await s.ws.read(a.path).catch(() => null);
      if (!cur) return {};
      a.expectedSha=cur.sha256;
      return { diff: unifiedDiff(cur.content, applyEdits(cur.content, editsOf(a)).text, a.path) };
    },
    async run(a, ctx) {
      const f = await ctx.scope.ws.read(a.path);
      const r = applyEdits(f.content, editsOf(a));
      if(a.expectedSha!==undefined&&a.expectedSha!==f.sha256)throw Error('CONFLICT: файл изменён');
      const w = await put(ctx, f.path, r.text, 'edit_file',f.sha256);
      return ok(`Изменён ${w.artifact.path} (${r.count} замен):\n${clip(unifiedDiff(f.content, r.text, f.path), 3000)}`, { artifacts: [w.artifact], changes: [w.change] });
    },
  },
  {
    name: 'create_directory',
    group: 'write',
    def: T('create_directory', 'Create a folder (and parents).', { path: P('Folder path') }, ['path']),
    schema: z.object({ path: relPath }),
    risk: () => routine('создание папки'),
    async run(a, { scope }) {
      scope.ws.assertWritable(a.path);
      const abs = scope.ws.resolve(a.path);
      await fsp.mkdir(abs, { recursive: true });
      scope.ws.resolve(a.path);
      return ok(`Папка ${scope.ws.rel(abs)} готова.`);
    },
  },
  {
    name: 'copy_file',
    group: 'write',
    def: T('copy_file', 'Copy a file inside the workspace.', { source: P('Existing file'), destination: P('New path'), overwrite: P('Replace existing destination', 'boolean') }, ['source', 'destination']),
    schema: z.object({ source: relPath, destination: relPath, overwrite: z.coerce.boolean().default(false) }),
    risk: () => routine('копирование файла'),
    async run(a, ctx) {
      const { ws } = ctx.scope;
      const src = ws.resolve(a.source, { mustExist: true });
      if (!(await fsp.stat(src)).isFile()) throw new Error('Копировать можно только файлы');
      const dst = ws.resolve(a.destination);
      if (fs.existsSync(dst) && !a.overwrite) throw new Error(`${a.destination} уже существует`);
      const r = await put(ctx, a.destination, await fsp.readFile(src), 'copy_file');
      return ok(`Скопировано: ${ws.rel(src)} → ${r.artifact.path}`, { artifacts: [r.artifact], changes: [{ ...r.change, after: await readTextOrNull(dst) }] });
    },
  },
  {
    name: 'move_file',
    group: 'write',
    def: T('move_file', 'Move a file or folder to another path inside the workspace.', { source: P('Existing path'), destination: P('New path') }, ['source', 'destination']),
    schema: z.object({ source: relPath, destination: relPath }),
    risk: () => routine('перемещение'),
    run: (a, ctx) => moveImpl(ctx, a.source, a.destination),
  },
  {
    name: 'rename_file',
    group: 'write',
    def: T('rename_file', 'Rename a file or folder in place (new name only, no slashes).', { path: P('Existing path'), new_name: P('New name, e.g. "main.cpp"') }, ['path', 'new_name']),
    schema: z.object({ path: relPath, new_name: z.string().min(1).max(255).regex(/^[^/\\:*?"<>|]+$/, 'Имя без / \\ : * ? " < > |') }),
    risk: () => routine('переименование'),
    run: (a, ctx) => moveImpl(ctx, a.path, path.posix.join(path.posix.dirname(a.path.replace(/\\/g, '/')), a.new_name)),
  },
  {
    name: 'delete_file',
    group: 'write',
    def: T('delete_file', 'Delete one file. Always requires the user\'s approval; the content is kept in file history.', { path: P('File path') }, ['path']),
    schema: z.object({ path: relPath }),
    risk: () => ({ risk: 'destructive', reason: 'удаление файла' }),
    async preview(a, s) {
      const cur = await s.ws.read(a.path).catch(() => null);
      if(cur)a.expectedSha=cur.sha256;
      return cur ? { diff: unifiedDiff(cur.content, '', a.path) } : {};
    },
    async run(a, ctx) {
      const { ws } = ctx.scope;
      ws.assertWritable(a.path);
      const abs = ws.resolve(a.path, { mustExist: true });
      if (!(await fsp.stat(abs)).isFile()) throw new Error('Удалять можно только файлы');
      const before = await readTextOrNull(abs);
      if(a.expectedSha!==undefined && (await ws.info(a.path))?.sha256!==a.expectedSha)throw Error('CONFLICT: файл изменён');
      ctx.history.snapshot(ws, a.path, 'ai', 'delete_file', ctx.scope.conversationId);
      ctx.signal.throwIfAborted();
      await fsp.rm(abs);
      return ok(`Удалён ${ws.rel(abs)} (копия в истории файлов).`, { artifacts: [artifactFor(ws, a.path, 'delete')], changes: [{ path: ws.rel(abs), before, after: null }] });
    },
  },
  {
    name: 'create_document',
    group: 'document',
    def: T('create_document', 'Create a real PDF, DOCX, XLSX or CSV file. For pdf/docx give Markdown content (headings, lists, tables, code). For xlsx/csv give a Markdown table or CSV in content, or sheets.', {
      path: P('Output path ending in .pdf, .docx, .xlsx or .csv'),
      title: P('Document title'),
      content: P('Markdown text (pdf/docx) or table data (xlsx/csv)'),
      sheets: { type: 'array', description: 'xlsx only: [{name, rows: [[cell,...],...]}]', items: { type: 'object', properties: { name: P('Sheet name'), rows: { type: 'array', items: { type: 'array', items: {} } } } } },
    }, ['path']),
    schema: z.object({
      path: relPath.regex(/\.(pdf|docx|xlsx|csv)$/i, 'Путь должен оканчиваться на .pdf, .docx, .xlsx или .csv'),
      title: z.string().max(300).default(''),
      content: z.string().max(2_000_000).default(''),
      sheets: z.array(z.object({ name: z.string().max(100).default(''), rows: z.array(z.array(z.union([z.string(), z.number(), z.boolean(), z.null()]))) })).max(20).optional(),
    }),
    risk: () => routine('создание документа'),
    async run(a, ctx) {
      const ext = path.extname(a.path).toLowerCase();
      let data: Buffer | string;
      if (ext === '.pdf') data = await makePdf(a.title, a.content);
      else if (ext === '.docx') data = makeDocx(a.title, a.content);
      else if (ext === '.xlsx') data = makeXlsx(a.sheets?.length ? a.sheets : [{ name: a.title || 'Лист1', rows: parseTable(a.content) }]);
      else data = (a.sheets?.[0]?.rows ?? parseTable(a.content)).map((r: unknown[]) => r.map((c) => { const s = String(c ?? ''); return /[",\n;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; }).join(',')).join('\r\n');
      const r = await put(ctx, a.path, data, 'create_document');
      return ok(`Создан документ ${r.artifact.path} (${ext.slice(1).toUpperCase()}, ${r.artifact.size} байт).`, { artifacts: [r.artifact], changes: [{ path: r.change.path, before: null, after: null }] });
    },
  },
  {
    name: 'create_zip',
    group: 'document',
    def: T('create_zip', 'Pack a folder of the workspace into a .zip archive (build folders, .git, node_modules, .env and keys are skipped).', { source: P('Folder to pack, default "." (whole workspace)'), path: P('Output .zip path, default exports/<name>.zip') }),
    schema: z.object({ source: z.string().max(1024).default('.'), path: z.string().max(1024).regex(/\.zip$/i, 'Путь архива должен оканчиваться на .zip').optional() }),
    risk: () => routine('создание архива'),
    async run(a, ctx) {
      const { ws } = ctx.scope;
      const srcAbs = ws.resolve(a.source, { mustExist: true });
      const base = a.source === '.' ? path.basename(ws.root) : path.basename(srcAbs);
      const out = a.path ?? `exports/${base}.zip`;
      const buf = await zipFolder(ws, a.source, ws.resolve(out));
      const r = await put(ctx, out, buf.data, 'create_zip');
      return ok(`Архив ${r.artifact.path}: ${buf.count} файлов, ${r.artifact.size} байт.`, { artifacts: [r.artifact], changes: [] });
    },
  },
  {
    name: 'run_command',
    group: 'command',
    def: T('run_command', 'Run one program in the workspace WITHOUT a shell (no pipes, redirects, && or variables), e.g. "cmake --build build" or "npm test". The user sees and approves the command.', { command: P('Program and arguments'), cwd: P('Subfolder, default workspace root') }, ['command']),
    schema: z.object({ command: z.string().min(1).max(2000), cwd: z.string().max(1024).optional() }),
    risk: (a, s) => classifyCommand('run_command', a, s.buildCommands),
    async preview(a) {
      return { command: a.command };
    },
    async run(a, ctx) {
      ctx.signal.throwIfAborted();
      const r = await runCommand(ctx.scope.ws, a.command, a.cwd, ctx.signal);
      const half = Math.floor(ctx.outputBudget / 2);
      return {
        ok: r.code === 0 && !r.timedOut,
        output: `$ ${a.command}\n(папка: ${r.cwd}, код выхода: ${r.code}${r.timedOut ? ', превышено время' : ''}, ${(r.ms / 1000).toFixed(1)} с)\n${clip(redact(r.stdout), half)}${r.stderr ? `\n[stderr]\n${clip(redact(r.stderr), half)}` : ''}`,
        artifacts: [],
        changes: [],
      };
    },
  },
  {
    name: 'git_status',
    group: 'git',
    def: T('git_status', 'git status of the workspace (read-only).', {}),
    schema: z.object({}).passthrough(),
    risk: () => safeR,
    async run(_a, ctx) {
      const r = await git(ctx.scope.ws, ['status', '--short', '--branch'], ctx.signal);
      return { ok: r.code === 0, output: r.code === 0 ? r.stdout || 'Чисто.' : `git: ${r.stderr.trim()}`, artifacts: [], changes: [] };
    },
  },
  {
    name: 'git_diff',
    group: 'git',
    def: T('git_diff', 'Uncommitted git changes (read-only).', { path: P('Optional file') }),
    schema: z.object({ path: z.string().max(1024).optional() }),
    risk: () => safeR,
    async run(a, ctx) {
      const r = await git(ctx.scope.ws, ['diff', '--no-ext-diff', '--no-textconv', '--stat', '--patch', '--', a.path ? ctx.scope.ws.rel(ctx.scope.ws.resolve(a.path)) : '.',...(ctx.scope.strictArgs?privateExclusions:[])], ctx.signal);
      return { ok: r.code === 0, output: r.code === 0 ? clip(r.stdout || 'Нет изменений.', ctx.outputBudget) : `git: ${r.stderr.trim()}`, artifacts: [], changes: [] };
    },
  },
];

/** Older agent tool names keep working. */
export const ALIASES: Record<string, string> = { search_text: 'search_in_files', list_dir: 'list_directory', search: 'search_in_files', write_file: 'create_file' };
const BY_NAME = new Map(SPECS.map((s) => [s.name, s]));
export const ALL_TOOL_NAMES = SPECS.map((s) => s.name);
export type ToolGroup = ToolSpec['group'];
export function toolGroup(name: string): ToolGroup | null {
  return BY_NAME.get(ALIASES[name] ?? name)?.group ?? null;
}

function editsOf(a: { old_text?: string; new_text?: string; edits?: { old_text: string; new_text: string }[] }) {
  return a.edits?.length ? a.edits : [{ old_text: a.old_text!, new_text: a.new_text ?? '' }];
}
export function applyEdits(text: string, edits: { old_text: string; new_text: string }[]) {
  let cur = text;
  for (const [i, e] of edits.entries()) {
    // Models often send \n where the file has \r\n: match with the file's line endings.
    let old = e.old_text;
    let neu = e.new_text;
    if (!cur.includes(old) && cur.includes('\r\n') && !old.includes('\r\n')) (old = old.replace(/\n/g, '\r\n')), (neu = neu.replace(/\r?\n/g, '\r\n'));
    const count = cur.split(old).length - 1;
    if (count !== 1) throw new Error(`Правка ${i + 1}: ${count === 0 ? 'old_text не найден — прочитай файл заново (read_file)' : `old_text встречается ${count} раз — возьми фрагмент длиннее`}`);
    cur = cur.replace(old, () => neu);
  }
  return { text: cur, count: edits.length };
}

async function moveImpl(ctx: RunCtx, from: string, to: string) {
  const { ws } = ctx.scope;
  ws.assertWritable(from);
  ws.assertWritable(to);
  const src = ws.resolve(from, { mustExist: true });
  if (src === ws.root) throw new Error('Нельзя переместить корень рабочей папки');
  const dst = ws.resolve(to);
  if (fs.existsSync(dst)) throw new Error(`${to} уже существует`);
  const isFile = (await fsp.stat(src)).isFile();
  const before = isFile ? await readTextOrNull(src) : null;
  if (isFile) ctx.history.snapshot(ws, from, 'ai', `move → ${to}`, ctx.scope.conversationId);
  await fsp.mkdir(path.dirname(dst), { recursive: true });
  ws.resolve(to);
  await fsp.rename(ws.resolve(from, { mustExist: true }), dst);
  const art = artifactFor(ws, to, 'move');
  return ok(`Перемещено: ${ws.rel(src)} → ${ws.rel(dst)}`, { artifacts: isFile ? [art] : [], changes: isFile ? [{ path: ws.rel(src), before, after: null }, { path: ws.rel(dst), before: null, after: before }] : [] });
}

const ZIP_DENY = [/(^|\/)\.env(\.|$)/i, /(^|\/)id_(rsa|ed25519)/i, /\.(pem|pfx|p12|key)$/i, /\.nexus-tmp-/];
/** ZIP of a workspace folder: skips ignored build/vendor folders, secrets and the output file itself. */
export async function zipFolder(ws: Workspace, rel: string, outAbs?: string, maxBytes = 300 * 1024 * 1024, allRoots = false): Promise<{ data: Buffer; count: number }> {
  let total = 0;
  const entries = [];
  const roots = allRoots ? ws.roots : [ws];
  for (const root of roots) {
    const base = root.rel(root.resolve(rel, { mustExist: true }));
    for (const file of await root.list(rel, 30, 50_000)) {
      if (file.type !== 'file') continue;
      const inner = base === '.' ? file.path : path.posix.relative(base, file.path);
      if (inner.split('/').some((s) => IGNORED_DIRS.has(s))) continue;
      const abs = root.resolve(file.path, { mustExist: true });
      if (outAbs === abs || ZIP_DENY.some((re) => re.test(file.path) || re.test(root.rel(abs)))) continue;
      const st = await fsp.stat(abs);
      total += st.size;
      if (total > maxBytes) throw new Error(`Слишком много данных для архива (> ${Math.round(maxBytes / 1048576)} МБ)`);
      const name = roots.length === 1 ? inner : `${root.rootName}/${inner}`;
      entries.push({ name, data: await fsp.readFile(root.resolve(file.path, { mustExist: true })), mtime: st.mtime });
    }
  }
  ws.check();
  return { data: zip(entries), count: entries.length };
}

/** Tools offered in a scope. Commands only where the user allowed them; git only where there is a repository. */
export function toolsFor(scope: ToolScope, groups?: ToolGroup[]): string[] {
  const hasGit = scope.ws.roots.some((w) => fs.existsSync(path.join(w.root, '.git')));
  return SPECS.filter((s) => !analysisOnly.has(s.name) && (s.group !== 'command' || scope.allowCommands) && (s.group !== 'git' || hasGit) && (!groups || groups.includes(s.group))).map((s) => s.name);
}
export function definitions(names: string[]): ToolDefinition[] {
  return names.map((n) => {
    const def = BY_NAME.get(n)!.def;
    const params = def.function.parameters;
    const props = params.properties as Record<string, unknown>;
    const properties = { ...props, rootId: P('Workspace folder ID'), rootName: P('Workspace folder name'),
      ...(props.path ? { relativePath: P('Alias for path') } : {}) };
    return { ...def, function: { ...def.function, parameters: { ...params, properties } } };
  });
}

export type Validated = { ok: true; name: string; args: Record<string, unknown>; risk: Risk; reason: string } | { ok: false; name: string; error: string };
/** Check a model's call: known and offered name, schema-valid arguments, then risk. */
export function validateCall(rawName: string, rawArgs: unknown, offered: string[], scope: ToolScope): Validated {
  const name = Object.hasOwn(ALIASES,rawName)?ALIASES[rawName]!:rawName;
  const spec = BY_NAME.get(name);
  if (!spec || !offered.includes(name)) return { ok: false, name: rawName, error: `Инструмент «${rawName}» недоступен. Доступны: ${offered.join(', ')}.` };
  let args: unknown = rawArgs ?? {};
  if (typeof args === 'string') {
    try {
      args = JSON.parse(args);
    } catch {
      return { ok: false, name, error: 'Аргументы — не JSON-объект' };
    }
  }
  const ref = z.object({ rootId: z.string().min(1).optional(), rootName: z.string().min(1).optional(), relativePath: relPath.optional() }).safeParse(args);
  if (!ref.success) return { ok: false, name, error: 'Неверные аргументы rootId, rootName или relativePath' };
  const input = { ...(args as Record<string, unknown>) };
  if (ref.data.relativePath) {
    const field = spec.group === 'command' ? 'cwd' : 'path';
    if (input[field] && input[field] !== ref.data.relativePath) return { ok: false, name, error: 'Конфликт relativePath и ' + field };
    input[field] = ref.data.relativePath;
  }
  if(scope.strictArgs){
    const properties=spec.def.function.parameters.properties??{};
    const bad=Object.keys(input).find(k=>!Object.hasOwn(properties,k)&&!['rootId','rootName','relativePath'].includes(k));
    for(const [key,value] of Object.entries(input)){
      const shape=(properties as Record<string,{type?:string}>)[key]?.type;
      if((shape==='integer'&&!Number.isInteger(value))||(shape==='boolean'&&typeof value!=='boolean')||
         (shape==='string'&&typeof value!=='string')||(shape==='array'&&!Array.isArray(value)))
        return {ok:false,name,error:'Неверный тип аргумента '+key};
    }
    if(Array.isArray(input.edits)&&input.edits.some(item=>item&&typeof item==='object'&&Object.keys(item).some(k=>!['old_text','new_text'].includes(k))))return {ok:false,name,error:'Неверные аргументы edits'};
    if(bad || ('overwrite' in input && typeof input.overwrite!=='boolean'))return {ok:false,name,error:'Неверные аргументы: '+(bad??'overwrite')};
  }
  const parsed = spec.schema.safeParse(input);
  if (!parsed.success) return { ok: false, name, error: `Неверные аргументы: ${parsed.error.issues.map((i) => `${i.path.join('.') || 'args'}: ${i.message}`).join('; ')}` };
  try {
    const data = parsed.data as Record<string, unknown>;
    const field = spec.group === 'command' ? 'cwd' : data.source !== undefined ? 'source' : 'path';
    const rel = String(data[field] ?? '.');
    const all = !ref.data.rootId && !ref.data.rootName && rel === '.' && ['list_directory', 'search_files', 'search_in_files', 'project_overview'].includes(name);
    const ws = all ? scope.ws : scope.ws.target(rel, ref.data).ws;
    if (!all) {
      if (data[field] !== undefined) data[field] = ws.target(rel, { rootId: ws.rootId }).rel;
      if (ws.rootId) Object.assign(data, { rootId: ws.rootId, rootName: ws.rootName });
      if (data[field] !== undefined) ws.resolve(String(data[field]));
      if (data.destination !== undefined) ws.resolve(String(data.destination));
      if(scope.strictArgs){
        for(const k of ['path','source','destination','after','cwd']){
          if(typeof data[k]!=='string')continue;
          const root=k==='after'&&(data.afterRootId||data.afterRootName)?
            scope.ws.target(data[k],{rootId:data.afterRootId as string|undefined,rootName:data.afterRootName as string|undefined}).ws:ws;
          if(privateFile.test(root.rel(root.resolve(data[k]))))throw new Error('DENIED · служебный файл или секрет');
        }
      }
    }
    if (name === 'read_file' && Number(data.end_line) < Number(data.start_line ?? 1))
      throw new Error('end_line не может быть меньше start_line');
    const r = spec.risk(data, { ...scope, ws });
    return { ok: true, name, args: data, ...r };
  } catch (e) {
    return { ok: false, name, error: (e as Error).message };
  }
}
export async function previewCall(name: string, args: Record<string, unknown>, scope: ToolScope) {
  try {
    const ws = args.rootId ? scope.ws.target('.', args).ws : scope.ws;
    const p = await BY_NAME.get(name)?.preview?.(args, { ...scope, ws });
    if (p?.diff && ws.rootId && name !== 'apply_patch' && name !== 'propose_patch') p.diff = `[${ws.rootName}] ${args.path}\n${p.diff}`;
    return p ? { ...p, diff: p.diff ? (p.diff.length > 60_000 ? `${p.diff.slice(0, 60_000)}\n… [diff обрезан]` : p.diff) : undefined } : {};
  } catch {
    return {};
  }
}
/** Execute a validated call. Errors become a failed outcome with the real message. */
export async function executeCall(name: string, args: Record<string, unknown>, ctx: RunCtx, timeoutMs?:number): Promise<ToolOutcome> {
  const spec = BY_NAME.get(name)!;
  if(!spec)return {ok:false,output:'UNKNOWN_TOOL',artifacts:[],changes:[]};
  const timeout=timeoutMs??(spec.group==='command'?660000:120000);
  const deadline=new AbortController();
  const signal=AbortSignal.any([ctx.signal,deadline.signal]);
  let timer: NodeJS.Timeout | undefined;
  try {
    signal.throwIfAborted();
    const first = ctx.scope.ws;
    first.check();
    if (first.multi && !args.rootId && ['list_directory', 'search_files', 'search_in_files', 'project_overview'].includes(name)) {
      const parts = await Promise.all(first.roots.map(async (root) => {
        const result = await executeCall(name, { ...args, rootId: root.rootId }, { ...ctx, outputBudget: Math.floor(ctx.outputBudget / first.roots.length) },timeout);
        return { ok: result.ok, text: `[${root.rootName}]\n${clip(result.output, Math.floor(ctx.outputBudget / first.roots.length))}` };
      }));
      return { ok: parts.every((p) => p.ok), output: parts.map((p) => p.text).join('\n'), artifacts: [], changes: [] };
    }
    if (first.multi && !args.rootId) throw new WorkspaceError('conflict', 'Укажите rootId или rootName');
    const ws = args.rootId ? first.target('.', args).ws : first;
    const r = await Promise.race([
      spec.run(args, { ...ctx,signal,scope: { ...ctx.scope, ws } }),
      new Promise<never>((_,reject)=>{
        timer=setTimeout(()=>{
          const error=new Error('TIMEOUT: превышено время инструмента '+timeout+' мс');
          deadline.abort(error);
          reject(error);
        },timeout);
      }),
    ]);
    signal.throwIfAborted();
    const qualify = <T extends { path: string }>(item: T) => ({ ...item, ...ws.describe(item.path) });
    return { ok: r.ok ?? true, output: ws.multi && !r.output.startsWith('[') ? `[${ws.rootName}] ${r.output}` : r.output, artifacts: r.artifacts.map(qualify), changes: r.changes.map(qualify) };
  } catch (e) {
    if (ctx.signal.aborted) throw e;
    return { ok: false, output: `Ошибка: ${e instanceof WorkspaceError ? e.message : redact((e as Error).message)}`, artifacts: [], changes: [] };
  } finally {
    clearTimeout(timer);
  }
}

/** Approval policy: reading never asks; routine edits ask unless the user chose "auto"; everything else always asks. */
export function needsApproval(risk: Risk, policy: 'ask' | 'auto'): boolean {
  if (risk === 'safe') return false;
  if (risk === 'routine') return policy !== 'auto';
  return true;
}
