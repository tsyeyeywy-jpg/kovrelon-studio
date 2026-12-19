/**
 * Phases 133/134/139 — reading pages: plain text of the main content, plus the metadata that source
 * assessment needs (site name, title, author, publication date). HTML and PDF. No JavaScript is run,
 * no cookies or credentials are sent; pages behind a sign-in are reported as unavailable.
 */
import { getCurrentDatetime } from '../services/runtimeContext.js';
import { mainText } from './html.js';

export interface PageMeta {
  url: string;
  title: string;
  site: string;
  author?: string;
  published?: string;
  modified?: string;
  text: string;
  kind: 'html' | 'pdf' | 'text';
}

const meta = (html: string, names: string[]) => {
  for (const n of names) {
    const re = new RegExp(`<meta[^>]+(?:name|property|itemprop)=["']${n.replace(/[:.]/g, '\\$&')}["'][^>]*content=["']([^"']+)["']|<meta[^>]+content=["']([^"']+)["'][^>]*(?:name|property|itemprop)=["']${n.replace(/[:.]/g, '\\$&')}["']`, 'i');
    const m = re.exec(html);
    if (m) return (m[1] ?? m[2])!.trim();
  }
  return undefined;
};

function jsonLdDate(html: string, key: 'datePublished' | 'dateModified' | 'author') {
  const re = /<script[^>]+application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi;
  for (let m; (m = re.exec(html)); ) {
    const k = new RegExp(`"${key}"\\s*:\\s*(?:"([^"]+)"|\\{[^}]*"name"\\s*:\\s*"([^"]+)")`).exec(m[1]!);
    if (k) return (k[1] ?? k[2])!;
  }
  return undefined;
}

/** Normalize a date to YYYY-MM-DD when it can be parsed; otherwise keep the provider's text. */
export function normDate(d?: string): string | undefined {
  if (!d) return undefined;
  // A date without a time zone is already a calendar day. Convert actual timestamps to host time.
  if (/^\d{4}-\d\d-\d\d$/.test(d.trim())) return d.trim();
  const t = Date.parse(d);
  if (!Number.isNaN(t) && t > Date.UTC(1990, 0, 1) && t < Date.now() + 86_400_000 * 2) return getCurrentDatetime(new Date(t)).date;
  return /\d{4}/.test(d) ? d.slice(0, 40) : undefined;
}

export function extractHtml(html: string, url: string): PageMeta {
  const host = new URL(url).hostname.replace(/^www\./, '');
  const title = meta(html, ['og:title', 'twitter:title']) ?? /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1]?.replace(/\s+/g, ' ').trim() ?? host;
  const site = meta(html, ['og:site_name', 'application-name']) ?? host;
  const published = normDate(meta(html, ['article:published_time', 'datePublished', 'date', 'dc.date', 'DC.date.issued', 'citation_publication_date', 'ms.date']) ?? jsonLdDate(html, 'datePublished') ?? /<time[^>]+datetime=["']([^"']+)["']/i.exec(html)?.[1]);
  const modified = normDate(meta(html, ['article:modified_time', 'og:updated_time', 'dateModified', 'last-modified', 'updated_at']) ?? jsonLdDate(html, 'dateModified'));
  const author = meta(html, ['author', 'article:author', 'citation_author', 'dc.creator']) ?? jsonLdDate(html, 'author');
  // Main content: <main> or <article> when present (drops navigation and footers), else the body.
  return { url, title: decode(title), site: decode(site), author: author ? decode(author).slice(0, 120) : undefined, published, modified, text: mainText(html), kind: 'html' };
}

const decode = (s: string) => s.replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;|&#x27;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').trim();

/**
 * Split text into passages and keep the ones most relevant to the question (term overlap with IDF
 * weighting inside the page). Keeps big pages out of the model's context.
 */
export function bestPassages(text: string, query: string, max = 3, size = 700): string[] {
  const paras = text.split(/\n{2,}|(?<=[.!?])\s+(?=[A-ZА-ЯЁІЇЄ])/).map((p) => p.trim()).filter((p) => p.length > 30);
  const chunks: string[] = [];
  let cur = '';
  for (const p of paras) {
    if ((cur + ' ' + p).length > size && cur) (chunks.push(cur), (cur = ''));
    cur = cur ? `${cur} ${p}` : p;
  }
  if (cur) chunks.push(cur);
  const terms = tokens(query);
  if (!terms.length || !chunks.length) return chunks.slice(0, max).map((c) => c.slice(0, size));
  const df = new Map<string, number>();
  const toks = chunks.map((c) => new Set(tokens(c)));
  for (const t of toks) for (const w of t) df.set(w, (df.get(w) ?? 0) + 1);
  const scored = chunks.map((c, i) => {
    let s = 0;
    for (const w of terms) if (toks[i]!.has(w)) s += Math.log(1 + chunks.length / (df.get(w) ?? 1));
    return { c, i, s };
  });
  return scored
    .filter((x) => x.s > 0)
    .sort((a, b) => b.s - a.s)
    .slice(0, max)
    .sort((a, b) => a.i - b.i)
    .map((x) => x.c.slice(0, size));
}

const STOP = new Set('the and for with that this from what how why are was were have has can does into your about which when where then than will would should could also только чтобы если какой какая какие как что это для или при над под без его она они был была были есть нет как ли же ещё уже так там тут весь все всё'.split(' '));
export function tokens(s: string): string[] {
  return [...new Set(s.toLowerCase().match(/[\p{L}\p{N}_:]{3,}/gu) ?? [])].filter((w) => !STOP.has(w));
}
