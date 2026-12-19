import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AppContext } from '../app.js';
import { openSse } from '../lib/sse.js';

export async function cuRoutes(app: FastifyInstance, ctx: AppContext) {
  const cu = ctx.cu;

  app.get('/api/cu/active',async()=>({active:ctx.computer.armed.size>0 || cu.isActive()}));
  app.get('/api/cu/status', async () => ({ platform: process.platform, available: cu.available, ...cu.status(), chat: ctx.computer.status(), enabled: ctx.settings.get().computerUse.enabled }));
  app.post('/api/cu/esc-ack',async req=>({ok:ctx.computer.escAck(z.object({id:z.string().max(64)}).parse(req.body).id)}));
  app.get('/api/cu/cursor',async req=>ctx.computer.cursorState(z.object({id:z.string().max(64)}).parse(req.query).id));
  /** Forget windows approved in chats (all, or one chat). */
  app.post('/api/cu/revoke', async (req) => {
    const b = z.object({ conversationId: z.string().max(64).optional() }).strict().parse(req.body ?? {});
    ctx.computer.revoke(b.conversationId);
    return ctx.computer.status();
  });

  /** 0.9: pause / give control to the user / resume Computer Use inside one chat. */
  app.post('/api/cu/chat/pause', async (req, reply) => {
    const b = z.object({ conversationId: z.string().max(64), who: z.enum(['pause', 'user']).default('pause') }).strict().parse(req.body);
    return ctx.computer.pause(b.conversationId, b.who) ? ctx.computer.status() : reply.code(409).send({ error: 'В этом чате ИИ сейчас не работает с компьютером' });
  });
  app.post('/api/cu/chat/resume', async (req, reply) => {
    const b = z.object({ conversationId: z.string().max(64) }).strict().parse(req.body);
    return ctx.computer.resume(b.conversationId) ? ctx.computer.status() : reply.code(409).send({ error: 'Нечего продолжать' });
  });
  /** Action history of a chat (or all) is kept in memory only; this clears it. */
  app.post('/api/cu/chat/history/clear', async (req) => {
    const b = z.object({ conversationId: z.string().max(64).optional() }).strict().parse(req.body ?? {});
    ctx.computer.clearHistory(b.conversationId);
    return ctx.computer.status();
  });
  /** Live preview of the window the AI works with, only while that chat's answer is running. */
  app.get('/api/cu/chat/preview', async (req, reply) => {
    const q = z.object({ conversationId: z.string().max(64) }).parse(req.query);
    const p = ctx.computer.preview(q.conversationId);
    if (!p) return reply.code(404).send({ error: 'Нет живого снимка' });
    reply.header('cache-control', 'no-store');
    return reply.type(p.mime).send(Buffer.from(p.image, 'base64'));
  });
  /** Window list for the application picker (titles, process names). Called only when the user opens the picker. */
  app.get('/api/cu/chat/windows', async (_req, reply) => {
    try {
      return { windows: (await ctx.computer.windowList()).map((w) => ({ title: w.title, process: w.process, protected: w.protected })) };
    } catch (e) {
      return reply.code(501).send({ error: (e as Error).message });
    }
  });

  /** Settings → Computer Use → "Проверить подключение". */
  app.post('/api/cu/check', async () => ctx.computer.check());

  /** Window list for the picker. The UI calls this only when the user opens it; nothing goes to a model. */
  app.get('/api/cu/windows', async (_req, reply) => {
    if (!cu.available.ok) return reply.code(501).send({ error: cu.available.reason });
    try {
      return { windows: await cu.windows() };
    } catch (e) {
      return reply.code(500).send({ error: (e as Error).message });
    }
  });

  /** Last image of the approved window, only while the session runs (shown in the Kovrelon UI). */
  app.get('/api/cu/image', async (_req, reply) => {
    const png = cu.image();
    if (!png) return reply.code(404).send({ error: 'Нет активного снимка' });
    reply.header('cache-control', 'no-store');
    return reply.type('image/png').send(Buffer.from(png, 'base64'));
  });

  app.post('/api/cu/session', async (req, reply) => {
    const b = z
      .object({
        mode: z.enum(['observe', 'assist', 'task']),
        model: z.string().min(1).max(200),
        task: z.string().max(4000).default(''),
        windows: z.array(z.string().regex(/^\d{1,20}$/)).min(1).max(5),
        maxSteps: z.number().int().min(1).max(100).optional(),
        maxMinutes: z.number().int().min(1).max(120).optional(),
      })
      .strict()
      .parse(req.body);
    if (b.mode !== 'observe' && !b.task.trim()) return reply.code(400).send({ error: 'Опишите задачу' });
    try {
      if(ctx.computer.armed.size)return reply.code(409).send({error:'Уже выполняется задача Computer User'});
      return await cu.start({ mode: b.mode, model: b.model, task: b.task, hwnds: b.windows, maxSteps: b.maxSteps, maxMinutes: b.maxMinutes });
    } catch (e) {
      return reply.code(409).send({ error: (e as Error).message });
    }
  });

  app.post('/api/cu/observe', async (req, reply) => {
    const b = z.object({ question: z.string().min(1).max(2000) }).strict().parse(req.body);
    try {
      return { answer: await cu.observe(b.question) };
    } catch (e) {
      return reply.code(409).send({ error: (e as Error).message });
    }
  });

  app.post('/api/cu/decide', async (req, reply) => {
    const b = z.object({ id: z.string().uuid(), approve: z.boolean(), note: z.string().max(500).optional() }).strict().parse(req.body);
    return cu.decideAction(b.id, b.approve, b.note) ? { ok: true } : reply.code(409).send({ error: 'Нет такого ожидающего действия' });
  });

  /** Emergency stop. Also called by the desktop app's global shortcut. */
  app.post('/api/cu/stop', async () => {
    const a = cu.stop();
    const b = ctx.computer.stopAll();
    return { stopped: a || b };
  });
  app.post('/api/cu/pause', async (_req, reply) => (cu.pause() ? { ok: true } : reply.code(409).send({ error: 'Сессия не выполняется' })));
  app.post('/api/cu/resume', async (_req, reply) => (cu.resumeSession() ? { ok: true } : reply.code(409).send({ error: 'Сессия не на паузе' })));

  app.get('/api/cu/stream', async (req, reply) => {
    const sse = openSse(req, reply);
    sse.send('status', cu.status());
    const onLog = (e: unknown) => sse.send('log', e);
    const onStatus = (s: unknown) => sse.send('session', s);
    const onSnap = (s: unknown) => sse.send('snapshot', s);
    cu.on('log', onLog);
    cu.on('status', onStatus);
    cu.on('snapshot', onSnap);
    sse.signal.addEventListener('abort', () => (cu.off('log', onLog), cu.off('status', onStatus), cu.off('snapshot', onSnap)));
  });
}
