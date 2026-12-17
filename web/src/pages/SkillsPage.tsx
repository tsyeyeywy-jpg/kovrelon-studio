import { useCallback, useEffect, useRef, useState } from 'react';
import { Puzzle, RefreshCw, Plus, Upload, Trash2, Pencil, CheckCircle2, AlertTriangle, MonitorSmartphone, XCircle, ShieldCheck, Wrench } from 'lucide-react';
import { useApp } from '../store';
import { api, type CustomSkill, type Project, type SkillInfo, type SkillsResponse, type SkillStatus } from '../lib/api';
import { confirmDialog } from '../components/Dialogs';

const STATUS: Record<SkillStatus, { label: string; cls: string; Icon: typeof CheckCircle2 }> = {
  ready: { label: 'Готов', cls: 'text-ok border-ok/40 bg-ok/10', Icon: CheckCircle2 },
  needs_setup: { label: 'Нужна настройка', cls: 'text-warn border-warn/40 bg-warn/10', Icon: AlertTriangle },
  unavailable: { label: 'Недоступен', cls: 'text-danger border-danger/40 bg-danger/10', Icon: XCircle },
  desktop_only: { label: 'Только в приложении', cls: 'text-cyan border-cyan/40 bg-cyan/10', Icon: MonitorSmartphone },
};

type Draft = { id?: string; name: string; description: string; instructions: string; tools: string[]; ignored?: string[] };

export default function SkillsPage() {
  const { toast } = useApp();
  const [data, setData] = useState<SkillsResponse | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [projects, setProjects] = useState<Project[]>([]);
  const [scope, setScope] = useState<string>('');
  const [draft, setDraft] = useState<Draft | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setData(await api.skills(scope || undefined));
      setErr(null);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, [scope]);
  useEffect(() => void load(), [load]);
  useEffect(() => void api.projects().then((r) => setProjects(r.projects)).catch(() => {}), []);

  const toggle = async (id: string, enabled: boolean) => {
    try {
      await api.setSkill(id, enabled, scope || undefined);
      await load();
    } catch (e) {
      toast('error', (e as Error).message);
    }
  };
  const resetOverride = async (id: string) => {
    await api.setSkill(id, null, scope).catch((e) => toast('error', (e as Error).message));
    await load();
  };

  const save = async () => {
    if (!draft) return;
    try {
      await api.saveCustomSkill({ id: draft.id, name: draft.name.trim(), description: draft.description.trim(), instructions: draft.instructions, tools: draft.tools });
      toast('ok', 'Навык сохранён');
      setDraft(null);
      await load();
    } catch (e) {
      toast('error', (e as Error).message);
    }
  };
  const remove = async (c: CustomSkill) => {
    if (!(await confirmDialog({ title: `Удалить навык «${c.name}»?`, danger: true, okLabel: 'Удалить' }))) return;
    await api.deleteCustomSkill(c.id).catch((e) => toast('error', (e as Error).message));
    await load();
  };
  const importFile = async (f: File) => {
    if (f.size > 64_000) return toast('error', 'Файл навыка больше 64 КБ');
    try {
      const r = await api.importSkill(await f.text(), f.name);
      setDraft({ ...r.skill, tools: [], ignored: r.ignoredTools });
    } catch (e) {
      toast('error', (e as Error).message);
    }
  };

  const overrides = data?.projectOverrides ?? {};
  return (
    <div className="flex-1 overflow-y-auto bg-bg p-6">
      <div className="mx-auto max-w-6xl">
        <div className="mb-1 flex flex-wrap items-center gap-3">
          <Puzzle size={20} className="text-accent" />
          <h1 className="text-xl font-semibold">Навыки</h1>
          <div className="flex-1" />
          <select className="input w-72" value={scope} onChange={(e) => setScope(e.target.value)} aria-label="Где действуют переключатели">
            <option value="">Для всех чатов и проектов</option>
            {projects.map((p) => <option key={p.id} value={p.id}>Только проект: {p.name}</option>)}
          </select>
          <button className="btn" onClick={load} disabled={loading}><RefreshCw size={14} className={loading ? 'animate-spin' : ''} /> Проверить заново</button>
        </div>
        <p className="mb-5 text-sm text-muted">
          Статус считается по тому, что реально есть на этом компьютере: установленные модели и их возможности из Ollama, ffmpeg, whisper, nvidia-smi, вход в GitHub. Выключенный навык убирает свои инструменты из того, что предлагается модели.
        </p>
        {err && <div className="card mb-4 border-danger/40 p-4 text-sm text-danger">{err}</div>}

        <div className="grid gap-3 md:grid-cols-2">
          {data?.skills.map((s) => <SkillCard key={s.id} s={s} scoped={!!scope} overridden={s.id in overrides} onToggle={toggle} onReset={resetOverride} />)}
        </div>

        <div className="mb-3 mt-8 flex items-center gap-3">
          <h2 className="text-lg font-semibold">Свои навыки</h2>
          <span className="text-xs text-faint">Инструкции для модели. Права и инструменты даёте только вы, галочками ниже.</span>
          <div className="flex-1" />
          <input ref={fileRef} type="file" accept=".md,.json,.txt" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) void importFile(f); e.target.value = ''; }} />
          <button className="btn" onClick={() => fileRef.current?.click()}><Upload size={14} /> Импорт файла</button>
          <button className="btn btn-primary" onClick={() => setDraft({ name: '', description: '', instructions: '', tools: [] })}><Plus size={14} /> Новый навык</button>
        </div>

        {draft && data && <DraftEditor draft={draft} setDraft={setDraft} allTools={data.allTools} onSave={save} />}

        <div className="grid gap-3 md:grid-cols-2">
          {data?.custom.map((c) => (
            <div key={c.id} className="card p-4">
              <div className="flex items-center gap-2">
                <Wrench size={15} className="text-cyan" />
                <span className="font-medium">{c.name}</span>
                <div className="flex-1" />
                <Switch on={c.enabled !== false} onChange={(v) => toggle(c.id, v)} label={`Включить ${c.name}`} />
                <button className="icon-btn" title="Изменить" onClick={() => setDraft({ id: c.id, name: c.name, description: c.description, instructions: c.instructions, tools: c.tools })}><Pencil size={14} /></button>
                <button className="icon-btn" title="Удалить" onClick={() => remove(c)}><Trash2 size={14} /></button>
              </div>
              {c.description && <div className="mt-1 text-sm text-muted">{c.description}</div>}
              <div className="mt-2 flex flex-wrap gap-1">
                {c.tools.length ? c.tools.map((t) => <code key={t} className="rounded bg-raised px-1.5 py-0.5 text-[11px]">{t}</code>) : <span className="text-xs text-faint">Без дополнительных инструментов</span>}
              </div>
            </div>
          ))}
          {data && !data.custom.length && !draft && <div className="text-sm text-faint">Своих навыков пока нет.</div>}
        </div>
      </div>
    </div>
  );
}

