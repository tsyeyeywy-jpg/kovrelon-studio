function parseJsonLoose(s) {
    try {
        return JSON.parse(s);
    }
    catch {
        return undefined;
    }
}
function toCalls(v, offered) {
    const arr = Array.isArray(v) ? v : [v];
    const out = [];
    for (const x of arr) {
        if (!x || typeof x !== 'object')
            continue;
        const o = x;
        const fn = (o.function && typeof o.function === 'object' ? o.function : o);
        const name = typeof fn.name === 'string' ? fn.name : typeof o.tool === 'string' ? o.tool : undefined;
        let args = fn.arguments ?? fn.parameters ?? o.args ?? o.input ?? {};
        if (typeof args === 'string')
            args = parseJsonLoose(args) ?? {};
        if (name && offered.has(name) && args && typeof args === 'object' && !Array.isArray(args))
            out.push({ name, arguments: args });
    }
    return out;
}
/** Balanced JSON object/array starting at index i. */
function sliceJson(s, i) {
    const open = s[i];
    if (open !== '{' && open !== '[')
        return null;
    const stack = [];
    let inStr = false;
    for (let k = i; k < s.length; k++) {
        const c = s[k];
        if (inStr) {
            if (c === '\\')
                k++;
            else if (c === '"')
                inStr = false;
            continue;
        }
        if (c === '"')
            inStr = true;
        else if (c === '{' || c === '[')
            stack.push(c);
        else if (c === '}' || c === ']') {
            stack.pop();
            if (!stack.length)
                return s.slice(i, k + 1);
        }
    }
    return null;
}
export function parseTextToolCalls(content, offeredNames) {
    const offered = new Set(offeredNames);
    if (!content || !offeredNames.length)
        return { calls: [], rest: content };
    const calls = [];
    let rest = content;
    const take = (re, get) => {
        rest = rest.replace(re, (...m) => {
            const found = toCalls(get(m), offered);
            if (!found.length)
                return m[0];
            calls.push(...found);
            return '';
        });
    };
    take(/<tool_call>\s*([\s\S]*?)\s*<\/tool_call>/g, (m) => parseJsonLoose(m[1]));
    take(/<function=([\w.-]+)>\s*([\s\S]*?)\s*<\/function>/g, (m) => ({ name: m[1], arguments: parseJsonLoose(m[2]) ?? {} }));
    for (const tag of ['[TOOL_CALLS]', '<|python_tag|>']) {
        const at = rest.indexOf(tag);
        if (at >= 0) {
            const j = rest.slice(at + tag.length).search(/[[{]/);
            const start = j >= 0 ? at + tag.length + j : -1;
            const body = start >= 0 ? sliceJson(rest, start) : null;
            const found = body ? toCalls(parseJsonLoose(body), offered) : [];
            if (found.length)
                (calls.push(...found), (rest = rest.slice(0, at) + rest.slice(start + body.length)));
        }
    }
    if (!calls.length)
        take(/```(?:json|tool_call|tool)?\s*\n?([\s\S]*?)```/g, (m) => parseJsonLoose(m[1].trim()));
    if (!calls.length) {
        const t = rest.trim();
        if ((t.startsWith('{') || t.startsWith('[')) && sliceJson(t, 0) === t) {
            const found = toCalls(parseJsonLoose(t), offered);
            if (found.length)
                (calls.push(...found), (rest = ''));
        }
    }
    return { calls, rest: rest.trim() };
}
//# sourceMappingURL=textcalls.js.map