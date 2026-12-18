import { useApp } from '../../store';
import type { ConvOptions } from '../../lib/api';

const MODES: { id: NonNullable<ConvOptions['educationMode']>; label: string }[] = [
  { id: 'short', label: 'кратко' },
  { id: 'lesson', label: 'урок' },
  { id: 'steps', label: 'шаги' },
];

/** Per-chat education helper. The global skill switch still lives on Skills. */
export function EducationMenu() {
  const current = useApp((s) => s.current);
  const update = useApp((s) => s.updateConversation);
  const setView = useApp((s) => s.setView);
  if (!current) return null;
  const on = current.options.education !== false;
  const mode = current.options.educationMode ?? 'short';
  const set = (p: Partial<ConvOptions>) => void update(current.id, { options: { ...current.options, ...p } });
  return (
    <>
      <button type="button" className={`cmp-chip h-8 px-2 text-[12px] ${on ? 'text-cyan' : ''}`} aria-pressed={on} title="Помощь Education в этом чате. Если навык выключен на странице Навыки, текст в промпт не добавляется." onClick={() => set({ education: !on })}>Учёба</button>
      {on && MODES.map((m) => (
        <button key={m.id} type="button" className={`cmp-chip h-8 px-2 text-[12px] ${mode === m.id ? 'text-cyan' : ''}`} aria-pressed={mode === m.id} onClick={() => set({ education: true, educationMode: m.id })}>{m.label}</button>
      ))}
      <button type="button" className="cmp-chip h-8 px-2 text-[12px]" title="Страница Учёба" onClick={() => setView('education')}>страница</button>
    </>
  );
}
