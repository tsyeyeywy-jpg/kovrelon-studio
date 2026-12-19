import { useCallback, useEffect, useState } from 'react';

/** Persisted panel width + a keyboard-accessible drag handle. */
export function usePanelWidth(key: string, def: number, min: number, max: number) {
  const [w, setW] = useState(() => {
    const v = Number(localStorage.getItem(`nexus.w.${key}`));
    return Number.isFinite(v) && v >= min && v <= max ? v : def;
  });
  useEffect(() => localStorage.setItem(`nexus.w.${key}`, String(w)), [key, w]);
  const clamp = useCallback((v: number) => Math.max(min, Math.min(max, v)), [min, max]);
  return [w, (v: number) => setW(clamp(v))] as const;
}

export function Resizer({ width, setWidth, side, label }: { width: number; setWidth(v: number): void; side: 'left' | 'right'; label: string }) {
  const onDown = (e: React.PointerEvent) => {
    e.preventDefault();
    const x0 = e.clientX;
    const w0 = width;
    const move = (ev: PointerEvent) => setWidth(w0 + (side === 'left' ? ev.clientX - x0 : x0 - ev.clientX));
    const up = () => (window.removeEventListener('pointermove', move), window.removeEventListener('pointerup', up), (document.body.style.cursor = ''));
    document.body.style.cursor = 'col-resize';
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };
  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label={label}
      aria-valuenow={width}
      tabIndex={0}
      onPointerDown={onDown}
      onDoubleClick={() => setWidth(side === 'left' ? 256 : 288)}
      onKeyDown={(e) => {
        if (e.key === 'ArrowLeft') setWidth(width + (side === 'left' ? -16 : 16));
        if (e.key === 'ArrowRight') setWidth(width + (side === 'left' ? 16 : -16));
      }}
      title={`${label}: перетащите, двойной клик — по умолчанию`}
      className="group relative z-10 w-1 shrink-0 cursor-col-resize bg-transparent hover:bg-accent/40 focus:bg-accent/60"
    />
  );
}
