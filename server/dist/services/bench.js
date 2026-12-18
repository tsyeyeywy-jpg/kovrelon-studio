import { z } from 'zod';
import { newId } from '../lib/ids.js';
import { ollamaUsage } from './monitor.js';
/**
 * Model benchmarks: real requests to Ollama, timed from Ollama's own
 * counters (eval_count / eval_duration etc.) plus wall-clock time to the
 * first token. Results are stored with the Ollama version, and runs against
 * the mock server are flagged, so they are never mistaken for real numbers.
 */
export const BENCH_PROMPTS = {
    short: { label: 'Короткий ответ', prompt: 'Объясни в трёх предложениях, что такое кэш L2 у процессора и зачем он нужен.' },
    code: { label: 'Код C++', prompt: 'Write a C++17 function that applies a 3x3 Gaussian blur to a grayscale image stored as std::vector<float> with width and height parameters. Handle borders by clamping. Output only the code.' },
    long: { label: 'Длинный промпт (обработка контекста)', prompt: '' },
};
// A deterministic ~1.8k-token prompt to measure prompt processing speed.
function longPrompt() {
    const parts = [];
    const topics = ['shadow mapping', 'deferred lighting', 'frustum culling', 'mipmapping', 'temporal anti-aliasing', 'occlusion queries', 'GPU instancing', 'screen-space reflections', 'cascaded shadow maps', 'bindless textures'];
    for (let i = 0; i < 40; i++) {
        const t = topics[i % topics.length];
        parts.push(`Note ${i + 1}: In a real-time renderer, ${t} affects frame time because it changes how much work the GPU does per pixel and per draw call; engineers measure it with GPU timestamps and compare captures before and after each change.`);
    }
    return `${parts.join('\n')}\n\nSummarise the notes above in two sentences.`;
}
export const BenchInputSchema = z
    .object({
    model: z.string().min(1).max(200),
    prompt: z.enum(['short', 'code', 'long']).default('short'),
    numCtx: z.number().int().min(512).max(262144).default(4096),
    numPredict: z.number().int().min(16).max(4096).default(256),
    runs: z.number().int().min(1).max(5).default(3),
    warmup: z.boolean().default(true),
})
    .strict();
