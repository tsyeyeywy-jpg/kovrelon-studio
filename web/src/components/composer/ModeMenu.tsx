import { BookOpen, ChevronDown, Code2, Eye, Gauge, Hammer, ListChecks, MessageSquare, MousePointerClick, SearchCheck, Clapperboard, FileText, Terminal, GitBranch, PenLine } from 'lucide-react';
import { useApp } from '../../store';
import type { Mode, ToolGroupName } from '../../lib/api';
import { MenuItem, Popover } from './Popover';

export const MODE_ICON: Record<Mode, typeof Code2> = {
  chat: MessageSquare,
  plan: ListChecks,
  code: Code2,
  build: Hammer,
  review: SearchCheck,
  optimization: Gauge,
  vision: Eye,
  media: Clapperboard,
};

const GROUP: Record<ToolGroupName, { icon: typeof Code2; label: string }> = {
  read: { icon: BookOpen, label: 'reading' },
  write: { icon: PenLine, label: 'editing files' },
  document: { icon: FileText, label: 'documents' },
  command: { icon: Terminal, label: 'teams' },
  git: { icon: GitBranch, label: 'git' },
};

/** How a tool group behaves under the chat's tool policy (mirrors server needsApproval). */
function approval(g: ToolGroupName, policy: 'off' | 'ask' | 'auto'): 'free' | 'ask' | 'off' {
  if (policy === 'off') return 'off';
  if (g === 'read') return 'free';
  if (g === 'command') return 'ask';
  return policy === 'auto' ? 'free' : 'ask';
}

export function Permissions({ groups, policy, compact }: { groups: ToolGroupName[]; policy: 'off' | 'ask' | 'auto'; compact?: boolean }) {
  return (
    <span className="flex flex-wrap gap-1">
      {(Object.keys(GROUP) as ToolGroupName[]).map((g) => {
        const on = groups.includes(g);
        if (compact && !on) return null;
        const a = on ? approval(g, policy) : 'off';
        const G = GROUP[g];
        return (
          <span key={g} className={`perm ${a === 'ask' ? 'perm-ask' : a === 'off' ? 'perm-off' : ''}`} title={!on ? 'not available in this mode' : a === 'ask' ? 'with your confirmation' : a === 'off' ? 'tools are turned off' : 'without confirmation'}>
            <G.icon size={10} /> {G.label}{a === 'ask' ? ' ?' : ''}
          </span>
        );
      })}
    </span>
  );
}

/** Agent mode menu for the composer (Phase 93). Computer Use is a switch here (same as Settings); it works inside the chat. */
export function ModeMenu({ policy }: { policy: 'off' | 'ask' | 'auto' }) {
  const current = useApp((s) => s.current);
  const modes = useApp((s) => s.modes);
  const update = useApp((s) => s.updateConversation);
  const create = useApp(s=>s.newConversation);
  const toast = useApp(s=>s.toast);
  const choose = async (id: Mode) => {
    try {const c=current ?? await create(); await update(c.id,{mode:id});}
    catch(e){toast('error',(e as Error).message)}
  };
  const mode = modes.find((m) => m.id === (current?.mode ?? 'chat'));
  const Icon = MODE_ICON[mode?.id ?? 'chat'];
  return (
    <Popover
      title={mode ? `Mode: ${mode.label} — ${mode.description}` : 'Mode'}
      label="Operating mode"
      width={600}
      align="left"
      trigger={<><Icon size={14} className="text-accent" /><span>{mode?.label ?? 'Chat'}</span><ChevronDown size={12} className="text-faint" /></>}
    >
      {(close) => (
        <div role="menu">
          <div className="pop-head">Mode</div>
          <div className="grid gap-0.5 sm:grid-cols-2">
          {modes.map((m) => {
            const I = MODE_ICON[m.id];
            return (
              <MenuItem key={m.id} active={m.id === (current?.mode ?? 'chat')} disabled={!m.available} onClick={() => (void choose(m.id), close())} title={m.available ? undefined : `Appears in ${m.since}`}>
                <I size={15} className="mt-0.5 shrink-0 text-accent" />
                <span className="min-w-0 flex-1">
                  <span className="block text-[13px] font-medium text-text">{m.label}</span>
                  <span className="block text-[11.5px] text-muted">{m.description}</span>
                  <span className="mt-1 block"><Permissions groups={m.groups} policy={policy} compact /></span>
                </span>
              </MenuItem>
            );
          })}
          </div>
          <div className="px-2.5 pb-1 pt-2 text-[11px] text-faint">"?" — the action is performed only after your confirmation. Commands are always confirmed. Rights are set by the application, not the model.</div>
        </div>
      )}
    </Popover>
  );
}
