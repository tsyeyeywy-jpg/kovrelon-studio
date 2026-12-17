import { z } from 'zod';
/** Phase 84: list, create, delete and stage-restore local database backups. */
export async function backupRoutes(app, ctx) {
    const { backups } = ctx;
    const fail = (reply, e) => reply.code(400).send({ error: e.message });
    app.get('/api/backups', async () => ({ enabled: backups.enabled, dir: backups.dir, backups: backups.list(), restorePending: backups.pending(), everyHours: ctx.settings.get().backupEveryHours, keep: ctx.settings.get().backupKeep }));
    app.post('/api/backups', async (_req, reply) => {
        try {
            return backups.create('manual');
        }
        catch (e) {
            return fail(reply, e);
        }
    });
    app.delete('/api/backups/:name', async (req, reply) => {
        try {
            backups.remove(req.params.name);
            return { ok: true };
        }
        catch (e) {
            return fail(reply, e);
        }
    });
    /** Restore replaces all chats and settings at the next start: the UI must confirm. */
    app.post('/api/backups/:name/restore', async (req, reply) => {
        const b = z.object({ confirm: z.literal(true) }).strict().safeParse(req.body);
        if (!b.success)
            return reply.code(400).send({ error: 'Нужно подтверждение' });
        try {
            return backups.stageRestore(req.params.name);
        }
        catch (e) {
            return fail(reply, e);
        }
    });
    app.delete('/api/backups-restore', async () => (backups.cancelRestore(), { ok: true }));
}
//# sourceMappingURL=backup.js.map