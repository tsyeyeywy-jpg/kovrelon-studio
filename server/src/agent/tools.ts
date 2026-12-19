import path from 'node:path';
import type { ToolDefinition } from '../ollama/types.js';
import { run, which } from '../lib/proc.js';
import type { Workspace } from '../projects/workspace.js';

export const AGENT_MODES = ['review','debug','performance','code_analysis', 'perf_analysis', 'patch_review', 'log_analysis', 'ask', 'plan', 'code', 'build', 'agent', 'bypass'] as const;
export type AgentMode = (typeof AGENT_MODES)[number];
export type Risk = 'safe' | 'routine' | 'elevated' | 'destructive' | 'external';

export const TOOL_NAMES = ['list_dir', 'read_file', 'search', 'write_file', 'edit_file', 'delete_file', 'run_command', 'git_status', 'git_diff'] as const;
export type ToolName = (typeof TOOL_NAMES)[number];

/** Which tools each mode offers to the model. */
export const MODE_TOOLS: Record<AgentMode, ToolName[]> = {
  review: ['list_dir','read_file','search','git_status','git_diff'],
  performance:['list_dir','read_file','search','git_status','git_diff'],
  debug:['list_dir','read_file','search','git_status','git_diff','edit_file','write_file','run_command'],
  code_analysis: ['list_dir', 'read_file', 'search', 'git_status', 'git_diff'],
  perf_analysis: ['list_dir', 'read_file', 'search', 'git_status', 'git_diff'],
  patch_review: ['list_dir', 'read_file', 'search', 'git_status', 'git_diff'],
  log_analysis: ['list_dir', 'read_file', 'search', 'git_status', 'git_diff'],
  ask: ['list_dir', 'read_file', 'search', 'git_status', 'git_diff'],
  plan: ['list_dir', 'read_file', 'search', 'git_status', 'git_diff'],
  code: ['list_dir', 'read_file', 'search', 'git_status', 'git_diff', 'write_file', 'edit_file'],
  build: ['list_dir', 'read_file', 'search', 'git_status', 'git_diff', 'write_file', 'edit_file', 'run_command'],
  agent: ['list_dir', 'read_file', 'search', 'git_status', 'git_diff', 'write_file', 'edit_file', 'delete_file', 'run_command'],
  bypass: ['list_dir', 'read_file', 'search', 'git_status', 'git_diff', 'write_file', 'edit_file', 'delete_file', 'run_command'],
};

const s = (description: string) => ({ type: 'string', description });
export const TOOL_DEFS: Record<ToolName, ToolDefinition> = {
  list_dir: { type: 'function', function: { name: 'list_dir', description: 'List files and folders in the project (relative paths).', parameters: { type: 'object', properties: { path: s('Folder relative to the project root, default "."'), depth: { type: 'integer', description: '1-4, default 2' } } } } },
  read_file: { type: 'function', function: { name: 'read_file', description: 'Read a text file from the project. Optionally a line range.', parameters: { type: 'object', required: ['path'], properties: { path: s('File path relative to the project root'), start_line: { type: 'integer' }, end_line: { type: 'integer' } } } } },
  search: { type: 'function', function: { name: 'search', description: 'Case-insensitive text search across project files.', parameters: { type: 'object', required: ['query'], properties: { query: s('Text to find'), glob: s('Optional filter like *.cpp') } } } },
  write_file: { type: 'function', function: { name: 'write_file', description: 'Create or fully overwrite a text file in the project.', parameters: { type: 'object', required: ['path', 'content'], properties: { path: s('File path relative to the project root'), content: s('Complete new file content') } } } },
  edit_file: { type: 'function', function: { name: 'edit_file', description: 'Replace one exact occurrence of old_text with new_text in a file. Read the file first.', parameters: { type: 'object', required: ['path', 'old_text', 'new_text'], properties: { path: s('File path'), old_text: s('Exact text currently in the file (must occur once)'), new_text: s('Replacement text') } } } },
  delete_file: { type: 'function', function: { name: 'delete_file', description: 'Delete one file in the project. Always needs user approval.', parameters: { type: 'object', required: ['path'], properties: { path: s('File path') } } } },
  run_command: { type: 'function', function: { name: 'run_command', description: 'Run one program in the project folder WITHOUT a shell (no pipes, redirects, && or variables). Example: "cmake --build build --config Release". Needs approval unless it is a configured build/test command.', parameters: { type: 'object', required: ['command'], properties: { command: s('Program and arguments'), cwd: s('Subfolder to run in, default project root') } } } },
  git_status: { type: 'function', function: { name: 'git_status', description: 'Show git status of the project (read-only).', parameters: { type: 'object', properties: {} } } },
  git_diff: { type: 'function', function: { name: 'git_diff', description: 'Show uncommitted git changes (read-only).', parameters: { type: 'object', properties: { path: s('Optional file path') } } } },
};

