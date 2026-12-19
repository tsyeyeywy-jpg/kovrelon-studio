import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { run } from '../lib/proc.js';
import { findMethod, loadSdk, methodAnywhere, type SdkIndex } from './sdk.js';

/**
 * Optional verification of model-generated code (Phase 70).
 *  - Code is only parsed or compiled for syntax (g++/clang -fsyntax-only, cl /Zs,
 *    node --check, py_compile, tsc --noEmit, bash -n). It is NEVER executed.
 *  - DirectX 12 / DXGI names are checked against real SDK headers found on this PC.
 *  - Every finding says whether it is confirmed (compiler output or a header
 *    proves it) or a hypothesis (could not be proven here).
 */
export type CheckStatus = 'passed' | 'failed' | 'unavailable' | 'skipped';
export interface Check { tool: string; status: CheckStatus; detail: string; durationMs?: number; output?: string }
export interface Finding { severity: 'error' | 'warning' | 'info'; certainty: 'confirmed' | 'hypothesis'; line: number | null; message: string; source: string }
export interface BlockReport { index: number; language: string; lines: number; checks: Check[]; findings: Finding[]; verdict: 'errors' | 'warnings' | 'clean' | 'unverified' }
export interface VerifyReport { blocks: BlockReport[]; sdk: { found: boolean; source: string | null; version: string | null; headers: number }; compiled: boolean; note: string }

export interface CodeBlock { language: string; code: string }

const LANG_ALIAS: Record<string, string> = { 'c++': 'cpp', cxx: 'cpp', cc: 'cpp', hpp: 'cpp', h: 'cpp', c: 'c', javascript: 'js', mjs: 'js', jsx: 'js', node: 'js', typescript: 'ts', tsx: 'ts', python: 'py', py: 'py', json: 'json', bash: 'sh', sh: 'sh', shell: 'sh', zsh: 'sh', hlsl: 'hlsl', cpp: 'cpp', js: 'js', ts: 'ts' };

