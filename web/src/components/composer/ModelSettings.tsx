import { RotateCcw, Save, Settings2, Trash2 } from 'lucide-react';
import { useApp, selectCurrentModel } from '../../store';
import { api, type ConvOptions, type ModelPlan } from '../../lib/api';
import { compact } from '../../lib/format';
import { CapBadges } from '../CapBadges';
import { confirmDialog, promptDialog } from '../Dialogs';
import { ContextPicker } from '../ReasoningControls';
import { Popover } from './Popover';

type NumKey = 'temperature' | 'top_p' | 'top_k' | 'num_predict' | 'repeat_penalty';
const FIELDS: { key: NumKey; label: string; min: number; max: number; step: number; hint: string }[] = [
  { key: 'temperature', label: 'Temperature', min: 0, max: 2, step: 0.05, hint: 'Randomness of the answer: lower - more accurate and more uniform' },
  { key: 'top_p', label: 'Top-p', min: 0, max: 1, step: 0.01, hint: 'Selecting from the most probable tokens with total probability p' },
  { key: 'top_k', label: 'Top-k', min: 0, max: 200, step: 1, hint: 'Selecting from the k most likely tokens (0 - no limit)' },
  { key: 'num_predict', label: 'Max. response length', min: -1, max: 32768, step: 128, hint: 'num_predict: limit of response tokens, -1 - no limit' },
  { key: 'repeat_penalty', label: 'Repeat penalty', min: 0.5, max: 2, step: 0.01, hint: 'Penalty for repetitions: higher - fewer repetitions' },
];

/** Ollama's documented defaults, used only to place a disabled slider when the model sets none. */
const OLLAMA_DEFAULT: Record<NumKey, number> = { temperature: 0.8, top_p: 0.9, top_k: 40, num_predict: -1, repeat_penalty: 1.1 };

function Field({ f, value, fallback, onChange }: { f: (typeof FIELDS)[number]; value: number | undefined; fallback: number | undefined; onChange: (v: number | undefined) => void }) {
  const auto = value === undefined;
  const shown = value ?? fallback ?? OLLAMA_DEFAULT[f.key];
  return (
    <div className="py-1.5" title={f.hint}>
      <div className="mb-1 flex items-center gap-2 text-xs">
        <span className="flex-1 text-muted">{f.label}</span>
        <label className="flex items-center gap-1 text-[11px] text-faint">
          <input type="checkbox" checked={auto} onChange={(e) => onChange(e.target.checked ? undefined : shown)} /> auto
        </label>
        <input
          type="number"
          className="input w-20 px-1.5 py-0.5 text-right text-xs tabular-nums"
          aria-label={f.label}
          min={f.min}
          max={f.max}
          step={f.step}
          value={auto ? '' : value}
          placeholder={fallback !== undefined ? String(fallback) : 'auto'}
          onChange={(e) => {
            if (e.target.value === '') return onChange(undefined);
            const v = Number(e.target.value);
            if (Number.isFinite(v) && v >= f.min && v <= f.max) onChange(v);
          }}
        />
      </div>
      <input type="range" className="slider" aria-label={`${f.label} (slider)`} min={f.min} max={f.max} step={f.step} value={shown} disabled={auto} onChange={(e) => onChange(Number(e.target.value))} />
    </div>
  );
}