/** Split a command line into argv without a shell. Returns null if it uses shell syntax. */
export function parseCommand(cmd: string): string[] | null {
  if (/[|&;<>`]|\$\(|\$\{|%[A-Za-z_]+%|\r|\n/.test(cmd)) return null;
  const out: string[] = [];
  let cur = '';
  let q: '"' | "'" | null = null;
  let has = false;
  for (const ch of cmd.trim()) {
    if (q) {
      if (ch === q) q = null;
      else cur += ch;
    } else if (ch === '"' || ch === "'") (q = ch), (has = true);
    else if (/\s/.test(ch)) {
      if (cur || has) out.push(cur), (cur = ''), (has = false);
    } else cur += ch;
  }
  if (q) return null;
  if (cur || has) out.push(cur);
  return out.length ? out : null;
}

const NETWORK = /^(curl|wget|invoke-webrequest|iwr|invoke-restmethod|irm|ssh|scp|sftp|ftp|nc|ncat|telnet|bitsadmin|certutil)$/i;
const DESTRUCTIVE_PROGRAMS = /^(rm|rmdir|del|erase|rd|format|diskpart|reg|regedit|shutdown|taskkill|kill|pkill|takeown|icacls|cacls|attrib|bcdedit|sc|net|netsh|schtasks|wmic|vssadmin|cipher|mkfs|dd|chmod|chown|sudo|runas|su)$/i;
const SHELLS = /^(cmd|powershell|pwsh|bash|sh|zsh|wsl|python|python3|py|node|deno|bun|perl|ruby|mshta|wscript|cscript|rundll32|regsvr32)$/i;

/** Risk of a tool call, used for approvals. Commands are judged by program and arguments. */
export function classify(name: string, args: Record<string, unknown>, buildCommands: string[]): { risk: Risk; reason: string } {
  switch (name) {
    case 'list_dir':
    case 'read_file':
    case 'search':
    case 'git_status':
    case 'git_diff':
      return { risk: 'safe', reason: 'только чтение' };
    case 'write_file':
    case 'edit_file':
      return { risk: 'routine', reason: 'изменение файла в проекте (с чекпоинтом)' };
    case 'delete_file':
      return { risk: 'destructive', reason: 'удаление файла' };
    case 'run_command': {
      const cmd = String(args.command ?? '').trim();
      const argv = parseCommand(cmd);
      if (!argv) return { risk: 'elevated', reason: 'синтаксис оболочки (|, &&, >, переменные) не поддерживается' };
      const prog = path.basename(argv[0]!).replace(/\.(exe|cmd|bat|ps1)$/i, '');
      const joined = argv.join(' ');
      if (NETWORK.test(prog)) return { risk: 'external', reason: 'сетевая команда' };
      if (DESTRUCTIVE_PROGRAMS.test(prog)) return { risk: 'destructive', reason: `потенциально разрушительная команда ${prog}` };
      if (/^git$/i.test(prog) && /\b(push|reset|clean|rebase|checkout|restore|rm|filter-branch|gc|remote|config|credential)\b/.test(joined)) return { risk: argv[1] === 'push' ? 'external' : 'destructive', reason: 'git-операция, меняющая историю или удалённый репозиторий' };
      if (/\b(install|add|publish|upgrade|update|uninstall|remove|login|adduser|deploy)\b/i.test(joined) && /^(npm|pnpm|yarn|pip|pip3|winget|choco|scoop|cargo|dotnet|vcpkg|conan|gem|go|apt|apt-get|brew)$/i.test(prog))
        return { risk: 'external', reason: 'установка зависимостей или публикация (сеть)' };
      // An exact command the user configured for build/test counts as routine (still never network or destructive ones).
      if (buildCommands.some((b) => b.trim() === cmd)) return { risk: 'routine', reason: 'настроенная команда сборки/тестов' };
      if (SHELLS.test(prog)) return { risk: 'elevated', reason: `запуск интерпретатора ${prog} может выполнить что угодно` };
      return { risk: 'elevated', reason: 'произвольная команда' };
    }
    default:
      return { risk: 'elevated', reason: 'неизвестный инструмент' };
  }
}

/**
 * Whether a call may run without asking. Only 'safe' and (in BYPASS or with
 * routine approvals) 'routine' qualify. Destructive, elevated and external
 * actions always need the user, in every mode.
 */
export function autoApproved(risk: Risk, mode: AgentMode, routineApprovals: boolean): boolean {
  if (risk === 'safe') return true;
  if (risk === 'routine') return mode === 'bypass' || routineApprovals;
  return false;
}

const SECRET_ENV = /(TOKEN|SECRET|PASSWORD|PASSWD|API_KEY|APIKEY|PRIVATE|CREDENTIAL|AUTH|COOKIE|SESSION|GH_|GITHUB_|AWS_|AZURE_|OPENAI|ANTHROPIC)/i;
/** Environment for agent commands: secrets are removed so they cannot leak into model context. */
export function safeEnv(): NodeJS.ProcessEnv {
  return Object.fromEntries(Object.entries(process.env).filter(([k]) => !SECRET_ENV.test(k)));
}

export async function runCommand(ws: Workspace, command: string, cwdRel: string | undefined, signal: AbortSignal, timeoutMs = 10 * 60_000) {
  const argv = parseCommand(command);
  if (!argv) throw new Error('Синтаксис оболочки не поддерживается: одна программа и её аргументы.');
  const dir = cwdRel ?? '.';
  let exe = argv[0]!;
  let args = argv.slice(1);
  if (process.platform === 'win32') {
    const found = (await which(exe)) ?? exe;
    // .cmd/.bat (npm, gradle…) need cmd.exe; arguments were already checked for shell metacharacters.
    if (/\.(cmd|bat)$/i.test(found)) {
      if (args.some((a) => /[%^!"]/.test(a))) throw new Error('Аргументы для .cmd-скрипта содержат недопустимые символы');
      args = ['/d', '/s', '/c', [found, ...args].map((a) => (/\s/.test(a) ? `"${a}"` : a)).join(' ')];
      exe = process.env.ComSpec ?? 'cmd.exe';
    } else exe = found;
  }
  const cwd = ws.resolve(dir, { mustExist: true });
  const t0 = Date.now();
  const r = await run(exe, args, { cwd, signal, timeoutMs, maxOutput: 400_000, env: safeEnv() });
  return { ...r, ms: Date.now() - t0, cwd: ws.rel(cwd) };
}

export async function git(ws: Workspace, args: string[], signal?: AbortSignal) {
  const g = await which('git');
  if (!g) throw new Error('git не найден в PATH');
  ws.resolve('.git');
  return run(g, ['-c', 'core.quotepath=off', '--no-pager', ...args], { cwd: ws.resolve('.', { mustExist: true }), signal, timeoutMs: 30_000, maxOutput: 400_000, env: { ...safeEnv(), GIT_TERMINAL_PROMPT: '0', GIT_CEILING_DIRECTORIES: path.dirname(ws.root) } });
}
