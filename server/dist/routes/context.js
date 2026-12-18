import os from 'node:os';
import { z } from 'zod';
import { CTX_STEPS, PROFILES } from '../context/planner.js';
import { sampleVram } from '../services/contextBudget.js';
const ProfileZ = z.enum(['auto', 'eco', 'fast', 'balanced', 'deep', 'long']);
/**
 * Context Engine API for the Context Inspector: the plan of every context size for a model on
 * this machine, the report of the last answer, live memory and the runtime journal.
 */
export async function contextRoutes(app, ctx) {
    const eng = ctx.contextEngine;
    app.get('/api/context/plan', async (req, reply) => {
        const q = z.object({ model: z.string().min(1).max(200), profile: ProfileZ.optional(), ctx: z.coerce.number().int().min(256).max(1_048_576).optional() }).parse(req.query);
        try {
            const plan = await eng.plan(q.model, { profile: q.profile, extraCtx: q.ctx });
            return {
                model: q.model,
                profile: plan.profile,
                modelProfile: eng.profileFor(q.model),
                steps: plan.steps,
                standardSteps: CTX_STEPS,
                modelBytes: plan.modelBytes,
                contextLength: plan.contextLength ?? null,
                geometry: plan.geometry ? { layers: plan.geometry.layers, kvHeads: Math.max(...plan.geometry.kvHeads), keyDim: plan.geometry.keyDim, valueDim: plan.geometry.valueDim, slidingWindow: plan.geometry.slidingWindow ?? null, swaSource: plan.geometry.swaSource ?? 'none' } : null,
                hw: plan.hw,
                loaded: plan.loaded,
                crashes: plan.crashes,
                calibration: eng.calibration.get(q.model),
                settings: eng.settings(),
                profiles: Object.values(PROFILES),
            };
        }
        catch (e) {
            return reply.code(502).send({ error: e.message });
        }
    });
    app.get('/api/context/report/:id', async (req) => {
        const id = req.params.id;
        return { report: eng.reports.get(id) };
    });
    /** Live memory: nvidia-smi, OS counters and Ollama's own placement of loaded models. */
    app.get('/api/context/live', async () => {
        const [vram, ps] = await Promise.all([sampleVram(ctx.settings.get().nvidiaSmiPath).catch(() => null), ctx.client().ps().catch(() => [])]);
        return {
            at: Date.now(),
            vram: vram ? { total: vram.total, free: vram.free } : null,
            ram: { total: os.totalmem(), free: os.freemem() },
            loaded: ps.map((m) => ({ name: m.name, size: m.size, sizeVram: m.size_vram ?? 0, contextLength: m.context_length ?? null, gpuPercent: m.size > 0 ? Math.round(((m.size_vram ?? 0) / m.size) * 100) : 0, expiresAt: m.expires_at ?? null })),
        };
    });
    app.get('/api/context/events', async (req) => {
        const q = z.object({ model: z.string().max(200).optional(), limit: z.coerce.number().int().min(1).max(500).optional() }).parse(req.query);
        return { events: eng.journal.list(q) };
    });
    app.delete('/api/context/events', async (req) => {
        const q = z.object({ model: z.string().max(200).optional() }).parse(req.query);
        eng.journal.clear(q.model);
        return { ok: true };
    });
    /** Performance profile stored per model (Models page defaults), so each model keeps its own. */
    app.put('/api/context/profile', async (req) => {
        const b = z.object({ model: z.string().min(1).max(200), profile: ProfileZ.nullable(), numCtx: z.number().int().min(512).max(1_048_576).nullable().optional() }).strict().parse(req.body);
        const d = { ...ctx.models.getDefaults(b.model) };
        if (b.profile)
            d.contextProfile = b.profile;
        else
            delete d.contextProfile;
        if (b.numCtx !== undefined) {
            if (b.numCtx === null)
                delete d.num_ctx;
            else
                d.num_ctx = b.numCtx;
        }
        ctx.models.setDefaults(b.model, d);
        eng.forget(b.model);
        return { model: b.model, defaults: d };
    });
}
//# sourceMappingURL=context.js.map