import { useEffect, useState } from 'react';
import { FileDown, X } from 'lucide-react';
import { api, type WsRef } from '../lib/api';
import { useApp } from '../store';
import { extForLang } from './Markdown';

const DEFAULT_NAME: Record<string, string> = { html: 'index.html', css: 'style.css', js: 'script.js', py: 'main.py', cpp: 'main.cpp', c: 'main.c', md: 'README.md', json: 'data.json' };

/** Manual workflow: the user saves a code block from the answer as a real file in the chat's (or project's) folder. */
export function SaveCodeDialog({ ws, code, lang, onClose }: { ws: WsRef; code: string; lang: string; onClose: () => void }) {
  const toast = useApp((s) => s.toast);
  const openPreview = useApp((s) => s.openPreview);
  const ext = extForLang(lang);
  const [path, setPath] = useState(DEFAULT_NAME[ext] ?? `code.${ext}`);
  const [roots, setRoots] = useState<Awaited<ReturnType<typeof api.wsInfo>>['roots']>([]);
  const [rootId, setRoot] = useState('');
  useEffect(() => {
    if (ws.kind === 'project') void api.wsInfo(ws).then((info) => {
      setRoots(info.roots);
      setRoot(info.roots[0]?.id ?? '');
    }).catch((e) => toast('error', e.message));
  }, [ws.kind, ws.id, toast]);
  const [busy, setBusy] = useState(false);
  const [exists, setExists] = useState(false);
  const save = async (overwrite: boolean) => {
    setBusy(true);
    try {
      const a = await api.wsSave(ws, rootId ? `${rootId}:${path.trim()}` : path.trim(), code.endsWith('\n') ? code : `${code}\n`, overwrite);
      toast('ok', `Сохранено: ${a.path} (${a.size} байт)`);
      onClose();
      if (a.kind === 'web') openPreview({ ws, path: a.path });
    } catch (e) {
      if ((e as { status?: number }).status === 409) setExists(true);
      else toast('error', (e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/60 p-6" role="dialog" aria-modal="true" aria-label="Сохранить код в файл" onClick={onClose}>
      <div className="w-full max-w-md rounded-xl border border-line bg-panel p-4 shadow-2xl" onClick={(e) => e.stopPropagation()}>
        <div className="mb-3 flex items-center gap-2">
          <FileDown size={16} className="text-accent" />
          <div className="flex-1 text-sm font-medium">Сохранить код в файл</div>
          <button className="icon-btn" onClick={onClose} aria-label="Закрыть"><X size={15} /></button>
        </div>
        {roots.length > 1 && <select className="input mb-2 w-full" aria-label="Папка проекта" value={rootId} onChange={(e) => { setRoot(e.target.value); setExists(false); }}>
          {roots.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
        </select>}
        <label className="label">Путь в рабочей папке {ws.kind === 'project' ? 'проекта' : 'чата'}</label>
        <input className="input mt-1 font-mono" value={path} autoFocus onChange={(e) => (setPath(e.target.value), setExists(false))} onKeyDown={(e) => e.key === 'Enter' && path.trim() && save(false)} />
        <div className="mt-1 text-[11px] text-faint">{code.split('\n').length} строк · папки создаются автоматически</div>
        {exists && <div className="mt-2 text-xs text-warn">Файл уже существует. Перезаписать? Прежняя версия сохранится в истории файла.</div>}
        <div className="mt-3 flex justify-end gap-2">
          <button className="btn" onClick={onClose}>Отмена</button>
          {exists ? (
            <button className="btn btn-primary" disabled={busy} onClick={() => save(true)}>Перезаписать</button>
          ) : (
            <button className="btn btn-primary" disabled={busy || !path.trim() || (ws.kind === 'project' && !rootId)} onClick={() => save(false)}>Сохранить</button>
          )}
        </div>
      </div>
    </div>
  );
}
