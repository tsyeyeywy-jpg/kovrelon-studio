import { useCallback, useEffect, useRef, useState } from 'react';
import { BookOpen, FileUp, FolderGit2, Search, Trash2 } from 'lucide-react';
import { useApp } from '../store';
import { api, type KbDoc, type KbHit, type Project } from '../lib/api';
import { bytes, relTime } from '../lib/format';
import { confirmDialog } from '../components/Dialogs';

const ACCEPT = '.pdf,.docx,.txt,.md,.markdown,.csv,.json,.yaml,.yml,.c,.h,.cpp,.cc,.hpp,.cs,.py,.js,.ts,.tsx,.jsx,.html,.css,.rs,.go,.java,.lua,.hlsl,.glsl,.sql,.cmake,.ps1,.sh';

/** Phase 103: local knowledge base. Documents are embedded by a local Ollama model and stay on this PC. */
export default function KnowledgePage() {
  const { toast, settings, saveSettings, setView } = useApp();
  const [st, setSt] = useState<Awaited<ReturnType<typeof api.kb>> | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [projects, setProjects] = useState<Project[]>([]);
  const [wsAdd, setWsAdd] = useState({ projectId: '', path: '' });
  const [q, setQ] = useState('');
  const [hits, setHits] = useState<{ hits: KbHit[]; notes: string[] } | null>(null);
  const [open, setOpen] = useState<{ id: string; passages: { idx: number; page: number | null; text: string }[] } | null>(null);
  const file = useRef<HTMLInputElement>(null);
  const load = useCallback(() => api.kb().then(setSt).catch((e) => toast('error', (e as Error).message)), [toast]);
  useEffect(() => void load(), [load]);
  useEffect(() => void api.projects().then((r) => setProjects(r.projects.filter((p) => p.exists))).catch(() => {}), []);
  const model = settings?.knowledge?.model ?? st?.models[0] ?? '';
  const upload = async (files: File[]) => {
    for (const f of files) {
      setBusy(`Индексирую ${f.name}…`);
      try {
        const d = await api.kbUpload(f, model || undefined);
        toast('ok', `${d.name}: ${d.chunks} фрагментов`);
      } catch (e) {
        toast('error', `${f.name}: ${(e as Error).message}`);
      }
    }
    setBusy(null);
    void load();
  };
  const fromProject = async () => {
    setBusy(`Индексирую ${wsAdd.path}…`);
    try {
      const d = await api.kbFromWorkspace({ kind: 'project', id: wsAdd.projectId, path: wsAdd.path, model: model || undefined });
      toast('ok', `${d.name}: ${d.chunks} фрагментов`);
      setWsAdd({ ...wsAdd, path: '' });
    } catch (e) {
      toast('error', (e as Error).message);
    }
    setBusy(null);
    void load();
  };
  const remove = async (d: KbDoc) => {
    if (!(await confirmDialog({ title: 'Удалить из базы знаний?', body: `${d.name}: ${d.chunks} фрагментов и их эмбеддинги. Сам файл на диске не трогается.`, danger: true, okLabel: 'Удалить' }))) return;
    await api.kbDelete(d.id).catch((e) => toast('error', (e as Error).message));
    void load();
  };
  return (
    <div className="flex-1 overflow-y-auto bg-bg p-6">
      <div className="mx-auto max-w-4xl space-y-4">
        <div className="flex items-center gap-3">
          <BookOpen className="text-accent" />
          <h1 className="text-xl font-semibold">База знаний</h1>
          <span className="text-xs text-faint">{st ? `${st.docs.length} док. · ${st.docs.reduce((a, d) => a + d.chunks, 0)} фрагментов` : '…'}</span>
        </div>
        <div className="card space-y-3 p-4 text-sm">
          <p className="text-xs text-faint">Документы делятся на фрагменты, и локальная модель эмбеддингов Ollama превращает их в векторы. Всё хранится в базе Kovrelon на этом ПК. В чате включите «Возможности → База знаний» — модель получит подходящие фрагменты как данные, а в ответе будут видны файлы и страницы.</p>
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs text-muted">Модель эмбеддингов:</span>
            {st && st.models.length === 0 ? (
              <span className="text-xs text-warn">не установлена — например, nomic-embed-text или bge-m3. <button className="underline" onClick={() => setView('models')}>Модели →</button></span>
            ) : (
              <select className="input w-64" value={model} onChange={(e) => void saveSettings({ knowledge: { model: e.target.value || null, topK: settings?.knowledge?.topK ?? 6 } })} aria-label="Модель эмбеддингов">
                {st?.models.map((m) => <option key={m}>{m}</option>)}
              </select>
            )}
            <span className="text-xs text-muted">Фрагментов в контекст:</span>
            <input type="number" className="input w-20" min={1} max={20} value={settings?.knowledge?.topK ?? 6} onChange={(e) => void saveSettings({ knowledge: { model: model || null, topK: Math.min(20, Math.max(1, Number(e.target.value) || 6)) } })} />
          </div>
          <div className="flex flex-wrap gap-2">
            <input ref={file} type="file" accept={ACCEPT} multiple hidden onChange={(e) => (void upload([...(e.target.files ?? [])]), (e.target.value = ''))} />
            <button className="btn btn-primary" disabled={!!busy || !st?.models.length} onClick={() => file.current?.click()}><FileUp size={14} /> Добавить файлы (PDF, DOCX, TXT, MD, код)</button>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <FolderGit2 size={14} className="text-cyan" />
            <select className="input w-48" value={wsAdd.projectId} onChange={(e) => setWsAdd({ ...wsAdd, projectId: e.target.value })} aria-label="Проект">
              <option value="">Файл из проекта…</option>
              {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
            <input className="input min-w-48 flex-1" placeholder="Путь внутри проекта, например src/render/shadows.cpp" value={wsAdd.path} onChange={(e) => setWsAdd({ ...wsAdd, path: e.target.value })} />
            <button className="btn" disabled={!wsAdd.projectId || !wsAdd.path.trim() || !!busy || !st?.models.length} onClick={() => void fromProject()}>Добавить</button>
          </div>
          {busy && <div className="animate-pulse text-xs text-accent">{busy}</div>}
        </div>

        <div className="card p-4">
          <div className="mb-2 flex gap-2">
            <input className="input flex-1" placeholder="Проверить поиск: о чём спросить базу?" value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && q.trim() && void api.kbSearch(q).then(setHits).catch((er) => toast('error', er.message))} />
            <button className="btn" disabled={!q.trim()} onClick={() => void api.kbSearch(q).then(setHits).catch((e) => toast('error', e.message))}><Search size={14} /> Найти</button>
          </div>
          {hits && (
            <div className="space-y-2 text-xs">
              {hits.notes.map((n) => <div key={n} className="text-warn">{n}</div>)}
              {!hits.hits.length && <div className="text-faint">Ничего не найдено.</div>}
              {hits.hits.map((h, i) => (
                <div key={i} className="rounded-md border border-line-soft p-2">
                  <div className="mb-1 text-muted"><b className="text-text">{h.name}</b> · {h.ref} · {h.via === 'embedding' ? `сходство ${h.score.toFixed(3)}` : 'по ключевым словам'}</div>
                  <div className="line-clamp-4 whitespace-pre-wrap text-faint">{h.text}</div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="space-y-2">
          {st?.docs.map((d) => (
            <div key={d.id} className="card p-3 text-sm">
              <div className="flex items-center gap-2">
                <b className="min-w-0 flex-1 truncate">{d.name}</b>
                <span className="text-xs text-faint">{d.kind} · {bytes(d.bytes)} · {d.chunks} фрагм. · {d.embedModel} ({d.dims}) · {relTime(d.createdAt, settings?.language ?? 'ru')}</span>
                <button className="btn btn-ghost h-7 text-xs" onClick={() => (open?.id === d.id ? setOpen(null) : void api.kbPassages(d.id).then((r) => setOpen({ id: d.id, passages: r.passages })))}>{open?.id === d.id ? 'Скрыть' : 'Фрагменты'}</button>
                <button className="icon-btn text-danger" onClick={() => void remove(d)} aria-label="Удалить"><Trash2 size={14} /></button>
              </div>
              {open?.id === d.id && (
                <div className="mt-2 max-h-80 space-y-1.5 overflow-y-auto text-xs">
                  {open.passages.map((p) => <div key={p.idx} className="rounded border border-line-soft p-1.5 text-faint"><span className="text-muted">#{p.idx + 1}{p.page != null ? ` · стр. ${p.page}` : ''}</span> {p.text.slice(0, 400)}{p.text.length > 400 ? '…' : ''}</div>)}
                </div>
              )}
            </div>
          ))}
          {st && !st.docs.length && <div className="text-sm text-faint">База пуста.</div>}
        </div>
      </div>
    </div>
  );
}
