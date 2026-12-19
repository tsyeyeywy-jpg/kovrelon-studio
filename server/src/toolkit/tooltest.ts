import fs from 'node:fs';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import type { DB } from '../db.js';
import type { OllamaClient } from '../ollama/client.js';
import { buildCompatibleRequest } from '../ollama/capabilities.js';
import type { ModelService } from '../services/models.js';
import { Workspace } from '../projects/workspace.js';
import { ApprovalHub, runToolLoop } from '../services/chatTools.js';
import type { MessageStep } from '../services/conversations.js';
import type { FileHistory } from './history.js';

export interface ToolTestResult {
  model: string;
  digest: string;
  at: number;
  capabilityTools: boolean;
  /** The model emitted a structured tool call through Ollama. */
  native: boolean;
  /** Only text-format calls were recognised (compatibility adapter). */
  textOnly: boolean;
  validArgs: boolean;
  fileCreated: boolean;
  contentOk: boolean;
  answered: boolean;
  verdict: 'reliable' | 'adapter' | 'partial' | 'failed' | 'unsupported';
  rounds: number;
  ms: number;
  error?: string;
  log: { name: string; status: string; source: string; output?: string }[];
}

/**
 * A real tool-calling check, run on demand for one model: in a throw-away
 * sandbox folder the model must create a file with a random token, read it
 * back and report the content. The verdict comes from the file on disk and
 * the model's answer, never from the model's own claims.
 */
export async function runToolTest(p: { contextEngine: import('../context/engine.js').ContextEngine; db: DB; client: OllamaClient; models: ModelService; history: FileHistory; tmpRoot: string; model: string; numCtx?: number; signal?: AbortSignal }): Promise<ToolTestResult> {
  const t0 = Date.now();
  const list = await p.models.list();
  const entry = list.find((m) => m.name === p.model);
  const digest = entry?.digest ?? 'unknown';
  const profile = await p.models.profile(p.model);
  const base: ToolTestResult = { model: p.model, digest, at: Date.now(), capabilityTools: profile.capabilities.includes('tools'), native: false, textOnly: false, validArgs: false, fileCreated: false, contentOk: false, answered: false, verdict: 'failed', rounds: 0, ms: 0, log: [] };
  if (!base.capabilityTools) {
    const r = { ...base, verdict: 'unsupported' as const, ms: Date.now() - t0, error: 'Ollama не сообщает capability "tools" для этой модели' };
    save(p.db, r);
    return r;
  }
  const token = `nexus-ok-${randomBytes(4).toString('hex')}`;
  const dir = path.join(p.tmpRoot, `tooltest-${randomBytes(6).toString('hex')}`);
  fs.mkdirSync(dir, { recursive: true });
  try {
    const ws = new Workspace(dir);
    const scope = { ws, kind: 'chat' as const, label: 'тестовая папка', allowCommands: false, buildCommands: [] };
    const tools = ['list_directory', 'read_file', 'create_file'];
    const numCtx = Math.min(p.numCtx ?? 8192, profile.contextLength ?? 8192);
    const built = buildCompatibleRequest({
      model: p.model,
      profile,
      messages: [
        { role: 'system', content: 'You can call tools that work on real files in a test folder. Use them; do not just describe what you would do.' },
        { role: 'user', content: `Create a file named hello.txt whose entire content is exactly: ${token}\nThen read the file back with read_file and tell me its exact content.` },
      ],
      options: { ...await p.contextEngine.placementFor(p.model, numCtx), temperature: 0 },
      think: profile.thinkStyle !== 'none' && profile.thinkCanDisable !== false ? false : undefined,
    });
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), 180_000);
    const signal = p.signal ? AbortSignal.any([p.signal, ac.signal]) : ac.signal;
    let steps: MessageStep[] = [];
    try {
      const r = await runToolLoop({ client: p.client, request: built.request, scope, tools, policy: 'auto', maxSteps: 5, numCtx, signal, streamId: 'tooltest', approvals: new ApprovalHub(), history: p.history, ev: { delta: () => undefined, step: () => undefined }, onFlush: () => undefined });
      steps = r.steps;
      base.rounds = r.metrics.tool_rounds ?? 0;
      base.answered = r.content.includes(token);
    } catch (e) {
      base.error = ac.signal.aborted ? 'Превышено время теста (180 с)' : (e as Error).message;
    } finally {
      clearTimeout(timer);
    }
    const calls = steps.filter((s): s is Extract<MessageStep, { kind: 'tool' }> => s.kind === 'tool');
    base.log = calls.map((c) => ({ name: c.name, status: c.status, source: c.source, output: c.output?.slice(0, 300) }));
    base.native = calls.some((c) => c.source === 'native');
    base.textOnly = !base.native && calls.some((c) => c.source === 'text');
    base.validArgs = calls.length > 0 && calls.every((c) => c.status !== 'invalid');
    const f = path.join(dir, 'hello.txt');
    base.fileCreated = fs.existsSync(f);
    base.contentOk = base.fileCreated && fs.readFileSync(f, 'utf8').trim() === token;
    base.verdict = base.contentOk && base.answered ? (base.native ? 'reliable' : 'adapter') : base.fileCreated || calls.length ? 'partial' : 'failed';
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
  base.ms = Date.now() - t0;
  save(p.db, base);
  return base;
}

function save(db: DB, r: ToolTestResult) {
  db.prepare('INSERT INTO tool_tests (model, digest, result, created_at) VALUES (?, ?, ?, ?) ON CONFLICT(model, digest) DO UPDATE SET result = excluded.result, created_at = excluded.created_at').run(r.model, r.digest, JSON.stringify(r), r.at);
}
export function toolTests(db: DB): Record<string, ToolTestResult> {
  const out: Record<string, ToolTestResult> = {};
  for (const r of db.prepare('SELECT model, result FROM tool_tests ORDER BY created_at').all() as { model: string; result: string }[]) {
    try {
      out[r.model] = JSON.parse(r.result);
    } catch {
      /* skip */
    }
  }
  return out;
}
