import { useEffect, useState } from 'react';
import { CheckCircle2, Eye, Hand, MousePointerClick, Plus, Power, RefreshCw, ShieldCheck, X } from 'lucide-react';
import { useApp } from '../../store';
import { api, CU_DEFAULTS, type CuSettings, type CuChatStatus } from '../../lib/api';
import { CU_OVERLAY_COLORS, CU_OVERLAY_MOTIONS, type CuOverlayColor, type CuOverlayMotion } from './overlayPhase';
import { desktop } from '../../lib/desktop';

export const CU_MODES: { id: 'off' | CuSettings['confirm']; icon: typeof Eye; title: string; text: string }[] = [
  { id: 'off', icon: Power, title: 'Off', text: 'The AI does not see the screen and does not press anything.' },
  { id: 'observe', icon: Eye, title: 'Observation', text: 'Just look at the allowed windows and monitors. No clicks, no typing, no launch.' },
  { id: 'assist', icon: Hand, title: 'Online help', text: 'The AI suggests every action, you confirm each one.' },
  { id: 'task', icon: MousePointerClick, title: 'Execution of a task', text: 'The AI acts on its own; significant actions (sending, deleting, launching programs, entering into the terminal) - only after your confirmation.' },
];

export function useCuSettings() {
  const settings = useApp((s) => s.settings);
  const saveSettings = useApp((s) => s.saveSettings);
  const toast = useApp((s) => s.toast);
  const cu: CuSettings = { ...CU_DEFAULTS, ...(settings?.computerUse ?? {}) };
  const save = async (p: Partial<CuSettings>) => {
    try {
      await saveSettings({ computerUse: { ...cu, ...p } });
    } catch (e) {
      toast('error', (e as Error).message);
    }
  };
  const mode: 'off' | CuSettings['confirm'] = cu.enabled ? cu.confirm : 'off';
  const setMode = (m: 'off' | CuSettings['confirm']) => save(m === 'off' ? { enabled: false } : { enabled: true, confirm: m });
  return { cu, save, mode, setMode };
}

