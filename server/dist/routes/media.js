import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { z } from 'zod';
import { newId } from '../lib/ids.js';
import { probe, tools, extractFrame, extractAudio, transcodePreview, cutClip, waveform, MediaToolsMissing } from '../media/ffmpeg.js';
import { AUDIO_EXT, VIDEO_EXT, runAnalysis } from '../media/service.js';
import { findWhisper, transcribe, toSrt, toVtt } from '../media/transcribe.js';
const MAX_MEDIA_BYTES = 8 * 1024 ** 3;
/** Serve a file with HTTP Range support (needed for seeking in <video>). Never reads the whole file into memory. */
export function sendRange(req, reply, file, mime) {
    const size = fs.statSync(file).size;
    const range = req.headers.range;
    reply.header('accept-ranges', 'bytes');
    reply.header('content-type', mime);
    reply.header('cache-control', 'private, max-age=3600');
    const m = range && /^bytes=(\d*)-(\d*)$/.exec(range);
    if (m) {
        let start = m[1] ? Number(m[1]) : size - Number(m[2]);
        let end = m[1] && m[2] ? Number(m[2]) : size - 1;
        if (!m[1])
            end = size - 1;
        start = Math.max(0, start);
        end = Math.min(size - 1, end);
        if (start > end)
            return reply.code(416).header('content-range', `bytes */${size}`).send();
        reply.code(206).header('content-range', `bytes ${start}-${end}/${size}`).header('content-length', end - start + 1);
        return reply.send(fs.createReadStream(file, { start, end }));
    }
    reply.header('content-length', size);
    return reply.send(fs.createReadStream(file));
}
const MIME = { '.mp4': 'video/mp4', '.m4v': 'video/mp4', '.webm': 'video/webm', '.mov': 'video/quicktime', '.mkv': 'video/x-matroska', '.avi': 'video/x-msvideo', '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.ogg': 'audio/ogg', '.opus': 'audio/ogg', '.flac': 'audio/flac', '.m4a': 'audio/mp4', '.aac': 'audio/aac' };
export async function mediaRoutes(app, ctx) {
    const { media, jobs, settings } = ctx;
    const T = async () => {
        const s = settings.get();
        const t = await tools({ ffmpegPath: s.ffmpegPath, ffprobePath: s.ffprobePath });
        if (!t.ffmpeg)
            throw new MediaToolsMissing('ffmpeg');
        if (!t.ffprobe)
            throw new MediaToolsMissing('ffprobe');
        return t;
    };
    const fail = (reply, e, code = 400) => reply.code(e instanceof MediaToolsMissing ? 424 : code).send({ error: e.message });
    const getMedia = (req) => media.get(req.params.id);
    app.get('/api/media/tools', async () => {
        const s = settings.get();
        const t = await tools({ ffmpegPath: s.ffmpegPath, ffprobePath: s.ffprobePath });
        return { ...t, whisper: await findWhisper(s.whisperPath), whisperModel: s.whisperModel && fs.existsSync(s.whisperModel) ? s.whisperModel : null };
    });
    app.get('/api/media', async () => ({ media: media.list() }));
    /** Streamed upload straight to disk (no buffering), then validated by ffprobe. */
    app.post('/api/media', async (req, reply) => {
        let t;
        try {
            t = await T();
        }
        catch (e) {
            return fail(reply, e);
        }
        const file = await req.file({ limits: { fileSize: MAX_MEDIA_BYTES, files: 1 } }).catch(() => null);
        if (!file)
            return reply.code(400).send({ error: 'Ожидался multipart с файлом' });
        const ext = path.extname(file.filename || '').toLowerCase();
        if (![...VIDEO_EXT, ...AUDIO_EXT].includes(ext)) {
            file.file.resume();
            return reply.code(415).send({ error: `Формат ${ext || '?'} не поддерживается. Видео: ${VIDEO_EXT.join(' ')}; аудио: ${AUDIO_EXT.join(' ')}` });
        }
        const id = newId();
        const dir = media.folder(id);
        await fsp.mkdir(dir, { recursive: true });
        const target = path.join(dir, `source${ext}`);
        try {
            await pipeline(file.file, fs.createWriteStream(target, { flags: 'wx' }));
            if (file.file.truncated)
                throw new Error('Файл больше 8 ГБ');
            const { info } = await probe(t.ffprobe, target);
            // ffprobe reports MKV and WebM both as "matroska,webm"; browsers only reliably play the WebM subset.
            if (['.mkv', '.avi'].includes(ext))
                info.browserPlayable = false;
            if (VIDEO_EXT.includes(ext) && info.kind !== 'video')
                throw new Error('В видеофайле не найден видеопоток');
            const row = media.add({ id, kind: info.kind, originalName: path.basename(file.filename).slice(0, 255), fileName: `source${ext}`, size: fs.statSync(target).size, info });
            return row;
        }
        catch (e) {
            await fsp.rm(dir, { recursive: true, force: true });
            return reply.code(422).send({ error: e.message });
        }
    });
    app.get('/api/media/:id', async (req, reply) => {
        const m = getMedia(req);
        if (!m)
            return reply.code(404).send({ error: 'Not found' });
        const dir = media.folder(m.id);
        return { media: m, hasPreview: fs.existsSync(path.join(dir, 'preview.mp4')), hasAudio: fs.existsSync(path.join(dir, 'audio.wav')), transcript: media.transcript(m.id), analyses: media.analyses(m.id), jobs: jobs.list(m.id) };
    });
    app.delete('/api/media/:id', async (req, reply) => {
        const m = getMedia(req);
        if (!m)
            return reply.code(404).send({ error: 'Not found' });
        for (const j of jobs.list(m.id))
            jobs.cancel(j.id);
        await media.delete(m.id);
        return { ok: true };
    });
    app.get('/api/media/:id/stream', async (req, reply) => {
        const m = getMedia(req);
        if (!m)
            return reply.code(404).send({ error: 'Not found' });
        const preview = path.join(media.folder(m.id), 'preview.mp4');
        const usePreview = req.query.preview === '1' && fs.existsSync(preview);
        const f = usePreview ? preview : media.file(m);
        return sendRange(req, reply, f, usePreview ? 'video/mp4' : MIME[path.extname(f)] ?? 'application/octet-stream');
    });
    /** One frame as JPEG, cached on disk. t in seconds; w = max width. */
    app.get('/api/media/:id/frame', async (req, reply) => {
        const m = getMedia(req);
        if (!m || m.kind !== 'video')
            return reply.code(404).send({ error: 'Not found' });
        const q = z.object({ t: z.coerce.number().min(0), w: z.coerce.number().int().min(64).max(3840).default(640) }).safeParse(req.query);
        if (!q.success)
            return reply.code(400).send({ error: 'Bad t/w' });
        const t = Math.min(q.data.t, Math.max(0, m.info.duration - 0.05));
        const dir = path.join(media.folder(m.id), 'frames');
        await fsp.mkdir(dir, { recursive: true });
        const out = path.join(dir, `f_${Math.round(t * 1000)}_${q.data.w}.jpg`);
        try {
            if (!fs.existsSync(out))
                await extractFrame((await T()).ffmpeg, media.file(m), t, out, q.data.w);
        }
        catch (e) {
            return fail(reply, e, 500);
        }
        reply.header('content-type', 'image/jpeg').header('cache-control', 'private, max-age=86400');
        return reply.send(fs.createReadStream(out));
    });
    app.get('/api/media/:id/frames/:name', async (req, reply) => {
        const m = getMedia(req);
        const name = path.basename(req.params.name);
        const f = m && path.join(media.folder(m.id), 'frames', name);
        if (!f || !/^f_\d+_\d+\.jpg$/.test(name) || !fs.existsSync(f))
            return reply.code(404).send({ error: 'Not found' });
        reply.header('content-type', 'image/jpeg');
        return reply.send(fs.createReadStream(f));
    });
    app.get('/api/media/:id/waveform', async (req, reply) => {
        const m = getMedia(req);
        if (!m || !m.info.audio)
            return reply.code(404).send({ error: 'Нет аудиодорожки' });
        const cache = path.join(media.folder(m.id), 'waveform.json');
        if (fs.existsSync(cache))
            return JSON.parse(fs.readFileSync(cache, 'utf8'));
        try {
            const peaks = await waveform((await T()).ffmpeg, media.file(m), 1200, m.info.duration);
            const res = { peaks, duration: m.info.duration };
            fs.writeFileSync(cache, JSON.stringify(res));
            return res;
        }
        catch (e) {
            return fail(reply, e, 500);
        }
    });
    const startJob = async (reply, m, kind, title, fn, lane = 'media') => {
        let t;
        try {
            t = await T();
        }
        catch (e) {
            return fail(reply, e);
        }
        return jobs.add(kind, title, (c) => fn(c, t), { lane, ref: m.id });
    };
    app.post('/api/media/:id/preview', async (req, reply) => {
        const m = getMedia(req);
        if (!m || m.kind !== 'video')
            return reply.code(404).send({ error: 'Not found' });
        const out = path.join(media.folder(m.id), 'preview.mp4');
        return startJob(reply, m, 'preview', `Перекодирование для браузера: ${m.originalName}`, async (c, t) => {
            const tmp = `${out}.part.mp4`;
            try {
                await transcodePreview(t.ffmpeg, media.file(m), tmp, { signal: c.signal, onProgress: (s) => c.progress(m.info.duration ? s / m.info.duration : -1, `${s.toFixed(0)} / ${m.info.duration.toFixed(0)} с`) });
                await fsp.rename(tmp, out);
            }
            finally {
                await fsp.rm(tmp, { force: true });
            }
            return { preview: true };
        });
    });
    app.post('/api/media/:id/audio', async (req, reply) => {
        const m = getMedia(req);
        if (!m || !m.info.audio)
            return reply.code(404).send({ error: 'Нет аудиодорожки' });
        const out = path.join(media.folder(m.id), 'audio.wav');
        return startJob(reply, m, 'audio', `Извлечение аудио: ${m.originalName}`, async (c, t) => {
            await extractAudio(t.ffmpeg, media.file(m), out, { signal: c.signal, onProgress: (s) => c.progress(m.info.duration ? s / m.info.duration : -1) });
            return { audio: true };
        });
    });
    app.get('/api/media/:id/audio.wav', async (req, reply) => {
        const m = getMedia(req);
        const f = m && path.join(media.folder(m.id), 'audio.wav');
        if (!f || !fs.existsSync(f))
            return reply.code(404).send({ error: 'Not extracted' });
        reply.header('content-disposition', `attachment; filename="${encodeURIComponent(path.parse(m.originalName).name)}.wav"`);
        return sendRange(req, reply, f, 'audio/wav');
    });
    app.post('/api/media/:id/clip', async (req, reply) => {
        const m = getMedia(req);
        if (!m)
            return reply.code(404).send({ error: 'Not found' });
        const b = z.object({ start: z.number().min(0), end: z.number().positive() }).strict().safeParse(req.body);
        if (!b.success || b.data.end <= b.data.start || b.data.end > m.info.duration + 0.5)
            return reply.code(400).send({ error: 'Неверный диапазон' });
        const ext = path.extname(m.fileName);
        const name = `clip_${Math.round(b.data.start * 1000)}_${Math.round(b.data.end * 1000)}${ext}`;
        return startJob(reply, m, 'clip', `Фрагмент ${b.data.start.toFixed(1)}–${b.data.end.toFixed(1)} с`, async (c, t) => {
            await cutClip(t.ffmpeg, media.file(m), b.data.start, b.data.end, path.join(media.folder(m.id), name), c.signal);
            return { clip: name };
        });
    });
    app.get('/api/media/:id/clips/:name', async (req, reply) => {
        const m = getMedia(req);
        const name = path.basename(req.params.name);
        const f = m && path.join(media.folder(m.id), name);
        if (!f || !/^clip_\d+_\d+\.\w+$/.test(name) || !fs.existsSync(f))
            return reply.code(404).send({ error: 'Not found' });
        reply.header('content-disposition', `attachment; filename="${name}"`);
        return sendRange(req, reply, f, MIME[path.extname(f)] ?? 'application/octet-stream');
    });
    const AnalyzeSchema = z
        .object({
        model: z.string().min(1).max(200),
        mode: z.enum(['quick', 'balanced', 'detailed', 'interval', 'manual']),
        start: z.number().min(0).optional(),
        end: z.number().positive().optional(),
        intervalSec: z.number().min(0.2).max(3600).optional(),
        frames: z.array(z.number().min(0)).max(64).optional(),
        sceneDetect: z.boolean().optional(),
        gameplay: z.boolean().optional(),
        includeTranscript: z.boolean().optional(),
        prompt: z.string().max(2000).optional(),
        batchSize: z.number().int().min(1).max(8).optional(),
        maxWidth: z.number().int().min(256).max(1920).optional(),
        language: z.enum(['ru', 'uk', 'en']).optional(),
    })
        .strict();
    app.post('/api/media/:id/analyze', async (req, reply) => {
        const m = getMedia(req);
        if (!m)
            return reply.code(404).send({ error: 'Not found' });
        const p = AnalyzeSchema.safeParse(req.body);
        if (!p.success)
            return reply.code(400).send({ error: 'Validation failed', issues: p.error.issues });
        try {
            const prof = await ctx.models.profile(p.data.model);
            if (!prof.capabilities.includes('vision'))
                return reply.code(422).send({ error: `Модель ${p.data.model} не поддерживает изображения. Для анализа кадров нужна vision-модель.`, kind: 'unsupported' });
        }
        catch (e) {
            return reply.code(503).send({ error: e.message });
        }
        return startJob(reply, m, 'analysis', `Анализ видео (${p.data.mode}): ${m.originalName}`, (c, t) => runAnalysis({ repo: media, client: ctx.client(), models: ctx.models, ffmpeg: t.ffmpeg }, m, { language: settings.get().language, ...p.data }, c), 'analysis');
    });
    app.post('/api/media/:id/transcribe', async (req, reply) => {
        const m = getMedia(req);
        if (!m || !m.info.audio)
            return reply.code(404).send({ error: 'Нет аудиодорожки' });
        const s = settings.get();
        const bin = await findWhisper(s.whisperPath);
        if (!bin || !s.whisperModel || !fs.existsSync(s.whisperModel))
            return reply.code(424).send({
                error: 'Локальное распознавание речи не настроено.',
                hint: 'Установите whisper.cpp (whisper-cli.exe) и скачайте модель ggml (например ggml-base.bin или ggml-small.bin), затем укажите пути в Настройках → Медиа. См. docs/MEDIA.md.',
            });
        const lang = z.object({ language: z.string().regex(/^(auto|[a-z]{2})$/).default('auto') }).parse(req.body ?? {}).language;
        const wav = path.join(media.folder(m.id), 'audio.wav');
        return startJob(reply, m, 'transcribe', `Транскрипция: ${m.originalName}`, async (c, t) => {
            if (!fs.existsSync(wav)) {
                c.progress(0, 'Извлечение аудио…');
                await extractAudio(t.ffmpeg, media.file(m), wav, { signal: c.signal });
            }
            c.progress(0.05, 'Распознавание речи (whisper.cpp)…');
            const segs = await transcribe(bin, s.whisperModel, wav, { language: lang, signal: c.signal, onProgress: (p) => c.progress(0.05 + p * 0.95) });
            media.saveTranscript(m.id, segs);
            return { segments: segs.length };
        });
    });
    app.put('/api/media/:id/transcript', async (req, reply) => {
        const m = getMedia(req);
        if (!m)
            return reply.code(404).send({ error: 'Not found' });
        const b = z.object({ segments: z.array(z.object({ start: z.number().min(0), end: z.number().min(0), text: z.string().max(5000) })).max(20000) }).strict().safeParse(req.body);
        if (!b.success)
            return reply.code(400).send({ error: 'Validation failed' });
        media.saveTranscript(m.id, b.data.segments);
        return { ok: true };
    });
    app.get('/api/media/:id/transcript.:fmt', async (req, reply) => {
        const m = getMedia(req);
        const fmt = req.params.fmt;
        const segs = m && media.transcript(m.id);
        if (!segs || !['srt', 'vtt', 'txt'].includes(fmt))
            return reply.code(404).send({ error: 'Нет транскрипта' });
        const body = fmt === 'srt' ? toSrt(segs) : fmt === 'vtt' ? toVtt(segs) : segs.map((s) => s.text).join('\n');
        reply.header('content-type', fmt === 'vtt' ? 'text/vtt; charset=utf-8' : 'text/plain; charset=utf-8');
        reply.header('content-disposition', `attachment; filename="${encodeURIComponent(path.parse(m.originalName).name)}.${fmt}"`);
        return body;
    });
    // ---- jobs ----
    app.get('/api/jobs', async () => ({ jobs: jobs.list(), paused: jobs.isPaused }));
    app.get('/api/jobs/:id', async (req, reply) => jobs.get(req.params.id) ?? reply.code(404).send({ error: 'Not found' }));
    app.post('/api/jobs/:id/cancel', async (req) => ({ cancelled: jobs.cancel(req.params.id) }));
}
//# sourceMappingURL=media.js.map