import { z } from 'zod';
import { OllamaError } from '../ollama/errors.js';
import { scrub } from '../providers/policy.js';
const Id = z.string().regex(/^[a-z0-9-]{1,40}$/);
export async function providerRoutes(app, ctx) {
    const p = ctx.providers;
    app.get('/api/providers', async () => p.describe());
    app.get('/api/providers/menu', async () => p.menu());
    app.post('/api/providers', async (req, reply) => {
        const b = z.object({ spec: z.string().regex(/^[a-z0-9-]{1,40}$/), name: z.string().max(80).optional() }).strict().parse(req.body);
        try {
            await p.add(b.spec, b.name);
            return p.describe();
        }
        catch (e) {
            return fail(reply, e);
        }
    });
    app.patch('/api/providers/prefs', async (req) => {
        const b = z
            .object({
            privacy: z.enum(['local_only', 'hybrid', 'cloud']).optional(),
            requestUsd: z.number().min(0).max(1_000_000).nullable().optional(),
            dailyUsd: z.number().min(0).max(1_000_000).nullable().optional(),
        })
            .strict()
            .parse(req.body);
        p.setPrefs(b);
        return p.describe();
    });
    app.patch('/api/providers/:id', async (req, reply) => {
        const id = Id.parse(req.params.id);
        const b = z
            .object({
            name: z.string().min(1).max(80).optional(),
            enabled: z.boolean().optional(),
            baseUrl: z.union([z.literal(''), z.string().url().max(500)]).optional(),
            envVar: z.string().max(80).optional(),
            manualModel: z.string().max(200).optional(),
            priceInPerM: z.number().min(0).max(100_000).nullable().optional(),
            priceOutPerM: z.number().min(0).max(100_000).nullable().optional(),
        })
            .strict()
            .parse(req.body);
        try {
            p.patch(id, b);
            return p.describe();
        }
        catch (e) {
            return fail(reply, e);
        }
    });
    app.delete('/api/providers/:id', async (req, reply) => {
        const id = Id.parse(req.params.id);
        try {
            await p.remove(id);
            return p.describe();
        }
        catch (e) {
            return fail(reply, e);
        }
    });
    /** The key is stored and never returned. An empty string deletes it. */
    app.post('/api/providers/:id/key', async (req, reply) => {
        const id = Id.parse(req.params.id);
        const b = z.object({ key: z.string().max(4000) }).strict().parse(req.body);
        try {
            await p.setKey(id, b.key.trim() || null);
            return p.describe();
        }
        catch (e) {
            return fail(reply, e);
        }
    });
    app.post('/api/providers/:id/test', async (req, reply) => {
        const id = Id.parse(req.params.id);
        try {
            await p.probe(id);
            return p.describe();
        }
        catch (e) {
            return fail(reply, e);
        }
    });
    app.post('/api/providers/:id/models', async (req, reply) => {
        const id = Id.parse(req.params.id);
        try {
            await p.probe(id);
            return p.describe();
        }
        catch (e) {
            return fail(reply, e);
        }
    });
}
function fail(reply, e) {
    const msg = e instanceof OllamaError ? e.message : scrub(e.message ?? 'ошибка', []);
    return reply.code(400).send({ error: msg });
}
//# sourceMappingURL=providers.js.map