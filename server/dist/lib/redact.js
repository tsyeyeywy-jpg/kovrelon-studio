/** Remove secrets from strings before they reach logs or the UI. */
const PATTERNS = [
    [/gh[pousr]_[A-Za-z0-9]{20,}/g, 'gh*_***REDACTED***'],
    [/github_pat_[A-Za-z0-9_]{20,}/g, 'github_pat_***REDACTED***'],
    [/(authorization|x-api-key|api[_-]?key|token|password|secret)(["'\s:=]+)([^\s"',;]+)/gi, '$1$2***REDACTED***'],
    [/sk-[A-Za-z0-9]{20,}/g, 'sk-***REDACTED***'],
    [/https?:\/\/[^\s/:@]+:[^\s/@]+@/g, 'https://***:***@'],
];
export function redact(s) {
    let out = s;
    for (const [re, rep] of PATTERNS)
        out = out.replace(re, rep);
    return out;
}
//# sourceMappingURL=redact.js.map