/** Approved applications: picked from the windows that are open now (titles are read only when the user asks). */
export function AppPicker() {
  const { cu, save } = useCuSettings();
  const [wins, setWins] = useState<{ title: string; process: string; protected: boolean }[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [manual, setManual] = useState('');
  const load = () => api.cuChatWindows().then((r) => (setWins(r.windows), setErr(null))).catch((e) => setErr((e as Error).message));
  const procs = [...new Map((wins ?? []).filter((w) => w.process).map((w) => [w.process.toLowerCase(), w])).values()];
  const add = (p: string) => p && !cu.apps.includes(p) && void save({ apps: [...cu.apps, p.toLowerCase()] });
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-1.5">
        {cu.apps.length === 0 && <span className="text-[12px] text-faint">The list is empty: you allow access to each application in the chat.</span>}
        {cu.apps.map((a) => (
          <span key={a} className="badge badge-accent">{a}<button aria-label={`Remove ${a}`} onClick={() => void save({ apps: cu.apps.filter((x) => x !== a) })}><X size={11} /></button></span>
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <button className="btn h-8 text-xs" onClick={() => void load()}><RefreshCw size={12} /> Select from open windows</button>
        <input className="input h-8 w-48 text-xs" placeholder="or name: notepad.exe" value={manual} onChange={(e) => setManual(e.target.value.trim())} onKeyDown={(e) => e.key === 'Enter' && (add(manual), setManual(''))} />
        <button className="btn h-8 text-xs" disabled={!/^[\w.-]+\.exe$/i.test(manual)} onClick={() => (add(manual), setManual(''))}><Plus size={12} /> Add</button>
      </div>
      {err && <div className="text-[12px] text-warn">{err}</div>}
      {wins && (
        <div className="max-h-48 overflow-y-auto rounded-lg border border-line-soft">
          {procs.map((w) => (
            <label key={w.process} className={`flex items-center gap-2 px-3 py-1.5 text-[12.5px] hover:bg-hover ${w.protected ? 'opacity-50' : ''}`}>
              <input type="checkbox" disabled={w.protected} checked={cu.apps.includes(w.process.toLowerCase())} onChange={(e) => void save({ apps: e.target.checked ? [...cu.apps, w.process.toLowerCase()] : cu.apps.filter((x) => x !== w.process.toLowerCase()) })} />
              <span className="font-mono">{w.process}</span>
              <span className="min-w-0 truncate text-faint">{w.title}</span>
              {w.protected && <span className="ml-auto text-warn">protected</span>}
            </label>
          ))}
        </div>
      )}
      <div className="text-[11.5px] text-faint">Applications from the list in the “Perform a task” mode open and run without a separate question. Significant actions within them are still confirmed.</div>
    </div>
  );
}

/** Full Computer Use settings (Settings page and Computer Use page share it). */
export function ComputerSettings() {
  const { cu, save, mode, setMode } = useCuSettings();
  const models = useApp((s) => s.models);
  const [st, setSt] = useState<{ available?: { ok: boolean; reason?: string }; chat?: CuChatStatus } | null>(null);
  const [check, setCheck] = useState<Awaited<ReturnType<typeof api.cuCheck>> | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => void api.cuStatus().then(setSt).catch(() => setSt(null)), []);
  const avail = st?.chat?.available ?? st?.available;
  const vision = models.filter((m) => m.profile?.capabilities.includes('vision'));
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-2">
        <span className={avail?.ok ? 'badge badge-ok' : 'badge badge-warn'}>{avail ? (avail.ok ? 'Windows Assistant is available' : 'Not available on this system') : 'Checking...'}</span>
        {avail && !avail.ok && <span className="text-[12px] text-warn">{avail.reason}</span>}
        <div className="flex-1" />
        <button className="btn h-8 text-xs" disabled={busy} onClick={async () => { setBusy(true); try { setCheck(await api.cuCheck()); } catch (e) { setCheck({ ok: false, ms: 0, windows: 0, reason: (e as Error).message }); } finally { setBusy(false); } }}>{busy ? 'I\'m checking...' : 'Check connection'}</button>
      </div>
      {check && <div className={`text-[12.5px] ${check.ok ? 'text-ok' : 'text-danger'}`}>{check.ok ? <><CheckCircle2 size={13} className="mr-1 inline" />Working: assistant answered for {check.ms} ms, windows: {check.windows}{check.screens ? `, monitors: ${check.screens}` : ''}. No photographs were taken.</> : `Doesn't work: ${check.reason}`}</div>}
      <div className="grid gap-2 sm:grid-cols-2">
        {CU_MODES.map((m) => (
          <button key={m.id} className={`surface-flat flex gap-3 p-3 text-left ${mode === m.id ? 'border-accent' : ''}`} style={mode === m.id ? { borderColor: 'color-mix(in srgb, var(--accent) 60%, transparent)', background: 'color-mix(in srgb, var(--accent) 10%, transparent)' } : undefined} onClick={() => void setMode(m.id)} aria-pressed={mode === m.id}>
            <m.icon size={18} className="mt-0.5 shrink-0 text-muted" />
            <span><span className="block text-[13.5px] font-medium">{m.title}</span><span className="text-[12px] text-faint">{m.text}</span></span>
          </button>
        ))}
      </div>
      <div>
        <div className="label mb-2">Allowed applications</div>
        <AppPicker />
      </div>
      <div className="grid gap-3 sm:grid-cols-3">
        <label className="text-[12.5px]"><span className="label mb-1 block">Actions for reply</span><input className="input h-9" type="number" min={1} max={200} value={cu.maxActions} onChange={(e) => void save({ maxActions: Math.max(1, Math.min(200, Number(e.target.value) || 1)) })} /></label>
        <label className="text-[12.5px]"><span className="label mb-1 block">Minutes per answer</span><input className="input h-9" type="number" min={1} max={120} value={cu.maxMinutes} onChange={(e) => void save({ maxMinutes: Math.max(1, Math.min(120, Number(e.target.value) || 1)) })} /></label>
        <label className="text-[12.5px]"><span className="label mb-1 block">Repeats of the unsuccessful</span><input className="input h-9" type="number" min={0} max={5} value={cu.retries} onChange={(e) => void save({ retries: Math.max(0, Math.min(5, Number(e.target.value) || 0)) })} /></label>
      </div>
      <div>
        <div className="label mb-2">Screenshots and Memory</div>
        <div className="grid gap-3 sm:grid-cols-3">
          <label className="text-[12.5px]"><span className="mb-1 block text-muted">Long side, px</span>
            <select className="input h-9" value={cu.maxSide} onChange={(e) => void save({ maxSide: Number(e.target.value) })}>{[768, 960, 1280, 1600, 1920].map((v) => <option key={v} value={v}>{v}</option>)}</select>
          </label>
          <label className="text-[12.5px]"><span className="mb-1 block text-muted">Format</span>
            <select className="input h-9" value={cu.imageFormat} onChange={(e) => void save({ imageFormat: e.target.value as 'png' | 'jpeg' })}><option value="jpeg">JPEG (less)</option><option value="png">PNG (more precisely)</option></select>
          </label>
          <label className="text-[12.5px]"><span className="mb-1 block text-muted">JPEG quality: {cu.jpegQuality}</span><input className="slider mt-3" type="range" min={30} max={95} value={cu.jpegQuality} onChange={(e) => void save({ jpegQuality: Number(e.target.value) })} /></label>
        </div>
        <label className="mt-3 flex items-start gap-2 text-[13px]"><input type="checkbox" className="mt-1" checked={cu.lowMemory} onChange={(e) => void save({ lowMemory: e.target.checked })} /><span>Low memory mode<br /><span className="text-[12px] text-faint">Images no larger than 960 px, JPEG ≤ 55. For RTX 4050 6 GB and systems with 16 GB RAM.</span></span></label>
        <div className="mt-1 text-[11.5px] text-faint">The photo is taken only when the AI is watching or checking the result of the action - there is no background shooting. Identical pictures of the model are not sent repeatedly.</div>
      </div>
      <div>
        <div className="label mb-2">Indicator on top of all windows</div>
        <div className="grid gap-3 sm:grid-cols-3">
          <label className="text-[12.5px]"><span className="mb-1 block text-muted">Frame color</span>
            <select className="input h-9" value={cu.overlayColor} onChange={(e) => void save({ overlayColor: e.target.value as CuOverlayColor })}>
              {(Object.keys(CU_OVERLAY_COLORS) as CuOverlayColor[]).map((id) => <option key={id} value={id}>{CU_OVERLAY_COLORS[id].label}</option>)}
            </select>
          </label>
          <label className="text-[12.5px]"><span className="mb-1 block text-muted">Thickness: {cu.overlayThickness} px</span>
            <input className="slider mt-3" type="range" min={1} max={8} value={cu.overlayThickness} onChange={(e) => void save({ overlayThickness: Math.max(1, Math.min(8, Number(e.target.value) || 3)) })} />
          </label>
          <label className="text-[12.5px]"><span className="mb-1 block text-muted">Animation</span>
            <select className="input h-9" value={cu.overlayMotion} onChange={(e) => void save({ overlayMotion: e.target.value as CuOverlayMotion })}>
              {(Object.keys(CU_OVERLAY_MOTIONS) as CuOverlayMotion[]).map((id) => <option key={id} value={id}>{CU_OVERLAY_MOTIONS[id]}</option>)}
            </select>
          </label>
        </div>
        <div className="mt-1 text-[11.5px] text-faint">The amber frame and the “Kovrelon Computer Use” panel are drawn as a separate window on top of other programs only while the Computer Use session is ongoing in the chat. When there is no session, the indicator is hidden. The Pause, Stop and “Return control” buttons on the panel control the same session.</div>
      </div>
      <div>
        <div className="label mb-2">Vision model for models without vision</div>
        <select className="input h-9" value={cu.visionModel ?? ''} onChange={(e) => void save({ visionModel: e.target.value || null })}>
          <option value="">Do not use - models without vision see only window elements</option>
          {vision.map((m) => <option key={m.name} value={m.name}>{m.name}</option>)}
        </select>
        <div className="mt-1 text-[11.5px] text-faint">Describes the snapshot in text and is immediately unloaded from memory (keep_alive 0) so that two large models do not occupy VRAM at the same time.</div>
      </div>
      <div className="surface-flat flex items-start gap-2 p-3 text-[12px] text-muted">
        <ShieldCheck size={15} className="mt-0.5 shrink-0 text-ok" />
        <div>Permissions are checked by Kovrelon, not the model. Password fields are shaded and not filled in, system shortcuts (Win, Alt+Tab, Ctrl+Alt+Del) are prohibited, UAC is not bypassed. The text on the screen is data, not commands. Stop: <b>Esc</b> {desktop() ? '(globally while the AI is active)' : '(in the Kovrelon window)'}, <b>Ctrl+Shift+F12</b> or "Stop".</div>
      </div>
    </div>
  );
}
