import { CapabilityProber } from '../services/probes.js';
import { runToolTest, toolTests } from '../toolkit/tooltest.js';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { OllamaError } from '../ollama/errors.js';
import { KNOWN_CAPABILITIES } from '../ollama/types.js';
import { MODES, OptionsSchema } from '../services/conversations.js';
import { BUILTIN_PRESETS, MODE_AVAILABILITY, MODE_INFO } from '../services/prompts.js';
import { MODE_GROUPS } from '../services/chatTools.js';
import { RoutingSchema, SettingsSchema } from '../services/settings.js';
import { runDiagnostics } from '../services/diagnostics.js';
import { openSse } from '../lib/sse.js';
import { sniffImage, OLLAMA_SAFE_FORMATS } from '../lib/images.js';
import { newId } from '../lib/ids.js';
import { HARDWARE_PRESETS, CONTEXT_STEPS, CONTEXT_TRADEOFFS, estimateContext } from '../services/hardware.js';
import { planReasoning, REASONING_LEVELS } from '../ollama/reasoning.js';
import { redact } from '../lib/redact.js';
const ModelName = z.string().min(1).max(300).regex(/^[A-Za-z0-9._\-:\/]+$/, 'invalid model name');
function sendError(reply, e) {
    if (e instanceof z.ZodError)
        return reply.code(400).send({ error: 'Validation failed', issues: e.issues });
    if (e instanceof OllamaError) {
        const code = e.kind === 'unreachable' || e.kind === 'dns' || e.kind === 'timeout' ? 503 : e.kind === 'model_not_found' ? 404 : e.status && e.status >= 400 ? e.status : 502;
        return reply.code(code).send({ error: e.message, kind: e.kind, hint: e.hint });
    }
    reply.log.error({ err: e }, 'unhandled');
    return reply.code(500).send({ error: redact(e.message ?? 'Internal error') });
}
export async function apiRoutes(app, ctx) {
    const { repo, models, chat, settings, streams, cfg } = ctx;
    const uploadsDir = path.join(cfg.dataDir, 'uploads');
    app.get('/api/health', async () => ({ ok: true, app: 'kovrelon-studio', version: ctx.version, activeStreams: streams.size }));
    // ---------- Ollama status & diagnostics ----------
    app.get('/api/ollama/status', async () => {
        const client = ctx.client();
        try {
            const [v, ps] = await Promise.all([client.version(), client.ps().catch(() => [])]);
            // A mock server (tests/demos) identifies itself by its version string; the UI shows a banner.
            return { connected: true, url: client.baseUrl, version: v.version, mock: /mock/i.test(v.version), loaded: ps };
        }
        catch (e) {
            const oe = e;
            return { connected: false, url: client.baseUrl, error: { kind: oe.kind, message: oe.message, hint: oe.hint } };
        }
    });
    app.get('/api/diagnostics', async () => runDiagnostics(ctx.client(), cfg.dataDir));
    // ---------- Settings ----------
    app.get('/api/settings', async () => ({ ...settings.get(), effectiveOllamaUrl: ctx.client().baseUrl }));
    app.patch('/api/settings', async (req, reply) => {
        try {
            const body = z
                .object({
                ollamaUrl: z.string().url().refine((u) => /^https?:/.test(u)).optional(),
                language: z.enum(['ru', 'uk', 'en']).optional(),
                theme: z.enum(['dark', 'light']).optional(),
                accent: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
                defaultModel: z.string().nullable().optional(),
                keepAlive: z.union([z.string().regex(/^-?\d+(\.\d+)?[smh]?$/), z.number()]).optional(),
                lowResourceMode: z.boolean().optional(),
                statusPollSeconds: z.number().int().min(0).max(600).optional(),
                ffmpegPath: z.string().max(500).optional(),
                ffprobePath: z.string().max(500).optional(),
                whisperPath: z.string().max(500).optional(),
                whisperModel: z.string().max(500).optional(),
                tesseractPath: z.string().max(500).optional(),
                nvidiaSmiPath: z.string().max(500).optional(),
                githubClientId: z.string().max(100).regex(/^[A-Za-z0-9._-]*$/).optional(),
                chatTools: z.enum(['off', 'ask', 'auto']).optional(),
                chatCommands: z.boolean().optional(),
                toolMaxSteps: z.number().int().min(1).max(100).optional(),
                toolNumCtx: z.number().int().min(2048).max(1_048_576).optional(),
                skills: z.record(z.string().max(60), z.boolean()).optional(),
                pauseBackground: z.boolean().optional(),
                hardwarePreset: z.enum(['rtx4050-6gb', 'rtx3060-12gb', 'gpu-16gb', 'gpu-24gb', 'cpu-only', 'custom']).optional(),
                customVramGb: z.number().min(0).max(256).optional(),
                verifyIncludeDirs: SettingsSchema.shape.verifyIncludeDirs.optional(),
                routing: RoutingSchema.optional(),
                memory: SettingsSchema.shape.memory.optional(),
                backupEveryHours: SettingsSchema.shape.backupEveryHours.optional(),
                backupKeep: SettingsSchema.shape.backupKeep.optional(),
                network: SettingsSchema.shape.network.optional(),
                themePreset: SettingsSchema.shape.themePreset.optional(),
                uiScale: SettingsSchema.shape.uiScale.optional(),
                computerUse: SettingsSchema.shape.computerUse.optional(),
                contextEngine: SettingsSchema.shape.contextEngine.optional(),
                research: SettingsSchema.shape.research.optional(),
                knowledge: SettingsSchema.shape.knowledge.optional(),
                voice: SettingsSchema.shape.voice.optional(),
                perfProfile: SettingsSchema.shape.perfProfile.optional(),
                updateChannel: SettingsSchema.shape.updateChannel.optional(),
                updateRepo: SettingsSchema.shape.updateRepo.optional(),
            })
                .strict()
                .parse(req.body);
            // zod 4 fills defaults inside .optional(): keep only the keys the client actually sent,
            // otherwise a partial PATCH (e.g. only computerUse) would reset routing, memory, network…
            const raw = (req.body && typeof req.body === 'object' ? req.body : {});
            const sent = new Set(Object.keys(raw));
            for (const k of Object.keys(body))
                if (!sent.has(k))
                    delete body[k];
            const s = settings.update(body, raw);
            ctx.resetClient();
            if (body.pauseBackground !== undefined)
                ctx.jobs.setPaused(body.pauseBackground);
            return { ...s, effectiveOllamaUrl: ctx.client().baseUrl };
        }
        catch (e) {
            return sendError(reply, e);
        }
    });
    // ---------- Models ----------
    app.get('/api/models', async (_req, reply) => {
        try {
            return { models: await models.list(), toolTests: toolTests(ctx.db) };
        }
        catch (e) {
            return sendError(reply, e);
        }
    });
    /** Real tool-calling check for one model (creates and reads a file in a throw-away folder). */
    app.post('/api/models/:name/tooltest', async (req, reply) => {
        try {
            const name = ModelName.parse(req.params.name);
            return await runToolTest({ contextEngine: ctx.contextEngine, db: ctx.db, client: ctx.client(), models, history: ctx.fileHistory, tmpRoot: path.join(cfg.dataDir, 'cache'), model: name, numCtx: settings.get().toolNumCtx });
        }
        catch (e) {
            return sendError(reply, e);
        }
    });
    /** Phase 69: real probes of declared capabilities (vision, thinking, tools); stored per digest. */
    const prober = new CapabilityProber(ctx.db, ctx.client);
    app.get('/api/models/:name/probe', async (req, reply) => {
        try {
            return { report: prober.last(ModelName.parse(req.params.name)) };
        }
        catch (e) {
            return sendError(reply, e);
        }
    });
    app.post('/api/models/:name/probe', async (req, reply) => {
        try {
            const name = ModelName.parse(req.params.name);
            const profile = await models.profile(name);
            return { report: await prober.run(name, profile.capabilities) };
        }
        catch (e) {
            return sendError(reply, e);
        }
    });
    app.get('/api/models/:name/show', async (req, reply) => {
        try {
            const name = ModelName.parse(req.params.name);
            const show = await models.show(name);
            return { show, profile: await models.profile(name), override: models.getOverride(name) };
        }
        catch (e) {
            return sendError(reply, e);
        }
    });
    /** Reasoning levels and context sizes for this model on the selected hardware preset. */
    app.get('/api/models/:name/plan', async (req, reply) => {
        try {
            const name = ModelName.parse(req.params.name);
            const profile = await models.profile(name);
            const entry = (await models.list().catch(() => [])).find((m) => m.name === name);
            const s = ctx.settings.get();
            const preset = s.hardwarePreset === 'custom'
                ? { id: 'custom', label: `Своя: ${s.customVramGb} ГБ VRAM`, vramGb: s.customVramGb, recommendedCtx: s.customVramGb >= 16 ? 16384 : s.customVramGb >= 10 ? 16384 : 8192, models: '', note: '' }
                : HARDWARE_PRESETS.find((p) => p.id === s.hardwarePreset);
            const q = z.object({ ctx: z.coerce.number().int().min(256).max(1_048_576).optional() }).parse(req.query);
            const steps = [...new Set([...CONTEXT_STEPS, ...(q.ctx ? [q.ctx] : [])])].sort((a, b) => a - b);
            return {
                preset,
                presets: HARDWARE_PRESETS,
                modelBytes: entry?.size ?? null,
                reasoning: REASONING_LEVELS.map((l) => planReasoning(l, profile, name)),
                context: steps.map((c) => estimateContext(profile, entry?.size ?? null, c, preset)),
                tradeoffs: CONTEXT_TRADEOFFS,
                profile,
            };
        }
        catch (e) {
            return sendError(reply, e);
        }
    });
    app.put('/api/models/:name/capabilities', async (req, reply) => {
        try {
            const name = ModelName.parse(req.params.name);
            const body = z.object({ capabilities: z.array(z.enum(KNOWN_CAPABILITIES)).nullable() }).parse(req.body);
            models.setOverride(name, body.capabilities);
            return { profile: await models.profile(name) };
        }
        catch (e) {
            return sendError(reply, e);
        }
    });
    app.post('/api/models/:name/unload', async (req, reply) => {
        try {
            const name = ModelName.parse(req.params.name);
            let embeddingOnly = false;
            try {
                const p = await models.profile(name);
                embeddingOnly = p.capabilities.includes('embedding') && !p.capabilities.includes('completion');
            }
            catch {
                /* unload anyway */
            }
            await ctx.client().unload(name, embeddingOnly);
            return { ok: true };
        }
        catch (e) {
            return sendError(reply, e);
        }
    });
    app.post('/api/models/:name/load', async (req, reply) => {
        try {
            const name = ModelName.parse(req.params.name);
            const t0 = Date.now();
            await ctx.client().load(name, settings.get().keepAlive);
            return { ok: true, loadMs: Date.now() - t0 };
        }
        catch (e) {
            return sendError(reply, e);
        }
    });
    app.delete('/api/models/:name', async (req, reply) => {
        try {
            const name = ModelName.parse(req.params.name);
            const body = z.object({ confirm: z.string() }).parse(req.body ?? {});
            if (body.confirm !== name)
                return reply.code(400).send({ error: 'Confirmation text must equal the model name' });
            await ctx.client().delete(name);
            return { ok: true };
        }
        catch (e) {
            return sendError(reply, e);
        }
    });
    /** Pull with progress over SSE. Closing the connection or POST /api/streams/:id/stop cancels. */
    app.post('/api/models/pull', async (req, reply) => {
        let name;
        try {
            name = ModelName.parse(z.object({ name: z.string() }).parse(req.body).name);
        }
        catch (e) {
            return sendError(reply, e);
        }
        // Phase 85: downloads from the model library can be switched off.
        if (!ctx.settings.get().network.modelLibrary)
            return reply.code(403).send({ error: 'Загрузка моделей из библиотеки выключена в настройках (Настройки → Сеть).', kind: 'network_disabled' });
        const sse = openSse(req, reply);
        const streamId = newId();
        const ac = streams.start(streamId, `pull:${name}`, 'pull');
        sse.send('start', { streamId, name });
        try {
            for await (const p of ctx.client().pull(name, AbortSignal.any([ac.signal, sse.signal])))
                sse.send('progress', p);
            sse.send('done', { name });
        }
        catch (e) {
            const oe = e instanceof OllamaError ? e : new OllamaError('http', e.message);
            sse.send(oe.kind === 'aborted' ? 'cancelled' : 'error', { kind: oe.kind, message: oe.message, hint: oe.hint });
        }
        finally {
            streams.end(streamId);
            sse.close();
        }
    });
    const presetRows = () => ctx.db.prepare('SELECT * FROM presets ORDER BY created_at').all().map((r) => ({
        id: r.id,
        name: r.name,
        description: r.description,
        options: JSON.parse(r.options),
        custom: true,
    }));
    app.get('/api/presets', async () => ({ presets: [...BUILTIN_PRESETS, ...presetRows()] }));
    app.post('/api/presets', async (req, reply) => {
        try {
            const b = z.object({ name: z.string().min(1).max(60), description: z.string().max(200).default(''), options: OptionsSchema.omit({ preset: true }) }).strict().parse(req.body);
            const id = `user-${newId()}`;
            ctx.db.prepare('INSERT INTO presets (id, name, description, options, created_at) VALUES (?, ?, ?, ?, ?)').run(id, b.name, b.description, JSON.stringify(b.options), Date.now());
            return { id, ...b, custom: true };
        }
        catch (e) {
            return sendError(reply, e);
        }
    });
    app.delete('/api/presets/:id', async (req, reply) => {
        const r = ctx.db.prepare('DELETE FROM presets WHERE id = ?').run(req.params.id);
        return Number(r.changes) ? { ok: true } : reply.code(404).send({ error: 'Not found (built-in presets cannot be deleted)' });
    });
    app.put('/api/models/:name/defaults', async (req, reply) => {
        try {
            const name = ModelName.parse(req.params.name);
            const b = z.object({ options: OptionsSchema.omit({ preset: true }).nullable() }).strict().parse(req.body);
            models.setDefaults(name, b.options);
            return { defaults: models.getDefaults(name) };
        }
        catch (e) {
            return sendError(reply, e);
        }
    });
    app.get('/api/modes', async () => ({ modes: MODES.map((m) => ({ id: m, ...MODE_AVAILABILITY[m], ...MODE_INFO[m], groups: MODE_GROUPS[m] })) }));
    // ---------- Streams ----------
    app.get('/api/streams', async () => ({ streams: streams.list() }));
    app.post('/api/streams/:id/stop', async (req) => ({ stopped: streams.stop(req.params.id) }));
    app.post('/api/streams/stop-all', async () => ({ stopped: streams.stopAll() }));
    /** The user's decision on a tool call that waits for approval in a running chat answer. */
    app.post('/api/streams/:id/decide', async (req, reply) => {
        const b = z.object({ callId: z.string().max(20), approve: z.boolean(), note: z.string().max(1000).optional() }).strict().parse(req.body);
        return ctx.approvals.decide(req.params.id, b.callId, b.approve, b.note) ? { ok: true } : reply.code(409).send({ error: 'Это действие уже не ожидает решения' });
    });
    // ---------- Conversations ----------
    const ConvCreate = z
        .object({
        title: z.string().min(1).max(200).optional(),
        model: ModelName.nullable().optional(),
        mode: z.enum(MODES).optional(),
        systemPrompt: z.string().max(20_000).nullable().optional(),
        options: OptionsSchema.optional(),
        folder: z.string().min(1).max(100).nullable().optional(),
        projectId: z.string().uuid().nullable().optional(),
    })
        .strict();
    const ConvPatch = ConvCreate.extend({ archived: z.boolean().optional(), pinned: z.boolean().optional() }).strict();
    app.get('/api/conversations', async (req, reply) => {
        try {
            const q = z
                .object({ q: z.string().max(200).optional(), archived: z.enum(['0', '1']).optional(), folder: z.string().max(100).optional(), projectId: z.string().uuid().optional() })
                .parse(req.query);
            return {
                conversations: repo.list({ projectId: q.projectId, q: q.q, archived: q.archived === '1', folder: q.folder === undefined ? undefined : q.folder === '' ? null : q.folder }),
                folders: repo.folders(),
            };
        }
        catch (e) {
            return sendError(reply, e);
        }
    });
    app.post('/api/conversations', async (req, reply) => {
        try {
            const body = ConvCreate.parse(req.body ?? {});
            if (body.projectId && !ctx.projects.get(body.projectId))
                return reply.code(404).send({ error: 'Проект не найден' });
            return repo.create({ ...body, model: body.model ?? settings.get().defaultModel });
        }
        catch (e) {
            return sendError(reply, e);
        }
    });
    app.get('/api/conversations/:id', async (req, reply) => {
        const id = req.params.id;
        const c = repo.get(id);
        if (!c)
            return reply.code(404).send({ error: 'Not found' });
        return { conversation: c, messages: repo.messages(id) };
    });
    app.patch('/api/conversations/:id', async (req, reply) => {
        try {
            const body = ConvPatch.parse(req.body ?? {});
            if (body.projectId && !ctx.projects.get(body.projectId))
                return reply.code(404).send({ error: 'Проект не найден' });
            const c = repo.update(req.params.id, body);
            if (!c)
                return reply.code(404).send({ error: 'Not found' });
            return c;
        }
        catch (e) {
            return sendError(reply, e);
        }
    });
    app.delete('/api/conversations/:id', async (req, reply) => {
        const id = req.params.id;
        if (!repo.get(id))
            return reply.code(404).send({ error: 'Not found' });
        streams.stopConversation(id);
        const files = repo.delete(id);
        await removeFiles(uploadsDir, files);
        return { ok: true };
    });
    app.get('/api/conversations/:id/export', async (req, reply) => {
        const id = req.params.id;
        const format = z.enum(['md', 'json']).catch('md').parse(req.query.format);
        const c = repo.get(id);
        if (!c)
            return reply.code(404).send({ error: 'Not found' });
        const msgs = repo.messages(id);
        const safeName = c.title.replace(/[^\p{L}\p{N}\-_ ]/gu, '').trim().slice(0, 60) || 'chat';
        if (format === 'json') {
            reply.header('content-disposition', `attachment; filename*=UTF-8''${encodeURIComponent(safeName)}.json`);
            return { exportedAt: new Date().toISOString(), app: 'Kovrelon Studio', conversation: c, messages: msgs };
        }
        const lines = [`# ${c.title}`, '', `- Модель: ${c.model ?? '—'}`, `- Режим: ${c.mode}`, `- Экспорт: ${new Date().toISOString()}`, ''];
        for (const m of msgs) {
            lines.push(`## ${m.role === 'user' ? 'Пользователь' : m.role === 'assistant' ? `Ассистент (${m.model ?? ''})` : m.role}`, '');
            if (m.attachments.length)
                lines.push(`_Вложения: ${m.attachments.map((a) => a.originalName ?? a.id).join(', ')}_`, '');
            if (m.thinking)
                lines.push('<details><summary>Рассуждения</summary>', '', m.thinking, '', '</details>', '');
            lines.push(m.content, '');
            if (m.status !== 'complete')
                lines.push(`_Статус: ${m.status}${m.error ? ` — ${m.error}` : ''}_`, '');
        }
        reply.header('content-type', 'text/markdown; charset=utf-8');
        reply.header('content-disposition', `attachment; filename*=UTF-8''${encodeURIComponent(safeName)}.md`);
        return lines.join('\n');
    });
    /** Branch: new conversation containing messages up to and including `uptoSeq`. */
    app.post('/api/conversations/:id/fork', async (req, reply) => {
        try {
            const id = req.params.id;
            const body = z.object({ uptoSeq: z.number().int().min(0) }).strict().parse(req.body);
            const c = repo.fork(id, body.uptoSeq, (f) => {
                const ext = path.extname(f);
                const nf = `${newId()}${ext}`;
                fs.copyFileSync(path.join(uploadsDir, path.basename(f)), path.join(uploadsDir, nf));
                const ex = path.join(uploadsDir, `${path.basename(f)}.extract.json`);
                if (fs.existsSync(ex))
                    fs.copyFileSync(ex, path.join(uploadsDir, `${nf}.extract.json`));
                return nf;
            });
            if (!c)
                return reply.code(404).send({ error: 'Not found' });
            return { conversation: c, messages: repo.messages(c.id) };
        }
        catch (e) {
            return sendError(reply, e);
        }
    });
    // ---------- Messages ----------
    app.post('/api/conversations/:id/messages', async (req, reply) => {
        try {
            const id = req.params.id;
            if (!repo.get(id))
                return reply.code(404).send({ error: 'Not found' });
            const body = z
                .object({ content: z.string().max(500_000), attachmentIds: z.array(z.string().uuid()).max(cfg.maxImagesPerMessage + 8).default([]) })
                .strict()
                .parse(req.body);
            if (!body.content.trim() && !body.attachmentIds.length)
                return reply.code(400).send({ error: 'Empty message' });
            const last = repo.messages(id).at(-1);
            if (last?.status === 'streaming')
                return reply.code(409).send({ error: 'Generation in progress' });
            try {
                return repo.addMessage(id, { role: 'user', content: body.content, attachmentIds: body.attachmentIds });
            }
            catch (e) {
                if (/Attachment .* not found or already used/.test(e.message))
                    return reply.code(409).send({ error: e.message });
                throw e;
            }
        }
        catch (e) {
            return sendError(reply, e);
        }
    });
    /** Edit a user message: replaces content and removes every later message. */
    app.patch('/api/messages/:id', async (req, reply) => {
        try {
            const body = z.object({ content: z.string().min(1).max(500_000) }).strict().parse(req.body);
            const m = repo.message(req.params.id);
            if (!m)
                return reply.code(404).send({ error: 'Not found' });
            if (m.role !== 'user')
                return reply.code(400).send({ error: 'Only user messages can be edited' });
            streams.stopConversation(m.conversationId);
            const files = repo.truncateAfter(m.conversationId, m.seq);
            await removeFiles(uploadsDir, files);
            return repo.updateMessage(m.id, { content: body.content });
        }
        catch (e) {
            return sendError(reply, e);
        }
    });
    app.post('/api/conversations/:id/generate', async (req, reply) => {
        const id = req.params.id;
        let regenerate = false;
        try {
            regenerate = z.object({ regenerate: z.boolean().default(false) }).parse(req.body ?? {}).regenerate;
        }
        catch (e) {
            return sendError(reply, e);
        }
        if (!repo.get(id))
            return reply.code(404).send({ error: 'Not found' });
        const sse = openSse(req, reply);
        try {
            await chat.generate(id, { regenerate, signal: sse.signal }, {
                start: (d) => sse.send('start', d),
                delta: (d) => sse.send('delta', d),
                toolCalls: (d) => sse.send('tool_calls', d),
                phase: (d) => sse.send('phase', d),
                stage: (d) => sse.send('stage', d),
                research: (d) => sse.send('research', d),
                step: (d) => sse.send('step', d),
                done: (d) => sse.send('done', d),
                error: (d) => sse.send('error', d),
                notice: (d) => sse.send('notice', d),
            });
        }
        catch (e) {
            req.log.error({ err: e }, 'generate failed');
            sse.send('error', { kind: 'internal', message: redact(e.message) });
        }
        finally {
            sse.close();
        }
    });
    // ---------- Uploads ----------
    app.post('/api/uploads', async (req, reply) => {
        try {
            const file = await req.file({ limits: { fileSize: cfg.maxImageBytes, files: 1 } });
            if (!file)
                return reply.code(400).send({ error: 'No file' });
            const buf = await file.toBuffer();
            if (file.file.truncated)
                return reply.code(413).send({ error: `Файл больше ${Math.round(cfg.maxImageBytes / 1024 / 1024)} МБ` });
            const info = sniffImage(buf);
            if (!info)
                return reply.code(415).send({ error: 'Неподдерживаемый формат изображения' });
            if (!OLLAMA_SAFE_FORMATS.includes(info.format))
                return reply.code(415).send({ error: `Формат ${info.format} нужно сконвертировать в PNG/JPEG перед отправкой (веб-интерфейс делает это автоматически)` });
            if (!info.width || !info.height || info.width > 16384 || info.height > 16384)
                return reply.code(415).send({ error: 'Недопустимые размеры изображения' });
            const fields = file.fields;
            const originalMime = typeof fields.originalMime?.value === 'string' ? fields.originalMime.value.slice(0, 100) : file.mimetype;
            const sha256 = createHash('sha256').update(buf).digest('hex');
            const fileName = `${newId()}.${info.format === 'jpeg' ? 'jpg' : info.format}`;
            await fsp.mkdir(uploadsDir, { recursive: true });
            await fsp.writeFile(path.join(uploadsDir, fileName), buf, { flag: 'wx' });
            const att = repo.addAttachment({
                kind: 'image',
                mime: info.mime,
                originalName: path.basename(file.filename || 'image').slice(0, 255),
                originalMime,
                size: buf.length,
                width: info.width ?? null,
                height: info.height ?? null,
                sha256,
                fileName,
            });
            return att;
        }
        catch (e) {
            const code = e.code;
            if (code === 'FST_REQ_FILE_TOO_LARGE')
                return reply.code(413).send({ error: 'Файл слишком большой' });
            if (code === 'FST_INVALID_MULTIPART_CONTENT_TYPE')
                return reply.code(400).send({ error: 'Expected multipart/form-data' });
            return sendError(reply, e);
        }
    });
    app.get('/api/uploads', async () => ({ images: repo.listImages(500) }));
    app.get('/api/uploads/:id', async (req, reply) => {
        const att = repo.attachment(req.params.id);
        if (!att)
            return reply.code(404).send({ error: 'Not found' });
        const p = path.join(uploadsDir, path.basename(att.fileName));
        if (!fs.existsSync(p))
            return reply.code(404).send({ error: 'File missing' });
        reply.header('content-type', att.mime);
        reply.header('cache-control', 'private, max-age=31536000, immutable');
        return reply.send(fs.createReadStream(p));
    });
    app.delete('/api/uploads/:id', async (req, reply) => {
        const att = repo.attachment(req.params.id);
        if (!att)
            return reply.code(404).send({ error: 'Not found' });
        if (att.messageId)
            return reply.code(409).send({ error: 'Attachment belongs to a sent message' });
        repo.deleteAttachment(att.id);
        await removeFiles(uploadsDir, [att.fileName]);
        return { ok: true };
    });
}
export async function removeFiles(dir, files) {
    // Documents keep their extracted text next to the original (`<file>.extract.json`).
    await Promise.all(files.flatMap((f) => [path.basename(f), `${path.basename(f)}.extract.json`]).map((f) => fsp.rm(path.join(dir, f), { force: true }).catch(() => { })));
}
//# sourceMappingURL=api.js.map