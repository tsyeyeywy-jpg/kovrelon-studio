import { useApp } from '../../store';
import type { Mode } from '../../lib/api';
import { MODE_ICON } from './ModeMenu';

const labels: Record<Mode, string> = {
  chat: 'Чат', code: 'Код', plan: 'План', build: 'Сборка', review: 'Ревью',
  optimization: 'Оптимизация', vision: 'Зрение', media: 'Медиа',
};

export function ModeChips() {
  const { current, modes, updateConversation, newConversation, settings, toast } = useApp();
  const choose = async (mode: Mode) => {
    try {
      const chat = current ?? await newConversation();
      await updateConversation(chat.id, { mode });
    } catch (e) { toast('error', (e as Error).message); }
  };
  return (
    <div className="studio-modes side-scroll" role="radiogroup" aria-label="Режим работы">
      {(Object.keys(labels) as Mode[]).map((id) => {
        const m = modes.find((x) => x.id === id);
        const Icon = MODE_ICON[id];
        return (
          <button key={id} type="button" role="radio" data-mode={id}
            aria-checked={(current?.mode ?? 'chat') === id}
            disabled={m && !m.available}
            title={m ? (m.available ? m.description : `Появится в ${m.since}`) : id}
            onClick={() => void choose(id)}>
            <Icon size={15} strokeWidth={1.85} />
            {settings?.language === 'en' ? id[0].toUpperCase() + id.slice(1) : labels[id]}
          </button>
        );
      })}
    </div>
  );
}
