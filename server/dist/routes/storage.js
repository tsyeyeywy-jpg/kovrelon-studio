import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { z } from 'zod';
/**
 * Phase 82: where Ollama keeps its models.
 * Kovrelon only reads the folder size and free space. Changing the folder is an explicit,
 * confirmed `setx OLLAMA_MODELS` for the current Windows user; models are not moved and
 * Ollama must be restarted by the user. Nothing here runs without that confirmation.
 */
const run = (cmd, args) => new Promise((resolve) => {
    execFile(cmd, args, { windowsHide: true, timeout: 15_000 }, (err, stdout, stderr) => resolve({ code: err ? (typeof err.code === 'number' ? err.code : 1) : 0, out: `${stdout}${stderr}` }));
});
async function userValue() {
    if (process.platform !== 'win32')
        return null;
    const r = await run('reg', ['query', 'HKCU\\Environment', '/v', 'OLLAMA_MODELS']);
    if (r.code !== 0)
        return null;
    const m = /OLLAMA_MODELS\s+REG_(?:EXPAND_)?SZ\s+(.+)/i.exec(r.out);
    return m ? m[1].trim() : null;
}
function dirSize(dir, limit = 200_000) {
    let bytes = 0;
    let files = 0;
    const stack = [dir];
    while (stack.length) {
        const d = stack.pop();
        let entries;
        try {
            entries = fs.readdirSync(d, { withFileTypes: true });
        }
        catch {
            continue;
        }
        for (const e of entries) {
            if (e.isSymbolicLink())
                continue;
            const p = path.join(d, e.name);
            if (e.isDirectory())
                stack.push(p);
            else if (e.isFile()) {
                try {
                    bytes += fs.statSync(p).size;
                }
                catch {
                    /* vanished */
                }
                if (++files >= limit)
                    return { bytes, files, truncated: true };
            }
        }
    }
    return { bytes, files, truncated: false };
}
function free(dir) {
    try {
        let d = dir;
        while (!fs.existsSync(d) && path.dirname(d) !== d)
            d = path.dirname(d);
        const s = fs.statfsSync(d);
        return s.bavail * s.bsize;
    }
    catch {
        return null;
    }
}
export async function storageRoutes(app, _ctx) {
    app.get('/api/models/storage', async () => {
        const def = path.join(os.homedir(), '.ollama', 'models');
        const env = process.env.OLLAMA_MODELS || null;
        const user = await userValue();
        const dir = env ?? def;
        const exists = fs.existsSync(dir);
        return {
            platform: process.platform,
            dir,
            source: env ? 'env' : 'default',
            defaultDir: def,
            userValue: user,
            exists,
            usage: exists ? dirSize(dir) : null,
            freeBytes: free(dir),
            canChange: process.platform === 'win32',
            // The value Ollama reads is the one in its own environment; this server only sees its own.
            note: 'Путь определяется по переменной OLLAMA_MODELS процесса Kovrelon. Если Ollama запущена с другим окружением, её путь может отличаться.',
        };
    });
    app.post('/api/models/storage', async (req, reply) => {
        const b = z.object({ path: z.string().min(3).max(260), confirm: z.literal(true) }).strict().safeParse(req.body);
        if (!b.success)
            return reply.code(400).send({ error: 'Нужны путь и подтверждение' });
        if (process.platform !== 'win32')
            return reply.code(400).send({ error: 'Смена папки моделей из Kovrelon доступна только в Windows. В Linux и macOS задайте OLLAMA_MODELS в окружении службы Ollama.' });
        const p = b.data.path.trim();
        if (!/^[A-Za-z]:\\/.test(p) || /["%^&|<>]/.test(p) || p.split(/[\\/]/).includes('..'))
            return reply.code(400).send({ error: 'Укажите абсолютный путь вида D:\\Ollama\\Models без кавычек и спецсимволов' });
        if (!fs.existsSync(p) || !fs.statSync(p).isDirectory())
            return reply.code(400).send({ error: 'Папка не существует. Создайте её сами и повторите.' });
        const r = await run('setx', ['OLLAMA_MODELS', p]);
        if (r.code !== 0)
            return reply.code(500).send({ error: `setx завершился с ошибкой: ${r.out.trim().slice(0, 300)}` });
        return {
            ok: true,
            userValue: await userValue(),
            next: 'Переменная OLLAMA_MODELS задана для вашего пользователя Windows. Закройте Ollama (значок в трее → Quit) и запустите снова. Уже скачанные модели не переносятся: скопируйте папку models вручную или скачайте их заново.',
        };
    });
}
//# sourceMappingURL=storage.js.map