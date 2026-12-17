/** Registry of in-flight generations so they can be stopped from another request. */
export class StreamRegistry {
    active = new Map();
    start(id, conversationId, kind = 'chat') {
        const ac = new AbortController();
        this.active.set(id, { ac, conversationId, startedAt: Date.now(), kind });
        return ac;
    }
    stop(id) {
        const s = this.active.get(id);
        if (!s)
            return false;
        s.ac.abort();
        return true;
    }
    stopConversation(conversationId) {
        let n = 0;
        for (const s of this.active.values())
            if (s.conversationId === conversationId)
                (s.ac.abort(), n++);
        return n;
    }
    stopAll() {
        const n = this.active.size;
        for (const s of this.active.values())
            s.ac.abort();
        return n;
    }
    end(id) {
        this.active.delete(id);
    }
    list() {
        return [...this.active.entries()].map(([id, s]) => ({ id, conversationId: s.conversationId, startedAt: s.startedAt, kind: s.kind }));
    }
    get size() {
        return this.active.size;
    }
}
//# sourceMappingURL=streams.js.map