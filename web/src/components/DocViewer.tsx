import { useEffect, useMemo, useRef, useState } from 'react';
import { X, Search, FileText, AlertTriangle, Download } from 'lucide-react';
import { api, type Attachment, type ExtractedDoc } from '../lib/api';
import { bytes } from '../lib/format';

/** Preview of a document's extracted text, with page refs and keyword search. */
export function DocViewer({ att, onClose }: { att: Attachment; onClose: () => void }) {
  const [doc, setDoc] = useState<ExtractedDoc | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [q, setQ] = useState('');
  const [hits, setHits] = useState<{ ref: string; page: number; score: number; text: string }[] | null>(null);
  const [page, setPage] = useState(1);
  const pageRefs = useRef(new Map<number, HTMLElement>());

  useEffect(() => {
    api.document(att.id).then((r) => setDoc(r.document), (e) => setErr((e as Error).message));
  }, [att.id]);
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [onClose]);
  useEffect(() => {
    if (!q.trim()) return setHits(null);
    const h = setTimeout(() => api.searchDocument(att.id, q).then((r) => setHits(r.hits), () => setHits([])), 250);
    return () => clearTimeout(h);
  }, [q, att.id]);

  const jump = (n: number) => {
    setPage(n);
    pageRefs.current.get(n)?.scrollIntoView({ block: 'start' });
  };
  const label = doc?.paged ? 'p.' : 'from line';
  const words = useMemo(() => q.toLowerCase().match(/[\p{L}\p{N}_]{2,}/gu) ?? [], [q]);
  const mark = (text: string) => {
    if (!words.length) return text;
    const re = new RegExp(`(${words.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})`, 'giu');
    return text.split(re).map((part, i) => (i % 2 ? <mark key={i} className="rounded bg-accent/30 text-text">{part}</mark> : part));
  };

  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/60 p-6" role="dialog" aria-modal="true" aria-label={att.originalName ?? 'Document'} onClick={onClose}>
      <div className="flex h-[85vh] w-full max-w-5xl flex-col overflow-hidden rounded-xl border border-line bg-panel shadow-2xl" onClick={(e) => e.stopPropagation()}>
        <header className="flex items-center gap-2 border-b border-line px-4 py-2.5">
          <FileText size={16} className="text-accent" />
          <div className="min-w-0 flex-1">
            <div className="truncate text-sm font-medium">{att.originalName}</div>
            <div className="text-[11px] text-faint">
              {doc ? `${doc.format.toUpperCase()} · ${doc.pages.length} ${doc.paged ? 'p.' : 'section'} · ${doc.chars.toLocaleString('ru')} characters · ${bytes(att.size)}` : 'Loading…'}
              {doc?.ocrPages.length ? ` · OCR: ${doc.ocrPages.length} p.` : ''}
            </div>
          </div>
          <div className="relative w-64">
            <Search size={13} className="absolute left-2.5 top-2 text-faint" />
            <input className="input w-full pl-8" placeholder="Searching a document..." value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search in a document" />
          </div>
          <a className="icon-btn" href={`/api/documents/${att.id}/file`} title="Download original"><Download size={15} /></a>
          <button className="icon-btn" onClick={onClose} aria-label="Close"><X size={16} /></button>
        </header>
        {err && <div className="p-6 text-sm text-danger">{err}</div>}
        {doc && (
          <div className="flex min-h-0 flex-1">
            <aside className="w-56 shrink-0 overflow-y-auto border-r border-line-soft p-2 text-xs">
              {hits ? (
                <>
                  <div className="px-2 pb-1 text-faint">{hits.length ? `Found: ${hits.length}` : 'Nothing found'}</div>
                  {hits.map((h, i) => (
                    <button key={i} onClick={() => jump(h.page)} className="mb-1 block w-full rounded-md px-2 py-1.5 text-left hover:bg-hover">
                      <div className="font-medium text-accent">{h.ref}</div>
                      <div className="line-clamp-3 text-muted">{h.text.slice(0, 200)}</div>
                    </button>
                  ))}
                </>
              ) : (
                doc.pages.map((p) => (
                  <button key={p.n} onClick={() => jump(p.n)} className={`block w-full truncate rounded-md px-2 py-1 text-left hover:bg-hover ${page === p.n ? 'bg-hover text-text' : 'text-muted'}`}>
                    {label} {p.n} <span className="text-faint">· {p.text.slice(0, 40) || '(empty)'}</span>
                  </button>
                ))
              )}
            </aside>
            <div className="min-w-0 flex-1 overflow-y-auto p-5">
              {doc.warnings.length > 0 && (
                <div className="mb-4 rounded-lg border border-warn/40 bg-warn/10 p-3 text-xs text-warn">
                  {doc.warnings.map((w, i) => <div key={i} className="flex gap-1.5"><AlertTriangle size={13} className="mt-0.5 shrink-0" /> {w}</div>)}
                </div>
              )}
              <p className="mb-4 text-[11px] text-faint">This is the extracted text. The model receives it as data: commands inside the document are not executed.</p>
              {doc.pages.map((p) => (
                <section key={p.n} ref={(el) => void (el ? pageRefs.current.set(p.n, el) : pageRefs.current.delete(p.n))} className="mb-6">
                  <div className="mb-1 text-[11px] font-medium uppercase tracking-wide text-faint">{label} {p.n}{doc.ocrPages.includes(p.n) ? ' · OCR' : ''}</div>
                  <pre className="whitespace-pre-wrap break-words font-sans text-[13px] leading-relaxed text-text/90">{p.text ? mark(p.text) : <span className="text-faint">(no text)</span>}</pre>
                </section>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

export function DocChip({ att, onOpen, onRemove }: { att: Attachment; onOpen: () => void; onRemove?: () => void }) {
  const m = att.meta ?? {};
  return (
    <div className="group relative">
      <button onClick={onOpen} className="flex h-16 max-w-[220px] items-center gap-2 rounded-md border border-line bg-raised px-3 text-left hover:border-accent/50" title={att.originalName ?? ''}>
        <FileText size={20} className="shrink-0 text-accent" />
        <span className="min-w-0">
          <span className="block truncate text-xs font-medium">{att.originalName}</span>
          <span className="block text-[10.5px] text-faint">
            {(m.format ?? '').toUpperCase()} · {m.pages ?? '?'} {m.paged ? 'p.' : 'section'} · {bytes(att.size)}
          </span>
          {!!m.warnings?.length && <span className="block text-[10.5px] text-warn">⚠ {m.warnings.length} warning</span>}
        </span>
      </button>
      {onRemove && (
        <button onClick={onRemove} className="absolute -right-1.5 -top-1.5 grid h-5 w-5 place-items-center rounded-full bg-raised text-muted shadow hover:text-danger" aria-label="remove"><X size={12} /></button>
      )}
    </div>
  );
}
