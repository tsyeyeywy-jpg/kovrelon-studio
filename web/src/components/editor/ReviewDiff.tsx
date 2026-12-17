import { useEffect, useRef, useState } from 'react';
import { monaco, languageFor } from './monaco';

/**
 * Side-by-side review: left = an earlier version (read-only), right = the
 * current text (editable). Monaco shows a revert arrow on every changed block,
 * so single AI changes can be undone one at a time; the result is only written
 * when the caller saves it.
 */
export function ReviewDiff({ before, after, path, onChange, height = '100%' }: { before: string; after: string; path: string; onChange: (v: string) => void; height?: number | string }) {
  const el = useRef<HTMLDivElement>(null);
  const cb = useRef(onChange);
  cb.current = onChange;
  const [stats, setStats] = useState<{ blocks: number; added: number; removed: number }>({ blocks: 0, added: 0, removed: 0 });
  useEffect(() => {
    const lang = languageFor(path);
    const a = monaco.editor.createModel(before, lang);
    const b = monaco.editor.createModel(after, lang);
    const d = monaco.editor.createDiffEditor(el.current!, {
      theme: document.documentElement.classList.contains('light') ? 'vs' : 'nexus-dark',
      automaticLayout: true,
      renderSideBySide: true,
      originalEditable: false,
      readOnly: false,
      renderMarginRevertIcon: true,
      minimap: { enabled: false },
      fontSize: 12,
    });
    d.setModel({ original: a, modified: b });
    const upd = () => {
      const ch = d.getLineChanges() ?? [];
      let added = 0;
      let removed = 0;
      for (const c of ch) {
        if (c.modifiedEndLineNumber >= c.modifiedStartLineNumber && c.modifiedEndLineNumber > 0) added += c.modifiedEndLineNumber - c.modifiedStartLineNumber + 1;
        if (c.originalEndLineNumber >= c.originalStartLineNumber && c.originalEndLineNumber > 0) removed += c.originalEndLineNumber - c.originalStartLineNumber + 1;
      }
      setStats({ blocks: ch.length, added, removed });
    };
    const s1 = d.onDidUpdateDiff(upd);
    const s2 = b.onDidChangeContent(() => cb.current(b.getValue()));
    return () => (s1.dispose(), s2.dispose(), d.dispose(), a.dispose(), b.dispose());
    // Recreate only when the compared version changes, not on each keystroke.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [before, path]);
  return (
    <div className="flex h-full flex-col">
      <div className="flex gap-3 px-2 py-1 text-[11px] text-faint">
        <span>Изменённых блоков: <b className="text-text">{stats.blocks}</b></span>
        <span className="text-ok">+{stats.added}</span>
        <span className="text-danger">−{stats.removed}</span>
        <span>Стрелка у блока возвращает его к версии слева.</span>
      </div>
      <div ref={el} style={{ height }} className="min-h-0 w-full flex-1 overflow-hidden border-t border-line" />
    </div>
  );
}
