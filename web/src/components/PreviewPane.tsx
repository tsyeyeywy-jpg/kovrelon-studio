import { useEffect, useMemo, useRef, useState } from 'react';
import { X, RotateCw, Maximize2, Monitor, Tablet, Smartphone, Download, Save, FolderOpen, Trash2, Globe, AlertTriangle, Code2, Play } from 'lucide-react';
import { api, wsRaw, type WsRef } from '../lib/api';
import { useApp } from '../store';
import { saveAs } from '../lib/desktop';
import { Markdown } from './Markdown';

export interface PreviewTarget {
  ws: WsRef;
  path: string;
  mode?: 'run' | 'view';
}
interface ConsoleLine {
  type: string;
  text: string;
  t: number;
}
const VIEWPORTS = [
  { id: 'full', label: 'Во всю ширину', icon: Monitor, w: 0 },
  { id: 'desktop', label: '1280 px', icon: Monitor, w: 1280 },
  { id: 'tablet', label: '768 px', icon: Tablet, w: 768 },
  { id: 'mobile', label: '390 px', icon: Smartphone, w: 390 },
] as const;
const ext = (p: string) => p.split('.').pop()?.toLowerCase() ?? '';
const RUNNABLE = new Set(['html', 'htm']);
const TEXT = new Set(['txt', 'md', 'js', 'mjs', 'cjs', 'ts', 'tsx', 'jsx', 'css', 'json', 'xml', 'yaml', 'yml', 'toml', 'py', 'c', 'h', 'cpp', 'hpp', 'cc', 'cs', 'java', 'rs', 'go', 'sh', 'ps1', 'bat', 'cmd', 'csv', 'html', 'htm', 'svg', 'ini', 'cmake', 'lua', 'glsl', 'hlsl', 'sql']);
const IMAGE = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg']);

