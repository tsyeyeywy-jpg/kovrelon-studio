/** Split an SSE or NDJSON buffer into complete frames. `rest` is the incomplete tail. */
export function parseFrames(text) {
    const norm = text.replace(/\r\n/g, '\n');
    const frames = [];
    if (norm.includes('data:')) {
        let rest = norm;
        let idx = rest.indexOf('\n\n');
        while (idx >= 0) {
            const block = rest.slice(0, idx);
            rest = rest.slice(idx + 2);
            const frame = sseBlock(block);
            if (frame && frame.data !== '[DONE]')
                frames.push(frame);
            else if (frame?.data === '[DONE]')
                frames.push({ event: 'done', data: '[DONE]' });
            idx = rest.indexOf('\n\n');
        }
        return { frames, rest };
    }
    const lines = norm.split('\n');
    const rest = lines.pop() ?? '';
    for (const line of lines) {
        const t = line.trim();
        if (!t || t.startsWith(':'))
            continue;
        frames.push({ event: 'message', data: t === '[DONE]' ? '[DONE]' : t });
        if (t === '[DONE]')
            frames[frames.length - 1] = { event: 'done', data: '[DONE]' };
    }
    return { frames, rest };
}
function sseBlock(block) {
    let event = 'message';
    const data = [];
    for (const line of block.split('\n')) {
        if (!line || line.startsWith(':'))
            continue;
        if (line.startsWith('event:'))
            event = line.slice(6).trim();
        else if (line.startsWith('data:'))
            data.push(line.slice(5).trimStart());
    }
    if (!data.length)
        return null;
    return { event, data: data.join('\n') };
}
export async function* readFrames(body, signal) {
    const reader = body.getReader();
    const dec = new TextDecoder();
    let buf = '';
    try {
        while (true) {
            if (signal?.aborted) {
                const e = new Error('aborted');
                e.name = 'AbortError';
                throw e;
            }
            const { done, value } = await reader.read();
            if (done)
                break;
            buf += dec.decode(value, { stream: true });
            const parsed = parseFrames(buf);
            buf = parsed.rest;
            for (const f of parsed.frames)
                yield f;
        }
        buf += dec.decode();
        if (buf.trim()) {
            const parsed = parseFrames(`${buf}\n\n`);
            for (const f of parsed.frames)
                yield f;
        }
    }
    finally {
        reader.releaseLock();
    }
}
//# sourceMappingURL=sse.js.map