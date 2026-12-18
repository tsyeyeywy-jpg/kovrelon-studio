import { randomBytes } from 'node:crypto';
import { OllamaError } from '../ollama/errors.js';
import { PROVIDER_SPECS, specById } from './catalog.js';
import { AiProviderSchema, AiSettingsSchema, blankAi } from './config.js';
import { authHeaders, modelsUrl, streamChat } from './http.js';
import { readListedModels } from './parse.js';
import { addSpend, budgetAllows, maySend, menuModels, publicProvider, scrub } from './policy.js';
const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]{0,79}$/;
export class ProviderService {
    settings;
    secrets;
    fetchImpl;
    constructor(settings, secrets, fetchImpl) {
        this.settings = settings;
        this.secrets = secrets;
        this.fetchImpl = fetchImpl;
    }
    ai() {
        const raw = this.settings.get().ai;
        const parsed = AiSettingsSchema.safeParse(raw ?? {});
        return parsed.success ? parsed.data : blankAi();
    }
    save(ai) {
        const parsed = AiSettingsSchema.parse(ai);
        this.settings.update({ ai: parsed }, { ai: parsed });
    }
    row(id) {
        const row = this.ai().providers.find((p) => p.id === id);
        if (!row)
            throw new OllamaError('http', 'Провайдер не добавлен');
        return row;
    }
    async resolveKey(row) {
        const name = row.envVar.trim();
        if (ENV_NAME.test(name)) {
            const v = process.env[name];
            if (typeof v === 'string' && v.trim())
                return { key: v.trim(), source: 'env' };
        }
        const stored = await this.secrets.load(`ai-${row.id}`);
        if (stored?.trim())
            return { key: stored.trim(), source: 'store' };
        return { key: null, source: 'none' };
    }
    async describe() {
        const ai = this.ai();
        const providers = await Promise.all(ai.providers.map((p) => this.publicRow(p)));
        return {
            privacy: ai.privacy,
            requestUsd: ai.requestUsd,
            dailyUsd: ai.dailyUsd,
            spentUsd: ai.spentDay === localDay() ? ai.spentUsd : 0,
            spentDay: ai.spentDay,
            providers,
            catalog: PROVIDER_SPECS.map((s) => ({
                id: s.id,
                name: s.name,
                group: s.group,
                selfHost: s.selfHost,
                adapter: s.adapter,
                defaultBaseUrl: s.defaultBaseUrl,
                urlNote: s.urlNote,
                tools: s.tools,
                reasoning: s.reasoning,
                keyOptional: s.keyOptional,
                added: ai.providers.some((p) => p.spec === s.id && s.id !== 'custom'),
            })),
        };
    }
    menu() {
        const ai = this.ai();
        const rows = ai.providers.map((p) => {
            const spec = specById(p.spec);
            return {
                id: p.id,
                spec: p.spec,
                name: p.name,
                group: spec?.group ?? 'custom',
                selfHost: spec?.selfHost ?? true,
                enabled: p.enabled,
                testOk: p.testOk,
                listOk: p.listOk,
                models: p.models,
                manualModel: p.manualModel,
                tools: spec?.tools ?? false,
            };
        });
        return { privacy: ai.privacy, ...menuModels(rows) };
    }
    add(specId, name) {
        const spec = specById(specId);
        if (!spec)
            throw new OllamaError('http', 'Неизвестный провайдер');
        const ai = this.ai();
        if (spec.id !== 'custom') {
            const existing = ai.providers.find((p) => p.spec === spec.id);
            if (existing)
                return existing;
        }
        const row = AiProviderSchema.parse({
            id: spec.id === 'custom' ? `c${randomBytes(4).toString('hex')}` : spec.id,
            spec: spec.id,
            name: (name?.trim() || spec.name).slice(0, 80),
            baseUrl: spec.defaultBaseUrl ?? '',
            enabled: false,
        });
        this.save({ ...ai, providers: [...ai.providers, row] });
        return row;
    }
    patch(id, patch) {
        const ai = this.ai();
        const cur = ai.providers.find((p) => p.id === id);
        if (!cur)
            throw new OllamaError('http', 'Провайдер не добавлен');
        const next = { ...cur, ...patch };
        if (patch.baseUrl !== undefined && patch.baseUrl.trim() !== cur.baseUrl.trim()) {
            next.listOk = false;
            next.testOk = false;
            next.models = [];
            next.lastError = null;
        }
        if (patch.envVar !== undefined && patch.envVar !== cur.envVar) {
            next.listOk = false;
            next.testOk = false;
        }
        const providers = ai.providers.map((p) => (p.id === id ? AiProviderSchema.parse(next) : p));
        this.save({ ...ai, providers });
        return providers.find((p) => p.id === id);
    }
    async remove(id) {
        const ai = this.ai();
        this.save({ ...ai, providers: ai.providers.filter((p) => p.id !== id) });
        this.secrets.clear(`ai-${id}`);
    }
    async setKey(id, key) {
        this.row(id);
        if (key?.trim())
            await this.secrets.save(key.trim(), `ai-${id}`);
        else
            this.secrets.clear(`ai-${id}`);
        const ai = this.ai();
        this.save({
            ...ai,
            providers: ai.providers.map((p) => (p.id === id ? { ...p, testOk: false, listOk: false, lastError: null } : p)),
        });
    }
    setPrefs(patch) {
        const ai = this.ai();
        this.save({ ...ai, ...patch });
        return this.ai();
    }
    /** Model list when the provider documents one. Does not send a chat completion. */
    async probe(id, signal) {
        const row = this.row(id);
        const spec = this.specOf(row);
        const base = (row.baseUrl.trim() || spec.defaultBaseUrl || '').replace(/\/+$/, '');
        const { key } = await this.resolveKey(row);
        if (!base)
            return this.finishProbe(row, { testOk: false, listOk: false, models: [], error: 'адрес не задан' });
        if (!spec.keyOptional && !key)
            return this.finishProbe(row, { testOk: false, listOk: false, models: [], error: 'ключ не задан' });
        const fetchImpl = this.fetchImpl ?? fetch;
        try {
            const res = await fetchImpl(modelsUrl(spec, base), { headers: authHeaders(spec, key), signal });
            const text = await res.text();
            if (!res.ok) {
                const error = scrub(text.slice(0, 300) || `HTTP ${res.status}`, key ? [key] : []);
                return this.finishProbe(row, { testOk: false, listOk: false, models: row.models, error });
            }
            try {
                const models = readListedModels(JSON.parse(text)).slice(0, 500);
                return this.finishProbe(row, { testOk: true, listOk: true, models, error: null });
            }
            catch (e) {
                return this.finishProbe(row, { testOk: true, listOk: false, models: [], error: scrub(e.message, key ? [key] : []) });
            }
        }
        catch (e) {
            if (signal?.aborted)
                throw new OllamaError('aborted', 'остановлено');
            return this.finishProbe(row, { testOk: false, listOk: false, models: row.models, error: scrub(e.message, key ? [key] : []) });
        }
    }
    async *chat(providerId, modelId, request, reasoning, privacy, signal) {
        const row = this.row(providerId);
        const spec = this.specOf(row);
        if (!row.enabled)
            throw new OllamaError('http', `${row.name} выключен в настройках провайдеров.`);
        const gate = maySend(privacy, spec);
        if (!gate.ok)
            throw new OllamaError('http', gate.message);
        const base = (row.baseUrl.trim() || spec.defaultBaseUrl || '').replace(/\/+$/, '');
        if (!base)
            throw new OllamaError('http', `${row.name}: адрес не задан`);
        const known = row.listOk ? row.models.some((m) => m.id === modelId) : row.manualModel.trim() === modelId;
        if (!known)
            throw new OllamaError('http', `${row.name}: модель «${modelId}» не из успешного списка и не введена вручную. Повторный запрос к другой модели не делается.`);
        const { key } = await this.resolveKey(row);
        if (!spec.keyOptional && !key)
            throw new OllamaError('http', `${row.name}: ключ не задан`);
        const ai = this.ai();
        const budget = budgetAllows({ requestUsd: ai.requestUsd, dailyUsd: ai.dailyUsd, spentUsd: ai.spentUsd, spentDay: ai.spentDay }, { inPerM: row.priceInPerM, outPerM: row.priceOutPerM }, request.messages.reduce((n, m) => n + (m.content?.length ?? 0), 0));
        if (!budget.ok)
            throw new OllamaError('http', budget.message);
        const tools = spec.tools ? request.tools : undefined;
        let prompt = 0;
        let completion = 0;
        for await (const chunk of streamChat({ spec, baseUrl: base, model: modelId, key, request: { ...request, tools }, reasoning, signal, fetchImpl: this.fetchImpl })) {
            if (chunk.done) {
                if (typeof chunk.prompt_eval_count === 'number')
                    prompt = chunk.prompt_eval_count;
                if (typeof chunk.eval_count === 'number')
                    completion = chunk.eval_count;
            }
            yield chunk;
        }
        this.noteSpend(row, prompt, completion);
    }
    noteSpend(row, prompt, completion) {
        if (!prompt && !completion)
            return;
        if (row.priceInPerM == null && row.priceOutPerM == null)
            return;
        const amount = ((prompt / 1_000_000) * (row.priceInPerM ?? 0)) + ((completion / 1_000_000) * (row.priceOutPerM ?? 0));
        if (!(amount > 0))
            return;
        const ai = this.ai();
        const next = addSpend({ requestUsd: ai.requestUsd, dailyUsd: ai.dailyUsd, spentUsd: ai.spentUsd, spentDay: ai.spentDay }, amount);
        this.save({ ...ai, spentUsd: next.spentUsd, spentDay: next.spentDay });
    }
    finishProbe(row, r) {
        const ai = this.ai();
        const next = { ...row, testOk: r.testOk, listOk: r.listOk, models: r.models, lastError: r.error, checkedAt: Date.now() };
        this.save({ ...ai, providers: ai.providers.map((p) => (p.id === row.id ? next : p)) });
        return next;
    }
    specOf(row) {
        const spec = specById(row.spec);
        if (!spec)
            throw new OllamaError('http', 'Шаблон провайдера не найден');
        return spec;
    }
    async publicRow(p) {
        const spec = specById(p.spec);
        const key = await this.resolveKey(p);
        const base = p.baseUrl.trim() || spec?.defaultBaseUrl || '';
        return publicProvider({
            ...p,
            group: spec?.group ?? 'custom',
            selfHost: spec?.selfHost ?? true,
            tools: spec?.tools ?? false,
            reasoning: spec?.reasoning ?? 'none',
            urlNote: spec?.urlNote ?? '',
            keyOptional: spec?.keyOptional ?? false,
            hasKey: key.source !== 'none',
            keySource: key.source,
            urlMissing: !base,
            status: statusText(p, base, key.source !== 'none', spec?.keyOptional ?? false),
        });
    }
}
function statusText(p, base, hasKey, keyOptional) {
    if (!p.enabled)
        return 'выключен';
    if (!base)
        return 'адрес не задан';
    if (!keyOptional && !hasKey)
        return 'ключ не задан';
    if (p.testOk && p.listOk)
        return `подключено, моделей ${p.models.length}`;
    if (p.testOk && !p.listOk)
        return 'сервер ответил, список моделей не разобран';
    if (p.lastError)
        return p.lastError;
    return 'нет успешной проверки';
}
function localDay() {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
//# sourceMappingURL=service.js.map