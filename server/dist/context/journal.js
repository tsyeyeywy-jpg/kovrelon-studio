export class RuntimeJournal {
    db;
    constructor(db) {
        this.db = db;
    }
    add(e) {
        this.db
            .prepare('INSERT INTO runtime_events (at, model, kind, num_ctx, num_gpu, conversation_id, detail) VALUES (?, ?, ?, ?, ?, ?, ?)')
            .run(e.at ?? Date.now(), e.model, e.kind, e.numCtx, e.numGpu, e.conversationId, e.detail ? e.detail.slice(0, 2000) : null);
        // Keep the journal small: the last 500 events.
        this.db.prepare('DELETE FROM runtime_events WHERE id <= (SELECT id FROM runtime_events ORDER BY id DESC LIMIT 1 OFFSET 500)').run();
    }
    list(o = {}) {
        const rows = (o.model
            ? this.db.prepare('SELECT * FROM runtime_events WHERE model = ? ORDER BY id DESC LIMIT ?').all(o.model, o.limit ?? 50)
            : this.db.prepare('SELECT * FROM runtime_events ORDER BY id DESC LIMIT ?').all(o.limit ?? 50));
        return rows.map((r) => ({
            id: Number(r.id),
            at: Number(r.at),
            model: String(r.model),
            kind: String(r.kind),
            numCtx: r.num_ctx == null ? null : Number(r.num_ctx),
            numGpu: r.num_gpu == null ? null : Number(r.num_gpu),
            conversationId: r.conversation_id == null ? null : String(r.conversation_id),
            detail: r.detail == null ? null : String(r.detail),
        }));
    }
    /**
     * Crashes of this model in the last 30 days that were not followed by a success with the same
     * or a larger context and at least as many GPU layers (then the crash is considered fixed, e.g.
     * by a driver or Ollama update).
     */
    crashes(model) {
        const since = Date.now() - 30 * 24 * 3600 * 1000;
        const rows = this.db.prepare("SELECT kind, num_ctx, num_gpu, at FROM runtime_events WHERE model = ? AND at >= ? AND kind IN ('runner_crash', 'out_of_memory', 'ok') ORDER BY at").all(model, since);
        const open = [];
        for (const r of rows) {
            if (!r.num_ctx)
                continue;
            if (r.kind === 'ok') {
                for (let i = open.length - 1; i >= 0; i--) {
                    const c = open[i];
                    const gpuOk = r.num_gpu === null ? c.numGpu === null : c.numGpu !== null && r.num_gpu >= c.numGpu;
                    if (r.num_ctx >= c.ctx && gpuOk)
                        open.splice(i, 1);
                }
            }
            else
                open.push({ ctx: r.num_ctx, numGpu: r.num_gpu, at: r.at });
        }
        return open.map(({ ctx, numGpu }) => ({ ctx, numGpu }));
    }
    clear(model) {
        if (model)
            this.db.prepare('DELETE FROM runtime_events WHERE model = ?').run(model);
        else
            this.db.prepare('DELETE FROM runtime_events').run();
    }
}
//# sourceMappingURL=journal.js.map