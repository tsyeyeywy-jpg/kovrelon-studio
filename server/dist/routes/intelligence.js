import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { z } from 'zod';
import { openSse } from '../lib/sse.js';
import { newId } from '../lib/ids.js';
import { redact } from '../lib/redact.js';
import { docFormat, extractDocument, MAX_DOC_BYTES, ocrTools } from '../docs/extract.js';
import { KnowledgeBase } from '../services/knowledge.js';
import { PROVIDERS } from '../services/web.js';
import { extractBlocks, verifyBlocks } from '../verify/verify.js';
import { CONTEXT_STEPS, estimateContext } from '../services/hardware.js';
import { extractAudio, tools as mediaTools } from '../media/ffmpeg.js';
import { findWhisper, transcribe } from '../media/transcribe.js';
import { ALL_TOOL_NAMES } from '../toolkit/registry.js';
import { parseSkillManifest } from '../services/skills.js';
const P = (req) => req.params.id;
/** Phases 98, 102–110: context, arena, knowledge base, web, voice, tuning, extensions, prompts, timeline, updates. */
export async function intelligenceRoutes(app, ctx) {
    const { db, repo, settings, kb } = ctx;
    // ------------------------------------------------------------------ 98 smart context
    app.get('/api/conversations/:id/summary', async (req, reply) => (repo.get(P(req)) ? { summary: ctx.summaries.get(P(req)) } : reply.code(404).send({ error: 'Чат не найден' })));
    app.delete('/api/conversations/:id/summary', async (req) => (ctx.summaries.clear(P(req)), { ok: true }));
    // ------------------------------------------------------------------ 103 knowledge base
    const embedModels = async () => KnowledgeBase.embedModels(await ctx.models.list().catch(() => []));
    const pickModel = async (asked) => {
        const list = await embedModels();
        const m = asked || settings.get().knowledge.model || list[0];
        if (!m)
            throw Object.assign(new Error('Нет модели эмбеддингов. Установите, например, nomic-embed-text или bge-m3 (Модели → Загрузить).'), { statusCode: 422 });
        if (!list.includes(m))
            throw Object.assign(new Error(`Модель ${m} не установлена или не умеет эмбеддинги`), { statusCode: 422 });
        return m;
    };
    app.get('/api/kb', async () => ({ docs: kb.list(), models: await embedModels(), model: settings.get().knowledge.model }));
    app.get('/api/kb/:id/passages', async (req) => ({ passages: kb.passages(P(req)) }));
    app.delete('/api/kb/:id', async (req, reply) => (kb.remove(P(req)) ? { ok: true } : reply.code(404).send({ error: 'Документ не найден' })));
    app.post('/api/kb/search', async (req) => {
        const b = z.object({ q: z.string().min(1).max(2000), k: z.number().int().min(1).max(20).default(6) }).strict().parse(req.body);
        const installed = (await ctx.models.list().catch(() => [])).map((m) => m.name);
        return kb.search(b.q, b.k, installed);
    });
    /** Upload a document into the knowledge base (the user picked the file). */
    app.post('/api/kb/upload', async (req, reply) => {
        const file = await req.file({ limits: { fileSize: MAX_DOC_BYTES, files: 1 } });
        if (!file)
            return reply.code(400).send({ error: 'Нет файла' });
        const name = path.basename(file.filename || 'document').slice(0, 255);
        if (!docFormat(name)) {
            file.file.resume();
            return reply.code(415).send({ error: `Формат ${path.extname(name) || '(без расширения)'} не поддерживается: PDF, DOCX, TXT, MD и исходный код` });
        }
        const buf = await file.toBuffer();
        if (file.file.truncated)
            return reply.code(413).send({ error: 'Файл слишком большой' });
        const model = await pickModel(file.fields.model?.value);
        const t = await ocrTools({ tesseractPath: settings.get().tesseractPath });
        try {
            const doc = await extractDocument(buf, name, { tesseract: t.tesseract, pdftoppm: t.pdftoppm });
            return await kb.add({ name, source: 'upload', bytes: buf.length, doc, model });
        }
        catch (e) {
            return reply.code(422).send({ error: redact(e.message) });
        }
    });
    /** Add a file from an approved workspace (chat folder or a project the user opened). Paths are confined to it. */
    app.post('/api/kb/from-workspace', async (req, reply) => {
        const b = z.object({ kind: z.enum(['project', 'chat']), id: z.string().max(64), path: z.string().min(1).max(1024), model: z.string().max(200).optional() }).strict().parse(req.body);
        const first = b.kind === 'project' ? ctx.projects.workspace(b.id) : ctx.workspaces.scopeFor({ id: b.id, projectId: null }).ws;
        const { ws, rel } = first.target(b.path);
        let abs;
        try {
            abs = ws.resolve(rel);
        }
        catch (e) {
            return reply.code(403).send({ error: e.message });
        }
        if (!fs.existsSync(abs) || !fs.statSync(abs).isFile())
            return reply.code(404).send({ error: 'Файл не найден' });
        if (!docFormat(abs))
            return reply.code(415).send({ error: 'Этот тип файла не индексируется' });
        const st = fs.statSync(abs);
        if (st.size > MAX_DOC_BYTES)
            return reply.code(413).send({ error: 'Файл слишком большой' });
        const model = await pickModel(b.model);
        const buf = await fsp.readFile(ws.resolve(rel, { mustExist: true }));
        const doc = await extractDocument(buf, path.basename(abs), {});
        return kb.add({ name: ws.rel(abs), source: `${b.kind}:${b.id}`, bytes: buf.length, doc, model });
    });
    // ------------------------------------------------------------------ 104 web search
    app.get('/api/web/providers', async () => ({ providers: PROVIDERS, enabled: settings.get().network.web, provider: settings.get().network.webProvider }));
    app.post('/api/web/search', async (req, reply) => {
        const b = z.object({ q: z.string().min(1).max(300), provider: z.enum(['duckduckgo', 'wikipedia', 'mdn', 'mslearn']).optional() }).strict().parse(req.body);
        try {
            return { results: await ctx.web.search(b.q, (b.provider ?? settings.get().network.webProvider)) };
        }
        catch (e) {
            return reply.code(settings.get().network.web ? 502 : 403).send({ error: e.message });
        }
    });
    // ------------------------------------------------------------------ 108 prompt library
    const BUILTIN = [
        { category: 'Программирование', title: 'Реализовать функцию', body: 'Напиши функцию {{название}} на {{язык}}, которая {{что делает}}.\nТребования: обработка ошибок, комментарии к неочевидным местам, пример использования.' },
        { category: 'Программирование', title: 'Объяснить код', body: 'Объясни, что делает этот код, по шагам. Укажи возможные ошибки и граничные случаи.\n\n```\n{{код}}\n```' },
        { category: 'Оптимизация', title: 'Ускорить горячий участок', body: 'Вот участок кода, который тормозит: \n```\n{{код}}\n```\nПредложи оптимизации по убыванию выигрыша. Для каждой: почему быстрее, чем рискуем, как измерить.' },
        { category: 'Оптимизация', title: 'Снизить нагрузку на GPU/CPU', body: 'Игра/приложение: {{описание}}. Узкое место: {{CPU или GPU}}. Предложи изменения с оценкой эффекта и способом проверки (профилировщик, счётчики).' },
        { category: 'Отладка', title: 'Найти причину ошибки', body: 'Ошибка:\n```\n{{текст ошибки}}\n```\nКонтекст: {{что делал}}. Назови вероятные причины по убыванию вероятности и как проверить каждую.' },
        { category: 'Отладка', title: 'Минимальный пример', body: 'Помоги сделать минимальный воспроизводимый пример для бага: {{описание}}.' },
        { category: 'Исследование', title: 'Сравнить варианты', body: 'Сравни {{вариант A}} и {{вариант B}} для задачи {{задача}}: плюсы, минусы, когда что выбирать. Если не уверен в фактах — так и скажи.' },
        { category: 'Документы', title: 'Краткое содержание', body: 'Сделай краткое содержание приложенного документа: главные мысли, цифры, выводы. Ссылайся на страницы.' },
        { category: 'Документы', title: 'README для проекта', body: 'Напиши README для проекта {{название}}: назначение, установка, запуск, структура, лицензия.' },
    ];
    const seed = () => {
        const n = db.prepare('SELECT COUNT(*) AS n FROM prompt_library').get().n;
        if (n)
            return;
        const t = Date.now();
        const ins = db.prepare('INSERT INTO prompt_library (id, title, category, body, builtin, created_at, updated_at) VALUES (?, ?, ?, ?, 1, ?, ?)');
        for (const p of BUILTIN)
            ins.run(newId(), p.title, p.category, p.body, t, t);
    };
    const rowP = (r) => ({ id: r.id, title: r.title, category: r.category, body: r.body, builtin: !!r.builtin, createdAt: Number(r.created_at), updatedAt: Number(r.updated_at) });
    const PromptBody = z.object({ title: z.string().min(1).max(120), category: z.string().min(1).max(60), body: z.string().min(1).max(20_000) }).strict();
    app.get('/api/prompts', async () => (seed(), { prompts: db.prepare('SELECT * FROM prompt_library ORDER BY category, title').all().map(rowP) }));
    app.post('/api/prompts', async (req) => {
        const b = PromptBody.parse(req.body);
        const id = newId();
        const t = Date.now();
        db.prepare('INSERT INTO prompt_library (id, title, category, body, builtin, created_at, updated_at) VALUES (?, ?, ?, ?, 0, ?, ?)').run(id, b.title, b.category, b.body, t, t);
        return rowP(db.prepare('SELECT * FROM prompt_library WHERE id = ?').get(id));
    });
    app.put('/api/prompts/:id', async (req, reply) => {
        const b = PromptBody.parse(req.body);
        const r = db.prepare('UPDATE prompt_library SET title = ?, category = ?, body = ?, updated_at = ? WHERE id = ?').run(b.title, b.category, b.body, Date.now(), P(req));
        return r.changes ? rowP(db.prepare('SELECT * FROM prompt_library WHERE id = ?').get(P(req))) : reply.code(404).send({ error: 'Не найдено' });
    });
    app.delete('/api/prompts/:id', async (req) => (db.prepare('DELETE FROM prompt_library WHERE id = ?').run(P(req)), { ok: true }));
    app.get('/api/prompts/export', async (_req, reply) => {
        const items = db.prepare('SELECT title, category, body FROM prompt_library ORDER BY category, title').all().map((r) => ({ title: r.title, category: r.category, body: r.body }));
        reply.header('content-disposition', 'attachment; filename="kovrelon-prompts.json"');
        return { format: 'nexus-prompts', version: 1, items };
    });
    /** Import: prompts are plain text templates; they never carry permissions or settings. */
    app.post('/api/prompts/import', async (req) => {
        const b = z.object({ format: z.literal('nexus-prompts').optional(), version: z.number().optional(), items: z.array(z.object({ title: z.string().min(1).max(120), category: z.string().min(1).max(60), body: z.string().min(1).max(20_000) }).passthrough()).max(500) }).parse(req.body);
        const t = Date.now();
        const ins = db.prepare('INSERT INTO prompt_library (id, title, category, body, builtin, created_at, updated_at) VALUES (?, ?, ?, ?, 0, ?, ?)');
        let added = 0;
        for (const it of b.items) {
            if (db.prepare('SELECT 1 FROM prompt_library WHERE title = ? AND body = ?').get(it.title, it.body))
                continue;
            ins.run(newId(), it.title, it.category, it.body, t, t);
            added++;
        }
        return { added, skipped: b.items.length - added };
    });
    // ------------------------------------------------------------------ 102 model arena
    app.get('/api/arena', async () => {
        const runs = db.prepare('SELECT * FROM arena_runs ORDER BY created_at DESC LIMIT 100').all().map((r) => ({ id: r.id, prompt: r.prompt, result: JSON.parse(r.result), vote: r.vote ?? null, createdAt: Number(r.created_at) }));
        // Aggregates use only measured runs and the user's own votes.
        const stats = new Map();
        for (const run of runs) {
            for (const side of ['a', 'b']) {
                const s = run.result[side];
                if (!s?.model)
                    continue;
                const e = stats.get(s.model) ?? { model: s.model, runs: 0, wins: 0, losses: 0, ties: 0, tps: [], ttft: [] };
                e.runs++;
                if (s.metrics?.tps)
                    e.tps.push(s.metrics.tps);
                if (s.metrics?.ttft_ms)
                    e.ttft.push(s.metrics.ttft_ms);
                if (run.vote === side)
                    e.wins++;
                else if (run.vote === 'tie')
                    e.ties++;
                else if (run.vote === 'a' || run.vote === 'b' || run.vote === 'both_bad')
                    e.losses++;
                stats.set(s.model, e);
            }
        }
        const avg = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : null);
        return { runs, stats: [...stats.values()].map((e) => ({ model: e.model, runs: e.runs, wins: e.wins, losses: e.losses, ties: e.ties, avgTps: avg(e.tps), avgTtftMs: avg(e.ttft) })) };
    });
    app.post('/api/arena/:id/vote', async (req, reply) => {
        const b = z.object({ vote: z.enum(['a', 'b', 'tie', 'both_bad']) }).strict().parse(req.body);
        return db.prepare('UPDATE arena_runs SET vote = ? WHERE id = ?').run(b.vote, P(req)).changes ? { ok: true } : reply.code(404).send({ error: 'Не найдено' });
    });
    app.delete('/api/arena/:id', async (req) => (db.prepare('DELETE FROM arena_runs WHERE id = ?').run(P(req)), { ok: true }));
    /** Same prompt to two local models, one after the other (the first is unloaded before the second loads). */
    app.post('/api/arena/run', async (req, reply) => {
        const b = z.object({ prompt: z.string().min(1).max(20_000), a: z.string().min(1).max(200), b: z.string().min(1).max(200), numCtx: z.number().int().min(512).max(131072).default(4096), numPredict: z.number().int().min(16).max(8192).default(1024), verify: z.boolean().default(true) }).strict().parse(req.body);
        const installed = (await ctx.models.list().catch(() => [])).map((m) => m.name);
        for (const m of [b.a, b.b])
            if (!installed.includes(m))
                return reply.code(404).send({ error: `Модель ${m} не установлена` });
        const sse = openSse(req, reply);
        const id = newId();
        const result = { numCtx: b.numCtx, numPredict: b.numPredict };
        try {
            for (const [side, model] of [['a', b.a], ['b', b.b]]) {
                const other = side === 'a' ? b.b : b.a;
                await ctx.client().unload(other).catch(() => { });
                sse.send('side', { side, model, status: 'running' });
                const t0 = Date.now();
                let text = '';
                let first = 0;
                const m = {};
                for await (const ch of ctx.client().chat({ model, messages: [{ role: 'user', content: b.prompt }], options: { ...await ctx.contextEngine.placementFor(model, b.numCtx), num_predict: b.numPredict }, stream: true }, sse.signal)) {
                    const c = ch.message?.content ?? '';
                    if (c && !first)
                        first = Date.now();
                    text += c;
                    if (c)
                        sse.send('delta', { side, content: c });
                    if (ch.done)
                        for (const k of ['eval_count', 'eval_duration', 'prompt_eval_count', 'prompt_eval_duration', 'load_duration', 'total_duration'])
                            if (typeof ch[k] === 'number')
                                m[k] = ch[k];
                }
                m.wall_ms = Date.now() - t0;
                if (first)
                    m.ttft_ms = first - t0;
                if (m.eval_count && m.eval_duration)
                    m.tps = m.eval_count / (m.eval_duration / 1e9);
                if (m.prompt_eval_count)
                    m.ctx_used_pct = (100 * ((m.prompt_eval_count ?? 0) + (m.eval_count ?? 0))) / b.numCtx;
                const ps = await ctx.client().ps().catch(() => []);
                const loaded = ps.find((p) => p.name === model || p.model === model);
                const memory = loaded ? { size: loaded.size, sizeVram: loaded.size_vram ?? null } : null;
                let verify = null;
                if (b.verify) {
                    const blocks = extractBlocks(text);
                    verify = blocks.length ? await verifyBlocks(blocks, { includeDirs: settings.get().verifyIncludeDirs, signal: sse.signal }).then((r) => ({ compiled: r.compiled, verdicts: r.blocks.map((x) => x.verdict), note: r.note })) : { compiled: false, verdicts: [], note: 'В ответе нет блоков кода' };
                }
                result[side] = { model, text, metrics: m, memory, verify };
                sse.send('side', { side, model, status: 'done', ...result[side] });
            }
            db.prepare('INSERT INTO arena_runs (id, prompt, result, vote, created_at) VALUES (?, ?, ?, NULL, ?)').run(id, b.prompt, JSON.stringify(result), Date.now());
            sse.send('done', { id });
        }
        catch (e) {
            sse.send('error', { message: sse.signal.aborted ? 'Остановлено' : redact(e.message) });
        }
        finally {
            sse.close();
        }
    });
    // ------------------------------------------------------------------ 109 activity timeline
    app.get('/api/conversations/:id/timeline', async (req, reply) => {
        const conv = repo.get(P(req));
        if (!conv)
            return reply.code(404).send({ error: 'Чат не найден' });
        const events = [];
        for (const m of repo.messages(conv.id)) {
            if (m.role === 'user') {
                events.push({ at: m.createdAt, messageId: m.id, kind: 'request', title: 'Запрос', status: 'ok', detail: m.content.slice(0, 200) });
                continue;
            }
            if (m.role !== 'assistant')
                continue;
            for (const w of (m.workflow ?? [])) {
                if (w.phase === 'stage')
                    events.push({ at: m.createdAt, messageId: m.id, kind: `stage:${w.stage}`, title: { plan: 'План', code: 'Код', review: 'Проверка моделью', verify: 'Проверка компилятором' }[w.stage ?? ''] ?? w.stage ?? '', status: w.status ?? 'done', model: w.model ?? null, detail: w.content.slice(0, 300), ms: w.metrics?.wall_ms });
                else if (w.phase === 'sources')
                    events.push({ at: m.createdAt, messageId: m.id, kind: 'sources', title: 'Источники', status: 'ok', detail: `${w.sources?.length ?? 0} шт.` });
            }
            for (const s of (m.steps ?? [])) {
                if (s.kind !== 'tool')
                    continue;
                events.push({ at: m.createdAt, messageId: m.id, kind: s.name?.startsWith('computer_') ? 'computer' : 'tool', title: s.name ?? 'tool', status: s.status ?? 'unknown', ms: s.ms, files: s.artifacts?.map((a) => a.path), detail: s.status === 'ok' ? undefined : (s.output ?? '').slice(0, 300) });
            }
            events.push({ at: m.createdAt, messageId: m.id, kind: 'answer', title: m.status === 'complete' ? 'Ответ готов' : m.status === 'stopped' ? 'Остановлено' : m.status === 'streaming' ? 'Генерация идёт' : 'Ответ с ошибкой', status: m.status, model: m.model, ms: m.metrics?.wall_ms ?? m.metrics?.total_wall_ms, detail: m.error ?? undefined });
        }
        const files = [...new Set(events.flatMap((e) => e.files ?? []))];
        return { events, summary: { tools: events.filter((e) => e.kind === 'tool' || e.kind === 'computer').length, failed: events.filter((e) => ['error', 'invalid'].includes(e.status)).length, files } };
    });
    // ------------------------------------------------------------------ 106 hardware auto-tuning
    const PROFILES = {
        balanced: { keepAlive: '5m', lowResourceMode: false, pauseBackground: false, maxCtx: 32768, label: 'Сбалансированный' },
        performance: { keepAlive: '30m', lowResourceMode: false, pauseBackground: false, maxCtx: 131072, label: 'Производительность' },
        quiet: { keepAlive: '1m', lowResourceMode: true, pauseBackground: true, maxCtx: 8192, label: 'Ноутбук / тихий' },
    };
    app.get('/api/tuning', async () => {
        const s = settings.get();
        const g = await ctx.monitor.queryGpus().catch((e) => ({ gpus: [], error: e.message }));
        const gpu = g.gpus[0];
        const ps = await ctx.client().ps().catch(() => []);
        const ram = { total: os.totalmem(), free: os.freemem() };
        const vramGb = gpu?.memTotalMiB ? gpu.memTotalMiB / 1024 : null;
        const preset = { id: 'measured', label: gpu?.name ?? 'CPU', vramGb: vramGb ?? 0, recommendedCtx: 4096, models: '', note: '' };
        const prof = PROFILES[s.perfProfile];
        const list = await ctx.models.list().catch(() => []);
        const recs = list
            .filter((m) => m.profile?.capabilities.includes('completion'))
            .map((m) => {
            const max = Math.min(prof.maxCtx, m.profile.contextLength ?? 4096);
            const steps = [...CONTEXT_STEPS, 65536, 131072].filter((c) => c <= max);
            const est = steps.map((c) => estimateContext(m.profile, m.size, c, preset));
            const best = vramGb ? [...est].reverse().find((e) => e.fit === 'gpu') : est.find((e) => e.ctx === 4096);
            return { model: m.name, size: m.size, current: m.defaults.num_ctx ?? null, recommended: best?.ctx ?? null, fit: best?.fit ?? (vramGb ? 'spill' : 'cpu'), note: best ? best.note : 'Даже 4096 токенов не помещаются в VRAM целиком — часть модели будет на CPU.', estimates: est.map((e) => ({ ctx: e.ctx, fit: e.fit, totalBytes: e.totalBytes })) };
        });
        const warnings = [];
        if (ram.free / ram.total < 0.12)
            warnings.push(`Мало свободной оперативной памяти: ${(ram.free / 1024 ** 3).toFixed(1)} из ${(ram.total / 1024 ** 3).toFixed(1)} ГБ.`);
        if (gpu?.memUsedMiB && gpu.memTotalMiB && gpu.memUsedMiB / gpu.memTotalMiB > 0.92)
            warnings.push(`Видеопамять почти заполнена: ${gpu.memUsedMiB} из ${gpu.memTotalMiB} МиБ.`);
        if (gpu?.tempC && gpu.tempC >= 85)
            warnings.push(`GPU горячий: ${gpu.tempC} °C — частоты могут снижаться.`);
        for (const p of ps)
            if (p.size && p.size_vram !== undefined && p.size_vram < p.size * 0.98)
                warnings.push(`${p.name}: в VRAM ${Math.round((100 * p.size_vram) / p.size)}% модели, остальное на CPU — генерация медленнее. Уменьшите контекст или выберите модель меньше.`);
        if (!gpu)
            warnings.push(g.error ?? 'GPU NVIDIA не найден: рекомендации рассчитаны для работы на CPU.');
        return {
            measured: { gpu: gpu ?? null, gpuError: g.error, ram, loaded: ps.map((p) => ({ name: p.name, size: p.size, sizeVram: p.size_vram ?? null, contextLength: p.context_length ?? null })) },
            profile: s.perfProfile,
            profiles: Object.fromEntries(Object.entries(PROFILES).map(([k, v]) => [k, { label: v.label, keepAlive: v.keepAlive, lowResourceMode: v.lowResourceMode, pauseBackground: v.pauseBackground, maxCtx: v.maxCtx }])),
            recommendations: recs,
            warnings,
            note: 'Рекомендации — оценка по размеру модели и KV-кэша, не замер. Нагрузка на CPU не бывает нулевой: Ollama и интерфейс всегда используют процессор.',
        };
    });
    app.post('/api/tuning/apply', async (req) => {
        const b = z.object({ profile: z.enum(['balanced', 'performance', 'quiet']).optional(), model: z.string().max(200).optional(), numCtx: z.number().int().min(512).max(1_048_576).optional() }).strict().parse(req.body);
        if (b.profile) {
            const p = PROFILES[b.profile];
            settings.update({ perfProfile: b.profile, keepAlive: p.keepAlive, lowResourceMode: p.lowResourceMode, pauseBackground: p.pauseBackground });
            ctx.jobs.setPaused(p.pauseBackground);
        }
        if (b.model && b.numCtx)
            ctx.models.setDefaults(b.model, { ...ctx.models.getDefaults(b.model), num_ctx: b.numCtx });
        return { ok: true, settings: settings.get().perfProfile };
    });
    app.post('/api/tuning/unload', async () => {
        const ps = await ctx.client().ps().catch(() => []);
        const done = [];
        for (const p of ps)
            if (await ctx.client().unload(p.name).then(() => true).catch(() => false))
                done.push(p.name);
        return { unloaded: done };
    });
    // ------------------------------------------------------------------ 105 voice (local speech recognition)
    app.get('/api/voice/status', async () => {
        const s = settings.get();
        const mt = await mediaTools({ ffmpegPath: s.ffmpegPath, ffprobePath: s.ffprobePath });
        const whisper = await findWhisper(s.whisperPath);
        const model = s.whisperModel && fs.existsSync(s.whisperModel) ? s.whisperModel : null;
        return { stt: { ready: !!(mt.ffmpeg && whisper && model), ffmpeg: !!mt.ffmpeg, whisper: !!whisper, model: !!model }, voice: s.voice };
    });
    /** Push-to-talk audio recorded in the app only while the user holds the button. Transcribed locally, then deleted. */
    app.post('/api/voice/transcribe', async (req, reply) => {
        const s = settings.get();
        const mt = await mediaTools({ ffmpegPath: s.ffmpegPath, ffprobePath: s.ffprobePath });
        const whisper = await findWhisper(s.whisperPath);
        if (!mt.ffmpeg || !whisper || !s.whisperModel || !fs.existsSync(s.whisperModel))
            return reply.code(501).send({ error: 'Распознавание речи не настроено: нужны ffmpeg, whisper.cpp и модель whisper (Настройки → Инструменты).' });
        const file = await req.file({ limits: { fileSize: 25 * 1024 * 1024, files: 1 } });
        if (!file)
            return reply.code(400).send({ error: 'Нет аудио' });
        const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'nexus-voice-'));
        try {
            const src = path.join(dir, 'in.webm');
            await fsp.writeFile(src, await file.toBuffer());
            const wav = path.join(dir, 'in.wav');
            await extractAudio(mt.ffmpeg, src, wav);
            const segs = await transcribe(whisper, s.whisperModel, wav, { language: s.voice.language || 'auto' });
            return { text: segs.map((x) => x.text).join(' ').replace(/\s+/g, ' ').trim() };
        }
        catch (e) {
            return reply.code(500).send({ error: redact(e.message) });
        }
        finally {
            await fsp.rm(dir, { recursive: true, force: true }).catch(() => { });
        }
    });
    // ------------------------------------------------------------------ 107 trusted skill extensions
    /** Review an extension file: what it asks for, whether it fits this version. Nothing is installed. */
    app.post('/api/skills/review', async (req, reply) => {
        const b = z.object({ text: z.string().min(1).max(64_000), fileName: z.string().max(200).default('skill') }).strict().parse(req.body);
        try {
            return parseSkillManifest(b.text, b.fileName.replace(/\.(json|md|txt)$/i, ''), ctx.version, ALL_TOOL_NAMES);
        }
        catch (e) {
            return reply.code(400).send({ error: `Не удалось прочитать расширение: ${e.message}` });
        }
    });
    /** Install after the user reviewed it. Only the permissions the user ticked are granted, and only existing tools. */
    app.post('/api/skills/install', async (req, reply) => {
        const b = z.object({ approve: z.literal(true), text: z.string().min(1).max(64_000), fileName: z.string().max(200).default('skill'), grant: z.array(z.string().max(40)).max(30).default([]) }).strict().safeParse(req.body);
        if (!b.success)
            return reply.code(400).send({ error: 'Установка требует подтверждения пользователя (approve: true)' });
        const m = parseSkillManifest(b.data.text, b.data.fileName.replace(/\.(json|md|txt)$/i, ''), ctx.version, ALL_TOOL_NAMES);
        if (!m.compatible.ok)
            return reply.code(409).send({ error: m.compatible.reason });
        const bad = b.data.grant.filter((t) => !m.permissions.includes(t) || !ALL_TOOL_NAMES.includes(t));
        if (bad.length)
            return reply.code(400).send({ error: `Нельзя выдать разрешения, которые расширение не запрашивало или которых нет: ${bad.join(', ')}` });
        const id = `custom-${m.id}`.slice(0, 47);
        const skill = { id, name: m.name, description: m.description, instructions: m.instructions, tools: b.data.grant, version: m.version, author: m.author, source: 'extension' };
        settings.update({ customSkills: [...settings.get().customSkills.filter((c) => c.id !== id), skill] });
        return skill;
    });
    // ------------------------------------------------------------------ 110 updates (GitHub Releases)
    const cmpVer = (a, b) => {
        const p = (v) => {
            const m = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9a-z.-]+))?/i.exec(v.trim());
            return m ? { n: [Number(m[1]), Number(m[2]), Number(m[3])], pre: m[4] ?? '' } : { n: [0, 0, 0], pre: v };
        };
        const x = p(a);
        const y = p(b);
        for (let i = 0; i < 3; i++)
            if (x.n[i] !== y.n[i])
                return x.n[i] - y.n[i];
        if (x.pre === y.pre)
            return 0;
        if (!x.pre)
            return 1;
        if (!y.pre)
            return -1;
        return x.pre.localeCompare(y.pre, 'en', { numeric: true });
    };
    const updatesDir = path.join(ctx.cfg.dataDir, 'updates');
    app.get('/api/updates/check', async (_req, reply) => {
        const s = settings.get();
        if (!s.network.updates)
            return reply.code(403).send({ error: 'Проверка обновлений выключена (Настройки → Обновления).', kind: 'network_disabled' });
        try {
            const rels = (await ctx.github.releases(s.updateRepo)).filter((r) => s.updateChannel === 'beta' || !r.prerelease);
            rels.sort((a, b) => cmpVer(b.tag, a.tag));
            const latest = rels[0] ?? null;
            return { current: ctx.version, channel: s.updateChannel, repo: s.updateRepo, latest, newer: latest ? cmpVer(latest.tag, ctx.version) > 0 : false, checkedAt: Date.now() };
        }
        catch (e) {
            const ge = e;
            return reply.code(ge.status && ge.status < 600 ? ge.status : 502).send({ error: ge.message });
        }
    });
    app.get('/api/updates/downloads', async () => ({ dir: updatesDir, files: fs.existsSync(updatesDir) ? fs.readdirSync(updatesDir).filter((f) => !f.endsWith('.part')).map((f) => ({ name: f, bytes: fs.statSync(path.join(updatesDir, f)).size })) : [] }));
    /**
     * Download one asset of a release, after the user confirmed. A database backup is made first.
     * The file is kept only if its SHA-256 matches the release's published checksum (GitHub asset
     * digest or a SHA256SUMS file in the same release); otherwise it is deleted.
     */
    app.post('/api/updates/download', async (req, reply) => {
        const b = z.object({ confirm: z.literal(true), tag: z.string().max(100), asset: z.string().max(200) }).strict().safeParse(req.body);
        if (!b.success)
            return reply.code(400).send({ error: 'Нужно подтверждение пользователя (confirm: true)' });
        const s = settings.get();
        if (!s.network.updates)
            return reply.code(403).send({ error: 'Проверка обновлений выключена (Настройки → Обновления).' });
        const rel = (await ctx.github.releases(s.updateRepo)).find((r) => r.tag === b.data.tag);
        const asset = rel?.assets.find((a) => a.name === b.data.asset);
        if (!rel || !asset)
            return reply.code(404).send({ error: 'Файл релиза не найден' });
        if (!/\.(exe|zip)$/i.test(asset.name))
            return reply.code(400).send({ error: 'Скачиваются только .exe и .zip' });
        let expected = asset.digest?.startsWith('sha256:') ? asset.digest.slice(7).toLowerCase() : null;
        if (!expected) {
            const sums = rel.assets.find((a) => /^SHA256SUMS(\.txt)?$/i.test(a.name));
            if (sums) {
                await fsp.mkdir(updatesDir, { recursive: true });
                const tmp = path.join(updatesDir, `${newId()}.sums.part`);
                await ctx.github.downloadAsset(s.updateRepo, sums.id, tmp);
                const line = (await fsp.readFile(tmp, 'utf8')).split(/\r?\n/).find((l) => l.trim().endsWith(asset.name));
                await fsp.rm(tmp, { force: true });
                expected = line ? (line.trim().split(/\s+/)[0] ?? '').toLowerCase() : null;
            }
        }
        if (!expected || !/^[0-9a-f]{64}$/.test(expected))
            return reply.code(422).send({ error: 'У этого файла нет опубликованной контрольной суммы SHA-256 — скачивание отменено, чтобы не установить непроверенный пакет.' });
        const backup = ctx.backups.create('manual');
        await fsp.mkdir(updatesDir, { recursive: true });
        const dest = path.join(updatesDir, path.basename(asset.name));
        const part = `${dest}.part`;
        try {
            const r = await ctx.github.downloadAsset(s.updateRepo, asset.id, part);
            if (r.sha256 !== expected) {
                await fsp.rm(part, { force: true });
                return reply.code(422).send({ error: `Контрольная сумма не совпала (ожидалась ${expected.slice(0, 12)}…, получена ${r.sha256.slice(0, 12)}…). Файл удалён.` });
            }
            await fsp.rename(part, dest);
            return { path: dest, bytes: r.bytes, sha256: r.sha256, verified: true, backup: backup.name, notes: rel.notes };
        }
        catch (e) {
            await fsp.rm(part, { force: true }).catch(() => { });
            return reply.code(502).send({ error: redact(e.message) });
        }
    });
}
//# sourceMappingURL=intelligence.js.map