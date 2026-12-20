import { useEffect, useRef, useState } from 'react';
import { create } from 'zustand';
import { AlertTriangle } from 'lucide-react';

/**
 * Promise-based confirm/prompt dialogs replacing window.confirm/prompt
 * (which block the UI thread and cannot be styled or localised).
 */
interface DialogReq {
  kind: 'confirm' | 'prompt';
  title: string;
  body?: string;
  danger?: boolean;
  okLabel?: string;
  defaultValue?: string;
  /** For prompt: typed value must equal this to enable OK (dangerous deletes). */
  mustMatch?: string;
  placeholder?: string;
  resolve(v: string | boolean | null): void;
}

const useDialog = create<{ req: DialogReq | null; set(r: DialogReq | null): void }>((set) => ({ req: null, set: (req) => set({ req }) }));

export function confirmDialog(o: { title: string; body?: string; danger?: boolean; okLabel?: string }): Promise<boolean> {
  return new Promise((resolve) => useDialog.getState().set({ kind: 'confirm', ...o, resolve: (v) => resolve(v === true) }));
}
export function promptDialog(o: { title: string; body?: string; defaultValue?: string; mustMatch?: string; danger?: boolean; okLabel?: string; placeholder?: string }): Promise<string | null> {
  return new Promise((resolve) => useDialog.getState().set({ kind: 'prompt', ...o, resolve: (v) => resolve(typeof v === 'string' ? v : null) }));
}

export function DialogHost() {
  const { req, set } = useDialog();
  const [val, setVal] = useState('');
  const okRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    setVal(req?.defaultValue ?? '');
    if (req?.kind === 'confirm') setTimeout(() => okRef.current?.focus(), 0);
  }, [req]);
  if (!req) return null;
  const close = (v: string | boolean | null) => {
    req.resolve(v);
    set(null);
  };
  const okDisabled = req.kind === 'prompt' && req.mustMatch !== undefined && val.trim() !== req.mustMatch;
  return (
    <div className="fixed inset-0 z-[60] grid place-items-center bg-black/60 p-4" onMouseDown={() => close(req.kind === 'confirm' ? false : null)}>
      <div
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="dlg-title"
        className="card w-full max-w-md p-5 shadow-2xl"
        onMouseDown={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          if (e.key === 'Escape') close(req.kind === 'confirm' ? false : null);
          if (e.key === 'Enter' && !okDisabled && req.kind === 'prompt') close(val);
        }}
      >
        <div className="mb-2 flex items-center gap-2">
          {req.danger && <AlertTriangle size={18} className="text-danger" />}
          <h2 id="dlg-title" className="font-semibold">{req.title}</h2>
        </div>
        {req.body && <p className="mb-3 whitespace-pre-wrap text-sm text-muted">{req.body}</p>}
        {req.kind === 'prompt' && (
          <input autoFocus className="input mb-3" value={val} placeholder={req.placeholder ?? req.mustMatch} onChange={(e) => setVal(e.target.value)} aria-label={req.title} />
        )}
        <div className="flex justify-end gap-2">
          <button className="btn" onClick={() => close(req.kind === 'confirm' ? false : null)}>Cancel</button>
          <button ref={okRef} className={`btn ${req.danger ? 'border-danger/40 bg-danger text-white' : 'btn-primary'}`} disabled={okDisabled} onClick={() => close(req.kind === 'confirm' ? true : val)}>
            {req.okLabel ?? 'OK'}
          </button>
        </div>
      </div>
    </div>
  );
}
