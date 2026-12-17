/**
 * Incremental NDJSON decoder. Handles objects split across network chunks,
 * multiple objects in one chunk, CRLF line endings and multi-byte UTF-8
 * characters split across chunk boundaries.
 */
export async function* readNdjson(body, signal) {
    const reader = body.getReader();
    const decoder = new TextDecoder('utf-8');
    let buf = '';
    const onAbort = () => {
        reader.cancel().catch(() => { });
    };
    signal?.addEventListener('abort', onAbort, { once: true });
    try {
        while (true) {
            if (signal?.aborted)
                return;
            const { value, done } = await reader.read();
            if (done)
                break;
            buf += decoder.decode(value, { stream: true });
            let nl;
            while ((nl = buf.indexOf('\n')) >= 0) {
                const line = buf.slice(0, nl).trim();
                buf = buf.slice(nl + 1);
                if (line)
                    yield parseLine(line);
            }
        }
        buf += decoder.decode();
        const rest = buf.trim();
        if (rest)
            yield parseLine(rest);
    }
    finally {
        signal?.removeEventListener('abort', onAbort);
        try {
            reader.releaseLock();
        }
        catch {
            /* already released */
        }
    }
}
function parseLine(line) {
    try {
        return JSON.parse(line);
    }
    catch {
        throw new NdjsonParseError(line);
    }
}
export class NdjsonParseError extends Error {
    line;
    constructor(line) {
        super(`Invalid NDJSON line from Ollama: ${line.slice(0, 200)}`);
        this.line = line;
    }
}
//# sourceMappingURL=ndjson.js.map