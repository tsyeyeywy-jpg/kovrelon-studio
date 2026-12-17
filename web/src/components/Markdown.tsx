import { createContext, memo, useContext, useState, type ReactNode } from 'react';
import ReactMarkdown, { defaultUrlTransform } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import rehypeKatex from 'rehype-katex';
import rehypeHighlight from 'rehype-highlight';
import { Check, Copy, Download, FileDown, Maximize2, X } from 'lucide-react';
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

function Pre({ children }: { children?: ReactNode }) {
  const actions = useContext(CodeActions);
  const [full, setFull] = useState(false);
  const child = Array.isArray(children) ? children[0] : children;
  const cls: string = (child as { props?: { className?: string } })?.props?.className ?? '';
  const lang = /language-([\w+#-]+)/.exec(cls)?.[1] ?? 'text';
  const code = textOf(children).replace(/\n$/, '');
  const download = () => {
    const url = URL.createObjectURL(new Blob([code], { type: 'text/plain;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `code.${extForLang(lang)}`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  const box = (
    <div className={full ? 'fixed inset-4 z-50 flex flex-col overflow-hidden rounded-lg border border-line bg-panel shadow-2xl' : 'my-3 overflow-hidden rounded-lg border border-line'}>
      <div className="flex items-center gap-0.5 border-b border-line bg-raised px-3 py-1">
        <span className="flex-1 font-mono text-[11px] text-faint">{lang}</span>
        {actions?.save && <button className="btn btn-ghost !px-1.5 !py-0.5 text-[11px]" title="Сохранить этот код как файл в рабочей папке чата" onClick={() => actions.save!(code, lang)}><FileDown size={13} /> Сохранить в файл</button>}
        <button className="icon-btn" title="Скачать" onClick={download}><Download size={14} /></button>
        <button className="icon-btn" title={full ? 'Свернуть' : 'Во весь экран'} onClick={() => setFull(!full)}>{full ? <X size={14} /> : <Maximize2 size={14} />}</button>
        <CopyButton text={code} />
      </div>
      <pre className={full ? 'min-h-0 flex-1 overflow-auto' : ''}>{children}</pre>
    </div>
  );
  return full ? <div className="fixed inset-0 z-50 bg-black/60" onClick={() => setFull(false)}><div onClick={(e) => e.stopPropagation()}>{box}</div></div> : box;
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
  return (
    <>
      <ReactMarkdown
        remarkPlugins={[remarkGfm, [remarkMath, { singleDollarTextMath: true }]]}
        rehypePlugins={[[rehypeKatex, { throwOnError: false, strict: 'ignore', trust: false }], [rehypeHighlight, { detect: true, ignoreMissing: true }]]}
        urlTransform={(u) => defaultUrlTransform(u)}
        components={{
          pre: Pre,
          a: ({ href, children }) => (
            <a href={href} target="_blank" rel="noopener noreferrer nofollow">
              {children}
            </a>
          ),
          img: ({ alt }) => <span className="chip">🖼 {alt || 'image'} (внешние изображения не загружаются)</span>,
        }}
      >
        {text}
      </ReactMarkdown>
    </>
  );
});
