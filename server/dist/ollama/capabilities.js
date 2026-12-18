import { KNOWN_CAPABILITIES } from './types.js';
/**
 * Discover capabilities from /api/show. Newer Ollama versions return a
 * `capabilities` array; for older versions we fall back to conservative
 * inference from model_info / template, and mark the result as inferred.
 */
export function profileFromShow(show, overrides) {
    const info = show.model_info ?? {};
    const arch = typeof info['general.architecture'] === 'string' ? info['general.architecture'] : undefined;
    const ctxKey = arch ? `${arch}.context_length` : undefined;
    const embKey = arch ? `${arch}.embedding_length` : undefined;
    const contextLength = ctxKey && typeof info[ctxKey] === 'number' ? info[ctxKey] : undefined;
    const embeddingLength = embKey && typeof info[embKey] === 'number' ? info[embKey] : undefined;
    const parameterCount = typeof info['general.parameter_count'] === 'number' ? info['general.parameter_count'] : undefined;
    const family = show.details?.family;
    let caps;
    let source;
    if (Array.isArray(show.capabilities)) {
        caps = show.capabilities.filter((c) => KNOWN_CAPABILITIES.includes(c));
        source = 'ollama';
    }
    else {
        caps = inferCapabilities(show);
        source = 'inferred';
    }
    if (overrides) {
        caps = overrides;
        source = 'override';
    }
    const isGptOss = (family ?? '').toLowerCase().includes('gptoss') || (arch ?? '').toLowerCase().includes('gptoss');
    const num = (k) => (arch && typeof info[`${arch}.${k}`] === 'number' ? info[`${arch}.${k}`] : undefined);
    const layers = num('block_count');
    const heads = num('attention.head_count');
    const kvHeads = num('attention.head_count_kv') ?? heads;
    const headDim = num('attention.key_length') ?? (embeddingLength && heads ? Math.round(embeddingLength / heads) : undefined);
    const kv = layers && kvHeads && headDim ? { layers, kvHeads, headDim } : undefined;
    // Thinking controls: prefer Ollama's own metadata, then known family rules.
    let thinkStyle = 'none';
    let thinkLevels;
    let thinkCanDisable;
    let thinkSource;
    const tv = show.thinking?.values;
    if (Array.isArray(tv) && tv.length) {
        thinkSource = 'ollama';
        const levels = tv.filter((v) => typeof v === 'string');
        thinkCanDisable = tv.includes(false);
        if (levels.length)
            (thinkStyle = 'levels'), (thinkLevels = levels);
        else if (tv.includes(true))
            thinkStyle = 'boolean';
        if (thinkStyle !== 'none' && !caps.includes('thinking') && !overrides)
            caps.push('thinking');
    }
    else if (caps.includes('thinking')) {
        thinkSource = isGptOss ? 'family' : 'template';
        if (isGptOss)
            (thinkStyle = 'levels'), (thinkLevels = ['low', 'medium', 'high']), (thinkCanDisable = false);
        else
            (thinkStyle = 'boolean'), (thinkCanDisable = true);
    }
    if (overrides && !overrides.includes('thinking'))
        thinkStyle = 'none';
    return {
        capabilities: dedupe(caps),
        source,
        family,
        architecture: arch,
        contextLength,
        embeddingLength,
        parameterCount,
        thinkStyle,
        thinkLevels,
        thinkCanDisable,
        thinkDefault: show.thinking?.default,
        thinkSource,
        kv,
    };
}
export function inferCapabilities(show) {
    const caps = new Set();
    const info = show.model_info ?? {};
    const keys = Object.keys(info);
    const tpl = show.template ?? '';
    const families = (show.details?.families ?? []).map((f) => f.toLowerCase());
    const isEmbedding = keys.some((k) => k.endsWith('.pooling_type')) || families.includes('bert') || families.includes('nomic-bert');
    if (isEmbedding)
        caps.add('embedding');
    else
        caps.add('completion');
    if (keys.some((k) => k.includes('.vision.')) || (show.projector_info && Object.keys(show.projector_info).length > 0) || families.includes('clip') || families.includes('mllama'))
        caps.add('vision');
    if (/\.Tools\b/.test(tpl) || /\.ToolCalls\b/.test(tpl))
        caps.add('tools');
    if (/\.Thinking\b|\.IsThinkSet\b|\.Think\b/.test(tpl))
        caps.add('thinking');
    if (/\.Suffix\b/.test(tpl))
        caps.add('insert');
    return [...caps];
}
function dedupe(a) {
    return [...new Set(a)];
}
export const SUPPORTED_OPTION_KEYS = ['temperature', 'top_p', 'top_k', 'num_ctx', 'num_predict', 'repeat_penalty', 'seed', 'stop', 'num_gpu', 'num_batch'];
/**
 * Build a chat request that only uses features the model supports.
 * Throws if the *current* user turn needs a capability the model lacks,
 * so the UI never pretends a model looked at an image it cannot see.
 */