/** Isolated preview: model-generated pages run in a sandboxed frame (opaque origin) and cannot reach the Kovrelon API. */
export function PreviewPane({ target, onClose }: { target: PreviewTarget; onClose: () => void }) {
  const toast = useApp((s) => s.toast);
  const e = ext(target.path);
  const [mode, setMode] = useState<'run' | 'view'>(target.mode ?? (RUNNABLE.has(e) ? 'run' : 'view'));
  const [base, setBase] = useState<string | null>(null);
  const [key, setKey] = useState(0);
  const [vp, setVp] = useState<(typeof VIEWPORTS)[number]['id']>('full');
  const [logs, setLogs] = useState<ConsoleLine[]>([]);
  const [devUrl, setDevUrl] = useState('');
  const [activeDev, setActiveDev] = useState<string | null>(null);
  const [text, setText] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const frame = useRef<HTMLIFrameElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const name = target.path.split('/').pop() ?? target.path;

  useEffect(() => {
    api.wsInfo(target.ws).then((i) => setBase(i.previewBase)).catch((x) => setErr((x as Error).message));
  }, [target.ws.kind, target.ws.id]);
  useEffect(() => {
    if (mode !== 'view' || !TEXT.has(e) || IMAGE.has(e) && e !== 'svg') return;
    setText(null);
    api.wsText(target.ws, target.path).then((f) => setText(f.content)).catch((x) => setErr((x as Error).message));
  }, [mode, target.path, key]);
  useEffect(() => {
    const on = (ev: MessageEvent) => {
      if (!frame.current || ev.source !== frame.current.contentWindow) return;
      const d = ev.data as { __nexusPreview?: number; type?: string; args?: string[]; t?: number };
      if (!d?.__nexusPreview || typeof d.type !== 'string') return;
      setLogs((l) => [...l.slice(-499), { type: d.type!, text: (d.args ?? []).join(' ').slice(0, 4000), t: d.t ?? Date.now() }]);
    };
    window.addEventListener('message', on);
    return () => window.removeEventListener('message', on);
  }, []);
  useEffect(() => {
    const k = (ev: KeyboardEvent) => ev.key === 'Escape' && !document.fullscreenElement && onClose();
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [onClose]);

  const src = useMemo(() => (activeDev ? activeDev : base ? base + target.path.replace(/^([a-f0-9-]{36}):/i, '@$1/').split('/').map(encodeURIComponent).join('/') : null), [base, target.path, activeDev]);
  const width = VIEWPORTS.find((v) => v.id === vp)!.w;
  const errors = logs.filter((l) => l.type === 'error').length;

  const viewBody = () => {
    if (IMAGE.has(e)) return <div className="grid h-full place-items-center overflow-auto bg-[repeating-conic-gradient(var(--panel)_0_25%,var(--hover)_0_50%)] bg-[length:20px_20px] p-4"><img src={wsRaw(target.ws, target.path)} alt={name} className="max-h-full max-w-full object-contain" /></div>;
    if (e === 'pdf') return <iframe title={name} src={wsRaw(target.ws, target.path)} className="h-full w-full border-0 bg-white" />;
    if (e === 'md' && text !== null) return <div className="h-full overflow-auto p-6"><Markdown text={text} /></div>;
    if (TEXT.has(e)) {
      if (text === null) return <div className="p-6 text-sm text-faint">{err ?? 'Загрузка…'}</div>;
      const lines = text.split('\n');
      return (
        <pre className="h-full overflow-auto p-3 font-mono text-[12px] leading-relaxed">
          {lines.map((l, i) => (
            <div key={i} className="flex">
              <span className="mr-3 w-10 shrink-0 select-none text-right text-faint">{i + 1}</span>
              <span className="whitespace-pre">{l || ' '}</span>
            </div>
          ))}
        </pre>
      );
    }
    return (
      <div className="grid h-full place-items-center p-6 text-center text-sm text-muted">
        <div>
          <AlertTriangle className="mx-auto mb-2 text-warn" />
          Предпросмотр файлов .{e} внутри приложения недоступен.<br />Скачайте файл или откройте его в системе (Word, Excel, архиватор).
        </div>
      </div>
    );
  };

  return (
    <div className="fixed inset-0 z-50 flex bg-black/60 p-3 md:p-6" role="dialog" aria-modal="true" aria-label={`Предпросмотр ${name}`} onClick={onClose}>
      <div ref={box} className="flex min-h-0 w-full flex-col overflow-hidden rounded-xl border border-line bg-panel shadow-2xl" onClick={(ev) => ev.stopPropagation()}>
        <div className="flex flex-wrap items-center gap-1.5 border-b border-line px-3 py-2">
          <div className="min-w-0 flex-1 truncate text-sm font-medium" title={target.path}>{activeDev ?? target.path}</div>
          {RUNNABLE.has(e) && (
            <div className="flex rounded-lg border border-line p-0.5">
              <button className={`rounded-md px-2 py-0.5 text-xs ${mode === 'run' ? 'bg-accent text-white' : 'text-faint'}`} onClick={() => setMode('run')}><Play size={11} className="mr-1 inline" />Запуск</button>
              <button className={`rounded-md px-2 py-0.5 text-xs ${mode === 'view' ? 'bg-accent text-white' : 'text-faint'}`} onClick={() => (setMode('view'), setActiveDev(null))}><Code2 size={11} className="mr-1 inline" />Код</button>
            </div>
          )}
          {mode === 'run' && VIEWPORTS.map((v) => (
            <button key={v.id} className={`icon-btn ${vp === v.id ? 'text-accent' : ''}`} title={v.label} onClick={() => setVp(v.id)}><v.icon size={15} /></button>
          ))}
          <button className="icon-btn" title="Перезагрузить" onClick={() => (setLogs([]), setKey((k) => k + 1))}><RotateCw size={15} /></button>
          <button className="icon-btn" title="Во весь экран" onClick={() => (document.fullscreenElement ? document.exitFullscreen() : box.current?.requestFullscreen())}><Maximize2 size={15} /></button>
          <a className="icon-btn" title="Скачать" href={wsRaw(target.ws, target.path, true)} download={name}><Download size={15} /></a>
          <button className="icon-btn" title="Сохранить как…" onClick={() => saveAs(wsRaw(target.ws, target.path, true), name).catch((x) => toast('error', (x as Error).message))}><Save size={15} /></button>
          <button className="icon-btn" title="Показать в проводнике" onClick={() => api.wsReveal(target.ws, target.path).catch((x) => toast('error', (x as Error).message))}><FolderOpen size={15} /></button>
          <button className="icon-btn" title="Закрыть (Esc)" onClick={onClose}><X size={16} /></button>
        </div>
        {mode === 'run' ? (
          <div className="flex min-h-0 flex-1 flex-col">
            <div className="flex items-center gap-1.5 border-b border-line-soft px-3 py-1.5 text-xs">
              <Globe size={12} className="text-faint" />
              <input className="input !py-0.5 text-xs" placeholder="Локальный dev-сервер, например http://127.0.0.1:5173 (запустите его в терминале)" value={devUrl} onChange={(ev) => setDevUrl(ev.target.value)} onKeyDown={(ev) => ev.key === 'Enter' && /^http:\/\/(127\.0\.0\.1|localhost):\d+(\/.*)?$/.test(devUrl.trim()) && (setActiveDev(devUrl.trim()), setLogs([]))} />
              <button className="btn !py-0.5 text-xs" disabled={!/^http:\/\/(127\.0\.0\.1|localhost):\d+(\/.*)?$/.test(devUrl.trim())} onClick={() => (setActiveDev(devUrl.trim()), setLogs([]))}>Открыть</button>
              {activeDev && <button className="btn !py-0.5 text-xs" onClick={() => setActiveDev(null)}>Файл</button>}
            </div>
            <div className="min-h-0 flex-1 overflow-auto bg-code">
              {err && <div className="p-4 text-sm text-danger">{err}</div>}
              {src && (
                <iframe
                  key={`${key}-${src}`}
                  ref={frame}
                  title={`Предпросмотр ${name}`}
                  src={src}
                  // No allow-same-origin: the page gets an opaque origin and cannot use the Kovrelon API or storage.
                  sandbox={activeDev ? 'allow-scripts allow-forms allow-modals allow-pointer-lock allow-same-origin' : 'allow-scripts allow-forms allow-modals allow-pointer-lock'}
                  className="mx-auto block h-full border-0 bg-white"
                  style={{ width: width ? `${width}px` : '100%', minHeight: 300 }}
                />
              )}
            </div>
            <div className="max-h-48 min-h-[4.5rem] overflow-auto border-t border-line bg-bg font-mono text-[11px]">
              <div className="sticky top-0 flex items-center gap-2 bg-bg px-3 py-1 text-faint">
                <span className="label">Консоль</span>
                {activeDev ? <span>сообщения dev-сервера здесь не видны — смотрите вывод в терминале</span> : <span>{logs.length} сообщ.{errors ? ` · ${errors} ошибок` : ''}</span>}
                <div className="flex-1" />
                <button className="icon-btn !h-5 !w-5" title="Очистить" onClick={() => setLogs([])}><Trash2 size={12} /></button>
              </div>
              {logs.map((l, i) => (
                <div key={i} className={`border-t border-line-soft px-3 py-0.5 ${l.type === 'error' ? 'bg-danger/10 text-danger' : l.type === 'warn' ? 'text-warn' : l.type === 'ready' ? 'text-faint' : 'text-muted'}`}>
                  {l.type === 'ready' ? `страница загружена (${l.text})` : l.text}
                </div>
              ))}
            </div>
          </div>
        ) : (
          <div className="min-h-0 flex-1">{viewBody()}</div>
        )}
      </div>
    </div>
  );
}
