import { z } from 'zod';
import { detectTools, extractBlocks, verifyBlocks } from '../verify/verify.js';
import { loadSdk, sdkCandidates } from '../verify/sdk.js';
const Body = z
    .object({
    messageId: z.string().max(64).optional(),
    blocks: z.array(z.object({ language: z.string().max(20), code: z.string().max(200_000) })).max(12).optional(),
})
    .strict()
    .refine((b) => b.messageId || b.blocks, 'messageId или blocks');
export async function verifyRoutes(app, ctx) {
    /** What this PC can verify: compilers found, SDK headers found. Read-only. */
    app.get('/api/verify/capabilities', async () => {
        const tools = await detectTools();
        const sdk = loadSdk(ctx.settings.get().verifyIncludeDirs);
        return {
            tools: Object.fromEntries(Object.entries(tools).map(([k, t]) => [k, t ? t.name : null])),
            sdk: sdk ? { source: sdk.source, version: sdk.version, headers: sdk.headers, interfaces: sdk.interfaces.size, identifiers: sdk.identifiers.size } : null,
            searched: sdkCandidates(ctx.settings.get().verifyIncludeDirs),
        };
    });
    app.post('/api/verify', async (req, reply) => {
        const parsed = Body.safeParse(req.body ?? {});
        if (!parsed.success)
            return reply.code(400).send({ error: parsed.error.issues[0]?.message ?? 'bad request' });
        let blocks = parsed.data.blocks;
        if (parsed.data.messageId) {
            const m = ctx.repo.message(parsed.data.messageId);
            if (!m)
                return reply.code(404).send({ error: 'Сообщение не найдено' });
            const text = [m.content, ...(m.steps ?? []).filter((s) => s.kind === 'text').map((s) => s.content ?? '')].join('\n\n');
            blocks = extractBlocks(text);
        }
        if (!blocks?.length)
            return reply.code(422).send({ error: 'В сообщении нет блоков кода' });
        const ac = new AbortController();
        req.raw.on('close', () => ac.abort());
        return verifyBlocks(blocks, { includeDirs: ctx.settings.get().verifyIncludeDirs, signal: ac.signal });
    });
}
//# sourceMappingURL=verify.js.map