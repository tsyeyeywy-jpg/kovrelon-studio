export const LOOP_DEFAULTS = { enabled: true, maxLineRepeats: 6, maxBlockRepeats: 3, maxThinkingChars: 60_000 };
const WINDOW = 12_000;
const BLOCK = 200;
export class LoopGuard {
    s;
    content = '';
    thinking = '';
    thinkingTotal = 0;
    checkedAt = 0;
    tripped = null;
    constructor(s = LOOP_DEFAULTS) {
        this.s = s;
    }
    /** Feed a streamed chunk; returns a reason when the generation should be stopped. */
    push(content, thinking = '') {
        if (!this.s.enabled || this.tripped)
            return this.tripped;
        if (content)
            this.content = (this.content + content).slice(-WINDOW);
        if (thinking) {
            this.thinking = (this.thinking + thinking).slice(-WINDOW);
            this.thinkingTotal += thinking.length;
            if (this.s.maxThinkingChars > 0 && this.thinkingTotal > this.s.maxThinkingChars)
                return (this.tripped = `рассуждение превысило ${this.s.maxThinkingChars.toLocaleString('ru-RU')} символов`);
        }
        // Check every ~400 new characters: cheap enough for long streams.
        const total = this.content.length + this.thinking.length;
        if (Math.abs(total - this.checkedAt) < 400)
            return null;
        this.checkedAt = total;
        return (this.tripped = check(this.content, this.s) ?? check(this.thinking, this.s, 'в рассуждении'));
    }
}
export function check(text, s, where = '') {
    if (text.length < BLOCK * 2)
        return null;
    const suffix = where ? ` ${where}` : '';
    // 1. The same non-trivial line many times (code fences, list bullets and table rules are ignored).
    const counts = new Map();
    for (const raw of text.split('\n')) {
        const l = raw.trim().replace(/\s+/g, ' ');
        if (l.length < 24 || /^(```|[-*|=_#>]+$|\|)/.test(l))
            continue;
        const n = (counts.get(l) ?? 0) + 1;
        counts.set(l, n);
        if (n >= s.maxLineRepeats)
            return `одна и та же строка повторилась ${n} раз${suffix}: «${l.slice(0, 80)}${l.length > 80 ? '…' : ''}»`;
    }
    // 2. The latest passage of BLOCK characters occurs again and again in the recent window.
    const tail = text.slice(-BLOCK);
    if (tail.trim().length < BLOCK * 0.6)
        return null;
    let n = 0;
    for (let i = text.indexOf(tail); i !== -1; i = text.indexOf(tail, i + 1))
        if (++n >= s.maxBlockRepeats)
            return `фрагмент текста повторился ${n} раза подряд${suffix}`;
    return null;
}
/** Phrases a model writes when it pretends to search instead of using a real result. */
const SIMULATED = /(simulat\w*|mental(?:ly)? simulat\w*|pretend\w*|imagin\w*)\W+(?:\w+\W+){0,4}?(search|lookup|browsing|google)|(?:search process|search results?)\s*\(\s*(?:mental|simulat)\w*|(?:симулир|имитир|смоделир)[а-яё]*\s+(?:\S+\s+){0,3}?(?:поиск|выдач|результат)|представ[а-яё]+,?\s+что\s+(?:я\s+)?(?:наш|поиск|загугл)/i;
export function simulatedSearch(text) {
    const m = SIMULATED.exec(text);
    return m ? m[0].slice(0, 120) : null;
}
//# sourceMappingURL=loopGuard.js.map