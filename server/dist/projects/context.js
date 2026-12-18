import fs from 'node:fs';
import path from 'node:path';
import { computeMetrics, metricsText } from '../agent/analysis.js';
import { IGNORED_DIRS } from './workspace.js';
const secret = /(^|\/)(\.env(\..*)?|id_rsa|id_ed25519|.*\.(pem|key|pfx|p12))$/i;
const log = /\.(csv|tsv|log|txt)$/i;
/** Rank paths locally. Only bounded windows of validated, re-read files leave this function. */
export async function buildContext(first, opts) {
    const terms = [...new Set(opts.query.toLowerCase().match(/[\p{L}\p{N}_-]{3,}/gu) ?? [])].slice(0, 12);
    const candidates = new Map();
    const add = (ws, rel, score, line = 1) => {
        if (secret.test(rel) || rel.split('/').some((s) => IGNORED_DIRS.has(s)))
            return;
        const key = ws.key(rel);
        const prior = candidates.get(key);
        if (!prior || prior.score < score)
            candidates.set(key, { ws, rel, line, score });
        else if (line > 1 && prior.line === 1)
            prior.line = line;
    };
    const pick = async (key, score) => {
        const { ws, rel } = first.target(key);
        const abs = ws.resolve(rel, { mustExist: true });
        if (fs.statSync(abs).isDirectory()) {
            const entries = await ws.list(rel, 12, 1500);
            for (const e of entries)
                if (e.type === 'file')
                    add(ws, e.path, score - 20 + Number(terms.some((t) => e.path.toLowerCase().includes(t))) * 10);
        }
        else
            add(ws, ws.rel(abs), score);
    };
    for (const key of opts.selected ?? [])
        await pick(key, 110);
    for (const key of opts.open ?? []) {
        try {
            await pick(key, 100);
        }
        catch (e) {
            // A tab may still be open after an external deletion.
            if (e.code !== 'not_found')
                throw e;
        }
    }
    for (const hit of opts.indexed ?? []) {
        const { ws, rel } = first.target(hit.path);
        add(ws, rel, 80, hit.line);
    }
    for (const ws of first.roots) {
        for (const f of opts.history?.files(ws, 5) ?? [])
            add(ws, f.path, 45);
        if (!terms.length)
            continue;
        const entries = await ws.list('.', 12, 20000);
        let inspected = 0;
        for (const f of entries) {
            opts.signal?.throwIfAborted();
            if (f.type !== 'file' || secret.test(f.path) || (f.size ?? 0) > 512000)
                continue;
            const file = path.posix.basename(f.path).toLowerCase();
            if (terms.some((t) => file.includes(t)))
                add(ws, f.path, 85);
            // FTS handles indexed projects. Limit cold-start I/O for unindexed projects.
            if (opts.indexed?.length || inspected++ >= 300 || !/\.(tsx?|jsx?|mjs|md|py|c|cpp|h|hpp|cs|json|rs|go|log|csv|txt|java|diff|patch|hlsl)$/i.test(file))
                continue;
            const text = (await ws.read(f.path, 512000).catch(() => null))?.content.toLowerCase();
            if (!text)
                continue;
            const hits = terms.map((t) => text.indexOf(t)).filter((i) => i >= 0);
            if (hits.length)
                add(ws, f.path, 50 + hits.length * 3, text.slice(0, Math.min(...hits)).split('\n').length);
        }
    }
    let text = '';
    const headers = [];
    const measurements = [];
    let hasLog = false, hasDiff = false, hasFile = false;
    const append = (name, source, line, max = 2000) => {
        const start = Math.max(0, line - 7);
        const room = Math.min(max, opts.limit - text.length - name.length - 40);
        if (room < 32)
            return false;
        const piece = source.split(/\r?\n/).slice(start, start + 60).join('\n').slice(0, room).trimEnd();
        if (!piece)
            return false;
        const header = `${name} (lines ${start + 1}–${start + piece.split('\n').length})`;
        const block = `${header}\n${piece}\n\n`;
        if (text.length + block.length > opts.limit)
            return false;
        headers.push(header);
        text += block;
        return true;
    };
    for (const diff of opts.diffs ?? []) {
        if (append(`[${diff.root}] git.diff`, diff.text, 1, Math.floor(opts.limit / 2)))
            hasDiff = true;
    }
    const logsFirst = opts.mode === 'perf_analysis' || opts.mode === 'log_analysis';
    const rank = (c) => c.score + (logsFirst && log.test(c.rel) ? 150 : 0);
    const ranked = [...candidates.values()].sort((a, b) => rank(b) - rank(a));
    const memory = opts.memory?.trim();
    const reserved = memory ? Math.min(1200, Math.floor(opts.limit / 5)) : 0;
    const perFile = Math.max(180, Math.min(2400, Math.floor((opts.limit - reserved) / Math.min(4, ranked.length || 1)) - 80));
    for (const { ws, rel, line } of ranked) {
        if (headers.length >= 12 || text.length + reserved >= opts.limit)
            break;
        opts.signal?.throwIfAborted();
        const f = await ws.read(rel, log.test(rel) ? 16 * 1024 * 1024 : 2 * 1024 * 1024).catch(() => null);
        if (!f)
            continue;
        if (secret.test(f.path))
            continue;
        const label = `[${ws.rootName}] ${f.path}`;
        const metricRoom = opts.mode === 'perf_analysis' && log.test(rel) ? Math.min(1100, Math.floor(opts.limit * .65)) : 0;
        const available = opts.limit - text.length - reserved - metricRoom - label.length - 40;
        if (available < 32 && !metricRoom)
            break;
        if (!append(label, f.content, line, Math.min(available, perFile)))
            continue;
        hasFile = true;
        if (/\.(diff|patch)$/i.test(rel) && /^@@ /m.test(f.content))
            hasDiff = true;
        if (!log.test(rel))
            continue;
        if (opts.mode === 'log_analysis')
            hasLog = true;
        if (opts.mode === 'perf_analysis') {
            try {
                const metrics = computeMetrics(f.content);
                const summary = metricsText(metrics);
                const header = `${label} (lines 1–${f.content.trimEnd().split('\n').length})`;
                const report = `${header}\n${summary}\n\n`;
                measurements.push(`${header}\n${summary}`);
                if (text.length + report.length <= opts.limit) {
                    text += report;
                    if (!headers.includes(header))
                        headers.push(header);
                    hasLog = true;
                }
                else {
                    // Preserve measured values for very small user limits. The full method stays visible in the event.
                    const compact = `${header}\n${summary.split('\n')[0]}\n`;
                    if (text.length + compact.length <= opts.limit) {
                        text += compact;
                        if (!headers.includes(header))
                            headers.push(header);
                        hasLog = true;
                    }
                }
            }
            catch {
                // A VRAM/FPS sample log can support observations, never derived frame statistics.
                if (/\b(vram|gpu_memory|fps)\b/i.test(f.content.split('\n')[0]) && /\n.*\d/.test(f.content) && !/video|codec/i.test(f.content.slice(0, 512)))
                    hasLog = true;
            }
        }
    }
    if (memory)
        append('[Project] Memory', memory, 1, reserved);
    first.check();
    return { text, headers, hasFile, hasLog, hasDiff, measurements };
}
//# sourceMappingURL=context.js.map