/** Floating model settings panel opened from the composer (Phase 91). */
export function ModelSettings({ plan }: { plan: ModelPlan | null }) {
  const current = useApp((s) => s.current);
  const presets = useApp((s) => s.presets);
  const toast = useApp((s) => s.toast);
  const update = useApp((s) => s.updateConversation);
  const model = useApp(selectCurrentModel);
  if (!current) return null;
  const o = current.options;
  const setOpt = (patch: Partial<ConvOptions>) => update(current.id, { options: { ...current.options, ...patch, preset: undefined } });
  const defaults = (model?.defaults ?? {}) as Partial<Record<NumKey, number>>;
  const changed = FIELDS.filter((f) => o[f.key] !== undefined).length + (o.num_ctx !== undefined ? 1 : 0);
  const preset = presets.find((p) => p.id === o.preset);
  return (
    <Popover
      width={380}
      align="right"
      label="Model settings"
      title={`Model settings${changed ? ` (changed: ${changed})` : ''}${preset ? ` · preset ${preset.name}` : ''}`}
      trigger={<><Settings2 size={14} className={changed ? 'text-accent' : ''} />{changed > 0 && <span className="tabular-nums text-accent">{changed}</span>}</>}
    >
      <div className="p-2">
        <div className="pop-head -mx-0.5 px-0">Preset</div>
        <div className="flex gap-1">
          <select
            className="input py-1 text-xs"
            aria-label="Preset"
            value={o.preset ?? ''}
            onChange={(e) => {
              const p = presets.find((x) => x.id === e.target.value);
              void update(current.id, { options: p ? { ...p.options, reasoning: o.reasoning, tools: o.tools, preset: p.id } : { reasoning: o.reasoning, tools: o.tools } });
            }}
          >
            <option value="">Custom values / model defaults</option>
            {presets.map((p) => <option key={p.id} value={p.id}>{p.name} — {p.description}</option>)}
          </select>
          <button className="icon-btn" title="Save current values as preset" onClick={async () => {
            const name = await promptDialog({ title: 'New preset', body: 'Saves the current settings for this chat.', placeholder: 'Title' });
            if (!name?.trim()) return;
            const { preset: _p, tools: _t, ...opts } = current.options;
            try { await api.savePreset(name.trim(), '', opts); await useApp.getState().refreshPresets(); toast('ok', 'Preset saved'); } catch (e) { toast('error', (e as Error).message); }
          }}><Save size={14} /></button>
          {preset?.custom && (
            <button className="icon-btn" title="Delete this preset" onClick={async () => {
              if (!(await confirmDialog({ title: `Delete preset "${preset.name}»?`, danger: true, okLabel: 'Delete' }))) return;
              await api.deletePreset(preset.id);
              await useApp.getState().refreshPresets();
            }}><Trash2 size={14} /></button>
          )}
        </div>

        <div className="pop-head -mx-0.5 mt-2 px-0">Generation parameters</div>
        {FIELDS.map((f) => <Field key={f.key} f={f} value={o[f.key]} fallback={defaults[f.key]} onChange={(v) => setOpt({ [f.key]: v })} />)}
        <ContextPicker options={o} setOpt={setOpt} plan={plan} maxCtx={model?.profile?.contextLength} />

        <div className="pop-head -mx-0.5 mt-2 px-0">Model capabilities</div>
        {model ? (
          <div className="space-y-1 text-[11.5px] text-muted">
            <CapBadges caps={model.profile?.capabilities ?? []} labels />
            <div>{[model.family, model.parameterSize, model.quantization].filter(Boolean).join(' · ')}{model.profile?.contextLength ? ` · context before ${compact(model.profile.contextLength)}` : ''}</div>
            <div className="text-faint">{model.profile?.source === 'ollama' ? 'According to Ollama (/api/show).' : model.profile?.source === 'override' ? 'The capabilities are set manually in the “Models” section.' : 'Capabilities are determined by heuristics: Ollama did not report them.'}</div>
            {Object.keys(model.defaults ?? {}).length > 0 && <div className="text-faint">Model defaults: {Object.entries(model.defaults ?? {}).map(([k, v]) => `${k}=${v}`).join(', ')}</div>}
          </div>
        ) : <div className="text-xs text-faint">No model selected.</div>}

        <button className="btn btn-ghost mt-2 w-full justify-center" onClick={() => void update(current.id, { options: { reasoning: o.reasoning, tools: o.tools } })}><RotateCcw size={13} /> Reset models to default</button>
      </div>
    </Popover>
  );
}
