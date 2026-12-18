import { Brain, ChevronDown } from 'lucide-react';
import type { ModelPlan, ReasoningLevel } from '../../lib/api';
import { useT, type TKey } from '../../lib/i18n';
import { confirmDialog } from '../Dialogs';
import { LEVELS } from '../ReasoningControls';
import { MenuItem, Popover } from './Popover';

const CONTROL_NOTE: Record<string, string> = {
  levels: 'Модель принимает уровни мышления Ollama (think: low / medium / high).',
  boolean: 'Модель умеет только включать и выключать мышление. Нативных уровней нет: уровни Kovrelon отличаются включением think, лимитом вывода и дополнительными проходами проверки.',
  none: 'Модель не сообщает о поддержке мышления. Уровни меняют только лимит вывода и дополнительные проходы проверки, которые делает сам Kovrelon.',
};

const thinkText = (think: boolean | string | undefined, control: string) =>
  control === 'none' ? 'нет' : think === undefined ? 'по умолчанию' : think === true ? 'вкл' : think === false ? 'выкл' : String(think);

/** Compact reasoning effort dropdown (Phase 90): shows what each level really does for this model. */
export function ReasoningMenu({ value, plan, onChange }: { value: ReasoningLevel | undefined; plan: ModelPlan | null; onChange: (v: ReasoningLevel | undefined) => void }) {
  const t = useT();
  const control = plan?.reasoning[0]?.control ?? 'none';
  const apply = async (v: ReasoningLevel | undefined, close: () => void) => {
    close();
    if (v === 'max' && !(await confirmDialog({ title: 'Включить максимальный уровень?', body: 'Kovrelon сделает три прохода: ответ, критику и исправленную версию. Это примерно в 3 раза дольше; длинные рассуждения занимают контекст и память KV-кэша. Точность это не гарантирует.', okLabel: 'Включить' }))) return;
    onChange(v);
  };
  const label = value ? t(`r.${value}` as TKey) : 'Авто';
  // Notes repeated for every level are already said in the header: show only what differs.
  const common = new Set((plan?.reasoning ?? []).reduce<string[] | null>((acc, r) => (acc === null ? r.notes : acc.filter((n) => r.notes.includes(n))), null) ?? []);
  return (
    <Popover
      width={400}
      label="Уровень рассуждения"
      title={`Рассуждение: ${label}`}
      trigger={<><Brain size={14} className={value === 'ultra' || value === 'max' ? 'text-warn' : value === 'off' ? 'text-faint' : 'text-accent'} /><span className="hidden md:inline">{label}</span><ChevronDown size={12} className="text-faint" /></>}
    >
      {(close) => (
        <div role="menu">
          <div className="pop-head">Рассуждение</div>
          <div className="px-2.5 pb-1.5 text-[11.5px] text-muted">{plan ? CONTROL_NOTE[control] : 'Нет данных о модели.'}</div>
          <MenuItem active={!value} onClick={() => void apply(undefined, close)}>
            <span className="flex-1"><span className="block text-[13px] text-text">Авто</span><span className="block text-[11.5px] text-muted">Настройки модели по умолчанию, Kovrelon ничего не меняет</span></span>
          </MenuItem>
          {LEVELS.map((l) => {
            const p = plan?.reasoning.find((r) => r.level === l);
            const facts = p ? [`think: ${thinkText(p.think, p.control)}`, p.passes ? `+${p.passes} проход${p.passes > 1 ? 'а' : ''} проверки` : null, p.numPredict ? `вывод до ${p.numPredict}` : null].filter(Boolean).join(' · ') : '';
            return (
              <MenuItem key={l} active={value === l} onClick={() => void apply(l, close)}>
                <span className="min-w-0 flex-1">
                  <span className="flex items-center gap-2 text-[13px] text-text">
                    {t(`r.${l}` as TKey)}
                    {l === 'medium' && <span className="chip border-accent/40 text-accent">рекомендуется</span>}
                    {p && (p.cost === 'higher' || p.cost === 'much_higher') && <span className="text-[10.5px] text-warn">{p.cost === 'much_higher' ? 'намного дольше' : 'дольше'}</span>}
                  </span>
                  {facts && <span className="block text-[11px] tabular-nums text-faint">{facts}</span>}
                  {p && p.notes.some((n) => !common.has(n)) && <span className="block text-[11.5px] text-muted">{p.notes.filter((n) => !common.has(n)).join(' ')}</span>}
                </span>
              </MenuItem>
            );
          })}
        </div>
      )}
    </Popover>
  );
}
