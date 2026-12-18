import { createContext, memo, useContext, useState, type ReactNode } from 'react';
import ReactMarkdown, { defaultUrlTransform } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import rehypeKatex from 'rehype-katex';
import rehypeHighlight from 'rehype-highlight';
import { Check, ChevronDown, ChevronUp, Code2, Copy, Download, FileDown, Maximize2, X } from 'lucide-react';
import { useT } from '../lib/i18n';

// Safety: raw HTML in model output is NOT rendered (no rehype-raw), and
// URLs pass through react-markdown's transform, which strips javascript: etc.

function textOf(node: ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(textOf).join('');
  if (node && typeof node === 'object' && 'props' in node) return textOf((node as { props: { children?: ReactNode } }).props.children);
  return '';
}

export function CopyButton({ text, className = '' }: { text: string; className?: string }) {
  const t = useT();
  const [done, setDone] = useState(false);
  return (
    <button
      className={`icon-btn ${className}`}
      title={done ? t('chat.copied') : t('chat.copy')}
      aria-label={t('chat.copy')}
      onClick={async () => {
        await navigator.clipboard.writeText(text);
        setDone(true);
        setTimeout(() => setDone(false), 1500);
      }}
    >
      {done ? <Check size={14} className="text-ok" /> : <Copy size={14} />}
    </button>
  );
}

/** Code-block actions supplied by the message (e.g. "save to the chat's folder"). */
export const CodeActions = createContext<{ save?: (code: string, lang: string) => void } | null>(null);

const LANG_EXT: Record<string, string> = { html: 'html', xml: 'xml', css: 'css', javascript: 'js', js: 'js', typescript: 'ts', ts: 'ts', tsx: 'tsx', jsx: 'jsx', python: 'py', py: 'py', c: 'c', cpp: 'cpp', 'c++': 'cpp', csharp: 'cs', cs: 'cs', java: 'java', rust: 'rs', go: 'go', json: 'json', yaml: 'yaml', yml: 'yaml', markdown: 'md', md: 'md', bash: 'sh', sh: 'sh', shell: 'sh', powershell: 'ps1', ps1: 'ps1', bat: 'bat', cmd: 'cmd', sql: 'sql', svg: 'svg', lua: 'lua', glsl: 'glsl', hlsl: 'hlsl', cmake: 'cmake', toml: 'toml', ini: 'ini' };
export const extForLang = (lang: string) => LANG_EXT[lang.toLowerCase()] ?? 'txt';

/** Phase 138: sources of the answer, so inline [n] citations can link to them. */
export interface CiteSource { n: number; title: string; url?: string; site?: string; published?: string; fetched?: boolean; weak?: boolean }
export const Citations = createContext<Map<number, CiteSource> | null>(null);

function CiteLink({ n }: { n: number }) {
  const map = useContext(Citations);
  const s = map?.get(n);
  if (!map) return <span>[{n}]</span>;
  if (!s || !s.url) return <span className="cite cite-bad" title="Такого источника нет среди прочитанных — ссылка не подтверждена">{n}</span>;
  return (
    <a className={`cite ${s.weak ? 'cite-weak' : ''}`} href={s.url} target="_blank" rel="noopener noreferrer nofollow" title={`${s.title}${s.site ? ` — ${s.site}` : ''}${s.published ? ` · ${s.published}` : ''}${s.weak ? ' · слабая опора: слова фразы почти не встречаются в источнике' : ''}\n${s.url}`}>
      {n}
    </a>
  );
}

