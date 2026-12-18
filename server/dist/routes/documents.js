import { createHash } from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { docFormat, extractDocument, MAX_DOC_BYTES, ocrTools } from '../docs/extract.js';
import { chunkPages, rankChunks } from '../docs/retrieve.js';
import { newId } from '../lib/ids.js';
import { redact } from '../lib/redact.js';
/** Extraction results live next to the original upload: `<file>.extract.json`. */
export const extractFile = (fileName) => `${path.basename(fileName)}.extract.json`;
export async function loadExtract(uploadsDir, fileName) {
    try {
        return JSON.parse(await fsp.readFile(path.join(uploadsDir, extractFile(fileName)), 'utf8'));
    }
    catch {
        return null;
    }
}
const MIME = {
    pdf: 'application/pdf',
    docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
};
export async function documentRoutes(app, ctx) {
    const { repo, cfg } = ctx;
    const uploadsDir = path.join(cfg.dataDir, 'uploads');
    app.post('/api/documents', async (req, reply) => {
        try {
            const file = await req.file({ limits: { fileSize: MAX_DOC_BYTES, files: 1 } });
            if (!file)
                return reply.code(400).send({ error: 'No file' });
            const name = path.basename(file.filename || 'document').slice(0, 255);
            const format = docFormat(name);
            if (!format) {
                file.file.resume();
                return reply.code(415).send({ error: `Формат ${path.extname(name) || '(без расширения)'} не поддерживается для документов` });
            }
            const buf = await file.toBuffer();
            if (file.file.truncated)
                return reply.code(413).send({ error: `Документ больше ${MAX_DOC_BYTES / 1024 / 1024} МБ` });
            const s = ctx.settings.get();
            const tools = await ocrTools({ tesseractPath: s.tesseractPath });
            let doc;
            try {
                doc = await extractDocument(buf, name, { tesseract: tools.tesseract, pdftoppm: tools.pdftoppm });
            }
            catch (e) {
                return reply.code(422).send({ error: `Не удалось извлечь текст: ${redact(e.message)}` });
            }
            const ext = path.extname(name).toLowerCase() || '.txt';
            const fileName = `${newId()}${ext}`;
            await fsp.mkdir(uploadsDir, { recursive: true });
            await fsp.writeFile(path.join(uploadsDir, fileName), buf, { flag: 'wx' });
            await fsp.writeFile(path.join(uploadsDir, extractFile(fileName)), JSON.stringify(doc));
            const att = repo.addAttachment({
                kind: 'document',
                mime: MIME[format] ?? 'text/plain; charset=utf-8',
                originalName: name,
                originalMime: file.mimetype,
                size: buf.length,
                width: null,
                height: null,
                sha256: createHash('sha256').update(buf).digest('hex'),
                fileName,
                meta: { format: doc.format, pages: doc.pages.length, paged: doc.paged, chars: doc.chars, ocrPages: doc.ocrPages, warnings: doc.warnings },
            });
            return att;
        }
        catch (e) {
            const code = e.code;
            if (code === 'FST_REQ_FILE_TOO_LARGE')
                return reply.code(413).send({ error: 'Документ слишком большой' });
            if (code === 'FST_INVALID_MULTIPART_CONTENT_TYPE')
                return reply.code(400).send({ error: 'Expected multipart/form-data' });
            req.log.error(e);
            return reply.code(500).send({ error: redact(e.message) });
        }
    });
    const getDoc = (id) => {
        const att = repo.attachment(id);
        return att && att.kind === 'document' ? att : null;
    };
    /** Extracted text for the preview pane (pages or line sections). */
    app.get('/api/documents/:id', async (req, reply) => {
        const att = getDoc(req.params.id);
        if (!att)
            return reply.code(404).send({ error: 'Not found' });
        const doc = await loadExtract(uploadsDir, att.fileName);
        if (!doc)
            return reply.code(404).send({ error: 'Extraction missing' });
        return { attachment: att, document: doc };
    });
    /** Keyword search inside one document (BM25 over chunks), with page refs. */
    app.get('/api/documents/:id/search', async (req, reply) => {
        const att = getDoc(req.params.id);
        if (!att)
            return reply.code(404).send({ error: 'Not found' });
        const q = String(req.query.q ?? '').slice(0, 500);
        const doc = await loadExtract(uploadsDir, att.fileName);
        if (!doc)
            return reply.code(404).send({ error: 'Extraction missing' });
        const hits = rankChunks(chunkPages(att.originalName ?? 'document', doc.pages, doc.paged, 600), q)
            .filter((h) => h.score > 0)
            .slice(0, 20)
            .map((h) => ({ ref: h.chunk.ref, page: h.chunk.page, score: Math.round(h.score * 100) / 100, text: h.chunk.text }));
        return { query: q, hits };
    });
    app.get('/api/documents/:id/file', async (req, reply) => {
        const att = getDoc(req.params.id);
        if (!att)
            return reply.code(404).send({ error: 'Not found' });
        const p = path.join(uploadsDir, path.basename(att.fileName));
        if (!fs.existsSync(p))
            return reply.code(404).send({ error: 'File missing' });
        reply.header('content-type', att.mime);
        reply.header('content-disposition', `attachment; filename*=UTF-8''${encodeURIComponent(att.originalName ?? 'document')}`);
        return reply.send(fs.createReadStream(p));
    });
}
//# sourceMappingURL=documents.js.map