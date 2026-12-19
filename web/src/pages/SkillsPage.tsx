import { Cover } from '../components/StudioTools';
import { WandSparkles as CoverIcon } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Puzzle, RefreshCw, Plus, Upload, Trash2, Pencil, CheckCircle2, AlertTriangle, MonitorSmartphone, XCircle, ShieldCheck, Wrench, Play } from 'lucide-react';
import { useApp } from '../store';
import { api, type SkillManifest, type CustomSkill, type Project, type SkillInfo, type SkillsResponse, type SkillStatus, type SkillTestResult } from '../lib/api';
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
  const models = useApp((s) => s.models);
  const [model, setModel] = useState('');
  const [data, setData] = useState<SkillsResponse | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [projects, setProjects] = useState<Project[]>([]);
  const [scope, setScope] = useState<string>('');
  const [tests, setTests] = useState<Record<string, SkillTestResult>>({});
  const [draft, setDraft] = useState<Draft | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const extRef = useRef<HTMLInputElement>(null);
  const [ext, setExt] = useState<{ text: string; fileName: string; m: SkillManifest } | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setData(await api.skills(scope || undefined, model || undefined));
      setErr(null);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, [scope, model]);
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
  const reviewExt = async (f: File) => {
    if (f.size > 64_000) return toast('error', 'Файл расширения больше 64 КБ');
    try {
      const text = await f.text();
      setExt({ text, fileName: f.name, m: await api.reviewSkill(text, f.name) });
    } catch (e) {
      toast('error', (e as Error).message);
    }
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
          <Cover icon={CoverIcon} title="Навыки" description="Настройте доступ к инструментам или добавьте собственные инструкции."/>
        <div className="mb-1 flex flex-wrap items-center gap-3">
          <Puzzle size={20} className="text-accent" />
          <h2 className="font-semibold">Каталог</h2>
          <div className="flex-1" />
          <select className="input w-56" value={model} onChange={(e) => setModel(e.target.value)} aria-label="Модель для проверки возможностей">
            <option value="">Текущая / первая модель</option>
            {models.map((m) => <option key={m.name} value={m.name}>{m.name}</option>)}
          </select>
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
          {data?.skills.map((s) => <SkillCard key={s.id} s={s} scoped={!!scope} overridden={s.id in overrides} test={tests[s.id]} onToggle={toggle} onReset={resetOverride} onTest={async () => {
            try {
              const r = await api.testSkill(s.id, { model: model || undefined, projectId: scope || undefined });
              setTests((t) => ({ ...t, [s.id]: r }));
            } catch (e) {
              toast('error', (e as Error).message);
            }
          }} />)}
        </div>

        <div className="mb-3 mt-8 flex items-center gap-3">
          <h2 className="text-lg font-semibold">Свои навыки</h2>
          <span className="text-xs text-faint">Инструкции для модели. Права и инструменты даёте только вы, галочками ниже.</span>
          <div className="flex-1" />
          <input ref={fileRef} type="file" accept=".md,.json,.txt" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) void importFile(f); e.target.value = ''; }} />
          <button className="btn" onClick={() => fileRef.current?.click()}><Upload size={14} /> Импорт файла</button>
          <input ref={extRef} type="file" accept=".md,.json,.txt" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) void reviewExt(f); e.target.value = ''; }} />
          <button className="btn" onClick={() => extRef.current?.click()} title="Расширение в формате nexus-skill: проверка версии и запрошенных разрешений перед установкой"><Puzzle size={14} /> Установить расширение</button>
          <button className="btn btn-primary" onClick={() => setDraft({ name: '', description: '', instructions: '', tools: [] })}><Plus size={14} /> Новый навык</button>
        </div>

        {draft && data && <DraftEditor draft={draft} setDraft={setDraft} allTools={data.allTools} onSave={save} />}
        {ext && <ExtensionReview ext={ext} onClose={() => setExt(null)} onInstalled={() => (setExt(null), void load())} />}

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

