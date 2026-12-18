import path from 'node:path';
import { z } from 'zod';
import { ocrTools } from '../docs/extract.js';
import { findWhisper } from '../media/transcribe.js';
import { tools as mediaTools } from '../media/ffmpeg.js';
import { EducationConfigSchema } from '../education/service.js';
import { readHomework } from '../education/homework.js';
import { gradeQuiz, parseModelQuiz, QUIZ_GENERATE_PROMPT, QuizQuestionSchema } from '../education/quiz.js';
const DraftBody = z.object({
    id: z.string().uuid().optional(),
    title: z.string().trim().min(1).max(200),
    body: z.string().max(100_000).default(''),
    courseId: z.string().max(128).nullable().optional(),
    courseworkId: z.string().max(128).nullable().optional(),
}).strict();
const NoteBody = z.object({
    subject: z.string().trim().min(1).max(200),
    topic: z.string().trim().min(1).max(200),
    mistake: z.string().trim().min(1).max(4000),
}).strict();
function httpError(e) {
    const err = e;
    const status = err.statusCode ?? err.status;
    if (status && status >= 400 && status < 600)
        return { status, message: err.message ?? 'Ошибка' };
    return null;
}
export async function educationRoutes(app, ctx) {
    const edu = ctx.education;
    app.get('/api/education/status', async () => {
        const base = await edu.overview();
        const s = ctx.settings.get();
        const [models, mt, whisper, ocr] = await Promise.all([
            ctx.models.list().catch(() => []),
            mediaTools({ ffmpegPath: s.ffmpegPath, ffprobePath: s.ffprobePath }).catch(() => ({ ffmpeg: null, ffprobe: null })),
            findWhisper(s.whisperPath).catch(() => null),
            ocrTools({ tesseractPath: s.tesseractPath }).catch(() => ({ tesseract: null, pdftoppm: null })),
        ]);
        const vision = models.filter((m) => m.profile?.capabilities.includes('vision')).map((m) => m.name);
        return {
            ...base,
            models: models.map((m) => m.name),
            vision,
            voice: {
                uses: 'whisper.cpp и голоса Windows (speechSynthesis). Отдельного облачного распознавания нет.',
                sttReady: !!(mt.ffmpeg && whisper),
                ffmpeg: !!mt.ffmpeg,
                whisper: !!whisper,
            },
            tesseract: !!ocr.tesseract,
        };
    });
    app.patch('/api/education/config', async (req) => {
        const patch = EducationConfigSchema.partial().parse(req.body);
        return edu.updateConfig(patch);
    });
    app.post('/api/education/google/secret', async (req) => {
        const b = z.object({ secret: z.string().max(500) }).strict().parse(req.body);
        await edu.auth.saveClientSecret(b.secret.trim() ? b.secret : null);
        return { hasSecret: (await edu.auth.status()).hasSecret };
    });
    app.post('/api/education/google/start', async (req, reply) => {
        try {
            return await edu.auth.start();
        }
        catch (e) {
            return reply.code(409).send({ error: e.message });
        }
    });
    app.get('/api/education/google/flow/:id', async (req, reply) => edu.auth.flow(req.params.id) ?? reply.code(404).send({ error: 'Вход не найден' }));
    app.delete('/api/education/google/flow/:id', async (req) => ({ ok: edu.auth.cancel(req.params.id) }));
    app.delete('/api/education/google', async () => {
        await edu.auth.disconnect();
        return edu.overview();
    });
    app.post('/api/education/classroom/refresh', async (req, reply) => {
        try {
            return await edu.refreshClassroom(AbortSignal.timeout(60_000));
        }
        catch (e) {
            const http = httpError(e);
            if (http)
                return reply.code(http.status).send({ error: http.message, classroom: (await edu.overview()).classroom });
            throw e;
        }
    });
    app.get('/api/education/notes', async () => ({ notes: edu.notes() }));
    app.post('/api/education/notes', async (req) => {
        const b = NoteBody.parse(req.body);
        const row = edu.addNote(b);
        return { id: row.id, ...b, createdAt: row.createdAt };
    });
    app.delete('/api/education/notes/:id', async (req, reply) => {
        const ok = edu.deleteNote(req.params.id);
        return ok ? { ok: true } : reply.code(404).send({ error: 'Запись не найдена' });
    });
    app.get('/api/education/drafts', async () => ({ drafts: edu.drafts() }));
    app.post('/api/education/drafts', async (req) => edu.saveDraft(DraftBody.parse(req.body)));
    app.delete('/api/education/drafts/:id', async (req, reply) => {
        const id = z.string().uuid().parse(req.params.id);
        return edu.deleteDraft(id) ? { ok: true } : reply.code(404).send({ error: 'Черновик не найден' });
    });
    app.post('/api/education/research', async (req, reply) => {
        const b = z.object({ query: z.string().trim().min(2).max(500) }).strict().parse(req.body);
        try {
            return await edu.research(b.query, AbortSignal.timeout(45_000));
        }
        catch (e) {
            return reply.code(502).send({ error: e.message, searched: false });
        }
    });
    app.post('/api/education/generate', async (req, reply) => {
        const b = z.object({
            title: z.string().max(200).default('Заметки'),
            markdown: z.string().min(1).max(200_000),
            format: z.enum(['pdf', 'docx', 'xlsx', 'pptx']),
        }).strict().parse(req.body);
        try {
            const file = await edu.generate(b);
            const ascii = file.filename.replace(/[^\w.-]+/g, '_');
            return reply
                .header('content-disposition', `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(file.filename)}`)
                .header('cache-control', 'no-store')
                .type(file.mime)
                .send(file.body);
        }
        catch (e) {
            const http = httpError(e);
            if (http)
                return reply.code(http.status).send({ error: http.message });
            throw e;
        }
    });
    app.post('/api/education/extract', async (req, reply) => {
        const file = await req.file({ limits: { fileSize: 50 * 1024 * 1024, files: 1 } });
        if (!file)
            return reply.code(400).send({ error: 'Файл не передан' });
        const name = path.basename(file.filename || 'homework').slice(0, 255);
        const buf = await file.toBuffer();
        const s = ctx.settings.get();
        const tools = await ocrTools({ tesseractPath: s.tesseractPath });
        try {
            return await readHomework(buf, name, tools);
        }
        catch (e) {
            return reply.code(422).send({ error: e.message });
        }
    });
    app.post('/api/education/quiz/generate', async (req, reply) => {
        if (!edu.config().quiz)
            return reply.code(403).send({ error: 'Квизы выключены в настройках учёбы' });
        const b = z.object({
            model: z.string().min(1).max(200),
            topic: z.string().trim().min(1).max(300),
            count: z.number().int().min(1).max(12).default(4),
            includeImages: z.boolean().default(false),
        }).strict().parse(req.body);
        let vision = false;
        try {
            const prof = await ctx.models.profile(b.model);
            vision = prof.capabilities.includes('vision');
        }
        catch (e) {
            return reply.code(422).send({ error: e.message });
        }
        if (b.includeImages && !vision) {
            return reply.code(422).send({ error: `Модель ${b.model} не видит изображения. Квиз с картинками не составлен.` });
        }
        const prompt = `${QUIZ_GENERATE_PROMPT}\nТема: ${b.topic}\nКоличество вопросов: ${b.count}.\n${b.includeImages ? 'Не больше одного вопроса может иметь image: true.' : 'Не ставь image: true.'}`;
        let text = '';
        try {
            for await (const ch of ctx.client().chat({ model: b.model, messages: [{ role: 'user', content: prompt }], think: false, options: { temperature: 0.4, num_predict: 1400 } }, AbortSignal.timeout(120_000))) {
                text += ch.message?.content ?? '';
            }
        }
        catch (e) {
            return reply.code(502).send({ error: e.message });
        }
        try {
            return { ...parseModelQuiz(text, b.includeImages && vision), model: b.model, vision };
        }
        catch (e) {
            return reply.code(422).send({ error: e.message });
        }
    });
    app.post('/api/education/quiz/grade', async (req, reply) => {
        if (!edu.config().quiz)
            return reply.code(403).send({ error: 'Квизы выключены в настройках учёбы' });
        const b = z.object({
            questions: z.array(QuizQuestionSchema).min(1).max(20),
            answers: z.record(z.string(), z.string().max(2000)),
            vision: z.boolean().default(false),
        }).strict().parse(req.body);
        return gradeQuiz(b.questions, b.answers, b.vision);
    });
    app.post('/api/education/quiz/explain', async (req, reply) => {
        if (!edu.config().quiz)
            return reply.code(403).send({ error: 'Квизы выключены в настройках учёбы' });
        const b = z.object({
            model: z.string().min(1).max(200),
            prompt: z.string().min(1).max(2000),
            given: z.string().max(2000),
            expected: z.string().max(2000),
        }).strict().parse(req.body);
        const ask = `Ученик ответил на учебный вопрос. Локальная проверка Kovrelon уже поставила оценку; объясни ошибку. Не притворяйся учеником и никуда ничего не отправляй.\nВопрос: ${b.prompt}\nОтвет ученика: ${b.given}\nЭталон локальной проверки: ${b.expected}`;
        let text = '';
        try {
            for await (const ch of ctx.client().chat({ model: b.model, messages: [{ role: 'user', content: ask }], think: false, options: { temperature: 0.3, num_predict: 500 } }, AbortSignal.timeout(90_000))) {
                text += ch.message?.content ?? '';
            }
        }
        catch (e) {
            return reply.code(502).send({ error: e.message });
        }
        if (!text.trim())
            return reply.code(502).send({ error: 'Модель не вернула объяснение' });
        return { explanation: text.trim() };
    });
}
//# sourceMappingURL=education.js.map