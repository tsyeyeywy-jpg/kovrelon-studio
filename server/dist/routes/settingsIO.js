import { z } from 'zod';
import { OptionsSchema } from '../services/conversations.js';
import { SettingsSchema } from '../services/settings.js';
import { KNOWN_CAPABILITIES } from '../ollama/types.js';
import { newId } from '../lib/ids.js';
/**
 * Settings export/import/reset. The export holds preferences only: no chats,
 * no files and never credentials (GitHub tokens are stored separately and are
 * not readable through any API).
 */
const ExportSchema = z.object({
    format: z.literal('nexus-settings'),
    version: z.literal(1),
    settings: z.record(z.string(), z.unknown()).optional(),
    presets: z.array(z.object({ name: z.string().min(1).max(64), description: z.string().max(300).default(''), options: OptionsSchema })).max(200).optional(),
    modelSettings: z.record(z.string().max(200), OptionsSchema).optional(),
    modelOverrides: z.record(z.string().max(200), z.array(z.enum(KNOWN_CAPABILITIES))).optional(),
});
export async function settingsIORoutes(app, ctx) {
    const { db, settings } = ctx;
    app.get('/api/settings/export', async (_req, reply) => {
        const s = settings.get();
        const presets = db.prepare('SELECT name, description, options FROM presets ORDER BY created_at').all().map((r) => ({ ...r, options: JSON.parse(r.options) }));
        const modelSettings = Object.fromEntries(db.prepare('SELECT model, options FROM model_settings').all().map((r) => [r.model, JSON.parse(r.options)]));
        const modelOverrides = Object.fromEntries(db.prepare('SELECT model, capabilities FROM model_overrides').all().map((r) => [r.model, JSON.parse(r.capabilities)]));
        reply.header('content-disposition', `attachment; filename="kovrelon-settings-${new Date().toISOString().slice(0, 10)}.json"`);
        return { format: 'nexus-settings', version: 1, exportedAt: new Date().toISOString(), settings: s, presets, modelSettings, modelOverrides };
    });
    app.post('/api/settings/import', async (req, reply) => {
        const p = ExportSchema.safeParse(req.body?.data);
        if (!p.success)
            return reply.code(400).send({ error: 'Файл не похож на экспорт настроек Kovrelon', issues: p.error.issues.slice(0, 5) });
        const d = p.data;
        const applied = [];
        if (d.settings) {
            // Unknown or invalid keys are dropped rather than failing the whole import.
            const input = Object.fromEntries(Object.entries(d.settings).filter(([k]) => k in SettingsSchema.shape));
            const known = SettingsSchema.partial().safeParse(input);
            if (known.success) {
                // Only keys present in the file (zod may fill defaults for the rest).
                settings.update(Object.fromEntries(Object.entries(known.data).filter(([k]) => k in input)));
                ctx.resetClient();
                applied.push('настройки');
            }
        }
        if (d.presets?.length) {
            const exists = new Set(db.prepare('SELECT name FROM presets').all().map((r) => r.name));
            const ins = db.prepare('INSERT INTO presets (id, name, description, options, created_at) VALUES (?, ?, ?, ?, ?)');
            let n = 0;
            for (const pr of d.presets)
                if (!exists.has(pr.name))
                    (ins.run(newId(), pr.name, pr.description, JSON.stringify(pr.options), Date.now()), n++);
            applied.push(`пресеты: ${n}`);
        }
        if (d.modelSettings) {
            for (const [m, o] of Object.entries(d.modelSettings))
                ctx.models.setDefaults(m, o);
            applied.push(`настройки моделей: ${Object.keys(d.modelSettings).length}`);
        }
        if (d.modelOverrides) {
            for (const [m, c] of Object.entries(d.modelOverrides))
                ctx.models.setOverride(m, c);
            applied.push(`capabilities: ${Object.keys(d.modelOverrides).length}`);
        }
        return { ok: true, applied };
    });
    /** Restore defaults. scope=app resets app settings; scope=models clears per-model defaults. Chats are never touched. */
    app.post('/api/settings/reset', async (req) => {
        const scope = z.object({ scope: z.enum(['app', 'models', 'all']).default('app') }).parse(req.body ?? {}).scope;
        if (scope === 'app' || scope === 'all')
            db.prepare('DELETE FROM settings').run();
        if (scope === 'models' || scope === 'all')
            db.prepare('DELETE FROM model_settings').run();
        ctx.resetClient();
        ctx.jobs.setPaused(settings.get().pauseBackground);
        return { ...settings.get(), effectiveOllamaUrl: ctx.client().baseUrl };
    });
}
//# sourceMappingURL=settingsIO.js.map