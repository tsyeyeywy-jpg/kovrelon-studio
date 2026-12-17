import type { DocPage } from './extract.js';

export interface Chunk {
  doc: string; // display name
  ref: string; // "стр. 3" / "строки 201–400"
  page: number;
  text: string;
  idx: number;
}

/** ~1500-char chunks that never cross a page boundary, so every chunk has a page reference. */
export function chunkPages(doc: string, pages: DocPage[], paged: boolean, size = 1500): Chunk[] {
  const out: Chunk[] = [];
  for (const p of pages) {
    const paras = p.text.split(/\n{2,}/);
    let buf = '';
    const flush = () => {
      if (buf.trim()) out.push({ doc, page: p.n, ref: paged ? `стр. ${p.n}` : `с строки ${p.n}`, text: buf.trim(), idx: out.length });
      buf = '';
    };
    for (const para of paras) {
      if (para.length > size) {
        flush();
        for (let i = 0; i < para.length; i += size) out.push({ doc, page: p.n, ref: paged ? `стр. ${p.n}` : `с строки ${p.n}`, text: para.slice(i, i + size), idx: out.length });
        continue;
      }
      if (buf.length + para.length > size) flush();
      buf += (buf ? '\n\n' : '') + para;
    }
    flush();
  }
  return out;
}

export const tokenize = (s: string) => (s.toLowerCase().match(/[\p{L}\p{N}_]{2,}/gu) ?? []).filter((w) => !STOP.has(w));
const STOP = new Set('the and for that with this from are was were what how why что как это для или его она они при так мне все the our you your'.split(' '));

/** BM25 ranking of chunks against a query. Deterministic and dependency-free. */
export function rankChunks(chunks: Chunk[], query: string): { chunk: Chunk; score: number }[] {
  const q = [...new Set(tokenize(query))];
  const docs = chunks.map((c) => tokenize(c.text));
  const avg = docs.reduce((a, d) => a + d.length, 0) / Math.max(1, docs.length);
  const df = new Map<string, number>();
  for (const d of docs) for (const w of new Set(d)) df.set(w, (df.get(w) ?? 0) + 1);
  const N = docs.length;
  return chunks
    .map((chunk, i) => {
      const d = docs[i]!;
      const tf = new Map<string, number>();
      for (const w of d) tf.set(w, (tf.get(w) ?? 0) + 1);
      let score = 0;
      for (const w of q) {
        const f = tf.get(w);
        if (!f) continue;
        const idf = Math.log(1 + (N - (df.get(w) ?? 0) + 0.5) / ((df.get(w) ?? 0) + 0.5));
        score += (idf * (f * 2.2)) / (f + 1.2 * (0.25 + 0.75 * (d.length / (avg || 1))));
      }
      return { chunk, score };
    })
    .sort((a, b) => b.score - a.score || a.chunk.idx - b.chunk.idx);
}

/**
 * Pick chunks for the prompt within a character budget. Small documents are
 * included whole; large ones get the best-matching chunks (in document order)
 * and an explicit note of how much was left out — never silently truncated.
 */
export function selectContext(chunks: Chunk[], query: string, budgetChars: number): { text: string; used: Chunk[]; total: number; whole: boolean } {
  const total = chunks.length;
  const all = chunks.reduce((a, c) => a + c.text.length + 30, 0);
  let used: Chunk[];
  if (all <= budgetChars) used = chunks;
  else {
    const ranked = rankChunks(chunks, query);
    // No keyword overlap at all: fall back to the beginning of the document.
    const pool = ranked[0]?.score ? ranked : chunks.map((chunk) => ({ chunk, score: 0 }));
    used = [];
    let size = 0;
    for (const { chunk } of pool) {
      if (size + chunk.text.length + 30 > budgetChars) continue;
      used.push(chunk);
      size += chunk.text.length + 30;
    }
    used.sort((a, b) => a.idx - b.idx);
  }
  const text = used.map((c) => `[${c.doc}, ${c.ref}]\n${c.text}`).join('\n\n');
  return { text, used, total, whole: used.length === total };
}
