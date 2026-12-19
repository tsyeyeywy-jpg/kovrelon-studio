import { Eye, Wrench, Brain, Binary, Type, Mic } from 'lucide-react';
import type { Capability } from '../lib/api';

const META: Record<string, { icon: typeof Eye; label: string; cls: string }> = {
  completion: { icon: Type, label: 'text', cls: 'text-muted' },
  vision: { icon: Eye, label: 'vision', cls: 'text-cyan' },
  tools: { icon: Wrench, label: 'tools', cls: 'text-amber-400' },
  thinking: { icon: Brain, label: 'thinking', cls: 'text-accent' },
  embedding: { icon: Binary, label: 'embedding', cls: 'text-emerald-400' },
  audio: { icon: Mic, label: 'audio', cls: 'text-pink-400' },
};

export function CapBadges({ caps, labels = false }: { caps: Capability[]; labels?: boolean }) {
  return (
    <span className="inline-flex flex-wrap items-center gap-1">
      {caps.filter((c) => META[c]).map((c) => {
        const M = META[c]!;
        return labels ? (
          <span key={c} className={`chip ${M.cls}`}><M.icon size={11} />{M.label}</span>
        ) : (
          <span key={c} title={M.label} className={M.cls}><M.icon size={13} /></span>
        );
      })}
    </span>
  );
}
