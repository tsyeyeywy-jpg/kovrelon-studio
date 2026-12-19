import { Cover, NativePanel } from '../components/StudioTools';
import { lazy, Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import { Folder, FolderOpen, FileText, ChevronRight, Plus, X, Search, Save, RefreshCw, Trash2, ArrowUp, HardDrive, Brain, History, TerminalSquare, Eye, GitCompare, RotateCcw, FolderPlus, ExternalLink, Network } from 'lucide-react';
import { api, type ProjectRoot, type Job, type FileHit, type FileData, type FileVersion, type IndexSummary, type Project, type SymbolHit, type TreeEntry, type WsRef } from '../lib/api';
import { desktop } from '../lib/desktop';
import { TerminalPanel } from '../components/TerminalPanel';
import { useApp } from '../store';
import { relTime } from '../lib/format';
import { confirmDialog } from '../components/Dialogs';
import { Resizer, usePanelWidth } from '../components/Resizer';

const CodeEditor = lazy(() => import('../components/editor/CodeEditor').then((m) => ({ default: m.CodeEditor })));
const AgentPanel = lazy(() => import('../components/AgentPanel'));
const ReviewDiff = lazy(() => import('../components/editor/ReviewDiff').then((m) => ({ default: m.ReviewDiff })));

export default function ProjectsPage() {
  const toast = useApp((s) => s.toast);
  const [list, setList] = useState<Project[]>([]);
  const [cur, setCur] = useState<Project | null>(null);
  const [picker, setPicker] = useState(false);
  const [creating, setCreating] = useState(false);
  const refresh = useCallback(() => api.projects().then((r) => setList(r.projects)).catch((e) => toast('error', e.message)), [toast]);
  useEffect(() => void refresh(), [refresh]);
  const target = useApp((s) => s.projectTarget);
  const openInProject = useApp((s) => s.openInProject);
  const [initialFile, setInitialFile] = useState<string | undefined>();
  useEffect(() => {
    if (!target) return;
    openInProject(null);
    api.openProject(target.projectId).then((p) => { setInitialFile(target.path); setCur(p); }).catch((e) => toast('error', (e as Error).message));
  }, [target, openInProject, toast]);
  const open = async (p: Project) => {
    setCur(await api.openProject(p.id));
  };
  const add = async (path: string) => {
    try {
      const p = await api.addProject(path);
      setPicker(false);
      await refresh();
      setCur(p);
    } catch (e) {
      toast('error', (e as Error).message);
    }
  };
  if (cur) return <Workspace key={cur.id} project={cur} initialFile={initialFile} onClose={() => (setCur(null), setInitialFile(undefined), refresh())} onUpdate={setCur} />;
  return (
    <div className="flex-1 overflow-y-auto bg-bg p-6">
      <div className="mx-auto max-w-5xl">
          <Cover icon={FolderPlus} title="Проекты" description="Редактор, поиск по коду, история правок и запуск тестов."/>
          <NativePanel kind="tests"/>
        <div className="mb-4 flex items-center gap-3">
          <h2 className="font-semibold">Рабочие папки</h2>
          <div className="flex-1" />
          <button className="btn" onClick={() => setCreating(true)}><FolderPlus size={14} /> Новый проект</button>
          <button className="btn btn-primary" onClick={async () => {
            const d = desktop();
            if (d) { const p = await d.pickFolder().catch(() => null); if (p) void add(p); }
            else setPicker(true);
          }}><Plus size={14} /> Открыть папку</button>
        </div>
        <p className="mb-4 text-sm text-muted">Откройте проект и добавьте нужные папки. Редактор и агент работают во включённых папках.</p>
        {list.length === 0 && <div className="card p-6 text-center text-sm text-faint">Нет проектов. Откройте папку с кодом, например D:\Projects\CognacEngine.</div>}
        <div className="space-y-1.5">
          {list.map((p) => (
            <div key={p.id} className="card flex items-center gap-3 px-4 py-3">
              <button className="flex min-w-0 flex-1 items-center gap-3 text-left" onClick={() => open(p)}>
                <FolderOpen size={18} className={p.exists ? 'text-accent' : 'text-faint'} />
                <span className="min-w-0">
                  <span className="block truncate font-medium">{p.name}</span>
                  <span className="block truncate text-xs text-faint">{p.roots.map((r) => r.name).join(' · ') || 'Нет папок'} · {p.roots.filter((r) => r.enabled).length} в работе</span>
                </span>
              </button>
              <span className="text-xs text-faint">{relTime(p.openedAt, 'ru')}</span>
              <button className="icon-btn" title="Убрать из списка (файлы не удаляются)" onClick={async () => (await api.removeProject(p.id), refresh())}><X size={14} /></button>
            </div>
          ))}
        </div>
      </div>
      {picker && <FolderPicker onPick={(p) => void add(Array.isArray(p) ? p[0]! : p)} onClose={() => setPicker(false)} />}
      {creating && <NewProjectDialog onClose={() => setCreating(false)} onCreated={async (p) => (setCreating(false), await refresh(), setCur(p))} />}
    </div>
  );
}

function FolderPicker({ onPick, onClose, multi = false }: { onPick: (p: string | string[]) => void; onClose: () => void; multi?: boolean }) {
  const [d, setD] = useState<Awaited<ReturnType<typeof api.browse>> | null>(null);
  const [manual, setManual] = useState('');
  const [picked, setPicked] = useState<string[]>([]);
  const go = (p?: string) => api.browse(p).then(setD).catch(() => {});
  useEffect(() => void go(), []);
  const toggle = (p: string) => setPicked((xs) => xs.includes(p) ? xs.filter((x) => x !== p) : [...xs, p]);
  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/60 p-6" role="dialog" aria-modal="true" aria-label={multi ? 'Выбор папок' : 'Выбор папки'} onClick={onClose}>
      <div className="flex h-[70vh] w-full max-w-xl flex-col rounded-xl border border-line bg-panel shadow-2xl" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center gap-2 border-b border-line px-4 py-3">
          <div className="flex-1 truncate text-sm font-medium">{d?.path || 'Диски'}</div>
          <button className="icon-btn" onClick={onClose} aria-label="Закрыть"><X size={15} /></button>
        </div>
        <div className="flex-1 overflow-y-auto p-2">
          {d?.parent !== null && d?.parent !== undefined && (
            <button className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-sm text-muted hover:bg-hover" onClick={() => go(d.parent || undefined)}><ArrowUp size={14} /> ..</button>
          )}
          {d?.dirs.map((x) => (
            <div key={x.path} className="flex items-center gap-1">
              {multi && d.path && <input type="checkbox" aria-label={`Выбрать ${x.name}`} checked={picked.includes(x.path)} onChange={() => toggle(x.path)} />}
              <button className="flex min-w-0 flex-1 items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm hover:bg-hover" onClick={() => go(x.path)}>
                {d.path ? <Folder size={14} className="text-accent" /> : <HardDrive size={14} />} {x.name}
              </button>
            </div>
          ))}
        </div>
        <div className="space-y-2 border-t border-line p-3">
          <div className="flex gap-2">
            <input className="input flex-1" placeholder="или вставьте путь: D:\Projects\MyGame" value={manual} onChange={(e) => setManual(e.target.value)} />
            <button className="btn" disabled={!manual.trim()} onClick={() => onPick(multi ? [...picked, manual.trim()] : manual.trim())}>Открыть</button>
          </div>
          {multi && <div className="text-xs text-faint">Отмечено папок: {picked.length}</div>}
          <button className="btn btn-primary w-full justify-center" disabled={multi ? !picked.length && !d?.path : !d?.path} onClick={() => {
            if (multi) onPick(picked.length ? picked : d?.path ? [d.path] : []);
            else if (d?.path) onPick(d.path);
          }}>{multi ? 'Добавить выбранные папки' : 'Выбрать папку'}</button>
        </div>
      </div>
    </div>
  );
}