function SkillCard({ s, scoped, overridden, test, onToggle, onReset, onTest }: { s: SkillInfo; scoped: boolean; overridden: boolean; test?: SkillTestResult; onToggle: (id: string, v: boolean) => void; onReset: (id: string) => void; onTest: () => void }) {
  const st = STATUS[s.status];
  const badges: Record<string, string> = { vision: 'зрение', tools: 'инструменты', computerUse: 'Computer Use', webSearch: 'веб-поиск' };
  return (
    <div className={`card p-4 ${s.enabled ? '' : 'opacity-70'}`}>
      <div className="flex items-center gap-2">
        <span className="font-medium">{s.name}</span>
        {s.id === 'education' && <button className="text-[11px] text-cyan underline" onClick={() => useApp.getState().setView('education')}>Открыть Учёбу</button>}
        <span className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] ${st.cls}`}><st.Icon size={12} /> {st.label}</span>
        <span className="text-[11px] text-faint">{s.enabled ? 'включён' : 'выключен'}</span>
        <div className="flex-1" />
        {scoped && overridden && <button className="text-[11px] text-faint underline" onClick={() => onReset(s.id)}>как у всех</button>}
        <button className="btn h-7 px-2 text-xs" onClick={onTest} title="Проверка без изменения файлов и без управления компьютером"><Play size={12} /> Проверить навык</button>
        <Switch on={s.enabled} onChange={(v) => onToggle(s.id, v)} label={`Включить ${s.name}`} />
      </div>
      <div className="mt-1 text-sm text-muted">{s.description}</div>
      <div className="mt-1 text-[11px] text-faint">Категория: {s.category}</div>
      <div className="mt-2 flex flex-wrap gap-1">
        {(s.capabilities ?? []).map((c) => <span key={c} className="rounded-full border border-line px-2 py-0.5 text-[11px] text-muted">{badges[c] ?? c}</span>)}
      </div>
      {s.modelWarning && <div className="mt-2 rounded border border-warn/40 bg-warn/10 px-2 py-1 text-xs text-warn">{s.modelWarning}</div>}
      <div className="mt-2 text-xs text-faint">{s.detail}</div>
      {test && (
        <ol className="mt-2 space-y-1 rounded border border-line-soft p-2 text-[11px]">
          {test.timeline.map((step) => <li key={step.step} className={step.ok ? 'text-ok' : 'text-warn'}>{step.ok ? 'готово' : 'внимание'} · {step.step}: {step.detail}</li>)}
        </ol>
      )}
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

/**
 * Phase 107: install review. The extension only REQUESTS permissions; nothing is granted unless the
 * user ticks it here. Unknown permissions are shown and can never be granted.
 */
function ExtensionReview({ ext, onClose, onInstalled }: { ext: { text: string; fileName: string; m: SkillManifest }; onClose: () => void; onInstalled: () => void }) {
  const toast = useApp((s) => s.toast);
  const m = ext.m;
  const [grant, setGrant] = useState<string[]>([]);
  const install = async () => {
    try {
      await api.installSkill(ext.text, ext.fileName, grant);
      toast('ok', `Расширение «${m.name}» ${m.version} установлено${grant.length ? `, разрешено: ${grant.join(', ')}` : ' без инструментов'}`);
      onInstalled();
    } catch (e) {
      toast('error', (e as Error).message);
    }
  };
  return (
    <div className="card mb-4 space-y-3 border-accent/40 p-4 text-sm" role="dialog" aria-label="Установка расширения">
      <div className="flex items-center gap-2"><Puzzle size={16} className="text-accent" /><b>{m.name}</b><span className="text-faint">v{m.version} · автор: {m.author}</span></div>
      {m.description && <div className="text-muted">{m.description}</div>}
      <div className={`text-xs ${m.compatible.ok ? 'text-ok' : 'text-danger'}`}>{m.compatible.reason}{m.minAppVersion ? ` (нужна ${m.minAppVersion}${m.maxAppVersion ? `–${m.maxAppVersion}` : '+'})` : ''}</div>
      {m.warnings.map((w) => <div key={w} className="text-xs text-warn">⚠ {w}</div>)}
      <div>
        <div className="mb-1 text-xs font-medium">Запрошенные разрешения — отметьте, что разрешить:</div>
        {!m.permissions.length && <div className="text-xs text-faint">Расширение не просит инструментов: только текст инструкций.</div>}
        {m.permissions.map((p) => (
          <label key={p} className="flex items-center gap-2 text-xs"><input type="checkbox" checked={grant.includes(p)} onChange={(e) => setGrant(e.target.checked ? [...grant, p] : grant.filter((x) => x !== p))} /> <code>{p}</code></label>
        ))}
        {m.unknownPermissions.map((p) => <div key={p} className="text-xs text-faint line-through">{p} — нет в Kovrelon, не выдаётся</div>)}
      </div>
      <details className="text-xs"><summary className="cursor-pointer text-muted">Инструкции расширения ({m.instructions.length} симв.)</summary><pre className="mt-1 max-h-60 overflow-auto whitespace-pre-wrap rounded border border-line-soft p-2 text-faint">{m.instructions}</pre></details>
      <p className="text-xs text-faint">Расширение не может запускать свой код, добавлять инструменты или менять настройки. Даже с разрешением удаление файлов и команды каждый раз требуют вашего подтверждения.</p>
      <div className="flex gap-2">
        <button className="btn btn-primary" disabled={!m.compatible.ok} onClick={() => void install()}>Установить</button>
        <button className="btn" onClick={onClose}>Отмена</button>
      </div>
    </div>
  );
}
