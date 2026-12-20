import { Brain, ChevronDown } from 'lucide-react';
import type { ModelPlan, ReasoningLevel } from '../../lib/api';
import { useT, type TKey } from '../../lib/i18n';
import { confirmDialog } from '../Dialogs';
import { LEVELS } from '../ReasoningControls';
import { MenuItem, Popover } from './Popover';

const CONTROL_NOTE: Record<string, string> = {
  levels: 'The model accepts Ollama levels of thinking (think: low / medium / high).',
  boolean: 'The model can only turn thinking on and off. There are no native levels: Kovrelon levels differ in the inclusion of think, withdrawal limit and additional verification passes.',
  none: 'The model does not report support for thinking. Levels only change the withdrawal limit and additional verification passes that Kovrelon itself does.',
};

const thinkText = (think: boolean | string | undefined, control: string) =>
  control === 'none' ? 'no' : think === undefined ? 'default' : think === true ? 'on' : think === false ? 'off' : String(think);

/** Compact reasoning effort dropdown (Phase 90): shows what each level really does for this model. */
export function ReasoningMenu({ value, plan, onChange }: { value: ReasoningLevel | undefined; plan: ModelPlan | null; onChange: (v: ReasoningLevel | undefined) => void }) {
  const t = useT();
  const control = plan?.reasoning[0]?.control ?? 'none';
  const apply = async (v: ReasoningLevel | undefined, close: () => void) => {
    close();
    if (v === 'max' && !(await confirmDialog({ title: 'Enable maximum level?', body: 'Kovrelon will make three passes: response, criticism and corrected version. This is about 3 times longer; long arguments occupy the context and memory of the KV cache. This does not guarantee accuracy.', okLabel: 'Enable' }))) return;
    onChange(v);
  };
  const label = value ? t(`r.${value}` as TKey) : 'Auto';
  // Notes repeated for every level are already said in the header: show only what differs.
  const common = new Set((plan?.reasoning ?? []).reduce<string[] | null>((acc, r) => (acc === null ? r.notes : acc.filter((n) => r.notes.includes(n))), null) ?? []);
  return (
    <Popover
      width={400}
      label="Level of reasoning"
      title={`Reasoning: ${label}`}
      trigger={<><Brain size={14} className={value === 'ultra' || value === 'max' ? 'text-warn' : value === 'off' ? 'text-faint' : 'text-accent'} /><span className="hidden md:inline">{label}</span><ChevronDown size={12} className="text-faint" /></>}
    >
      {(close) => (
        <div role="menu">
          <div className="pop-head">Reasoning</div>
          <div className="px-2.5 pb-1.5 text-[11.5px] text-muted">{plan ? CONTROL_NOTE[control] : 'No model information available.'}</div>
          <MenuItem active={!value} onClick={() => void apply(undefined, close)}>
            <span className="flex-1"><span className="block text-[13px] text-text">Auto</span><span className="block text-[11.5px] text-muted">Default model settings, Kovrelon does not change anything</span></span>
          </MenuItem>
          {LEVELS.map((l) => {
            const p = plan?.reasoning.find((r) => r.level === l);
            const facts = p ? [`think: ${thinkText(p.think, p.control)}`, p.passes ? `+${p.passes} passage${p.passes > 1 ? 'a' : ''} checks` : null, p.numPredict ? `output to ${p.numPredict}` : null].filter(Boolean).join(' · ') : '';
            return (
              <MenuItem key={l} active={value === l} onClick={() => void apply(l, close)}>
                <span className="min-w-0 flex-1">
                  <span className="flex items-center gap-2 text-[13px] text-text">
                    {t(`r.${l}` as TKey)}
                    {l === 'medium' && <span className="chip border-accent/40 text-accent">recommended</span>}
                    {p && (p.cost === 'higher' || p.cost === 'much_higher') && <span className="text-[10.5px] text-warn">{p.cost === 'much_higher' ? 'much longer' : 'longer'}</span>}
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
