import { useEffect, useState } from 'react';
import { Columns2, MessageSquare } from 'lucide-react';
import { api, uploadUrl, type Attachment } from '../lib/api';
import { useApp } from '../store';
import { bytes } from '../lib/format';
import { ImageViewer } from '../components/ImageViewer';

type Img = Attachment & { conversationId: string; conversationTitle: string };

export default function ImagesPage() {
  const { openConversation, toast } = useApp();
  const [imgs, setImgs] = useState<Img[]>([]);
  const [sel, setSel] = useState<string[]>([]);
  const [view, setView] = useState<Img | null>(null);
  const [compare, setCompare] = useState(false);
  const [split, setSplit] = useState(50);
  useEffect(() => {
    api.images().then((r) => setImgs(r.images)).catch((e) => toast('error', e.message));
  }, [toast]);
  const a = imgs.find((i) => i.id === sel[0]);
  const b = imgs.find((i) => i.id === sel[1]);

  return (
    <div className="flex-1 overflow-y-auto bg-bg p-6">
      <div className="mx-auto max-w-6xl">
        <div className="mb-4 flex items-center gap-3">
          <h1 className="text-xl font-semibold">Изображения</h1>
          <span className="text-sm text-faint">{imgs.length} из чатов</span>
          <div className="flex-1" />
          <span className="text-xs text-faint">Выберите два изображения для сравнения</span>
          <button className="btn" disabled={sel.length !== 2} onClick={() => setCompare(true)}><Columns2 size={14} /> Сравнить</button>
        </div>
        <p className="mb-4 text-xs text-faint">Чтобы проанализировать изображение, прикрепите его в чате с vision-моделью (Ctrl+V, перетаскивание или кнопка). Модель без vision не получит изображение — Kovrelon сообщит об этом.</p>
        {imgs.length === 0 && <div className="card p-8 text-center text-faint">Пока нет изображений.</div>}
        <div className="grid grid-cols-[repeat(auto-fill,minmax(180px,1fr))] gap-3">
          {imgs.map((i) => (
            <div key={i.id} className={`card overflow-hidden ${sel.includes(i.id) ? 'ring-2 ring-accent' : ''}`}>
              <button className="block aspect-video w-full bg-code" onClick={() => setView(i)}>
                <img src={uploadUrl(i.id)} alt={i.originalName ?? ''} loading="lazy" className="h-full w-full object-contain" />
              </button>
              <div className="flex items-center gap-2 p-2 text-xs">
                <input type="checkbox" checked={sel.includes(i.id)} onChange={(e) => setSel(e.target.checked ? [...sel, i.id].slice(-2) : sel.filter((x) => x !== i.id))} aria-label="select" />
                <div className="min-w-0 flex-1">
                  <div className="truncate">{i.originalName}</div>
                  <div className="text-faint">{i.width}×{i.height} · {bytes(i.size)}</div>
                </div>
                <button className="icon-btn" title={i.conversationTitle} onClick={() => openConversation(i.conversationId)}><MessageSquare size={13} /></button>
              </div>
            </div>
          ))}
        </div>
      </div>
      {view && <ImageViewer src={uploadUrl(view.id)} name={view.originalName ?? undefined} meta={`${view.width}×${view.height} · ${bytes(view.size)} · ${view.originalMime ?? view.mime}`} onClose={() => setView(null)} />}
      {compare && a && b && (
        <div className="fixed inset-0 z-50 flex flex-col bg-black/95" role="dialog">
          <div className="flex items-center gap-3 px-4 py-2 text-sm text-white/80">
            <span className="truncate">{a.originalName} ⟷ {b.originalName}</span>
            <input type="range" min={0} max={100} value={split} onChange={(e) => setSplit(Number(e.target.value))} className="ml-auto w-64" aria-label="split" />
            <button className="btn" onClick={() => setCompare(false)}>Закрыть</button>
          </div>
          <div className="relative flex-1">
            <img src={uploadUrl(a.id)} alt="" className="absolute inset-0 h-full w-full object-contain" />
            <img src={uploadUrl(b.id)} alt="" className="absolute inset-0 h-full w-full object-contain" style={{ clipPath: `inset(0 0 0 ${split}%)` }} />
            <div className="pointer-events-none absolute inset-y-0 w-px bg-cyan" style={{ left: `${split}%` }} />
          </div>
        </div>
      )}
    </div>
  );
}
