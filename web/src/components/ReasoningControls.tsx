import { useEffect, useState } from 'react';
import { api, type ConvOptions, type ModelPlan, type ReasoningLevel } from '../lib/api';
import { bytes } from '../lib/format';

export const LEVELS: ReasoningLevel[] = ['off', 'low', 'medium', 'high', 'ultra', 'max'];

/** Fetch the server's plan (reasoning mapping + context estimates) for a model. Refetches on model/ctx change. */
export function useModelPlan(model: string | null | undefined, ctx?: number, nonce = 0) {
  const [plan, setPlan] = useState<ModelPlan | null>(null);
  useEffect(() => {
    if (!model) return setPlan(null);
    let alive = true;
    api.modelPlan(model, ctx).then((p) => alive && setPlan(p), () => alive && setPlan(null));
    return () => void (alive = false);
  }, [model, ctx, nonce]);
  return plan;
}

const FIT: Record<string, { cls: string; label: string }> = {
  gpu: { cls: 'border-ok/50 text-ok', label: 'in VRAM' },
  tight: { cls: 'border-warn/60 text-warn', label: 'end to end' },
  spill: { cls: 'border-danger/60 text-danger', label: 'partially CPU' },
  cpu: { cls: 'border-line text-muted', label: 'CPU' },
  unknown: { cls: 'border-line text-muted', label: '?' },
};

/** Context size picker with KV-cache estimates for the selected hardware preset. */
export function ContextPicker({ options, setOpt, plan, maxCtx }: { options: ConvOptions; setOpt: (p: Partial<ConvOptions>) => void; plan: ModelPlan | null; maxCtx?: number }) {
  const [custom, setCustom] = useState('');
  const cur = options.num_ctx;
  const sel = plan?.context.find((c) => c.ctx === cur);
  return (
    <div className="mt-2">
      <div className="mb-1 flex items-center justify-between text-xs text-muted">
        <span>Context (num_ctx)</span>
        {plan && <span className="text-[10.5px] text-faint">{plan.preset.label}</span>}
      </div>
      <div className="grid grid-cols-2 gap-1">
        <button onClick={() => setOpt({ num_ctx: undefined })} className={`rounded-md border px-1.5 py-1 text-[11px] ${cur === undefined ? 'border-accent bg-accent/15' : 'border-line text-muted'}`}>auto</button>
        {(plan?.context ?? []).map((c) => (
          <button
            key={c.ctx}
            disabled={c.exceedsModel}
            onClick={() => setOpt({ num_ctx: c.ctx })}
            title={c.note}
            className={`flex justify-between rounded-md border px-1.5 py-1 text-[11px] disabled:opacity-40 ${cur === c.ctx ? 'bg-accent/15 ring-1 ring-accent' : ''} ${FIT[c.fit]!.cls}`}
          >
            <span className="text-text">{c.ctx >= 1024 ? `${c.ctx / 1024}k` : c.ctx}</span>
            <span>{FIT[c.fit]!.label}</span>
          </button>
        ))}
      </div>
      <div className="mt-1 flex gap-1">
        <input className="input w-full" inputMode="numeric" placeholder="its meaning" value={custom} onChange={(e) => setCustom(e.target.value.replace(/\D/g, ''))} />
        <button className="btn" disabled={!custom || Number(custom) < 256 || (!!maxCtx && Number(custom) > maxCtx)} onClick={() => (setOpt({ num_ctx: Number(custom) }), setCustom(''))}>OK</button>
      </div>
      {sel && (
        <div className="mt-1 text-[11px] text-faint">
          {sel.kvBytes != null && <>KV cache ≈ {bytes(sel.kvBytes)}{sel.totalBytes ? `, total ≈ ${bytes(sel.totalBytes)}` : ''} (assessment). </>}
          {sel.note}
        </div>
      )}
      {plan && <details className="mt-1 text-[11px] text-faint"><summary className="cursor-pointer">What gives more context?</summary>{plan.tradeoffs} Recommended for preset: {plan.preset.recommendedCtx}. {plan.preset.models && `Suitable: ${plan.preset.models}.`} {plan.preset.note}</details>}
    </div>
  );
}