function SkillCard({ s, scoped, overridden, onToggle, onReset }: { s: SkillInfo; scoped: boolean; overridden: boolean; onToggle: (id: string, v: boolean) => void; onReset: (id: string) => void }) {
  const st = STATUS[s.status];
  return (
    <div className={`card p-4 ${s.enabled ? '' : 'opacity-70'}`}>
      <div className="flex items-center gap-2">
        <span className="font-medium">{s.name}</span>
        <span className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] ${st.cls}`}><st.Icon size={12} /> {st.label}</span>
        <div className="flex-1" />
        {scoped && overridden && <button className="text-[11px] text-faint underline" onClick={() => onReset(s.id)}>как у всех</button>}
        <Switch on={s.enabled} onChange={(v) => onToggle(s.id, v)} label={`Включить ${s.name}`} />
      </div>
      <div className="mt-1 text-sm text-muted">{s.description}</div>
      <div className="mt-2 text-xs text-faint">{s.detail}</div>
      <div className="mt-3 grid gap-2 text-xs sm:grid-cols-2">
        <div>
          <div className="mb-1 text-faint">Где: {s.where}</div>
          {s.requires.length > 0 && <div className="mb-1 text-faint">Нужно: {s.requires.join(', ')}</div>}
          <div className="flex flex-wrap gap-1">{s.tools.map((t) => <code key={t} className="rounded bg-raised px-1.5 py-0.5 text-[11px]">{t}</code>)}</div>
        </div>
        <ul className="space-y-0.5">
          {s.permissions.map((p) => <li key={p} className="flex gap-1.5 text-muted"><ShieldCheck size={12} className="mt-0.5 shrink-0 text-ok" />{p}</li>)}
        </ul>
      </div>
    </div>
  );
}

function DraftEditor({ draft, setDraft, allTools, onSave }: { draft: Draft; setDraft: (d: Draft | null) => void; allTools: string[]; onSave: () => void }) {
  const set = (p: Partial<Draft>) => setDraft({ ...draft, ...p });
  return (
    <div className="card mb-4 space-y-3 p-4">
      {draft.ignored && draft.ignored.length > 0 && (
        <div className="rounded-lg border border-warn/40 bg-warn/10 p-3 text-xs text-warn">
          Файл просил инструменты или права: <b>{draft.ignored.join(', ')}</b>. Они не выданы. Отметьте нужные сами, если доверяете навыку.
        </div>
      )}
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="text-sm">Название<input className="input mt-1 w-full" value={draft.name} maxLength={80} onChange={(e) => set({ name: e.target.value })} /></label>
        <label className="text-sm">Описание<input className="input mt-1 w-full" value={draft.description} maxLength={400} onChange={(e) => set({ description: e.target.value })} /></label>
      </div>
      <label className="block text-sm">Инструкции для модели
        <textarea className="input mt-1 h-40 w-full font-mono text-xs" value={draft.instructions} maxLength={8000} onChange={(e) => set({ instructions: e.target.value })} />
      </label>
      <div>
        <div className="mb-1 text-sm">Разрешённые инструменты <span className="text-xs text-faint">(подтверждения для удаления, команд и правок в проектах остаются)</span></div>
        <div className="flex flex-wrap gap-2">
          {allTools.map((t) => (
            <label key={t} className={`cursor-pointer rounded border px-2 py-1 text-xs ${draft.tools.includes(t) ? 'border-accent bg-accent/15' : 'border-line'}`}>
              <input type="checkbox" className="mr-1 align-middle" checked={draft.tools.includes(t)} onChange={(e) => set({ tools: e.target.checked ? [...draft.tools, t] : draft.tools.filter((x) => x !== t) })} />
              {t}
            </label>
          ))}
        </div>
      </div>
      <div className="flex justify-end gap-2">
        <button className="btn btn-ghost" onClick={() => setDraft(null)}>Отмена</button>
        <button className="btn btn-primary" disabled={!draft.name.trim() || !draft.instructions.trim()} onClick={onSave}>Сохранить</button>
      </div>
    </div>
  );
}

function Switch({ on, onChange, label }: { on: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <button role="switch" aria-checked={on} aria-label={label} onClick={() => onChange(!on)} className={`relative h-5 w-9 rounded-full transition ${on ? 'bg-accent' : 'bg-line'}`}>
      <span className={`absolute top-0.5 h-4 w-4 rounded-full bg-white transition-all ${on ? 'left-[18px]' : 'left-0.5'}`} />
    </button>
  );
}
