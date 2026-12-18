import fs from 'node:fs';
import path from 'node:path';
import { loadConfig, isLoopbackHost } from './config.js';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { buildApp, VERSION } from './app.js';
// node:sqlite prints an ExperimentalWarning on every start; it is expected.
process.removeAllListeners('warning');
process.on('warning', (w) => {
    if (w.name === 'ExperimentalWarning' && /SQLite/.test(w.message))
        return;
    console.warn(w);
});
async function main() {
    const cfg = loadConfig();
    if (!isLoopbackHost(cfg.host) && process.env.NEXUS_ALLOW_LAN !== '1') {
        console.error(`[Kovrelon] Refusing to bind to ${cfg.host}. Kovrelon is local-only; set NEXUS_ALLOW_LAN=1 only if you understand the risk.`);
        process.exit(1);
    }
    const { app } = await buildApp(cfg);
    const pidFile = path.join(cfg.dataDir, 'nexus.pid');
    const tokenFile = path.join(cfg.dataDir, 'shutdown.token');
    // Graceful stop for STOP_KOVRELON.cmd: the token lives in the user's data dir only.
    const token = randomBytes(24).toString('hex');
    app.post('/api/system/shutdown', async (req, reply) => {
        const got = Buffer.from(String(req.headers['x-nexus-shutdown-token'] ?? ''));
        const want = Buffer.from(token);
        if (got.length !== want.length || !timingSafeEqual(got, want))
            return reply.code(403).send({ error: 'Bad token' });
        setTimeout(() => void shutdown('API'), 50);
        return { ok: true };
    });
    try {
        await app.listen({ host: cfg.host, port: cfg.port });
    }
    catch (e) {
        const code = e.code;
        if (code === 'EADDRINUSE')
            console.error(`[Kovrelon] Port ${cfg.port} is already in use. Is Kovrelon already running? Use STOP_KOVRELON.cmd or set NEXUS_PORT.`);
        else
            console.error('[Kovrelon] failed to start:', e.message);
        process.exit(1);
    }
    fs.writeFileSync(pidFile, String(process.pid));
    fs.writeFileSync(tokenFile, token, { mode: 0o600 });
    console.log(`Kovrelon Studio ${VERSION} — http://${cfg.host === '::1' ? '[::1]' : cfg.host}:${cfg.port}`);
    console.log(`Ollama: ${cfg.ollamaUrl}  |  data: ${cfg.dataDir}`);
    async function shutdown(sig) {
        console.log(`\n[Kovrelon] ${sig}: shutting down`);
        try {
            await app.close();
        }
        finally {
            fs.rmSync(pidFile, { force: true });
            fs.rmSync(tokenFile, { force: true });
            process.exit(0);
        }
    }
    process.on('SIGINT', () => void shutdown('SIGINT'));
    process.on('SIGTERM', () => void shutdown('SIGTERM'));
    process.on('SIGBREAK', () => void shutdown('SIGBREAK'));
}
main();
//# sourceMappingURL=index.js.map