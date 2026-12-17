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
  read: { icon: BookOpen, label: 'чтение' },
  write: { icon: PenLine, label: 'правка файлов' },
  document: { icon: FileText, label: 'документы' },
  command: { icon: Terminal, label: 'команды' },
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
          <span key={g} className={`perm ${a === 'ask' ? 'perm-ask' : a === 'off' ? 'perm-off' : ''}`} title={!on ? 'недоступно в этом режиме' : a === 'ask' ? 'с вашим подтверждением' : a === 'off' ? 'инструменты выключены' : 'без подтверждения'}>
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
  const cuSet = useApp((s) => s.settings?.computerUse);
  const saveSettings = useApp((s) => s.saveSettings);
  const mode = modes.find((m) => m.id === (current?.mode ?? 'chat'));
  const Icon = MODE_ICON[mode?.id ?? 'chat'];
  return (
    <Popover
      title={mode ? `Режим: ${mode.label} — ${mode.description}` : 'Режим'}
      label="Режим работы"
      width={600}
      trigger={<><Icon size={14} className="text-accent" /><span className="hidden sm:inline">{mode?.label ?? 'Чат'}</span><ChevronDown size={12} className="text-faint" /></>}
    >
      {(close) => (
        <div role="menu">
          <div className="pop-head">Режим</div>
          <div className="grid gap-0.5 sm:grid-cols-2">
          {modes.map((m) => {
            const I = MODE_ICON[m.id];
            return (
              <MenuItem key={m.id} active={m.id === current?.mode} disabled={!m.available || !current} onClick={() => (current && void update(current.id, { mode: m.id }), close())} title={m.available ? undefined : `Появится в ${m.since}`}>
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
          <div className="my-1 border-t border-line-soft" />
          <MenuItem onClick={() => void saveSettings({ computerUse: { confirm: cuSet?.confirm ?? 'task', enabled: !cuSet?.enabled } })} title="То же, что галочка в Настройках → Computer Use в чате">
            <MousePointerClick size={15} className={`mt-0.5 shrink-0 ${cuSet?.enabled ? 'text-cyan' : 'text-faint'}`} />
            <span className="min-w-0 flex-1">
              <span className="block text-[13px] font-medium text-text">Управление компьютером: {cuSet?.enabled ? 'включено' : 'выключено'}</span>
              <span className="block text-[11.5px] text-muted">{cuSet?.enabled ? 'ИИ в этом чате может попросить доступ к окну и управлять им. Нажмите, чтобы выключить.' : 'Нажмите, чтобы разрешить ИИ проверять подключение и управлять выбранными окнами.'}</span>
            </span>
          </MenuItem>
          <div className="px-2.5 pb-1 pt-2 text-[11px] text-faint">«?» — действие выполняется только после вашего подтверждения. Команды подтверждаются всегда. Права задаёт приложение, а не модель.</div>
        </div>
      )}
    </Popover>
  );
}
