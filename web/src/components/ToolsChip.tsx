import { useEffect, useState } from 'react';
import { Wrench, FolderOpen, FolderGit2, ChevronDown } from 'lucide-react';
import { useApp, selectCurrentModel } from '../store';
import { api, type Project } from '../lib/api';
import { Popover } from './composer/Popover';

export const VERDICT: Record<string, { label: string; cls: string; hint: string }> = {
  reliable: { label: 'надёжно', cls: 'text-ok', hint: 'Модель вызвала инструменты штатно, файл создан и прочитан' },
  adapter: { label: 'через адаптер', cls: 'text-cyan', hint: 'Модель пишет вызовы текстом; Kovrelon распознаёт их адаптером' },
  partial: { label: 'частично', cls: 'text-warn', hint: 'Вызовы были, но тест прошёл не полностью' },
  failed: { label: 'не прошла', cls: 'text-danger', hint: 'Файл не создан или ответ неверный: лучше ручной режим' },
  unsupported: { label: 'нет инструментов', cls: 'text-faint', hint: 'Ollama не сообщает capability "tools" для этой модели' },
};

/** The chat's effective tool policy: what the server will actually do. */
export function useToolPolicy(): { supports: boolean; choice: 'off' | 'ask' | 'auto' | undefined; defaultChoice: 'off' | 'ask' | 'auto'; effective: 'off' | 'ask' | 'auto' } {
  const current = useApp((s) => s.current);
  const model = useApp(selectCurrentModel);
  const settings = useApp((s) => s.settings);
  const supports = !!model?.profile?.capabilities.includes('tools');
  const choice = current?.options.tools;
  const defaultChoice = (settings?.chatTools ?? 'auto') as 'off' | 'ask' | 'auto';
  const effective = !supports ? 'off' : (choice ?? (current?.projectId ? 'ask' : defaultChoice));
  return { supports, choice, defaultChoice, effective };
}

/**
 * Composer chip: tool mode for this chat (Off / Ask / Auto), where the files go
 * (the chat's own folder or a project), and the honest state for the model.
 */
export function ToolsChip() {
  const current = useApp((s) => s.current);
  const model = useApp(selectCurrentModel);
  const tests = useApp((s) => s.toolTests);
  const update = useApp((s) => s.updateConversation);
  const [open, setOpen] = useState(false);
  const [projects, setProjects] = useState<Project[]>([]);
  const { supports, choice, defaultChoice, effective } = useToolPolicy();
  useEffect(() => {
    if (open) void api.projects().then((r) => setProjects(r.projects.filter((p) => p.exists))).catch(() => {});
  }, [open]);
  if (!current || !model) return null;

  const proj = projects.find((p) => p.id === current.projectId);
  const test = tests[model.name];
  const label = !supports ? 'вручную' : effective === 'off' ? 'выкл' : effective === 'ask' ? 'спрашивать' : 'авто';
  const setMode = (v: '' | 'off' | 'ask' | 'auto') => update(current.id, { options: { ...current.options, tools: v || undefined } });

  return (
    <Popover
      open={open}
      onOpenChange={setOpen}
      width={340}
      label="Инструменты и рабочая папка"
      title={`Инструменты: ${label}${current.projectId ? ' · проект' : ''}`}
      trigger={<><Wrench size={14} className={supports && effective !== 'off' ? 'text-accent' : 'text-faint'} /><span className="hidden md:inline">{label}</span>{current.projectId ? <FolderGit2 size={12} className="text-cyan" /> : null}<ChevronDown size={12} className="text-faint" /></>}
    >
      <div className="p-2 text-xs">
          <div className="mb-1 font-medium text-text">Инструменты модели</div>
          {!supports ? (
            <div className="mb-2 rounded border border-warn/40 bg-warn/10 p-2 text-warn">
              Ollama не сообщает поддержку инструментов для {model.name}. Модель не сможет сама создавать файлы: сохраняйте код кнопкой «Сохранить в файл» под блоком кода.
            </div>
          ) : (
            <div className="mb-2 grid grid-cols-3 gap-1">
              {([['', `Как в настройках (${defaultChoice === 'off' ? 'выкл' : defaultChoice === 'ask' ? 'спрашивать' : 'авто'})`], ['off', 'Выкл'], ['ask', 'Спрашивать'], ['auto', 'Авто']] as const).map(([v, l]) => (
                <button key={v} onClick={() => setMode(v)} className={`rounded-md border px-1 py-1 ${(choice ?? '') === v ? 'border-accent bg-accent/15 text-text' : 'border-line text-muted hover:text-text'} ${v === '' ? 'col-span-3' : ''}`}>{l}</button>
              ))}
            </div>
          )}
          <div className="mb-2 text-faint">
            «Спрашивать» — каждое изменение файла показывается до применения. «Авто» — создание и правка без вопроса; удаление, команды и действия вне папки всегда требуют подтверждения.
          </div>
          {test && (
            <div className="mb-2" title={VERDICT[test.verdict]?.hint}>
              Проверка инструментов: <b className={VERDICT[test.verdict]?.cls}>{VERDICT[test.verdict]?.label}</b> <span className="text-faint">({new Date(test.at).toLocaleDateString()})</span>
            </div>
          )}
          <div className="mb-1 mt-3 font-medium text-text">Рабочая папка</div>
          <label className="flex items-center gap-2">
            {current.projectId ? <FolderGit2 size={13} className="text-cyan" /> : <FolderOpen size={13} className="text-faint" />}
            <select className="input flex-1 py-1 text-xs" value={current.projectId ?? ''} onChange={(e) => update(current.id, { projectId: e.target.value || null })} aria-label="Рабочая папка чата">
              <option value="">Папка этого чата</option>
              {current.projectId && !proj && <option value={current.projectId}>Проект</option>}
              {projects.map((p) => <option key={p.id} value={p.id}>Проект: {p.name}</option>)}
            </select>
          </label>
          <div className="mt-1 break-all text-faint">{proj ? proj.root : 'Файлы чата хранятся в data/files/<чат>; их можно скачать ZIP-архивом.'}</div>
      </div>
    </Popover>
  );
}