function label(project: Project, key: string) {
  const root = project.roots.find((r) => key.startsWith(r.id + ':'));
  return root ? `[${root.name}] ${key.slice(root.id.length + 1)}` : key;
}
interface Tab {
  path: string;
  content: string;
  saved: FileData;
  /** An earlier version shown side by side for review (per-block revert). */
  compare?: { id: string; label: string; content: string };
}

function Workspace({ project, initialFile, onClose, onUpdate }: { project: Project; initialFile?: string; onClose: () => void; onUpdate: (p: Project) => void }) {
  const toast = useApp((s) => s.toast);
  const [tabs, setTabs] = useState<Tab[]>([]);
  const [active, setActive] = useState<string | null>(null);
  const [side, setSide] = useState<'files' | 'search' | 'index' | 'memory' | 'history'>('files');
  const [term, setTerm] = useState(false);
  const openPreview = useApp((s) => s.openPreview);
  const ws: WsRef = useMemo(() => ({ kind: 'project', id: project.id }), [project.id]);
  const [treeNonce, setTreeNonce] = useState(0);
  const [leftW, setLeftW] = usePanelWidth('proj-left', 260, 180, 480);
  const [rightW, setRightW] = usePanelWidth('proj-right', 400, 300, 720);
  const [picker, setPicker] = useState(false);
  const [selected, setSelected] = useState<string[]>([]);
  const [job, setJob] = useState<Job | null>(null);
  const [indexFiles, setIndexFiles] = useState(0);
  const [dropOn, setDropOn] = useState(false);
  const enabled = project.roots.filter((r) => r.enabled);
  const busy = job?.status === 'queued' || job?.status === 'running';
  const fail = (e: Error) => toast('error', e.message);
  useEffect(() => {
    if (!busy || !job) return;
    const timer = setTimeout(() => void api.job(job.id).then(async (next) => {
      setJob(next);
      if (next.status === 'done') {
        onUpdate(await api.openProject(project.id));
        toast('ok', 'Анализ сохранён в памяти проекта');
      } else if (next.error) toast('error', next.error);
    }).catch((e) => { setJob(null); fail(e); }), 350);
    return () => clearTimeout(timer);
  }, [job, busy, project.id]);
  useEffect(() => { void api.activeFile(project.id, active).catch(() => {}); }, [project.id, active, project.roots]);
  const add = (path: string | string[]) => {
    setPicker(false);
    const paths = (Array.isArray(path) ? path : [path]).map((p) => p.trim()).filter(Boolean);
    if (!paths.length) return;
    void (paths.length === 1 ? api.addRoot(project.id, paths[0]!) : api.addRoots(project.id, paths)).then(onUpdate).catch(fail);
  };
  useEffect(() => { void api.projectIndex(project.id).then((s) => setIndexFiles(s.files)).catch(() => setIndexFiles(0)); }, [project.id, project.roots, treeNonce]);
  const dropFolders = async (files: FileList) => {
    const d = desktop();
    const paths: string[] = [];
    for (const file of [...files]) {
      const p = d?.pathForFile ? await d.pathForFile(file).catch(() => null) : ((file as File & { path?: string }).path ?? null);
      if (p) paths.push(p);
    }
    if (paths.length) add(paths);
    else toast('error', 'Перетащите папки из проводника. В браузере без приложения путь к папке недоступен.');
  };
  const changeRoot = async (root: ProjectRoot, remove: boolean) => {
    const belongs = (key: string) => key.startsWith(root.id + ':');
    const closing = tabs.filter((t) => belongs(t.path));
    const dirty = closing.some((t) => t.saved.content !== t.content);
    if ((remove || dirty) && !await confirmDialog({
      title: `${remove ? 'Удалить из проекта' : 'Отключить'} «${root.name}»?`,
      body: 'Файлы на диске сохранятся.' + (dirty ? ' Несохранённые правки в открытых вкладках будут потеряны.' : ''),
      danger: true, okLabel: remove ? 'Убрать папку' : 'Отключить',
    })) return;
    try {
      const next = await (remove ? api.removeRoot(project.id, root.id) : api.toggleRoot(project.id, root.id, !root.enabled));
      onUpdate(next);
      setSelected((items) => items.filter((p) => !belongs(p)));
      setTabs((items) => items.filter((t) => !belongs(t.path)));
      if (active && belongs(active)) setActive(null);
      if (closing.length) void import('../components/editor/CodeEditor').then((m) => closing.forEach((t) => m.disposeModel(t.path)));
      setTreeNonce((n) => n + 1);
    } catch (e) { fail(e as Error); }
  };
  const tab = tabs.find((t) => t.path === active) ?? null;

  const openFile = async (path: string) => {
    if (tabs.some((t) => t.path === path)) return setActive(path);
    try {
      const f = await api.readFile(project.id, path);
      const key = `${f.rootId}:${f.relativePath}`;
      setTabs((t) => t.some((x) => x.path === key) ? t : [...t, { path: key, content: f.content, saved: f }]);
      setActive(key);
    } catch (e) {
      toast('error', (e as Error).message);
    }
  };
  const save = async (t: Tab | null = tab) => {
    if (!t) return;
    try {
      const r = await api.writeFile(project.id, t.path, t.content, t.saved.sha256);
      setTabs((ts) => ts.map((x) => (x.path === t.path ? { ...x, saved: { ...r, content: t.content } } : x)));
      toast('ok', `Сохранено: ${label(project, t.path)}`);
    } catch (e) {
      const err = e as Error & { status?: number };
      if (err.status === 409) {
        const reload = await confirmDialog({ title: 'Файл изменён на диске', body: `${label(project, t.path)} изменился после открытия (возможно, агентом или другой программой). Загрузить версию с диска? Ваши несохранённые правки будут потеряны. «Отмена» — оставить ваши правки, ничего не сохраняя.`, okLabel: 'Загрузить с диска' });
        if (reload) await reloadTab(t.path);
      } else toast('error', err.message);
    }
  };
  const reloadTab = async (path: string) => {
    const f = await api.readFile(project.id, path).catch(() => null);
    if (f) setTabs((ts) => ts.map((x) => (x.path === path ? { path, content: f.content, saved: f } : x)));
    else setTabs((ts) => ts.filter((x) => x.path !== path));
  };
  const closeTab = async (path: string) => {
    const t = tabs.find((x) => x.path === path);
    if (t && t.content !== t.saved.content && !(await confirmDialog({ title: `Закрыть ${label(project, path)}?`, body: 'Несохранённые изменения будут потеряны.', danger: true, okLabel: 'Закрыть' }))) return;
    const rest = tabs.filter((x) => x.path !== path);
    setTabs(rest);
    if (active === path) setActive(rest.at(-1)?.path ?? null);
    import('../components/editor/CodeEditor').then((m) => m.disposeModel(path));
  };
  useEffect(() => {
    if (initialFile) void openFile(initialFile);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialFile]);
  /** Open the file (if needed) and compare it with an earlier version. */
  const compareWith = async (v: FileVersion) => {
    if (enabled.length === 1 && !v.path.startsWith(enabled[0].id + ':')) v = { ...v, path: `${enabled[0].id}:${v.path}` };
    try {
      const ver = await api.wsVersion(ws, v.id);
      if (ver.binary) return toast('error', 'Двоичный файл: сравнение недоступно');
      if (!tabs.some((t) => t.path === v.path)) await openFile(v.path);
      setTabs((ts) => ts.map((x) => (x.path === v.path ? { ...x, compare: { id: v.id, label: versionLabel(v), content: ver.content ?? '' } } : x)));
      setActive(v.path);
    } catch (e) {
      toast('error', (e as Error).message);
    }
  };
  /** After the agent changed files: refresh the tree and clean (unmodified) open tabs. */
  const onAgentChanged = useCallback(
    (paths: string[]) => {
      setTreeNonce((n) => n + 1);
      setTabs((ts) => {
        for (const t of ts) if ((paths.includes(t.path) || paths.includes(t.saved.relativePath ?? '')) && t.content === t.saved.content) void reloadTab(t.path);
        return ts;
      });
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [project.id],
  );

  return (
    <div className="flex min-w-0 flex-1">
      {picker && <FolderPicker multi onPick={add} onClose={() => setPicker(false)} />}
      <aside style={{ width: leftW }} className={`flex shrink-0 flex-col border-r border-line bg-panel ${dropOn ? 'ring-2 ring-accent' : ''}`}
        onDragOver={(e) => { e.preventDefault(); setDropOn(true); }}
        onDragLeave={() => setDropOn(false)}
        onDrop={(e) => { e.preventDefault(); setDropOn(false); void dropFolders(e.dataTransfer.files); }}>
        <div className="flex items-center gap-1 border-b border-line px-2 py-2">
          <button className="icon-btn" onClick={onClose} title="Все проекты"><ArrowUp size={14} /></button>
          <div className="min-w-0 flex-1 truncate text-sm font-medium" title={project.root}>{project.name}</div>
          <button className={`icon-btn ${side === 'files' ? 'text-accent' : ''}`} onClick={() => setSide('files')} title="Файлы"><Folder size={14} /></button>
          <button className={`icon-btn ${side === 'search' ? 'text-accent' : ''}`} onClick={() => setSide('search')} title="Поиск"><Search size={14} /></button>
          <button className={`icon-btn ${side === 'index' ? 'text-accent' : ''}`} onClick={() => setSide('index')} title="Индекс проекта: символы и зависимости"><Network size={14} /></button>
          <button className={`icon-btn ${side === 'history' ? 'text-accent' : ''}`} onClick={() => setSide('history')} title="История файлов и изменения ИИ"><History size={14} /></button>
          <button className={`icon-btn ${side === 'memory' ? 'text-accent' : ''}`} onClick={() => setSide('memory')} title="Память проекта"><Brain size={14} /></button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto p-1 text-[12.5px]">
          {side === 'files' && <>
            <div className="mb-2 space-y-1 border-b border-line-soft p-1.5">
              <button className="btn w-full justify-center text-xs" disabled={busy} onClick={async () => {
                const d = desktop();
                if (!d) return setPicker(true);
                const paths = d.pickFolders ? await d.pickFolders('Добавить папки').catch(fail) : [];
                if (paths?.length) add(paths);
                else if (!d.pickFolders) {
                  const path = await d.pickFolder().catch(fail);
                  if (path) add(path);
                }
              }}><FolderPlus size={13} /> Добавить папки</button>
              <div className="text-[11px] text-muted">Включено папок: {enabled.length} · файлов в индексе: {indexFiles}</div>
              {busy && job ? <div role="status">
                <progress className="w-full" value={job.progress} max={1} />
                <div className="break-words text-xs">{job.message}</div>
                <button className="btn btn-ghost" onClick={() => api.cancelJob(job.id).catch(fail)}>Отменить</button>
              </div> : <button className="btn btn-ghost w-full justify-center text-xs" disabled={!enabled.length} onClick={() => api.analyzeWorkspace(project.id).then(setJob).catch(fail)}><Network size={13} /> Анализ рабочей области</button>}
              <div className="text-[11px] text-muted">Отметьте файлы, логи или папки для контекста · {selected.length}</div>
            </div>
            {project.roots.map((r) => (
              <div key={r.id} className="mb-1 border-b border-line-soft pb-1">
                <div className="rounded bg-raised px-1.5 py-0.5">
                  <div className="flex items-center gap-1.5">
                    <input type="checkbox" aria-label={`Включить ${r.name}`} checked={r.enabled} disabled={busy} onChange={() => changeRoot(r, false)} />
                    <span className="min-w-0 flex-1 truncate font-medium" title={r.path}>{r.name}</span>
                    <button className="icon-btn" title="Убрать папку из проекта" disabled={busy} onClick={() => changeRoot(r, true)}><X size={13} /></button>
                  </div>
                  <div className="truncate pl-5 text-[10px] text-faint" title={r.path}>{r.path}</div>
                </div>
                {r.enabled && <Tree key={treeNonce} projectId={project.id} path={`${r.id}:.`} depth={0} onOpen={openFile} active={active}
                  selected={selected} toggle={(p) => setSelected((xs) => xs.includes(p) ? xs.filter((x) => x !== p) : [...xs, p].slice(0, 64))} />}
              </div>
            ))}
          </>}
          {side === 'search' && <SearchPane key={treeNonce} projectId={project.id} onOpen={openFile} />}
          {side === 'index' && <IndexPane key={treeNonce} project={project} projectId={project.id} active={enabled.length === 1 ? tab?.saved.relativePath ?? null : active} onOpen={openFile} />}
          {side === 'memory' && <MemoryPane project={project} onUpdate={onUpdate} />}
          {side === 'history' && <HistoryPane key={treeNonce} project={project} ws={ws} active={active} nonce={treeNonce} onOpen={openFile} onCompare={compareWith} onRestored={(p) => (setTreeNonce((n) => n + 1), void reloadTab(p))} />}
        </div>
      </aside>
      <Resizer side="left" width={leftW} setWidth={setLeftW} label="Ширина дерева файлов" />
      <section className="flex min-w-0 flex-1 flex-col bg-bg">
        <div className="flex h-9 shrink-0 items-end gap-px overflow-x-auto border-b border-line bg-panel px-1">
          {tabs.map((t) => (
            <div key={t.path} className={`group flex h-8 items-center gap-1.5 rounded-t-md px-3 text-xs ${t.path === active ? 'bg-bg text-text' : 'text-muted hover:text-text'}`}>
              <button onClick={() => setActive(t.path)} title={label(project, t.path)} className="max-w-[200px] truncate">[{t.saved.rootName}] {t.saved.relativePath?.split('/').pop()}</button>
              {t.content !== t.saved.content && <span className="h-1.5 w-1.5 rounded-full bg-accent" title="Не сохранено" />}
              <button className="opacity-50 hover:opacity-100" onClick={() => closeTab(t.path)} aria-label="Закрыть"><X size={11} /></button>
            </div>
          ))}
          <div className="flex-1" />
          <button className={`icon-btn mb-1 ${term ? 'text-accent' : ''}`} onClick={() => setTerm((v) => !v)} title="Терминал"><TerminalSquare size={13} /></button>
          {tab && (
            <div className="flex items-center gap-1 pb-1">
              {/\.(html?|md|markdown|svg|png|jpe?g|gif|webp|pdf)$/i.test(tab.path) && <button className="icon-btn" onClick={() => openPreview({ ws, path: tab.path, mode: /\.html?$/i.test(tab.path) ? 'run' : 'view' })} title="Предпросмотр (сохранённая версия)"><Eye size={13} /></button>}
              <button className={`icon-btn ${tab.compare ? 'text-accent' : ''}`} onClick={() => (tab.compare ? setTabs((ts) => ts.map((x) => (x.path === tab.path ? { ...x, compare: undefined } : x))) : setSide('history'))} title={tab.compare ? 'Закрыть сравнение' : 'Сравнить с прошлой версией'}><GitCompare size={13} /></button>
              <button className="icon-btn" onClick={() => api.wsReveal(ws, tab.path).catch((e) => toast('error', e.message))} title="Показать в проводнике"><ExternalLink size={13} /></button>
              <button className="icon-btn" onClick={() => reloadTab(tab.path)} title="Перечитать с диска"><RefreshCw size={13} /></button>
              <button className="btn" disabled={tab.content === tab.saved.content} onClick={() => save()} title="Ctrl+S"><Save size={13} /> Сохранить</button>
            </div>
          )}
        </div>
        <div className="min-h-0 flex-1">
          {tab?.compare ? (
            <Suspense fallback={<div className="p-4 text-xs text-faint">Загрузка сравнения…</div>}>
              <div className="flex h-full flex-col">
                <div className="flex items-center gap-2 border-b border-line bg-raised px-3 py-1 text-xs">
                  <span className="text-faint">Слева: {tab.compare.label}</span><span className="text-faint">·</span><span>Справа: текущий текст (можно править)</span>
                  <div className="flex-1" />
                  <button className="btn btn-ghost py-0.5" onClick={() => setTabs((ts) => ts.map((x) => (x.path === tab.path ? { ...x, content: tab.compare!.content } : x)))}><RotateCcw size={12} /> Вернуть всё к левой</button>
                  <button className="btn py-0.5" onClick={() => setTabs((ts) => ts.map((x) => (x.path === tab.path ? { ...x, compare: undefined } : x)))}>Готово</button>
                </div>
                <div className="min-h-0 flex-1">
                  <ReviewDiff key={`${tab.path}:${tab.compare.id}:${tab.content === tab.compare.content ? 'same' : ''}`} path={tab.path} before={tab.compare.content} after={tab.content} onChange={(v) => setTabs((ts) => ts.map((x) => (x.path === tab.path ? { ...x, content: v } : x)))} />
                </div>
              </div>
            </Suspense>
          ) : tab ? (
            <Suspense fallback={<div className="p-4 text-xs text-faint">Загрузка редактора…</div>}>
              <CodeEditor path={tab.path} value={tab.content} onChange={(v) => setTabs((ts) => ts.map((x) => (x.path === tab.path ? { ...x, content: v } : x)))} onSave={() => save(tabsRef(tabs, tab.path))} />
            </Suspense>
          ) : (
            <div className="grid h-full place-items-center text-sm text-faint">Откройте файл слева или дайте задачу агенту справа</div>
          )}
        </div>
        {term && <TerminalPanel ws={{ ...ws, rootId: tab?.saved.rootId ?? enabled[0]?.id }} roots={enabled} />}
      </section>
      <Resizer side="right" width={rightW} setWidth={setRightW} label="Ширина панели агента" />
      <aside style={{ width: rightW }} className="flex shrink-0 flex-col border-l border-line bg-panel">
        <Suspense fallback={null}>
          <AgentPanel project={project} selected={selected} openFiles={[...(active ? [active] : []), ...tabs.filter((t) => t.path !== active).map((t) => t.path)].slice(0, 64)} onUpdate={onUpdate} onChanged={onAgentChanged} onOpenFile={openFile} />
        </Suspense>
      </aside>
    </div>
  );
}
const tabsRef = (tabs: Tab[], p: string) => tabs.find((t) => t.path === p) ?? null;

function Tree({ projectId, path, depth, onOpen, active, selected, toggle }: { selected: string[]; toggle: (p: string) => void; projectId: string; path: string; depth: number; onOpen: (p: string) => void; active: string | null }) {
  const [entries, setEntries] = useState<TreeEntry[] | null>(null);
  const [open, setOpen] = useState<Set<string>>(new Set());
  useEffect(() => {
    api.tree(projectId, path, 1).then((r) => setEntries(r.entries.map((e) => ({ ...e, path: `${e.rootId}:${e.relativePath}` }))), () => setEntries([]));
  }, [projectId, path]);
  if (!entries) return <div className="px-2 py-1 text-faint" style={{ paddingLeft: 8 + depth * 12 }}>…</div>;
  return (
    <>
      {entries.map((e) => {
        const name = e.relativePath?.split('/').pop();
        const isOpen = open.has(e.path);
        return (
          <div key={e.path}>
            <div className="flex items-center gap-1">
            <input className="ml-1 h-3 w-3" type="checkbox" aria-label={`В контекст [${e.rootName}] ${e.relativePath}`} checked={selected.includes(e.path)} onChange={() => toggle(e.path)} />
            <button
              className={`flex w-full items-center gap-1 truncate rounded px-1 py-0.5 text-left hover:bg-hover ${active === e.path ? 'bg-hover text-text' : 'text-muted'}`}
              style={{ paddingLeft: 4 + depth * 12 }}
              onClick={() => (e.type === 'dir' ? setOpen((s) => (s.has(e.path) ? (s.delete(e.path), new Set(s)) : new Set(s.add(e.path)))) : onOpen(e.path))}
              title={`[${e.rootName}] ${e.relativePath}`}
            >
              {e.type === 'dir' ? <ChevronRight size={12} className={`shrink-0 ${isOpen ? 'rotate-90' : ''}`} /> : <span className="w-3 shrink-0" />}
              {e.type === 'dir' ? <Folder size={13} className="shrink-0 text-accent/80" /> : <FileText size={13} className="shrink-0 text-faint" />}
              <span className="truncate">{name}</span>
            </button>
            </div>
            {e.type === 'dir' && isOpen && <Tree selected={selected} toggle={toggle} projectId={projectId} path={e.path} depth={depth + 1} onOpen={onOpen} active={active} />}
          </div>
        );
      })}
    </>
  );
}

function SearchPane({ projectId, onOpen }: { projectId: string; onOpen: (p: string) => void }) {
  const [q, setQ] = useState('');
  const [glob, setGlob] = useState('');
  const [hits, setHits] = useState<FileHit[] | null>(null);
  const [busy, setBusy] = useState(false);
  const run = async () => {
    if (!q.trim()) return;
    setBusy(true);
    setHits((await api.searchProject(projectId, q, glob || undefined).catch(() => ({ hits: [] }))).hits);
    setBusy(false);
  };
  const grouped = useMemo(() => {
    const m = new Map<string, FileHit[]>();
    for (const h of hits ?? []) m.set(h.path, [...(m.get(h.path) ?? []), h]);
    return [...m];
  }, [hits]);
  return (
    <div className="space-y-1.5 p-1">
      <input className="input w-full" placeholder="Имя файла или текст" value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && run()} />
      <input className="input w-full" placeholder="Фильтр, например *.cpp" value={glob} onChange={(e) => setGlob(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && run()} />
      {busy && <div className="text-faint">Поиск…</div>}
      {hits && !busy && <div className="text-faint">{hits.length ? `${hits.length} совпадений` : 'Ничего не найдено'}</div>}
      {grouped.map(([p, hs]) => (
        <div key={p}>
          <div className="truncate font-medium text-muted" title={hs[0].relativePath}>[{hs[0].rootName}] {hs[0].relativePath}</div>
          {hs.map((h) => (
            <button key={h.line} className="block w-full truncate rounded px-2 py-0.5 text-left text-faint hover:bg-hover" onClick={() => onOpen(p)}>
              <span className="text-accent">{h.line || ''}</span> {h.text.trim()}
            </button>
          ))}
        </div>
      ))}
    </div>
  );
}

function MemoryPane({ project, onUpdate }: { project: Project; onUpdate: (p: Project) => void }) {
  const toast = useApp((s) => s.toast);
  const [text, setText] = useState(project.settings.memory ?? '');
  const dirty = text !== (project.settings.memory ?? '');
  return (
    <div className="flex h-full flex-col gap-2 p-1">
      <label className="text-xs text-muted">Лимит контекста проекта в чате
        <input type="number" className="input mt-1 w-full" min={512} max={64000} defaultValue={project.settings.contextLimit ?? 8000}
          onBlur={(e) => {
            const contextLimit = Math.max(512, Math.min(64000, Math.floor(Number(e.target.value) || 8000)));
            e.target.value = String(contextLimit);
            void api.updateProject(project.id, { settings: { ...project.settings, contextLimit } }).then(onUpdate).catch((err) => toast('error', err.message));
          }} />
      </label>
      <p className="text-[11px] text-faint">Заметки проекта: соглашения, архитектура, команды сборки. Агент видит их в начале каждой задачи (если «Память» включена). Хранятся локально в базе Kovrelon.</p>
      {project.analysis && <details open className="max-h-[45%] overflow-y-auto rounded border border-line p-2"><summary className="cursor-pointer font-medium">Анализ рабочей области</summary><pre className="mt-2 whitespace-pre-wrap break-words text-xs text-muted">{project.analysis}</pre></details>}
      <textarea className="input min-h-0 flex-1 font-mono text-[12px]" value={text} maxLength={20000} onChange={(e) => setText(e.target.value)} placeholder={'Например:\n- C++20, DirectX 12, CMake\n- Сборка: cmake --build build --config Release\n- Не трогать ThirdParty/'} />
      <div className="flex gap-2">
        <button className="btn btn-primary" disabled={!dirty} onClick={async () => { onUpdate(await api.updateProject(project.id, { settings: { ...project.settings, memory: text } })); toast('ok', 'Память проекта сохранена'); }}><Save size={13} /> Сохранить</button>
        <button className="btn" disabled={!text} onClick={() => setText('')}><Trash2 size={13} /> Очистить</button>
      </div>
    </div>
  );
}

const SOURCE: Record<FileVersion['source'], string> = { ai: 'до правки ИИ', editor: 'до сохранения в редакторе', restore: 'до восстановления', user: 'вручную' };
function versionLabel(v: FileVersion) {
  return `${SOURCE[v.source]}${v.label ? ` (${v.label})` : ''}, ${new Date(v.createdAt).toLocaleString()}${v.exists ? '' : ' — файла не было'}`;
}

/** File history: every version saved before an AI edit, an editor save or a restore. */
function HistoryPane({ project, ws, active, nonce, onOpen, onCompare, onRestored }: { project: Project; ws: WsRef; active: string | null; nonce: number; onOpen: (p: string) => void; onCompare: (v: FileVersion) => void; onRestored: (p: string) => void }) {
  const toast = useApp((s) => s.toast);
  const [files, setFiles] = useState<{ path: string; versions: number; lastAt: number }[]>([]);
  const [sel, setSel] = useState<string | null>(active);
  const [versions, setVersions] = useState<FileVersion[]>([]);
  useEffect(() => void api.wsHistoryFiles(ws).then((r) => setFiles(r.files)).catch(() => {}), [ws, nonce]);
  useEffect(() => setSel(active), [active]);
  useEffect(() => {
    if (!sel) return setVersions([]);
    api.wsHistory(ws, sel).then((r) => setVersions(r.versions)).catch(() => setVersions([]));
  }, [ws, sel, nonce]);
  const restore = async (v: FileVersion) => {
    if (!(await confirmDialog({ title: `Восстановить ${v.path}?`, body: `Файл станет таким, каким был ${versionLabel(v)}. Текущее содержимое сохранится в истории, его можно будет вернуть.`, okLabel: 'Восстановить' }))) return;
    try {
      const r = await api.wsRestore(ws, v.id);
      toast('ok', r.deleted ? `${v.path}: удалён (в той версии файла не было)` : `${v.path}: восстановлен`);
      const only = project.roots.filter((r) => r.enabled);
      onRestored(only.length === 1 ? `${only[0].id}:${v.path}` : v.path);
    } catch (e) {
      toast('error', (e as Error).message);
    }
  };
  return (
    <div className="space-y-2 p-1">
      <p className="text-[11px] text-faint">Перед каждой правкой ИИ и каждым сохранением прежняя версия файла сохраняется здесь (до 50 версий на файл).</p>
      {!files.length && <div className="text-xs text-faint">Изменений пока не было.</div>}
      <div className="space-y-0.5">
        {files.map((f) => (
          <button key={f.path} onClick={() => setSel(f.path)} className={`flex w-full items-center gap-1.5 rounded px-1.5 py-1 text-left ${sel === f.path ? 'bg-hover text-text' : 'text-muted hover:bg-hover/60'}`}>
            <FileText size={12} className="shrink-0" /><span className="min-w-0 flex-1 truncate">{label(project, f.path)}</span><span className="text-[10px] text-faint">{f.versions}</span>
          </button>
        ))}
      </div>
      {sel && (
        <div className="border-t border-line pt-2">
          <div className="mb-1 flex items-center gap-1 text-xs font-medium"><span className="min-w-0 flex-1 truncate">{label(project, sel)}</span><button className="icon-btn" onClick={() => onOpen(sel)} title="Открыть"><FileText size={12} /></button></div>
          {!versions.length && <div className="text-[11px] text-faint">Для этого файла версий нет.</div>}
          {versions.map((v) => (
            <div key={v.id} className="mb-1 rounded border border-line-soft p-1.5 text-[11px]">
              <div className={v.source === 'ai' ? 'text-accent' : 'text-muted'}>{SOURCE[v.source]}{v.label ? ` · ${v.label}` : ''}</div>
              <div className="text-faint">{new Date(v.createdAt).toLocaleString()} · {v.exists ? `${v.size ?? 0} байт` : 'файла не было'}</div>
              <div className="mt-1 flex gap-1">
                {v.exists && <button className="btn btn-ghost px-1.5 py-0.5 text-[11px]" onClick={() => onCompare(v)}><GitCompare size={11} /> Сравнить</button>}
                <button className="btn btn-ghost px-1.5 py-0.5 text-[11px]" onClick={() => restore(v)}><RotateCcw size={11} /> Восстановить</button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/** New project from a template, in a folder you choose. */
function NewProjectDialog({ onClose, onCreated }: { onClose: () => void; onCreated: (p: Project) => void }) {
  const toast = useApp((s) => s.toast);
  const [parent, setParent] = useState('');
  const [name, setName] = useState('');
  const [template, setTemplate] = useState<'empty' | 'web' | 'cpp' | 'python' | 'node'>('web');
  const [picker, setPicker] = useState(false);
  const [busy, setBusy] = useState(false);
  const pick = async () => {
    const d = desktop();
    if (d) {
      const p = await d.pickFolder().catch(() => null);
      if (p) setParent(p);
    } else setPicker(true);
  };
  const create = async () => {
    setBusy(true);
    try {
      onCreated(await api.createProject(parent.trim(), name.trim(), template));
    } catch (e) {
      toast('error', (e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const T = [['empty', 'Пустой'], ['web', 'HTML/CSS/JS'], ['cpp', 'C++ (CMake)'], ['python', 'Python'], ['node', 'Node.js']] as const;
  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/60 p-6" role="dialog" aria-modal="true" aria-label="Новый проект" onClick={onClose}>
      <div className="card w-full max-w-lg space-y-3 p-5" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center gap-2"><FolderPlus size={16} className="text-accent" /><h2 className="font-semibold">Новый проект</h2><div className="flex-1" /><button className="icon-btn" onClick={onClose} aria-label="Закрыть"><X size={15} /></button></div>
        <label className="block text-sm">Где создать
          <div className="mt-1 flex gap-2"><input className="input flex-1" value={parent} onChange={(e) => setParent(e.target.value)} placeholder="D:\Projects" /><button className="btn" onClick={pick}>Выбрать…</button></div>
        </label>
        <label className="block text-sm">Название папки<input className="input mt-1 w-full" value={name} onChange={(e) => setName(e.target.value)} placeholder="my-game" maxLength={80} /></label>
        <div className="text-sm">Шаблон
          <div className="mt-1 grid grid-cols-3 gap-1">
            {T.map(([id, l]) => <button key={id} onClick={() => setTemplate(id)} className={`rounded border px-2 py-1.5 text-xs ${template === id ? 'border-accent bg-accent/15' : 'border-line text-muted'}`}>{l}</button>)}
          </div>
        </div>
        <p className="text-[11px] text-faint">Создаётся новая папка с несколькими стартовыми файлами. Существующая папка не перезаписывается.</p>
        <div className="flex justify-end gap-2"><button className="btn btn-ghost" onClick={onClose}>Отмена</button><button className="btn btn-primary" disabled={!parent.trim() || !name.trim() || busy} onClick={create}>Создать</button></div>
      </div>
      {picker && <FolderPicker onPick={(p) => (setParent(Array.isArray(p) ? p[0]! : p), setPicker(false))} onClose={() => setPicker(false)} />}
    </div>
  );
}

/** Phase 72: local project index (symbols, includes/imports), stored in SQLite. */
function IndexPane({ project, projectId, active, onOpen }: { project: Project; projectId: string; active: string | null; onOpen: (p: string) => void }) {
  const toast = useApp((s) => s.toast);
  const [sum, setSum] = useState<IndexSummary | null>(null);
  const [busy, setBusy] = useState(false);
  const [q, setQ] = useState('');
  const [hits, setHits] = useState<SymbolHit[]>([]);
  const [fileSyms, setFileSyms] = useState<SymbolHit[]>([]);
  const [deps, setDeps] = useState<{ imports: { target: string; resolved: string | null }[]; importedBy: string[] } | null>(null);
  const load = useCallback(() => api.projectIndex(projectId).then(setSum).catch((e) => toast('error', e.message)), [projectId, toast]);
  useEffect(() => void load(), [load]);
  useEffect(() => {
    if (!q.trim()) return setHits([]);
    const t = setTimeout(() => api.projectSymbols(projectId, q.trim()).then((r) => setHits(r.symbols)).catch(() => setHits([])), 200);
    return () => clearTimeout(t);
  }, [q, projectId]);
  useEffect(() => {
    if (!active || !sum?.files) return (setFileSyms([]), setDeps(null));
    api.fileSymbols(projectId, active).then((r) => setFileSyms(r.symbols)).catch(() => setFileSyms([]));
    api.projectDeps(projectId, active).then(setDeps).catch(() => setDeps(null));
  }, [active, projectId, sum?.files]);
  const reindex = async () => {
    setBusy(true);
    try {
      const r = await api.reindexProject(projectId);
      setSum(r.summary);
      toast('ok', `Индекс: ${r.stats.indexed} обновлено, ${r.stats.unchanged} без изменений, ${r.stats.removed} удалено за ${(r.stats.ms / 1000).toFixed(1)} с${r.stats.truncated ? ' (достигнут лимит файлов)' : ''}`);
    } catch (e) {
      toast('error', (e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const clear = async () => {
    if (!(await confirmDialog({ title: 'Очистить индекс?', body: 'Будут удалены только записи индекса в базе приложения. Файлы проекта не затрагиваются.', okLabel: 'Очистить' }))) return;
    await api.clearProjectIndex(projectId).catch((e) => toast('error', e.message));
    void load();
  };
  const Row = ({ h }: { h: SymbolHit }) => (
    <button className="flex w-full items-baseline gap-1.5 rounded px-2 py-1 text-left hover:bg-hover" onClick={() => onOpen(h.path)} title={`${label(project, h.path)}:${h.line}\n${h.signature}`}>
      <span className="shrink-0 rounded bg-hover px-1 text-[10px] text-faint">{h.kind}</span>
      <span className="truncate font-mono">{h.name}</span>
      <span className="ml-auto shrink-0 truncate text-[10.5px] text-faint">{label(project, h.path)}:{h.line}</span>
    </button>
  );
  return (
    <div className="space-y-3 p-1">
      <div className="flex gap-1">
        <button className="btn flex-1 justify-center text-xs" onClick={reindex} disabled={busy}><RefreshCw size={12} className={busy ? 'animate-spin' : ''} /> {sum?.files ? 'Обновить индекс' : 'Индексировать'}</button>
        {!!sum?.files && <button className="icon-btn" onClick={clear} title="Очистить индекс"><Trash2 size={13} /></button>}
      </div>
      {sum && (sum.files ? (
        <div className="rounded-md border border-line p-2 text-[11.5px] text-muted">
          <div>{sum.files} файлов · {sum.lines.toLocaleString('ru')} строк · {sum.symbols} символов</div>
          <div className="mt-1 text-faint">{sum.languages.slice(0, 5).map((l) => `${l.lang} ${l.files}`).join(' · ')}</div>
          {sum.mostIncluded.length > 0 && <div className="mt-1 truncate text-faint" title={sum.mostIncluded.map((m) => `${m.path} ← ${m.by}`).join('\n')}>Чаще всего подключают: {sum.mostIncluded.slice(0, 3).map((m) => m.path.split('/').pop()).join(', ')}</div>}
        </div>
      ) : <p className="px-1 text-[11.5px] text-faint">Индекс ещё не построен. Индексирование читает файлы только внутри папки проекта и хранит результат локально.</p>)}
      {!!sum?.files && (
        <>
          <input className="input w-full text-xs" placeholder="Найти символ: класс, функцию…" value={q} onChange={(e) => setQ(e.target.value)} />
          {hits.length > 0 && <div>{hits.slice(0, 50).map((h) => <Row key={`${h.path}:${h.line}:${h.name}`} h={h} />)}</div>}
          {q && hits.length === 0 && <p className="px-1 text-[11.5px] text-faint">Ничего не найдено.</p>}
          {active && (
            <div>
              <div className="px-1 pb-1 text-[10.5px] uppercase tracking-wide text-faint">{active.split('/').pop()}</div>
              {fileSyms.length > 0 ? fileSyms.slice(0, 60).map((h) => <Row key={`${h.line}:${h.name}`} h={h} />) : <p className="px-1 text-[11.5px] text-faint">Символов не найдено (или файл не проиндексирован).</p>}
              {deps && (deps.imports.length > 0 || deps.importedBy.length > 0) && (
                <div className="mt-2 space-y-0.5">
                  {deps.imports.map((d) => (
                    <button key={d.target} disabled={!d.resolved} onClick={() => d.resolved && onOpen(d.resolved)} className="flex w-full gap-1 truncate rounded px-2 py-0.5 text-left text-[11.5px] enabled:hover:bg-hover disabled:text-faint" title={d.resolved ?? 'внешняя зависимость'}>→ {d.target}</button>
                  ))}
                  {deps.importedBy.map((p) => (
                    <button key={p} onClick={() => onOpen(p)} className="flex w-full gap-1 truncate rounded px-2 py-0.5 text-left text-[11.5px] hover:bg-hover" title={p}>← {p}</button>
                  ))}
                </div>
              )}
            </div>
          )}
        </>
      )}
    </div>
  );
}
