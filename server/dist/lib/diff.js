/** Minimal line diff (LCS) producing unified-diff text. Fine for source files up to a few thousand lines. */
export function unifiedDiff(a, b, name = 'file', context = 3) {
    const A = a.split('\n');
    const B = b.split('\n');
    const n = A.length;
    const m = B.length;
    if (n * m > 25_000_000)
        return `--- a/${name}\n+++ b/${name}\n@@ файл слишком большой для построчного сравнения (${n}×${m} строк) @@\n`;
    const dp = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
    for (let i = n - 1; i >= 0; i--)
        for (let j = m - 1; j >= 0; j--)
            dp[i][j] = A[i] === B[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    const ops = [];
    let i = 0;
    let j = 0;
    while (i < n || j < m) {
        if (i < n && j < m && A[i] === B[j])
            ops.push({ t: ' ', s: A[i], ai: i++, bi: j++ });
        else if (j < m && (i >= n || dp[i][j + 1] > dp[i + 1][j]))
            ops.push({ t: '+', s: B[j], ai: i, bi: j++ });
        else
            ops.push({ t: '-', s: A[i], ai: i++, bi: j });
    }
    const out = [`--- a/${name}`, `+++ b/${name}`];
    let k = 0;
    while (k < ops.length) {
        if (ops[k].t === ' ') {
            k++;
            continue;
        }
        const start = Math.max(0, k - context);
        let end = k;
        while (end < ops.length) {
            if (ops[end].t !== ' ')
                end++;
            else {
                let run = 0;
                while (end + run < ops.length && ops[end + run].t === ' ')
                    run++;
                if (run > context * 2 || end + run >= ops.length) {
                    end = Math.min(ops.length, end + context);
                    break;
                }
                end += run;
            }
        }
        const hunk = ops.slice(start, end);
        const aStart = hunk[0].ai + 1;
        const bStart = hunk[0].bi + 1;
        out.push(`@@ -${aStart},${hunk.filter((o) => o.t !== '+').length} +${bStart},${hunk.filter((o) => o.t !== '-').length} @@`);
        for (const o of hunk)
            out.push(o.t + o.s);
        k = end;
    }
    return out.length > 2 ? out.join('\n') + '\n' : '';
}
//# sourceMappingURL=diff.js.map