export function extractBlocks(markdown: string): CodeBlock[] {
  const out: CodeBlock[] = [];
  for (const m of markdown.matchAll(/(^|\n)(```|~~~)\s*([\w+#.-]*)[^\n]*\n([\s\S]*?)\n\2(?=\n|$)/g)) {
    const lang = (m[3] ?? '').toLowerCase();
    out.push({ language: LANG_ALIAS[lang] ?? (lang || guess(m[4]!)), code: m[4]! });
  }
  return out;
}
function guess(code: string): string {
  if (/#include\s*[<"]/.test(code) || /\bstd::/.test(code)) return 'cpp';
  if (/^\s*(def |import \w+$|from \w+ import)/m.test(code)) return 'py';
  if (/\b(const|let|function)\b.*[=(]/.test(code)) return 'js';
  return 'text';
}

// ---------------------------------------------------------------- toolchain
interface Tool { cmd: string; args: (file: string) => string[]; name: string; env?: NodeJS.ProcessEnv }
const which = async (cmd: string): Promise<string | null> => {
  const r = await run(process.platform === 'win32' ? 'where' : 'which', [cmd], { timeoutMs: 5000 });
  return r.code === 0 ? r.stdout.split(/\r?\n/)[0]!.trim() || null : null;
};
let toolCache: Promise<Record<string, Tool | null>> | null = null;
export function detectTools(): Promise<Record<string, Tool | null>> {
  toolCache ??= (async () => {
    const t: Record<string, Tool | null> = {};
    const gpp = (await which('g++')) ?? (await which('clang++'));
    const cl = process.platform === 'win32' ? await which('cl') : null;
    t.cpp = cl
      ? { cmd: cl, name: 'MSVC cl /Zs', args: (f) => ['/nologo', '/Zs', '/std:c++20', '/EHsc', f] }
      : gpp
        ? { cmd: gpp, name: `${path.basename(gpp)} -fsyntax-only`, args: (f) => ['-fsyntax-only', '-std=c++20', '-Wall', f] }
        : null;
    const gcc = (await which('gcc')) ?? (await which('clang'));
    t.c = cl ? { cmd: cl, name: 'MSVC cl /Zs', args: (f) => ['/nologo', '/Zs', f] } : gcc ? { cmd: gcc, name: `${path.basename(gcc)} -fsyntax-only`, args: (f) => ['-fsyntax-only', '-Wall', f] } : null;
    t.js = { cmd: process.execPath, name: 'node --check', args: (f) => ['--check', f], env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' } };
    const py = (await which('python3')) ?? (await which('python')) ?? (process.platform === 'win32' ? await which('py') : null);
    t.py = py ? { cmd: py, name: 'python -m py_compile', args: (f) => ['-I', '-m', 'py_compile', f] } : null;
    const tsc = await which('tsc');
    t.ts = tsc ? { cmd: tsc, name: 'tsc --noEmit', args: (f) => ['--noEmit', '--noResolve', '--skipLibCheck', '--target', 'es2022', '--types', '', f] } : null;
    const bash = process.platform === 'win32' ? null : await which('bash');
    t.sh = bash ? { cmd: bash, name: 'bash -n', args: (f) => ['-n', f] } : null;
    const dxc = await which('dxc');
    t.hlsl = dxc ? { cmd: dxc, name: 'dxc (только компиляция)', args: (f) => ['-T', 'ps_6_0', '-E', 'main', '-Fo', os.devNull, f] } : null;
    return t;
  })();
  return toolCache;
}
export function resetToolCache() {
  toolCache = null;
}

const EXT: Record<string, string> = { cpp: 'cpp', c: 'c', js: 'mjs', ts: 'ts', py: 'py', sh: 'sh', hlsl: 'hlsl' };

/** Diagnostics from gcc/clang (`f:12:3: error: x`), MSVC (`f(12): error C2065: x`), tsc (`f(12,3): error TS1005: x`), python, node. */
export function parseDiagnostics(out: string, file: string): { line: number | null; severity: 'error' | 'warning'; message: string; code?: string }[] {
  const base = path.basename(file);
  const res: { line: number | null; severity: 'error' | 'warning'; message: string; code?: string }[] = [];
  for (const raw of out.split(/\r?\n/)) {
    const l = raw.replaceAll(file, base);
    let m = /:(\d+):\d+:\s*(fatal error|error|warning):\s*(.*)$/.exec(l);
    if (m) {
      res.push({ line: Number(m[1]), severity: m[2] === 'warning' ? 'warning' : 'error', message: m[3]! });
      continue;
    }
    m = /\((\d+)(?:,\d+)?\)\s*:\s*(fatal error|error|warning)\s+(\w+):\s*(.*)$/.exec(l);
    if (m) {
      res.push({ line: Number(m[1]), severity: m[2] === 'warning' ? 'warning' : 'error', message: m[4]!, code: m[3] });
      continue;
    }
    m = /line (\d+)/.exec(l);
    if (m && /Error|SyntaxError|IndentationError/.test(out)) {
      const msg = out.split(/\r?\n/).filter(Boolean).at(-1) ?? l;
      res.push({ line: Number(m[1]), severity: 'error', message: msg.trim() });
      break;
    }
  }
  if (!res.length && /SyntaxError/.test(out)) {
    const lm = new RegExp(`${base.replace('.', '\\.')}:(\\d+)`).exec(out.replaceAll(file, base));
    res.push({ line: lm ? Number(lm[1]) : null, severity: 'error', message: out.split(/\r?\n/).find((x) => /SyntaxError/.test(x))?.trim() ?? 'SyntaxError' });
  }
  return res;
}

const MISSING_HEADER = /(fatal error: '?([\w./\\]+)'? file not found|fatal error: ([\w./\\]+): No such file|C1083: Cannot open include file: '([\w./\\]+)')/;

async function compileCheck(lang: string, code: string, tools: Record<string, Tool | null>, signal?: AbortSignal): Promise<{ check: Check; findings: Finding[] }> {
  const tool = tools[lang];
  if (!tool) return { check: { tool: lang, status: 'unavailable', detail: `Нет инструмента для проверки ${lang} на этом ПК` }, findings: [] };
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-verify-'));
  const file = path.join(dir, `snippet.${EXT[lang] ?? 'txt'}`);
  fs.writeFileSync(file, code);
  const t0 = Date.now();
  try {
    const r = await run(tool.cmd, tool.args(file), { cwd: dir, timeoutMs: 30_000, signal, env: tool.env, maxOutput: 256 * 1024 });
    const out = `${r.stdout}\n${r.stderr}`.replaceAll(dir + path.sep, '').trim();
    const durationMs = Date.now() - t0;
    if (r.timedOut) return { check: { tool: tool.name, status: 'unavailable', detail: 'Проверка превысила 30 с', durationMs }, findings: [] };
    const miss = MISSING_HEADER.exec(out);
    if (r.code !== 0 && miss) {
      const h = miss[2] ?? miss[3] ?? miss[4];
      return { check: { tool: tool.name, status: 'unavailable', detail: `Компилятор не нашёл заголовок ${h}: синтаксис после #include не проверен (это ограничение среды, не ошибка кода)`, durationMs, output: out.slice(0, 4000) }, findings: [] };
    }
    const diags = parseDiagnostics(out, file);
    const findings: Finding[] = diags.map((d) => {
      // tsc without the project's types: only syntax errors (TS1xxx) are proven.
      const semantic = lang === 'ts' && /^TS[2-9]/.test(d.code ?? /error (TS\d+)/.exec(d.message)?.[1] ?? '');
      return { severity: d.severity, certainty: semantic ? 'hypothesis' : 'confirmed', line: d.line, message: d.message, source: tool.name };
    });
    const status: CheckStatus = r.code === 0 ? 'passed' : 'failed';
    if (status === 'failed' && !findings.length) findings.push({ severity: 'error', certainty: 'confirmed', line: null, message: out.split(/\r?\n/).slice(-3).join(' ').slice(0, 400) || `код выхода ${r.code}`, source: tool.name });
    return { check: { tool: tool.name, status, detail: status === 'passed' ? 'Синтаксис корректен (код не запускался)' : `Ошибок: ${findings.filter((f) => f.severity === 'error').length}`, durationMs, output: out.slice(0, 4000) }, findings };
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

// ---------------------------------------------------------------- DirectX analysis
const DX_TOKEN = /\b(?:I?D3D12\w+|IDXGI\w+|DXGI_\w+|D3D_\w+|CD3DX12_\w+|CreateDXGIFactory\w*)\b/g;
const lineOf = (code: string, idx: number) => code.slice(0, idx).split('\n').length;
const stripComments = (code: string) => code.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' ')).replace(/\/\/[^\n]*/g, (m) => ' '.repeat(m.length)).replace(/"(?:[^"\\\n]|\\.)*"/g, (m) => `"${' '.repeat(m.length - 2)}"`);

