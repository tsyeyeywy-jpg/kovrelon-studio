import type { Workspace } from './workspace.js';
import { git } from '../agent/tools.js';

export interface GitFile {
  path: string;
  index: string; // X of XY
  worktree: string; // Y of XY
  orig?: string;
}
export interface GitStatus {
  repo: boolean;
  branch: string | null;
  upstream: string | null;
  ahead: number;
  behind: number;
  files: GitFile[];
  detached: boolean;
}

export class GitError extends Error {
  constructor(message: string, public code: 'no_repo' | 'failed' | 'dirty' | 'invalid' = 'failed') {
    super(message);
  }
}

const ok = async (ws: Workspace, args: string[]) => {
  const r = await git(ws, args);
  if (r.code !== 0) throw new GitError((r.stderr || r.stdout).trim().slice(0, 2000) || `git ${args[0]} завершился с кодом ${r.code}`);
  return r.stdout;
};

/** Branch and ref names: conservative subset of git-check-ref-format. */
export const validRef = (s: string) => /^(?!-)(?!.*\.\.)(?!.*\/\/)(?!.*@\{)[A-Za-z0-9._\/-]{1,200}(?<!\.lock)(?<![./])$/.test(s);

export async function status(ws: Workspace): Promise<GitStatus> {
  const r = await git(ws, ['status', '--porcelain=v2', '--branch', '-z', '--untracked-files=all']);
  if (r.code !== 0) {
    if (/not a git repository/i.test(r.stderr)) return { repo: false, branch: null, upstream: null, ahead: 0, behind: 0, files: [], detached: false };
    throw new GitError(r.stderr.trim());
  }
  const st: GitStatus = { repo: true, branch: null, upstream: null, ahead: 0, behind: 0, files: [], detached: false };
  const parts = r.stdout.split('\0');
  for (let i = 0; i < parts.length; i++) {
    const l = parts[i]!;
    if (l.startsWith('# branch.head ')) (st.branch = l.slice(14)), (st.detached = st.branch === '(detached)');
    else if (l.startsWith('# branch.upstream ')) st.upstream = l.slice(18);
    else if (l.startsWith('# branch.ab ')) {
      const m = /\+(\d+) -(\d+)/.exec(l);
      if (m) (st.ahead = Number(m[1])), (st.behind = Number(m[2]));
    } else if (l.startsWith('1 ')) {
      const f = l.split(' ');
      st.files.push({ index: f[1]![0]!, worktree: f[1]![1]!, path: f.slice(8).join(' ') });
    } else if (l.startsWith('2 ')) {
      const f = l.split(' ');
      st.files.push({ index: f[1]![0]!, worktree: f[1]![1]!, path: f.slice(9).join(' '), orig: parts[++i] });
    } else if (l.startsWith('u ')) {
      const f = l.split(' ');
      st.files.push({ index: 'U', worktree: 'U', path: f.slice(10).join(' ') });
    } else if (l.startsWith('? ')) st.files.push({ index: '?', worktree: '?', path: l.slice(2) });
  }
  return st;
}

export async function diff(ws: Workspace, opts: { path?: string; staged?: boolean } = {}) {
  const args = ['diff', '--no-color', '--no-ext-diff', ...(opts.staged ? ['--cached'] : [])];
  if (opts.path) args.push('--', ws.rel(ws.resolve(opts.path)));
  return ok(ws, args);
}

export async function log(ws: Workspace, n = 50) {
  const out = await ok(ws, ['log', `-n${Math.min(500, n)}`, '--date=iso-strict', '--pretty=format:%H%x1f%h%x1f%an%x1f%ad%x1f%s%x1e']).catch((e: GitError) => {
    if (/does not have any commits/.test(e.message)) return '';
    throw e;
  });
  return out
    .split('\x1e')
    .map((r) => r.trim())
    .filter(Boolean)
    .map((r) => {
      const [hash, short, author, date, subject] = r.split('\x1f');
      return { hash, short, author, date, subject };
    });
}

export async function branches(ws: Workspace) {
  const out = await ok(ws, ['branch', '--format=%(HEAD)%00%(refname:short)%00%(upstream:short)']);
  return out
    .split('\n')
    .filter(Boolean)
    .map((l) => {
      const [head, name, upstream] = l.split('\0');
      return { name: name!, current: head === '*', upstream: upstream || null };
    });
}

export async function stage(ws: Workspace, paths: string[]) {
  if (!paths.length) throw new GitError('Не выбраны файлы', 'invalid');
  await ok(ws, ['add', '--', ...paths.map((p) => ws.rel(ws.resolve(p)))]);
}
export async function unstage(ws: Workspace, paths: string[]) {
  await ok(ws, ['restore', '--staged', '--', ...paths.map((p) => ws.rel(ws.resolve(p)))]);
}
export async function commit(ws: Workspace, message: string) {
  if (!message.trim()) throw new GitError('Пустое сообщение коммита', 'invalid');
  // Message passed via stdin-like -F - is not supported by our runner without input; use -m (no shell involved).
  await ok(ws, ['commit', '-m', message.slice(0, 5000)]);
  return (await log(ws, 1))[0];
}
export async function createBranch(ws: Workspace, name: string, checkout: boolean) {
  if (!validRef(name)) throw new GitError('Недопустимое имя ветки', 'invalid');
  await ok(ws, checkout ? ['switch', '-c', name] : ['branch', name]);
}
export async function switchBranch(ws: Workspace, name: string) {
  if (!validRef(name)) throw new GitError('Недопустимое имя ветки', 'invalid');
  const st = await status(ws);
  if (st.files.some((f) => f.index !== '?' || f.worktree !== '?')) throw new GitError('Есть незакоммиченные изменения: закоммитьте их или отложите, прежде чем переключать ветку.', 'dirty');
  await ok(ws, ['switch', name]);
}
export async function remotes(ws: Workspace) {
  const out = await ok(ws, ['remote', '-v']).catch(() => '');
  const m = new Map<string, string>();
  for (const l of out.split('\n')) {
    const [name, url, kind] = l.split(/\s+/);
    if (name && url && kind === '(push)') m.set(name, url.replace(/\/\/[^@/]+@/, '//***@'));
  }
  return [...m].map(([name, url]) => ({ name, url }));
}
/** owner/repo from a GitHub remote URL (https or ssh). */
export function githubSlug(url: string): { owner: string; repo: string } | null {
  const m = /github\.com[:/]([^/]+)\/([^/]+?)(?:\.git)?\/?$/.exec(url);
  return m ? { owner: m[1]!, repo: m[2]! } : null;
}
