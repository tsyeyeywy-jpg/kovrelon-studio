/**
 * REAL smoke test for the user's own PC: talks to the actual Ollama server and
 * to an in-process Kovrelon server. Nothing here is mocked. Run with
 * SMOKE_TEST_KOVRELON.cmd (or `node server/dist/tools/smoke.js`).
 *
 * Every check reports PASS, FAIL, WARN (ran, result questionable) or SKIP
 * (precondition missing). The report is written to data/smoke-report.md.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { OllamaClient } from '../ollama/client.js';
import { profileFromShow } from '../ollama/capabilities.js';
import { encodePng } from '../lib/png.js';
import { loadConfig } from '../config.js';
import { buildApp } from '../app.js';
const results = [];
const log = (name, status, detail = '') => {
    results.push({ name, status, detail });
    const color = { PASS: '\x1b[32m', FAIL: '\x1b[31m', WARN: '\x1b[33m', SKIP: '\x1b[90m' }[status];
    console.log(`${color}[${status}]\x1b[0m ${name}${detail ? ` — ${detail}` : ''}`);
};
const url = process.env.OLLAMA_URL ?? 'http://127.0.0.1:11434';
const client = new OllamaClient({ baseUrl: url, timeoutMs: 60_000 });
const tps = (c) => (c.eval_count && c.eval_duration ? (c.eval_count / (c.eval_duration / 1e9)).toFixed(1) : '?');
async function main() {
    console.log(`Kovrelon Studio smoke test — Ollama at ${url}\n`);
    let version;
    try {
        version = (await client.version()).version;
        log('Ollama /api/version', /mock/i.test(version) ? 'WARN' : 'PASS', `version ${version}${/mock/i.test(version) ? ' (это MOCK-сервер!)' : ''}`);
    }
    catch (e) {
        log('Ollama /api/version', 'FAIL', `${e.message}. ${e.hint ?? ''}`);
        return;
    }
    const profiles = new Map();
    try {
        const tags = await client.tags();
        for (const t of tags)
            profiles.set(t.name, profileFromShow(await client.show(t.name)));
        log('Model discovery /api/tags + /api/show', tags.length ? 'PASS' : 'WARN', tags.length ? `${tags.length}: ${[...profiles].map(([n, p]) => `${n}[${p.capabilities.join(',')}]`).join(' ')}` : 'нет установленных моделей');
    }
    catch (e) {
        log('Model discovery', 'FAIL', e.message);
    }
    const pick = (cap, env) => (env && profiles.has(env) ? env : [...profiles].find(([, p]) => p.capabilities.includes(cap) && p.capabilities.includes('completion'))?.[0]);
    const chatModel = pick('completion', process.env.NEXUS_TEST_MODEL);
    const visionModel = pick('vision', process.env.NEXUS_TEST_VISION_MODEL);
    const toolModel = pick('tools', process.env.NEXUS_TEST_TOOL_MODEL);
    const thinkModel = pick('thinking', process.env.NEXUS_TEST_THINK_MODEL);
    if (!chatModel)
        log('Native /api/chat streaming', 'SKIP', 'нет чат-модели');
    else {
        try {
            let text = '';
            let chunks = 0;
            let done;
            const t0 = Date.now();
            let first = 0;
            for await (const c of client.chat({ model: chatModel, messages: [{ role: 'user', content: 'Reply with exactly one word: pong' }], options: { num_predict: 48 } })) {
                chunks++;
                if (!first && c.message?.content)
                    first = Date.now() - t0;
                text += c.message?.content ?? '';
                if (c.done)
                    done = c;
            }
            log('Native /api/chat streaming', done ? 'PASS' : 'FAIL', `${chatModel}: ${chunks} chunks, первый токен ${first} мс, ${done?.eval_count} ток., ${tps(done ?? {})} ток/с, load ${((done?.load_duration ?? 0) / 1e9).toFixed(2)} с, ответ "${text.trim().slice(0, 40)}"`);
        }
        catch (e) {
            log('Native /api/chat streaming', 'FAIL', e.message);
        }
        try {
            const ac = new AbortController();
            let n = 0;
            const t0 = Date.now();
            try {
                for await (const _ of client.chat({ model: chatModel, messages: [{ role: 'user', content: 'Count from 1 to 300, one number per line.' }] }, ac.signal))
                    if (++n === 5)
                        ac.abort();
                log('Generation cancellation', 'FAIL', 'поток не был прерван');
            }
            catch (e) {
                log('Generation cancellation', e.kind === 'aborted' ? 'PASS' : 'FAIL', `остановлено после ${n} чанков за ${Date.now() - t0} мс`);
            }
            const ps = await client.ps();
            const m = ps.find((p) => p.name === chatModel);
            log('Placement /api/ps', m ? 'PASS' : 'WARN', m ? `${chatModel}: ${(m.size / 1e9).toFixed(2)} ГБ, в VRAM ${Math.round(((m.size_vram ?? 0) / m.size) * 100)}%, ctx ${m.context_length ?? '?'}` : 'модель не в списке загруженных');
        }
        catch (e) {
            log('Generation cancellation', 'FAIL', e.message);
        }
    }
    if (!thinkModel)
        log('Reasoning (think)', 'SKIP', 'нет модели с capability thinking');
    else {
        try {
            const p = profiles.get(thinkModel);
            let thinking = '';
            let content = '';
            for await (const c of client.chat({ model: thinkModel, messages: [{ role: 'user', content: 'What is 17*23? Answer with the number.' }], think: p.thinkStyle === 'levels' ? 'low' : true, options: { num_predict: 1024 } })) {
                thinking += c.message?.thinking ?? '';
                content += c.message?.content ?? '';
            }
            log('Reasoning (think)', thinking ? 'PASS' : 'WARN', `${thinkModel}: thinking ${thinking.length} симв., ответ "${content.trim().slice(0, 30)}"${content.includes('391') ? ' (верно)' : ''}`);
        }
        catch (e) {
            log('Reasoning (think)', 'FAIL', e.message);
        }
    }
    if (!toolModel)
        log('Native tool calling', 'SKIP', 'нет модели с capability tools');
    else {
        try {
            const calls = [];
            for await (const c of client.chat({
                model: toolModel,
                messages: [{ role: 'user', content: 'What is the weather in Kyiv? Use the tool.' }],
                tools: [{ type: 'function', function: { name: 'get_weather', description: 'Get current weather for a city', parameters: { type: 'object', properties: { city: { type: 'string' } }, required: ['city'] } } }],
                options: { num_predict: 256 },
            }))
                if (c.message?.tool_calls)
                    calls.push(...c.message.tool_calls);
            log('Native tool calling', calls.length ? 'PASS' : 'WARN', `${toolModel}: ${calls.length ? JSON.stringify(calls).slice(0, 120) : 'модель не вызвала инструмент'}`);
        }
        catch (e) {
            log('Native tool calling', 'FAIL', e.message);
        }
    }
    if (!visionModel)
        log('Vision (image attachment)', 'SKIP', 'нет модели с capability vision');
    else {
        try {
            const png = encodePng(256, 256, (x, y) => (x > 64 && x < 192 && y > 64 && y < 192 ? [230, 30, 30] : [255, 255, 255]));
            let text = '';
            for await (const c of client.chat({ model: visionModel, messages: [{ role: 'user', content: 'What colour is the square in the image? One word.', images: [png.toString('base64')] }], options: { num_predict: 32 } }))
                text += c.message?.content ?? '';
            log('Vision (image attachment)', /red|крас/i.test(text) ? 'PASS' : 'WARN', `${visionModel}: "${text.trim().slice(0, 60)}" (ожидалось: red)`);
        }
        catch (e) {
            log('Vision (image attachment)', 'FAIL', e.message);
        }
    }
    if (chatModel) {
        try {
            await client.unload(chatModel);
            const still = (await client.ps()).some((p) => p.name === chatModel);
            const t0 = Date.now();
            await client.load(chatModel);
            log('Model unload/load', still ? 'WARN' : 'PASS', `выгрузка ${still ? 'не подтверждена' : 'подтверждена /api/ps'}, загрузка ${((Date.now() - t0) / 1000).toFixed(1)} с`);
        }
        catch (e) {
            log('Model unload/load', 'FAIL', e.message);
        }
    }
    // End-to-end through the Kovrelon HTTP API (in-process server, temp data dir).
    if (chatModel) {
        const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-smoke-'));
        const port = 3290 + Math.floor(Math.random() * 9);
        const cfg = loadConfig({ dataDir, port, ollamaUrl: url, logLevel: 'silent' });
        const { app } = await buildApp(cfg);
        try {
            await app.listen({ host: '127.0.0.1', port });
            const base = `http://127.0.0.1:${port}`;
            const H = { 'content-type': 'application/json', 'x-nexus-client': '1' };
            const conv = await (await fetch(`${base}/api/conversations`, { method: 'POST', headers: H, body: JSON.stringify({ model: chatModel }) })).json();
            await fetch(`${base}/api/conversations/${conv.id}/messages`, { method: 'POST', headers: H, body: JSON.stringify({ content: 'Say hello in Ukrainian, one word.' }) });
            const r = await fetch(`${base}/api/conversations/${conv.id}/generate`, { method: 'POST', headers: H, body: '{}' });
            const body = await r.text();
            const events = [...body.matchAll(/^event: (\w+)/gm)].map((m) => m[1]);
            const ok = events[0] === 'start' && events.at(-1) === 'done';
            log('Kovrelon API end-to-end (SSE)', ok ? 'PASS' : 'FAIL', `события: ${[...new Set(events)].join(', ')}`);
        }
        catch (e) {
            log('Kovrelon API end-to-end (SSE)', 'FAIL', e.message);
        }
        finally {
            await app.close();
            fs.rmSync(dataDir, { recursive: true, force: true });
        }
    }
    log('Recovery after Ollama restart', 'SKIP', 'ручная проверка: во время ответа закройте Ollama из трея → сообщение получит статус «Прервано»; запустите Ollama → строка статуса станет зелёной, «Перегенерировать» работает');
}
main()
    .catch((e) => log('smoke test', 'FAIL', e.stack ?? String(e)))
    .finally(() => {
    const lines = [
        `# Kovrelon Studio — smoke test report`,
        '',
        `- Дата: ${new Date().toISOString()}`,
        `- ПК: ${os.hostname()} · ${os.cpus()[0]?.model ?? ''} · RAM ${(os.totalmem() / 1024 ** 3).toFixed(0)} ГБ · ${os.platform()} ${os.release()}`,
        `- Ollama: ${url}`,
        results[0]?.detail.includes('MOCK') ? '- ⚠ Сервер по этому адресу — MOCK, результаты не отражают реальный инференс.' : '- Все проверки выполнены против **реальной** Ollama (не mock).',
        '',
        '| Проверка | Итог | Подробности |',
        '|---|---|---|',
        ...results.map((r) => `| ${r.name} | ${r.status} | ${r.detail.replace(/\|/g, '\\|').replace(/\n/g, ' ')} |`),
    ];
    const out = path.join(process.env.NEXUS_HOME ?? process.cwd(), 'data', 'smoke-report.md');
    fs.mkdirSync(path.dirname(out), { recursive: true });
    fs.writeFileSync(out, lines.join('\n') + '\n');
    const c = (s) => results.filter((r) => r.status === s).length;
    console.log(`\nИтог: PASS ${c('PASS')} · FAIL ${c('FAIL')} · WARN ${c('WARN')} · SKIP ${c('SKIP')}\nОтчёт: ${out}`);
    process.exit(c('FAIL') ? 1 : 0);
});
//# sourceMappingURL=smoke.js.map