import { useApp } from '../../store';
import type { Mode } from '../../lib/api';

/** Explicit mode chips in the composer (as in the reference). Same call as the mode menu. */
const CHIPS: Mode[] = ['chat', 'code', 'plan', 'build', 'optimization', 'vision', 'media'];

export function ModeChips() {
  const current = useApp((s) => s.current);
  const modes = useApp((s) => s.modes);
  const update = useApp((s) => s.updateConversation);
  const active = current?.mode ?? 'chat';
  return (
    <div className="side-scroll flex min-w-0 items-center gap-1 overflow-x-auto" role="radiogroup" aria-label="Режим работы">
      {CHIPS.map((id) => {
        const m = modes.find((x) => x.id === id);
        const on = active === id;
        const disabled = !current || (m ? !m.available : false);
        return (
          <button
            key={id}
            type="button"
            role="radio"
            aria-checked={on}
            disabled={disabled}
            title={m ? (m.available ? `${m.label} — ${m.description}` : `Появится в ${m.since}`) : id}
            onClick={() => current && void update(current.id, { mode: id })}
            className={`h-7 shrink-0 rounded-lg border px-2.5 text-[11.5px] font-semibold uppercase tracking-wide transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${on ? 'text-white' : 'border-transparent text-muted hover:bg-hover hover:text-text'}`}
            style={on ? { background: 'linear-gradient(145deg, var(--accent-strong), var(--accent))', borderColor: 'color-mix(in srgb, var(--accent) 60%, transparent)' } : undefined}
          >
            {id}
          </button>
        );
      })}
    </div>
  );
}