export function buildCompatibleRequest(input) {
    const { profile } = input;
    const adjustments = [];
    const caps = new Set(profile.capabilities);
    if (!caps.has('completion') && caps.has('embedding')) {
        throw new CapabilityError('completion', `Модель ${input.model} — embedding-модель и не умеет вести диалог.`);
    }
    const lastUserIdx = findLastIndex(input.messages, (m) => m.role === 'user');
    const messages = input.messages.map((m, i) => {
        if (!m.images?.length || caps.has('vision'))
            return m;
        if (i === lastUserIdx) {
            throw new CapabilityError('vision', `Модель ${input.model} не поддерживает изображения (нет capability "vision"). Выберите vision-модель, например gemma3, qwen2.5vl или llava.`);
        }
        adjustments.push(`Из истории убрано изображений: ${m.images.length} (модель без vision)`);
        const { images: _drop, ...rest } = m;
        return { ...rest, content: `${m.content}\n\n[${m.images.length} изображение(й) не передано: модель не поддерживает vision]` };
    });
    const request = { model: input.model, messages, stream: true };
    const options = {};
    for (const k of SUPPORTED_OPTION_KEYS) {
        const v = input.options?.[k];
        if (v !== undefined && v !== null && !(typeof v === 'number' && Number.isNaN(v)))
            options[k] = v;
    }
    if (options.num_ctx && profile.contextLength && options.num_ctx > profile.contextLength) {
        adjustments.push(`num_ctx уменьшен с ${options.num_ctx} до максимума модели ${profile.contextLength}`);
        options.num_ctx = profile.contextLength;
    }
    if (Object.keys(options).length)
        request.options = options;
    if (input.think !== undefined && input.think !== false) {
        if (profile.thinkStyle === 'none') {
            adjustments.push('Режим рассуждений не отправлен: модель не поддерживает thinking');
        }
        else if (profile.thinkStyle === 'levels') {
            const levels = profile.thinkLevels ?? ['low', 'medium', 'high'];
            const want = input.think === true ? (typeof profile.thinkDefault === 'string' ? profile.thinkDefault : levels.includes('medium') ? 'medium' : levels.at(-1)) : String(input.think);
            if (levels.includes(want))
                request.think = want;
            else {
                request.think = levels.at(-1);
                adjustments.push(`Уровень рассуждения «${want}» не поддерживается моделью; использован «${request.think}»`);
            }
        }
        else {
            request.think = true;
        }
    }
    else if (input.think === false && profile.thinkStyle !== 'none') {
        if (profile.thinkCanDisable === false) {
            // e.g. gpt-oss: reasoning cannot be switched off; Ollama would use the lowest level anyway — say so.
            request.think = profile.thinkLevels?.[0] ?? 'low';
            adjustments.push(`Модель ${input.model} не умеет полностью отключать рассуждение; использован минимальный уровень «${request.think}»`);
        }
        else {
            // Explicitly disable thinking for hybrid models (e.g. qwen3) when the user turned it off.
            request.think = false;
        }
    }
    if (input.tools?.length) {
        if (caps.has('tools'))
            request.tools = input.tools;
        else
            adjustments.push('Инструменты не переданы: модель не поддерживает tool calling');
    }
    if (input.keepAlive !== undefined)
        request.keep_alive = input.keepAlive;
    return { request, adjustments };
}
export class CapabilityError extends Error {
    capability;
    constructor(capability, message) {
        super(message);
        this.capability = capability;
        this.name = 'CapabilityError';
    }
}
function findLastIndex(arr, pred) {
    for (let i = arr.length - 1; i >= 0; i--)
        if (pred(arr[i]))
            return i;
    return -1;
}
//# sourceMappingURL=capabilities.js.map