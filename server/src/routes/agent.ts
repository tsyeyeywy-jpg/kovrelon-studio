import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AppContext } from '../app.js';
import { AgentSettingsSchema } from '../agent/runner.js';
import { openSse } from '../lib/sse.js';
import { unifiedDiff } from '../lib/diff.js';

export async function agentRoutes(app: FastifyInstance, ctx: AppContext) {
  const { agent, projects } = ctx;
  const R = (req: { params: unknown }) => agent.get((req.params as { id: string }).id);

  app.post('/api/agent/runs', async (req, reply) => {
    const b = z
      .object({
        projectId: z.string().uuid(),
        task: z.string().min(1).max(20_000),
        settings: AgentSettingsSchema,
        conversationId: z.string().uuid().optional(),
      })
      .strict()
      .safeParse(req.body);
    if (!b.success) return reply.code(400).send({ error: 'Validation failed', issues: b.error.issues });
    if ((b.data.settings.webSearch||b.data.settings.mcpId) && !['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.ip))
      return reply.code(403).send({ error: 'Только локальный клиент' });
    if (!projects.get(b.data.projectId)) return reply.code(404).send({ error: 'Проект не найден' });
    if (b.data.settings.mode === 'bypass' && !b.data.settings.confirmBypass)
      return reply.code(428).send({ error: 'Режим BYPASS требует явного подтверждения пользователя (confirmBypass).' });
    try {
      const run = agent.start(b.data.projectId, b.data.task, b.data.settings, b.data.conversationId);
      return { id: run.id, status: run.status };
    } catch (e) {
      return reply.code(409).send({ error: (e as Error).message });
    }
  });
  app.get('/api/agent/runs', async (req) => ({ runs: agent.list((req.query as { projectId?: string }).projectId) }));
  app.get('/api/agent/runs/:id', async (req, reply) => {
    const r = R(req);
    if (!r) return reply.code(404).send({ error: 'Not found' });
    return {
      phase: r.runtime.phase,
      startedAt: r.startedAt,
      id: r.id,
      projectId: r.projectId,
      task: r.task,
      settings: r.settings,
      status: r.status,
      events: r.events,
      pendingCallId: r.pendingCallId,
      changes: r.changes.map(({ before: _b, after: _a, ...c }) => c),
      steps: r.steps,
      tokens: r.tokens,
    };
  });
  /** Live activity: replays past events, then streams new ones. */
  app.get('/api/agent/runs/:id/events', async (req, reply) => {
    const r = R(req);
    if (!r) return reply.code(404).send({ error: 'Not found' });
    const after = Number((req.query as { after?: string }).after ?? 0);
    const sse = openSse(req, reply);
    for (const e of r.events) if (e.seq > after) sse.send('event', e);
    const on = (e: unknown) => sse.send('event', e);
    r.on('event', on);
    sse.signal.addEventListener('abort', () => r.off('event', on));
  });
  app.post('/api/agent/runs/:id/approve', async (req, reply) => {
    const r = R(req);
    if (!r) return reply.code(404).send({ error: 'Not found' });
    const b = z
      .object({ callId: z.string().max(20), approve: z.boolean(), session: z.boolean().optional(), note: z.string().max(1000).optional() })
      .strict()
      .parse(req.body);
    return r.decide(b.callId, b.approve, b.note, b.session)
      ? { ok: true }
      : reply.code(409).send({ error: 'Это действие уже не ожидает решения' });
  });
  for (const action of ['pause', 'resume', 'stop'] as const)
    app.post(`/api/agent/runs/:id/${action}`, async (req, reply) => {
      const r = R(req);
      if (!r) return reply.code(404).send({ error: 'Not found' });
      r[action]();
      return { ok: true, status: r.status };
    });
  app.post('/api/agent/runs/:id/restart', async (req, reply) => {
    if (!['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.ip)) return reply.code(403).send({ error: 'Только локальный клиент' });
    try {
      const next = await agent.restart((req.params as { id: string }).id);
      return { id: next.id, status: next.status };
    } catch (e) {
      return reply.code(409).send({ error: (e as Error).message });
    }
  });
  app.get('/api/agent/runs/:id/changes', async (req, reply) => {
    const r = R(req);
    if (!r) return reply.code(404).send({ error: 'Not found' });
    return {
      changes: r.changes.map((c) => ({
        ...c,
        diff:
          c.before !== null || c.after !== null
            ? unifiedDiff(c.before ?? '', c.after ?? '', c.rootName ? `[${c.rootName}] ${c.path.replace(/^[a-f0-9-]{36}:/i, '')}` : c.path)
            : null,
      })),
    };
  });
  app.post('/api/agent/runs/:id/rollback', async (req, reply) => {
    const r = R(req);
    if (!r) return reply.code(404).send({ error: 'Not found' });
    if (agent.busy(r.projectId)) return reply.code(409).send({ error: 'Сначала остановите агента в проекте' });
    const b = z
      .object({ paths: z.array(z.string().max(1024)).optional(), force: z.boolean().default(false) })
      .strict()
      .parse(req.body ?? {});
    return r.rollback(b.paths, b.force);
  });
}
