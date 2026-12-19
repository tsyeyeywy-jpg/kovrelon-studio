import { useCallback, useEffect, useRef, useState } from 'react';
import { Download, Library, Plus, Save, Trash2, Upload, X } from 'lucide-react';
import { useApp } from '../store';
import { api, type PromptItem } from '../lib/api';
import { confirmDialog } from '../components/Dialogs';
import { saveAs } from '../lib/desktop';

/** Phase 108: prompt templates. Import never carries settings or permissions — only text. */
export default function PromptsPage() {
  const { toast, newConversation } = useApp();
  const [items, setItems] = useState<PromptItem[]>([]);
  const [q, setQ] = useState('');
  const [edit, setEdit] = useState<{ id?: string; title: string; category: string; body: string } | null>(null);
  const file = useRef<HTMLInputElement>(null);
  const load = useCallback(() => api.prompts().then((r) => setItems(r.prompts)).catch((e) => toast('error', e.message)), [toast]);
  useEffect(() => void load(), [load]);
  const list = items.filter((p) => !q || `${p.title} ${p.category} ${p.body}`.toLowerCase().includes(q.toLowerCase()));
  const cats = [...new Set(list.map((p) => p.category))];
  const save = async () => {
    if (!edit) return;
    try {
      await api.savePrompt(edit);
      setEdit(null);
      void load();
    } catch (e) {
      toast('error', (e as Error).message);
    }
  };
  const exportAll = async () => {
    await saveAs('/api/prompts/export', 'kovrelon-prompts.json', 'application/json').catch((e) => toast('error', (e as Error).message));
  };
  const importFile = async (f: File) => {
    try {
      const r = await api.importPrompts(JSON.parse(await f.text()));
      toast('ok', `Добавлено: ${r.added}, пропущено повторов: ${r.skipped}`);
      void load();
    } catch (e) {
      toast('error', `Не удалось импортировать: ${(e as Error).message}`);
    }
  };
  return (
    <div className="flex-1 overflow-y-auto bg-bg p-6">
      <div className="mx-auto max-w-4xl space-y-4">
        <div className="flex flex-wrap items-center gap-2">
          <Library className="text-accent" />
          <h1 className="text-xl font-semibold">Библиотека промптов</h1>
          <div className="ml-auto flex gap-2">
            <button className="btn" onClick={() => setEdit({ title: '', category: 'Свои', body: '' })}><Plus size={14} /> Новый</button>
            <input ref={file} type="file" accept=".json" hidden onChange={(e) => (e.target.files?.[0] && void importFile(e.target.files[0]), (e.target.value = ''))} />
            <button className="btn" onClick={() => file.current?.click()}><Upload size={14} /> Импорт</button>
            <button className="btn" onClick={() => void exportAll()}><Download size={14} /> Экспорт</button>
          </div>
        </div>
        <p className="text-xs text-faint">Шаблоны вставляются в поле ввода кнопкой с книгой рядом с микрофоном. Места вида {'{{название}}'} замените своим текстом. Импорт добавляет только текст шаблонов и пропускает повторы.</p>
        {edit && (
          <div className="card space-y-2 p-4">
            <div className="flex gap-2">
              <input className="input flex-1" placeholder="Название" value={edit.title} onChange={(e) => setEdit({ ...edit, title: e.target.value })} />
              <input className="input w-48" placeholder="Категория" list="prompt-cats" value={edit.category} onChange={(e) => setEdit({ ...edit, category: e.target.value })} />
              <datalist id="prompt-cats">{[...new Set(items.map((p) => p.category))].map((c) => <option key={c} value={c} />)}</datalist>
            </div>
            <textarea className="input min-h-32 font-mono text-xs" placeholder="Текст шаблона" value={edit.body} onChange={(e) => setEdit({ ...edit, body: e.target.value })} />
            <div className="flex gap-2">
              <button className="btn btn-primary" disabled={!edit.title.trim() || !edit.body.trim() || !edit.category.trim()} onClick={() => void save()}><Save size={14} /> Сохранить</button>
              <button className="btn" onClick={() => setEdit(null)}><X size={14} /> Отмена</button>
            </div>
          </div>
        )}
        <input className="input max-w-xs" placeholder="Фильтр…" value={q} onChange={(e) => setQ(e.target.value)} />
        {cats.map((c) => (
          <div key={c}>
            <div className="mb-1 text-xs uppercase tracking-wide text-faint">{c}</div>
            <div className="grid gap-2 md:grid-cols-2">
              {list.filter((p) => p.category === c).map((p) => (
                <div key={p.id} className="card flex flex-col p-3 text-sm">
                  <div className="mb-1 flex items-center gap-2">
                    <b className="min-w-0 flex-1 truncate">{p.title}</b>
                    {p.builtin && <span className="chip">встроенный</span>}
                  </div>
                  <pre className="mb-2 line-clamp-4 flex-1 whitespace-pre-wrap font-sans text-xs text-muted">{p.body}</pre>
                  <div className="flex gap-1">
                    <button className="btn btn-ghost h-7 text-xs" onClick={async () => { await newConversation(); window.dispatchEvent(new CustomEvent('nexus:insert', { detail: p.body })); }}>В новый чат</button>
                    <button className="btn btn-ghost h-7 text-xs" onClick={() => setEdit({ id: p.id, title: p.title, category: p.category, body: p.body })}>Изменить</button>
                    <button className="icon-btn ml-auto text-danger" aria-label="Удалить" onClick={async () => { if (await confirmDialog({ title: 'Удалить шаблон?', body: p.title, danger: true, okLabel: 'Удалить' })) { await api.deletePrompt(p.id); void load(); } }}><Trash2 size={13} /></button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