const ns = (v) => (v ?? 0) / 1e6;
const rate = (count, durNs) => (count && durNs ? Math.round((count / (durNs / 1e9)) * 10) / 10 : null);
export function median(a) {
    const v = a.filter((x) => x !== null).sort((x, y) => x - y);
    if (!v.length)
        return null;
    const m = v.length >> 1;
    return Math.round((v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2) * 10) / 10;
}
export class BenchRepo {
    db;
    constructor(db) {
        this.db = db;
    }
    insert(r) {
        this.db
            .prepare('INSERT INTO benchmarks (id, model, settings, result, ollama_version, mock, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
            .run(r.id, r.model, JSON.stringify(r.settings), JSON.stringify(r.result), r.ollamaVersion, r.mock ? 1 : 0, r.createdAt);
    }
    list() {
        const rows = this.db.prepare('SELECT * FROM benchmarks ORDER BY created_at DESC LIMIT 500').all();
        return rows.map((x) => ({
            id: x.id,
            model: x.model,
            settings: JSON.parse(x.settings),
            result: JSON.parse(x.result),
            ollamaVersion: x.ollama_version ?? null,
            mock: x.mock === 1,
            createdAt: x.created_at,
        }));
    }
    remove(id) {
        return Number(this.db.prepare('DELETE FROM benchmarks WHERE id = ?').run(id).changes) > 0;
    }
}
export async function runBenchmark(input, deps, ctx) {
    const { client, models, monitor } = deps;
    const notes = [];
    const version = await client.version().then((v) => v.version).catch(() => null);
    const mock = !!version && /mock/i.test(version);
    if (mock)
        notes.push('Тестовый сервер-имитация Ollama: цифры не настоящие.');
    if (deps.activeStreams > 0)
        notes.push('Во время замера шла другая генерация: скорость может быть занижена.');
    const profile = await models.profile(input.model);
    if (!profile.capabilities.includes('completion'))
        throw new Error(`Модель ${input.model} не генерирует текст (embedding-модель) — бенчмарк генерации невозможен.`);
    if (profile.contextLength && input.numCtx > profile.contextLength)
        throw new Error(`num_ctx ${input.numCtx} больше максимума модели (${profile.contextLength}).`);
    let think = null;
    if (profile.thinkStyle !== 'none') {
        if (profile.thinkCanDisable === false) {
            think = profile.thinkLevels?.[0] ?? 'low';
            notes.push(`Рассуждение модели нельзя отключить: использован минимальный уровень «${think}». Токены рассуждения входят в скорость генерации.`);
        }
        else
            think = false;
    }
    const prompt = input.prompt === 'long' ? longPrompt() : BENCH_PROMPTS[input.prompt].prompt;
    const placement = await deps.contextEngine.placementFor(input.model, input.numCtx);
    const psBefore = await client.ps().catch(() => []);
    const wasLoaded = psBefore.some((m) => m.name === input.model || m.model === input.model);
    const gpuBefore = await monitor.queryGpus();
    const vramBeforeMiB = wasLoaded ? null : (gpuBefore.gpus[0]?.memUsedMiB ?? null);
    if (gpuBefore.error)
        notes.push(`GPU-метрики недоступны: ${gpuBefore.error}`);
    const peak = { vramMiB: null, gpuUtilPct: null, tempC: null, powerW: null };
    const mx = (a, b) => (b === null ? a : a === null ? b : Math.max(a, b));
    const onSample = (s) => {
        const g = s.gpus[0];
        if (!g)
            return;
        peak.vramMiB = mx(peak.vramMiB, g.memUsedMiB);
        peak.gpuUtilPct = mx(peak.gpuUtilPct, g.utilPct);
        peak.tempC = mx(peak.tempC, g.tempC);
        peak.powerW = mx(peak.powerW, g.powerW);
    };
    const release = monitor.acquire();
    monitor.on('sample', onSample);
    const runs = [];
    let coldLoadMs = null;
    try {
        const total = input.runs + (input.warmup ? 1 : 0);
        if (input.warmup) {
            ctx.progress(0, wasLoaded ? 'Прогрев (модель уже в памяти)' : 'Загрузка модели в память');
            const t0 = performance.now();
            // Same num_ctx as the timed runs, otherwise Ollama reloads the model.
            for await (const c of client.generate({ model: input.model, prompt: 'Hi', options: { ...placement, num_predict: 1, temperature: 0, seed: 42 }, ...(think !== null ? { think } : {}), keep_alive: deps.keepAlive }, ctx.signal)) {
                if (c.done && !wasLoaded)
                    coldLoadMs = Math.round(ns(c.load_duration)) || Math.round(performance.now() - t0);
            }
        }
        for (let i = 0; i < input.runs; i++) {
            ctx.progress((i + (input.warmup ? 1 : 0)) / total, `Прогон ${i + 1} из ${input.runs}`);
            const t0 = performance.now();
            let first = null;
            let fin = null;
            for await (const c of client.generate({ model: input.model, prompt, options: { ...placement, num_predict: input.numPredict, temperature: 0, seed: 42 }, ...(think !== null ? { think } : {}), keep_alive: deps.keepAlive }, ctx.signal)) {
                if (first === null && (c.response || c.thinking))
                    first = performance.now();
                if (c.done)
                    fin = c;
            }
            const wall = performance.now() - t0;
            runs.push({
                wallMs: Math.round(wall),
                ttftMs: first === null ? null : Math.round(first - t0),
                loadMs: Math.round(ns(fin?.load_duration)),
                promptTokens: fin?.prompt_eval_count ?? 0,
                promptTps: rate(fin?.prompt_eval_count, fin?.prompt_eval_duration),
                genTokens: fin?.eval_count ?? 0,
                genTps: rate(fin?.eval_count, fin?.eval_duration),
                doneReason: fin?.done_reason ?? null,
            });
            if (!input.warmup && i === 0 && !wasLoaded)
                coldLoadMs = runs[0].loadMs;
        }
        ctx.progress(1, 'Готово');
    }
    finally {
        monitor.off('sample', onSample);
        release();
    }
    const psAfter = await client.ps().catch(() => []);
    const loaded = ollamaUsage(psAfter.filter((m) => m.name === input.model || m.model === input.model))[0] ?? null;
    if (loaded && loaded.gpuPct < 100)
        notes.push(`Модель только на ${loaded.gpuPct}% в видеопамяти, остальное в RAM: скорость ниже, чем при полной загрузке на GPU.`);
    if (runs.some((r) => r.promptTokens > 0 && r.promptTokens < 30))
        notes.push('Ollama могла взять часть промпта из кэша: скорость обработки промпта на повторных прогонах завышена или не измерена.');
    if (!input.warmup && !wasLoaded)
        notes.push('Без прогрева: первый прогон включает загрузку модели.');
    const usable = input.warmup || wasLoaded ? runs : runs.slice(1).length ? runs.slice(1) : runs;
    return {
        id: newId(),
        model: input.model,
        settings: input,
        ollamaVersion: version,
        mock,
        createdAt: Date.now(),
        result: {
            runs,
            coldLoadMs,
            wasLoaded,
            median: { genTps: median(usable.map((r) => r.genTps)), promptTps: median(usable.map((r) => r.promptTps)), ttftMs: median(usable.map((r) => r.ttftMs)) },
            peak,
            vramBeforeMiB,
            offload: loaded,
            gpuName: gpuBefore.gpus[0]?.name ?? null,
            think,
            notes,
        },
    };
}
//# sourceMappingURL=bench.js.map