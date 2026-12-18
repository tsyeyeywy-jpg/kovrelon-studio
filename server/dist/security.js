/**
 * Local-first protection for the HTTP API:
 *  - Host header allow-list (defeats DNS rebinding).
 *  - Origin allow-list and Sec-Fetch-Site check (defeats cross-site requests).
 *  - Mutating /api requests must carry `X-Kovrelon-Client`, which a foreign page
 *    cannot send without a CORS preflight that we never approve.
 */
export function registerSecurity(app, cfg) {
    const port = cfg.port;
    const hosts = new Set([`127.0.0.1:${port}`, `localhost:${port}`, `[::1]:${port}`]);
    const origins = new Set([`http://127.0.0.1:${port}`, `http://localhost:${port}`, `http://[::1]:${port}`, ...cfg.extraOrigins]);
    for (const o of cfg.extraOrigins) {
        try {
            hosts.add(new URL(o).host);
        }
        catch {
            /* ignore */
        }
    }
    const allowAnyHost = !['127.0.0.1', 'localhost', '::1'].includes(cfg.host) && process.env.NEXUS_ALLOW_LAN === '1';
    app.addHook('onRequest', async (req, reply) => {
        const host = req.headers.host ?? '';
        if (!allowAnyHost && !hosts.has(host)) {
            return reply.code(421).send({ error: 'Host not allowed', host });
        }
        const origin = req.headers.origin;
        // Previews run in a sandboxed frame (opaque origin "null") and may load their own files; nothing else.
        const preview = (req.method === 'GET' || req.method === 'HEAD') && req.url.startsWith('/preview/');
        if (preview)
            return;
        if (origin && !origins.has(origin)) {
            return reply.code(403).send({ error: 'Origin not allowed' });
        }
        if (req.headers['sec-fetch-site'] === 'cross-site') {
            return reply.code(403).send({ error: 'Cross-site request blocked' });
        }
        const mutating = !['GET', 'HEAD', 'OPTIONS'].includes(req.method);
        if (mutating && req.url.startsWith('/api/') && req.headers['x-nexus-client'] !== '1') {
            return reply.code(403).send({ error: 'Missing X-Kovrelon-Client header' });
        }
        if (req.method === 'OPTIONS') {
            // No CORS: we never grant cross-origin access.
            return reply.code(204).send();
        }
    });
    // CSP source expressions cannot hold IPv6 literals ([::1]); those origins are left out of frame-ancestors.
    const frameAncestors = [...origins].filter((o) => !o.includes('[')).join(' ') || "'self'";
    app.addHook('onSend', async (req, reply, payload) => {
        reply.header('X-Content-Type-Options', 'nosniff');
        reply.header('Referrer-Policy', 'no-referrer');
        if (req.url.startsWith('/preview/')) {
            // Model-generated pages: scripts allowed, but sandboxed (opaque origin, cannot reach the Kovrelon API) and only framable by Kovrelon.
            reply.header('Cross-Origin-Resource-Policy', 'cross-origin');
            reply.header('Access-Control-Allow-Origin', '*');
            reply.header('Content-Security-Policy', `sandbox allow-scripts allow-pointer-lock allow-modals allow-forms; default-src 'self' data: blob:; script-src 'self' 'unsafe-inline' 'unsafe-eval' blob:; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' data: blob:; font-src 'self' data:; connect-src 'self'; frame-ancestors ${frameAncestors}`);
            return payload;
        }
        if (!reply.getHeader('X-Frame-Options'))
            reply.header('X-Frame-Options', 'DENY');
        reply.header('Cross-Origin-Opener-Policy', 'same-origin');
        reply.header('Cross-Origin-Resource-Policy', 'same-origin');
        if (!reply.getHeader('Content-Security-Policy'))
            reply.header('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self'; media-src 'self' blob:; frame-src 'self' http://127.0.0.1:* http://localhost:*; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
        return payload;
    });
}
//# sourceMappingURL=security.js.map