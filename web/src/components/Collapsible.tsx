import { useState, type ReactNode } from 'react';
import { ChevronRight } from 'lucide-react';

/** Card section whose open/closed state survives reloads. */
export function Collapsible({ id, icon: Icon, title, children, defaultOpen = true, extra }: { id: string; icon: React.ComponentType<{ size?: number }>; title: string; children: ReactNode; defaultOpen?: boolean; extra?: ReactNode }) {
  const [open, setOpen] = useState(() => {
    const v = localStorage.getItem(`nexus.open.${id}`);
    return v === null ? defaultOpen : v === '1';
  });
  const toggle = () => {
    localStorage.setItem(`nexus.open.${id}`, open ? '0' : '1');
    setOpen(!open);
  };
  return (
    <div className="card">
      <div className="flex items-center">
        <button className="label flex flex-1 items-center gap-1.5 px-3 py-2.5 text-left hover:text-muted" onClick={toggle} aria-expanded={open}>
          <ChevronRight size={12} className={`transition-transform ${open ? 'rotate-90' : ''}`} />
          <Icon size={12} />
          {title}
        </button>
        {extra && <div className="pr-2">{extra}</div>}
      </div>
      {open && <div className="px-3 pb-3">{children}</div>}
    </div>
  );
}
