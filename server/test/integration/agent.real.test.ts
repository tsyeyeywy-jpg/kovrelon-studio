import { it, expect } from 'vitest';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { buildApp } from '../../src/app.js';
import { loadConfig } from '../../src/config.js';
import { AgentSettingsSchema } from '../../src/agent/runner.js';
import { OllamaClient } from '../../src/ollama/client.js';

it.skipIf(!process.env.NEXUS_TEST_MODEL)(
  'Ollama reads a fixture through project Agent Runtime and returns the observed value',
  async (c) => {
    const ollamaUrl = process.env.OLLAMA_URL ?? 'http://127.0.0.1:11434';
    const version = await new OllamaClient({ baseUrl: ollamaUrl, timeoutMs: 5000 }).version().catch(() => null);
    if (!version || /mock/i.test(version.version)) return c.skip();
    const dir = await mkdtemp(path.join(tmpdir(), 'agent-e2e-'));
    const project = path.join(dir, 'example');
    await mkdir(project);
    await writeFile(path.join(project, 'example.txt'), 'The verification word is ORCHID.');
    const { app, ctx } = await buildApp(loadConfig({ dataDir: path.join(dir, 'data'), ollamaUrl, logLevel: 'silent' }));
    try {
      const model = process.env.NEXUS_TEST_MODEL!;
      const settings = AgentSettingsSchema.parse({
        mode: 'ask',
        model,
        tools: ['read_file'],
        maxSteps: 4,
        numCtx: 4096,
        reasoning: 'off',
        // Some Ollama Qwen profiles only advertise thinking=true. Allow their full bounded
        // prediction window on CPU offload. The tool and final-answer assertions stay strict.
        reasoningTokens: 2048,
        modelTimeoutMs: 180000,
        temperature: 0,
        policy: 'read_only',
      });
      const run = ctx.agent.start(
        ctx.projects.add(project).id,
        'Call read_file exactly once with path example.txt. Then answer only the verification word from that file. /no_think',
        settings,
      );
      const until = Date.now() + 240000;
      while (run.status === 'running' && Date.now() < until) await new Promise((r) => setTimeout(r, 100));
      if (run.status === 'running') run.stop();
      const evidence = run.events.filter((e) => e.type === 'tool_result' && e.ok && e.name === 'read_file');
      expect(evidence, JSON.stringify(run.events.slice(-5))).toHaveLength(1);
      expect(run.runtime.phase).toBe('COMPLETED');
      expect(run.events.findLast((e) => e.type === 'assistant')?.content).toMatch(/ORCHID/i);
    } finally {
      await app.close();
      await rm(dir, { recursive: true, force: true });
    }
  },
  260000,
);
