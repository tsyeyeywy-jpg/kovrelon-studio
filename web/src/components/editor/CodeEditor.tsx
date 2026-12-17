import { useEffect, useRef } from 'react';
import { monaco, languageFor } from './monaco';

/** One Monaco instance; each open file keeps its own model (undo history, cursor). */
export function CodeEditor({ path, value, onChange, onSave, readOnly }: { path: string; value: string; onChange: (v: string) => void; onSave: () => void; readOnly?: boolean }) {
  const el = useRef<HTMLDivElement>(null);
  const ed = useRef<monaco.editor.IStandaloneCodeEditor | null>(null);
  const cb = useRef({ onChange, onSave });
  cb.current = { onChange, onSave };

  useEffect(() => {
    const e = monaco.editor.create(el.current!, {
      theme: document.documentElement.classList.contains('light') ? 'vs' : 'nexus-dark',
      automaticLayout: true,
      fontSize: 13,
      minimap: { enabled: true },
      scrollBeyondLastLine: false,
      renderWhitespace: 'selection',
      tabSize: 4,
    });
    e.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS, () => cb.current.onSave());
    e.onDidChangeModelContent(() => cb.current.onChange(e.getValue()));
    ed.current = e;
    return () => e.dispose();
  }, []);

  useEffect(() => {
    const e = ed.current!;
    const uri = monaco.Uri.parse(`file:///${encodeURIComponent(path)}`);
    let model = monaco.editor.getModel(uri);
    if (!model) model = monaco.editor.createModel(value, languageFor(path), uri);
    else if (model.getValue() !== value) model.setValue(value);
    if (e.getModel() !== model) e.setModel(model);
    e.updateOptions({ readOnly: !!readOnly });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path, readOnly]);

  // External value changes (reload after conflict, agent edits) for the current file.
  useEffect(() => {
    const m = ed.current?.getModel();
    if (m && m.getValue() !== value) m.pushEditOperations([], [{ range: m.getFullModelRange(), text: value }], () => null);
  }, [value]);

  return <div ref={el} className="h-full w-full" />;
}

export function disposeModel(path: string) {
  monaco.editor.getModel(monaco.Uri.parse(`file:///${encodeURIComponent(path)}`))?.dispose();
}

/** Side-by-side diff (read-only). */
export function DiffView({ before, after, path, height = 360 }: { before: string; after: string; path: string; height?: number }) {
  const el = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const lang = languageFor(path);
    const a = monaco.editor.createModel(before, lang);
    const b = monaco.editor.createModel(after, lang);
    const d = monaco.editor.createDiffEditor(el.current!, { theme: 'nexus-dark', readOnly: true, automaticLayout: true, renderSideBySide: true, minimap: { enabled: false }, fontSize: 12 });
    d.setModel({ original: a, modified: b });
    return () => (d.dispose(), a.dispose(), b.dispose());
  }, [before, after, path]);
  return <div ref={el} style={{ height }} className="w-full overflow-hidden rounded-md border border-line" />;
}
