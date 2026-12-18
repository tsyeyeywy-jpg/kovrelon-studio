/**
 * Stop a generation that is reprinting the same long span.
 * Short technical terms (ID3D12, HRESULT) are under the phrase length, so a real answer that repeats an API name is kept.
 */
export function isRepeating(text, phrase = 90, times = 3) {
    const s = text.replace(/\s+/g, ' ').trim();
    if (s.length < phrase * times)
        return false;
    const window = s.slice(-phrase * (times + 2));
    const needle = window.slice(-phrase);
    if (new Set(needle).size < 8)
        return false;
    // A short name tiled across the window (ID3D12… ID3D12…) is not a stuck loop.
    for (let p = 12; p <= 50; p++) {
        let same = 0;
        for (let k = 0; k + p < needle.length; k++)
            if (needle[k] === needle[k + p])
                same++;
        if (same / (needle.length - p) > 0.85)
            return false;
    }
    let n = 0;
    let i = 0;
    while (i <= window.length - phrase) {
        const at = window.indexOf(needle, i);
        if (at < 0)
            break;
        n++;
        i = at + Math.max(1, Math.floor(phrase / 2));
    }
    return n >= times;
}
//# sourceMappingURL=guard.js.map