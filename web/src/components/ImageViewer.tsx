import { useEffect, useRef, useState } from 'react';
import { X, ZoomIn, ZoomOut, Maximize, Crop, Check } from 'lucide-react';
import { cropImage } from '../lib/image';

interface Props {
  src: string;
  name?: string;
  meta?: string;
  onClose(): void;
  /** When set, a crop tool is offered and the cropped PNG is returned. */
  onCrop?(blob: Blob): void;
}

/** Fullscreen image viewer: wheel/buttons zoom, drag to pan, optional region crop. */
export function ImageViewer({ src, name, meta, onClose, onCrop }: Props) {
  const [scale, setScale] = useState(1);
  const [pos, setPos] = useState({ x: 0, y: 0 });
  const [cropMode, setCropMode] = useState(false);
  const [sel, setSel] = useState<{ x0: number; y0: number; x1: number; y1: number } | null>(null);
  const drag = useRef<{ x: number; y: number; px: number; py: number } | null>(null);
  const imgRef = useRef<HTMLImageElement>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      if (e.key === '+' || e.key === '=') setScale((s) => Math.min(8, s * 1.25));
      if (e.key === '-') setScale((s) => Math.max(0.1, s / 1.25));
      if (e.key === '0') (setScale(1), setPos({ x: 0, y: 0 }));
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const toImg = (cx: number, cy: number) => {
    const r = imgRef.current!.getBoundingClientRect();
    const k = imgRef.current!.naturalWidth / r.width;
    return { x: Math.max(0, Math.min(imgRef.current!.naturalWidth, (cx - r.left) * k)), y: Math.max(0, Math.min(imgRef.current!.naturalHeight, (cy - r.top) * k)) };
  };

  const applyCrop = async () => {
    if (!sel || !onCrop) return;
    const x = Math.min(sel.x0, sel.x1), y = Math.min(sel.y0, sel.y1);
    const w = Math.abs(sel.x1 - sel.x0), h = Math.abs(sel.y1 - sel.y0);
    if (w < 4 || h < 4) return;
    onCrop(await cropImage(src, { x, y, w, h }));
    onClose();
  };

  const selStyle = () => {
    if (!sel || !imgRef.current) return undefined;
    const r = imgRef.current.getBoundingClientRect();
    const k = r.width / imgRef.current.naturalWidth;
    return { left: r.left + Math.min(sel.x0, sel.x1) * k, top: r.top + Math.min(sel.y0, sel.y1) * k, width: Math.abs(sel.x1 - sel.x0) * k, height: Math.abs(sel.y1 - sel.y0) * k };
  };

  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-black/90" role="dialog" aria-modal="true" aria-label={name ?? 'image'}>
      <div className="flex items-center gap-2 px-4 py-2 text-sm text-white/80">
        <span className="truncate font-medium">{name}</span>
        {meta && <span className="text-white/50">{meta}</span>}
        <span className="ml-auto tabular-nums text-white/50">{Math.round(scale * 100)}%</span>
        <button className="icon-btn" onClick={() => setScale((s) => Math.max(0.1, s / 1.25))} aria-label="zoom out"><ZoomOut size={16} /></button>
        <button className="icon-btn" onClick={() => setScale((s) => Math.min(8, s * 1.25))} aria-label="zoom in"><ZoomIn size={16} /></button>
        <button className="icon-btn" onClick={() => (setScale(1), setPos({ x: 0, y: 0 }))} aria-label="fit"><Maximize size={16} /></button>
        {onCrop && (
          <button className={`btn ${cropMode ? 'btn-primary' : ''}`} onClick={() => (setCropMode(!cropMode), setSel(null), setScale(1), setPos({ x: 0, y: 0 }))}>
            <Crop size={14} /> Выделить область
          </button>
        )}
        {cropMode && sel && (
          <button className="btn btn-primary" onClick={applyCrop}><Check size={14} /> Прикрепить фрагмент</button>
        )}
        <button className="icon-btn" onClick={onClose} aria-label="close"><X size={18} /></button>
      </div>
      <div
        className={`relative flex-1 overflow-hidden ${cropMode ? 'cursor-crosshair' : 'cursor-grab'}`}
        onWheel={(e) => !cropMode && setScale((s) => Math.max(0.1, Math.min(8, s * (e.deltaY < 0 ? 1.1 : 1 / 1.1))))}
        onPointerDown={(e) => {
          (e.target as HTMLElement).setPointerCapture(e.pointerId);
          if (cropMode) {
            const p = toImg(e.clientX, e.clientY);
            setSel({ x0: p.x, y0: p.y, x1: p.x, y1: p.y });
          } else drag.current = { x: e.clientX, y: e.clientY, px: pos.x, py: pos.y };
        }}
        onPointerMove={(e) => {
          if (cropMode && sel && e.buttons) {
            const p = toImg(e.clientX, e.clientY);
            setSel({ ...sel, x1: p.x, y1: p.y });
          } else if (drag.current) setPos({ x: drag.current.px + e.clientX - drag.current.x, y: drag.current.py + e.clientY - drag.current.y });
        }}
        onPointerUp={() => (drag.current = null)}
      >
        <img
          ref={imgRef}
          src={src}
          alt={name}
          draggable={false}
          className="absolute left-1/2 top-1/2 max-h-full max-w-full select-none"
          style={{ transform: `translate(calc(-50% + ${pos.x}px), calc(-50% + ${pos.y}px)) scale(${scale})`, imageRendering: scale > 2 ? 'pixelated' : 'auto' }}
        />
        {cropMode && sel && <div className="pointer-events-none fixed border-2 border-cyan bg-cyan/10" style={selStyle()} />}
      </div>
    </div>
  );
}
