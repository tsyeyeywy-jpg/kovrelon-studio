/** Registry of in-flight generations so they can be stopped from another request. */
export class StreamRegistry {
  private active = new Map<string, { ac: AbortController; conversationId: string; startedAt: number; kind: string }>();

  start(id: string, conversationId: string, kind = 'chat'): AbortController {
    const ac = new AbortController();
    this.active.set(id, { ac, conversationId, startedAt: Date.now(), kind });
    return ac;
  }
  stop(id: string): boolean {
    const s = this.active.get(id);
    if (!s) return false;
    s.ac.abort();
    return true;
  }
  stopConversation(conversationId: string): number {
    let n = 0;
    for (const s of this.active.values()) if (s.conversationId === conversationId) (s.ac.abort(), n++);
    return n;
  }
  stopAll(): number {
    const n = this.active.size;
    for (const s of this.active.values()) s.ac.abort();
    return n;
  }
  end(id: string) {
    this.active.delete(id);
  }
  list() {
    return [...this.active.entries()].map(([id, s]) => ({ id, conversationId: s.conversationId, startedAt: s.startedAt, kind: s.kind }));
  }
  get size() {
    return this.active.size;
  }
}