const normType = (t: string) => t.replace(/\b(const|struct|enum|class)\b/g, '').replace(/\s+/g, '').trim();

export function analyzeDirectX(codeRaw: string, sdk: SdkIndex | null): { findings: Finding[]; used: boolean } {
  const code = stripComments(codeRaw);
  const tokens = [...code.matchAll(DX_TOKEN)];
  if (!tokens.length) return { findings: [], used: false };
  const findings: Finding[] = [];
  if (!sdk) {
    findings.push({ severity: 'info', certainty: 'hypothesis', line: null, message: 'Заголовки DirectX 12 (Windows SDK) на этом ПК не найдены: имена API, типы и методы не проверены. Установите Windows SDK или укажите папку заголовков в настройках проверки.', source: 'SDK' });
    return { findings, used: true };
  }
  const src = `SDK ${sdk.version ?? path.basename(sdk.source)}`;
  // 1. Unknown identifiers.
  const reported = new Set<string>();
  for (const t of tokens) {
    const name = t[0];
    if (reported.has(name) || sdk.identifiers.has(name) || sdk.functions.has(name)) continue;
    if (/^CD3DX12_/.test(name) && !sdk.hasD3dx12) {
      reported.add(name);
      findings.push({ severity: 'info', certainty: 'hypothesis', line: lineOf(code, t.index!), message: `${name} — из вспомогательной библиотеки d3dx12.h, которой нет среди найденных заголовков; не проверено`, source: src });
      continue;
    }
    reported.add(name);
    // Only claim "not declared" when the header that would declare it was actually scanned.
    const need = /^D3D_/.test(name) ? /^d3dcommon\.h$/i : /DXGI/.test(name) ? /^dxgi/i : /^CD3DX12_/.test(name) ? /^d3dx12/i : /^d3d12/i;
    if (!sdk.headers.some((h) => need.test(h))) {
      findings.push({ severity: 'info', certainty: 'hypothesis', line: lineOf(code, t.index!), message: `${name}: заголовок, где он объявляется, не найден среди ${sdk.headers.join(', ')}; не проверено`, source: src });
      continue;
    }
    findings.push({ severity: 'error', certainty: 'confirmed', line: lineOf(code, t.index!), message: `«${name}» не объявлен в заголовках ${sdk.headers.join(', ')}`, source: src });
  }
  // 2. Variable → interface map from declarations.
  const vars = new Map<string, string>();
  for (const m of code.matchAll(/\bComPtr\s*<\s*(I\w+)\s*>\s+(\w+)/g)) vars.set(m[2]!, m[1]!);
  for (const m of code.matchAll(/\b(I(?:D3D12|DXGI)\w*)\s*\*\s*(\w+)/g)) if (!vars.has(m[2]!)) vars.set(m[2]!, m[1]!);
  // 3. Method calls through -> on known variables.
  for (const m of code.matchAll(/\b(\w+)\s*->\s*([A-Z]\w*)\s*\(/g)) {
    const [, v, meth] = m;
    const iface = vars.get(v!);
    const line = lineOf(code, m.index!);
    if (iface && sdk.interfaces.has(iface)) {
      if (!findMethod(sdk, iface, meth!)) {
        const owners = methodAnywhere(sdk, meth!);
        findings.push({ severity: 'error', certainty: 'confirmed', line, message: `У ${iface} (и его базовых интерфейсов) нет метода ${meth}${owners.length ? `; он есть у ${owners.slice(0, 3).join(', ')}` : ''}`, source: src });
      }
    } else if (!iface && /D3D12|DXGI/.test(code) && !methodAnywhere(sdk, meth!).length && !['QueryInterface', 'AddRef', 'Release'].includes(meth!) && !/^(Get|As|Reset|Attach|Detach)$/.test(meth!)) {
      findings.push({ severity: 'warning', certainty: 'hypothesis', line, message: `Метод ${meth} не найден ни у одного интерфейса D3D12/DXGI (тип «${v}» неизвестен — возможно, это ваш собственный класс)`, source: src });
    }
  }
  // 4. Return types: `TYPE x = var->Method(` and `FAILED(var->Method(` on void methods.
  for (const m of code.matchAll(/(?:^|[;{}\n])\s*([A-Za-z_][\w:<>\s*]*?)\s+\**\s*(\w+)\s*=\s*(\w+)\s*->\s*(\w+)\s*\(/g)) {
    const [, declT, , v, meth] = m;
    const iface = vars.get(v!);
    if (!iface) continue;
    const f = findMethod(sdk, iface, meth!);
    if (!f) continue;
    const d = normType(declT!);
    if (d === 'auto' || d.endsWith('auto')) continue;
    if (normType(f.ret) !== d) findings.push({ severity: 'error', certainty: 'confirmed', line: lineOf(code, m.index! + m[0].indexOf(v!)), message: `${f.owner}::${meth} возвращает ${f.ret}, а результат присваивается типу ${declT!.trim()}`, source: src });
  }
  for (const m of code.matchAll(/\b(?:FAILED|SUCCEEDED|ThrowIfFailed)\s*\(\s*(\w+)\s*->\s*(\w+)\s*\(/g)) {
    const iface = vars.get(m[1]!);
    const f = iface ? findMethod(sdk, iface, m[2]!) : null;
    if (f && f.ret !== 'HRESULT') findings.push({ severity: 'error', certainty: 'confirmed', line: lineOf(code, m.index!), message: `${f.owner}::${m[2]} возвращает ${f.ret}, а не HRESULT — проверка результата не имеет смысла`, source: src });
  }
  return { findings, used: true };
}

// ---------------------------------------------------------------- entry point
export async function verifyBlocks(blocks: CodeBlock[], opts: { includeDirs?: string[]; signal?: AbortSignal } = {}): Promise<VerifyReport> {
  const tools = await detectTools();
  const sdk = loadSdk(opts.includeDirs);
  const reports: BlockReport[] = [];
  let compiled = false;
  for (const [i, b] of blocks.slice(0, 12).entries()) {
    const checks: Check[] = [];
    const findings: Finding[] = [];
    const lang = b.language;
    if (lang === 'json') {
      try {
        JSON.parse(b.code);
        checks.push({ tool: 'JSON.parse', status: 'passed', detail: 'Корректный JSON' });
      } catch (e) {
        checks.push({ tool: 'JSON.parse', status: 'failed', detail: 'Некорректный JSON' });
        findings.push({ severity: 'error', certainty: 'confirmed', line: null, message: (e as Error).message, source: 'JSON.parse' });
      }
    } else if (['cpp', 'c', 'js', 'ts', 'py', 'sh', 'hlsl'].includes(lang)) {
      const r = await compileCheck(lang, b.code, tools, opts.signal);
      checks.push(r.check);
      findings.push(...r.findings);
      if (r.check.status === 'passed' || r.check.status === 'failed') compiled = true;
    } else {
      checks.push({ tool: lang || 'text', status: 'skipped', detail: 'Для этого языка автоматической проверки нет' });
    }
    if (lang === 'cpp' || lang === 'c') {
      const dx = analyzeDirectX(b.code, sdk);
      if (dx.used) checks.push({ tool: 'DirectX API (заголовки SDK)', status: !sdk ? 'unavailable' : dx.findings.some((f) => f.certainty === 'confirmed' && f.severity === 'error') ? 'failed' : 'passed', detail: sdk ? `Сверено с ${sdk.headers.length} заголовками из ${sdk.source}` : 'Заголовки не найдены' });
      findings.push(...dx.findings);
    }
    const proven = checks.some((c) => c.status === 'passed' || c.status === 'failed');
    const verdict = findings.some((f) => f.severity === 'error' && f.certainty === 'confirmed') ? 'errors' : findings.some((f) => f.severity !== 'info') ? 'warnings' : proven ? 'clean' : 'unverified';
    reports.push({ index: i, language: lang, lines: b.code.split('\n').length, checks, findings: findings.slice(0, 60), verdict });
  }
  return {
    blocks: reports,
    sdk: { found: !!sdk, source: sdk?.source ?? null, version: sdk?.version ?? null, headers: sdk?.headers.length ?? 0 },
    compiled,
    note: 'Код только разбирался и компилировался для проверки синтаксиса; он не запускался. «Подтверждено» — доказано выводом компилятора или заголовками SDK; «гипотеза» — проверить здесь не удалось.',
  };
}
