import { useLayoutEffect, useEffect, useRef, useState, type ReactNode } from 'react';

/**
 * Composer popover: a trigger button and a floating panel that opens upwards
 * (the composer sits at the bottom of the window). Closes on outside click and
 * on Escape; keyboard focus returns to the trigger.
 */
export function Popover({
  trigger,
  children,
  title,
  label,
  width = 320,
  align = 'left',
  open: openProp,
  onOpenChange,
  className = '',
}: {
  trigger: ReactNode;
  children: ReactNode | ((close: () => void) => ReactNode);
  /** Tooltip of the trigger. */
  title: string;
  /** Accessible name of the panel. */
  label: string;
  width?: number;
  align?: 'left' | 'right';
  open?: boolean;
  onOpenChange?: (v: boolean) => void;
  className?: string;
}) {
  const [own, setOwn] = useState(false);
  const open = openProp ?? own;
  const set = (v: boolean) => (onOpenChange ? onOpenChange(v) : setOwn(v));
  const ref = useRef<HTMLDivElement>(null);
  const btn = useRef<HTMLButtonElement>(null);
  const pop = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (!open) return;
    const fit = () => {
      const panel = pop.current;
      const button = btn.current;
      if (!panel || !button) return;
      panel.style.translate = 'none';
      panel.style.maxHeight = Math.max(110, Math.min(640, button.getBoundingClientRect().top - 24)) + 'px';
      const r = panel.getBoundingClientRect();
      panel.style.translate = Math.max(12 - r.left, Math.min(0, window.innerWidth - 12 - r.right)) + 'px 0';
    };
    fit();
    window.addEventListener('resize', fit);
    return () => window.removeEventListener('resize', fit);
  }, [open]);
  useEffect(() => {
    if (!open) return;
    const down = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) set(false);
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        set(false);
        btn.current?.focus();
      }
    };
    window.addEventListener('mousedown', down);
    window.addEventListener('keydown', key, true);
    return () => {
      window.removeEventListener('mousedown', down);
      window.removeEventListener('keydown', key, true);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  const close = () => set(false);
  return (
    <div ref={ref} className={`relative ${className}`}>
      <button ref={btn} type="button" className="cmp-chip" title={title} aria-label={label} aria-haspopup="dialog" aria-expanded={open} onClick={() => set(!open)}>
        {trigger}
      </button>
      {open && (
        <div
          ref={pop}
          role="dialog"
          aria-label={label}
          className={`pop-panel absolute bottom-full z-40 mb-2 max-h-[min(70vh,640px)] overflow-y-auto ${align === 'right' ? 'right-0' : 'left-0'}`}
          style={{ width: `min(${width}px, calc(100vw - 24px))` }}
        >
          {typeof children === 'function' ? children(close) : children}
        </div>
      )}
    </div>
  );
}

/** A selectable row in a popover menu. */
export function MenuItem({ active, disabled, onClick, children, title }: { active?: boolean; disabled?: boolean; onClick: () => void; children: ReactNode; title?: string }) {
  return (
    <button
      type="button"
      role="menuitemradio"
      aria-checked={!!active}
      disabled={disabled}
      title={title}
      onClick={onClick}
      className={`flex w-full items-start gap-2 rounded-lg px-2.5 py-2 text-left transition-colors hover:bg-hover focus-visible:bg-hover disabled:cursor-not-allowed disabled:opacity-40 ${active ? 'bg-accent/12 ring-1 ring-accent/40' : ''}`}
    >
      {children}
    </button>
  );
}
