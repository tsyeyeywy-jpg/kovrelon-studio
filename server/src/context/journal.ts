import type { DB } from '../db.js';

/**
 * Context Engine — runtime journal.
 *
 * Every crash, recovery attempt, context overflow and successful load is written here with the
 * context size and GPU layers it had. The planner reads the crashes back so a configuration that
 * already killed llama-server is not requested again unchanged. Shown in the Context Inspector.
 */

export type RuntimeEventKind =
  | 'ok' // an answer finished with this configuration
  | 'runner_crash'
  | 'out_of_memory'
  | 'context_overflow'
  | 'recovery' // a retry with a changed configuration started
  | 'recovered' // the retry produced an answer
  | 'recovery_failed'
  | 'load'; // placement reported by /api/ps after a load

export interface RuntimeEvent {
  id: number;
  at: number;
  model: string;
  kind: RuntimeEventKind;
  numCtx: number | null;
  numGpu: number | null;
  conversationId: string | null;
  detail: string | null;
}

export class RuntimeJournal {
  constructor(private db: DB) {}

  add(e: Omit<RuntimeEvent, 'id' | 'at'> & { at?: number }): void {
    this.db
      .prepare('INSERT INTO runtime_events (at, model, kind, num_ctx, num_gpu, conversation_id, detail) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(e.at ?? Date.now(), e.model, e.kind, e.numCtx, e.numGpu, e.conversationId, e.detail ? e.detail.slice(0, 2000) : null);
    // Keep the journal small: the last 500 events.
    this.db.prepare('DELETE FROM runtime_events WHERE id <= (SELECT id FROM runtime_events ORDER BY id DESC LIMIT 1 OFFSET 500)').run();
  }

  list(o: { model?: string; limit?: number } = {}): RuntimeEvent[] {
    const rows = (o.model
      ? this.db.prepare('SELECT * FROM runtime_events WHERE model = ? ORDER BY id DESC LIMIT ?').all(o.model, o.limit ?? 50)
      : this.db.prepare('SELECT * FROM runtime_events ORDER BY id DESC LIMIT ?').all(o.limit ?? 50)) as Record<string, unknown>[];
    return rows.map((r) => ({
      id: Number(r.id),
      at: Number(r.at),
      model: String(r.model),
      kind: String(r.kind) as RuntimeEventKind,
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
  crashes(model: string): { ctx: number; numGpu: number | null }[] {
    const since = Date.now() - 30 * 24 * 3600 * 1000;
    const rows = this.db.prepare("SELECT kind, num_ctx, num_gpu, at FROM runtime_events WHERE model = ? AND at >= ? AND kind IN ('runner_crash', 'out_of_memory', 'ok') ORDER BY at").all(model, since) as { kind: string; num_ctx: number | null; num_gpu: number | null; at: number }[];
    const open: { ctx: number; numGpu: number | null; at: number }[] = [];
    for (const r of rows) {
      if (!r.num_ctx) continue;
      if (r.kind === 'ok') {
        for (let i = open.length - 1; i >= 0; i--) {
          const c = open[i]!;
          const gpuOk = r.num_gpu === null ? c.numGpu === null : c.numGpu !== null && r.num_gpu >= c.numGpu;
          if (r.num_ctx >= c.ctx && gpuOk) open.splice(i, 1);
        }
      } else open.push({ ctx: r.num_ctx, numGpu: r.num_gpu, at: r.at });
    }
    return open.map(({ ctx, numGpu }) => ({ ctx, numGpu }));
  }

  clear(model?: string): void {
    if (model) this.db.prepare('DELETE FROM runtime_events WHERE model = ?').run(model);
    else this.db.prepare('DELETE FROM runtime_events').run();
  }
}