const COLLAPSE_LINES = 28;
function Pre({ children }: { children?: ReactNode }) {
  const actions = useContext(CodeActions);
  const [full, setFull] = useState(false);
  const child = Array.isArray(children) ? children[0] : children;
  const cls: string = (child as { props?: { className?: string } })?.props?.className ?? '';
  const lang = /language-([\w+#-]+)/.exec(cls)?.[1] ?? 'text';
  const code = textOf(children).replace(/\n$/, '');
  const lines = code.split('\n').length;
  const [expanded, setExpanded] = useState(lines <= COLLAPSE_LINES);
  // A first-line comment such as "# app.py" or "// src/main.ts" names the file (shown like in the concept).
  const file = /^\s*(?:#|\/\/|--|;|<!--)\s*(?:file:\s*)?([\w./-]+\.[a-z0-9]{1,6})\s*(?:-->)?\s*$/i.exec(code.split('\n')[0] ?? '')?.[1];
  const download = () => {
    const url = URL.createObjectURL(new Blob([code], { type: 'text/plain;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = file?.split('/').pop() ?? `code.${extForLang(lang)}`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  const box = (
    <div className={full ? 'code-card fixed inset-4 z-50 flex flex-col shadow-2xl' : 'code-card my-3'}>
      <div className="code-head">
        <Code2 size={14} className="text-faint" />
        <span className="font-medium text-text">{file ?? lang}</span>
        {file && <span className="text-faint">{lang}</span>}
        <span className="text-[11px] text-faint">· {lines} стр.</span>
        <div className="flex-1" />
        {actions?.save && <button className="btn btn-ghost !px-1.5 !py-0.5 text-[11.5px]" title="Сохранить этот код как файл в рабочей папке чата" onClick={() => actions.save!(code, lang)}><FileDown size={13} /> Сохранить</button>}
        <button className="icon-btn" title="Скачать" onClick={download}><Download size={14} /></button>
        <button className="icon-btn" title={full ? 'Свернуть' : 'Во весь экран'} onClick={() => setFull(!full)}>{full ? <X size={14} /> : <Maximize2 size={14} />}</button>
        <CopyButton text={code} />
      </div>
      <div className={`relative flex ${full ? 'min-h-0 flex-1 overflow-auto' : expanded ? '' : 'max-h-[420px] overflow-hidden'}`}>
        <div aria-hidden className="select-none py-[.85em] pl-3 pr-2 text-right font-mono text-[12.5px] leading-[1.55] text-faint/80" style={{ minWidth: '3.2em' }}>
          {Array.from({ length: lines }, (_, i) => <div key={i}>{i + 1}</div>)}
        </div>
        <pre className="min-w-0 flex-1 !pl-2">{children}</pre>
        {!expanded && !full && <div className="pointer-events-none absolute inset-x-0 bottom-0 h-20" style={{ background: 'linear-gradient(transparent, var(--code-bg))' }} />}
      </div>
      {lines > COLLAPSE_LINES && !full && (
        <button className="flex w-full items-center justify-center gap-1 border-t border-line-soft py-1.5 text-[12px] text-muted hover:text-text" onClick={() => setExpanded(!expanded)}>
          {expanded ? <><ChevronUp size={13} /> Свернуть</> : <><ChevronDown size={13} /> Показать весь код ({lines} строк)</>}
        </button>
      )}
    </div>
  );
  return full ? <div className="fixed inset-0 z-50 bg-black/60" onClick={() => setFull(false)}><div onClick={(e) => e.stopPropagation()}>{box}</div></div> : box;
}

/** Turn [n] into citation links outside code (fences and inline code are left alone). */
function linkCitations(text: string) {
  return text
    .split(/(```[\s\S]*?(?:```|$)|`[^`\n]*`)/g)
    .map((part, i) => (i % 2 ? part : part.replace(/\[(\d{1,2})\](?![(:\[])/g, '[[$1]](#cite-$1)')))
    .join('');
}

/**
 * While streaming, split the text at the last paragraph break that is not
 * inside an open code fence: the head is memoised and only the short tail is
 * re-parsed for each batch of tokens, so long answers stay O(n) overall.
 */
function splitStable(text: string): [string, string] {
  let idx = -1;
  let inFence = false;
  const re = /^(```|~~~)|\n\n/gm;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    if (m[1]) inFence = !inFence;
    else if (!inFence) idx = m.index;
  }
  return idx > 0 ? [text.slice(0, idx), text.slice(idx)] : ['', text];
}

export const Markdown = memo(function Markdown({ text, streaming }: { text: string; streaming?: boolean }) {
  if (streaming) {
    const [head, tail] = splitStable(text);
    return (
      <div className="md caret">
        {head && <MarkdownBlock text={head} />}
        <MarkdownBlock text={tail} />
      </div>
    );
  }
  return (
    <div className="md">
      <MarkdownBlock text={text} />
    </div>
  );
});

const MarkdownBlock = memo(function MarkdownBlock({ text }: { text: string }) {
  const cites = useContext(Citations);
  const body = cites ? linkCitations(text) : text;
  return (
    <>
      <ReactMarkdown
        remarkPlugins={[remarkGfm, [remarkMath, { singleDollarTextMath: true }]]}
        rehypePlugins={[[rehypeKatex, { throwOnError: false, strict: 'ignore', trust: false }], [rehypeHighlight, { detect: true, ignoreMissing: true }]]}
        urlTransform={(u) => defaultUrlTransform(u)}
        components={{
          pre: Pre,
          a: ({ href, children }) => {
            const c = /^#cite-(\d+)$/.exec(href ?? '');
            if (c) return <CiteLink n={Number(c[1])} />;
            return (
              <a href={href} target="_blank" rel="noopener noreferrer nofollow">
                {children}
              </a>
            );
          },
          img: ({ alt }) => <span className="chip">🖼 {alt || 'image'} (внешние изображения не загружаются)</span>,
        }}
      >
        {body}
      </ReactMarkdown>
    </>
  );
});
