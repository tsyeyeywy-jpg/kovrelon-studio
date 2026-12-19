import { memo, useState } from 'react';
import {
  Check, X, ChevronRight, FileText, FilePlus2, FilePen, FolderPlus, FolderTree, Search, Trash2, Terminal, Archive, FileSpreadsheet, FileType2, Info, GitBranch, Copy, MoveRight,
  Loader2, ShieldAlert, Download, Eye, ExternalLink, Save, FolderOpen, Globe, Image as ImageIcon, FileCode2, FileArchive, Braces, Type, MousePointerClick, Keyboard, Camera, Monitor, Mouse,
} from 'lucide-react';
import type { Artifact, Message, ToolStep, WsRef } from '../lib/api';
import { api, wsRaw, wsZip } from '../lib/api';
import { useApp } from '../store';
import { bytes } from '../lib/format';
import { Markdown } from './Markdown';
import { DiffText } from './AgentPanel';
import { ThinkingBlock } from './ThinkingBlock';
import { saveAs } from '../lib/desktop';

const TOOL_META: Record<string, { label: string; icon: typeof FileText; phase: string }> = {
  list_directory: { label: 'Просмотр папки', icon: FolderTree, phase: 'Чтение проекта' },
  read_file: { label: 'Чтение файла', icon: FileText, phase: 'Чтение проекта' },
  get_file_info: { label: 'Сведения о файле', icon: Info, phase: 'Чтение проекта' },
  search_files: { label: 'Поиск файлов', icon: Search, phase: 'Чтение проекта' },
  search_in_files: { label: 'Поиск в коде', icon: Search, phase: 'Анализ кода' },
  project_overview: { label: 'Обзор проекта', icon: FolderTree, phase: 'Анализ кода' },
  create_file: { label: 'Создание файла', icon: FilePlus2, phase: 'Создание файлов' },
  edit_file: { label: 'Правка файла', icon: FilePen, phase: 'Правка кода' },
  create_directory: { label: 'Создание папки', icon: FolderPlus, phase: 'Создание файлов' },
  copy_file: { label: 'Копирование', icon: Copy, phase: 'Создание файлов' },
  move_file: { label: 'Перемещение', icon: MoveRight, phase: 'Правка кода' },
  rename_file: { label: 'Переименование', icon: MoveRight, phase: 'Правка кода' },
  delete_file: { label: 'Удаление файла', icon: Trash2, phase: 'Правка кода' },
  create_document: { label: 'Создание документа', icon: FileType2, phase: 'Подготовка файлов' },
  create_zip: { label: 'Создание архива', icon: Archive, phase: 'Подготовка файлов' },
  run_command: { label: 'Команда', icon: Terminal, phase: 'Запуск команд' },
  git_status: { label: 'git status', icon: GitBranch, phase: 'Чтение проекта' },
  git_diff: { label: 'git diff', icon: GitBranch, phase: 'Чтение проекта' },
  computer_status: { label: 'Проверка подключения к ПК', icon: Monitor, phase: 'Управление компьютером' },
  computer_open_window: { label: 'Доступ к окну', icon: Monitor, phase: 'Управление компьютером' },
  computer_screenshot: { label: 'Снимок окна', icon: Camera, phase: 'Управление компьютером' },
  computer_click: { label: 'Клик', icon: MousePointerClick, phase: 'Управление компьютером' },
  computer_type: { label: 'Ввод текста', icon: Keyboard, phase: 'Управление компьютером' },
  computer_key: { label: 'Клавиши', icon: Keyboard, phase: 'Управление компьютером' },
  computer_scroll: { label: 'Прокрутка', icon: Mouse, phase: 'Управление компьютером' },
};
const STATUS: Record<ToolStep['status'], { label: string; cls: string }> = {
  running: { label: 'выполняется', cls: 'text-cyan' },
  awaiting_approval: { label: 'ждёт вашего решения', cls: 'text-warn' },
  ok: { label: 'готово', cls: 'text-ok' },
  error: { label: 'ошибка', cls: 'text-danger' },
  rejected: { label: 'отклонено', cls: 'text-faint' },
  invalid: { label: 'неверный вызов', cls: 'text-danger' },
};
const RISK: Record<string, string> = { safe: 'чтение', routine: 'изменение файлов', elevated: 'повышенный риск', destructive: 'необратимое действие', external: 'сеть / внешнее действие', sensitive: 'действие на компьютере', normal: 'действие на компьютере', blocked: 'запрещено' };

function argSummary(s: ToolStep): string {
  const a = s.args;
  if (typeof a.command === 'string') return a.command;
  if (typeof a.source === 'string' && typeof a.destination === 'string') return `${a.source} → ${a.destination}`;
  if (typeof a.path === 'string') return a.path + (typeof a.new_name === 'string' ? ` → ${a.new_name}` : '');
  if (typeof a.query === 'string') return `«${a.query}»${a.glob ? ` в ${a.glob}` : ''}`;
  if (typeof a.pattern === 'string') return a.pattern;
  return '';
}

/** Live progress built from the real tool states of this answer. */
export function TaskProgress({ steps, streaming }: { steps: ToolStep[]; streaming: boolean }) {
  if (!steps.length) return null;
  const phases = new Map<string, { total: number; done: number; failed: number; running: boolean }>();
  for (const s of steps) {
    const ph = TOOL_META[s.name]?.phase ?? 'Другое';
    const p = phases.get(ph) ?? { total: 0, done: 0, failed: 0, running: false };
    p.total++;
    if (s.status === 'ok') p.done++;
    else if (s.status === 'error' || s.status === 'invalid' || s.status === 'rejected') p.failed++;
    else p.running = true;
    phases.set(ph, p);
  }
  return (
    <div className="mb-2 flex flex-wrap gap-1.5" aria-label="Ход выполнения">
      {[...phases.entries()].map(([ph, p]) => (
        <span key={ph} className={`chip ${p.running && streaming ? 'border-cyan/50 text-cyan' : p.failed ? 'border-warn/40' : 'border-ok/30'}`}>
          {p.running && streaming ? <Loader2 size={11} className="animate-spin" /> : p.failed ? <ShieldAlert size={11} className="text-warn" /> : <Check size={11} className="text-ok" />}
          {ph}: {p.done}/{p.total}
          {p.failed ? ` · ${p.failed} не выполнено` : ''}
        </span>
      ))}
    </div>
  );
}

export const ToolCard = memo(function ToolCard({ s, streamId }: { s: ToolStep; streamId: string | null }) {
  const [open, setOpen] = useState(s.status === 'awaiting_approval' || s.status === 'error' || s.status === 'invalid');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const toast = useApp((st) => st.toast);
  const meta = TOOL_META[s.name] ?? { label: s.name, icon: Braces, phase: '' };
  const Icon = meta.icon;
  const st = STATUS[s.status];
  const decide = async (approve: boolean) => {
    if (!streamId) return toast('error', 'Ответ уже не выполняется: решение не может быть применено');
    setBusy(true);
    try {
      await api.decide(streamId, s.callId, approve, note || undefined);
    } catch (e) {
      toast('error', (e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const waiting = s.status === 'awaiting_approval';
  return (
    <div className={`my-1.5 rounded-lg border ${waiting ? 'border-warn/60 bg-warn/5' : 'border-line bg-raised/60'} text-xs`}>
      <button className="flex w-full items-center gap-2 px-2.5 py-1.5 text-left" onClick={() => setOpen(!open)} aria-expanded={open}>
        <ChevronRight size={12} className={`shrink-0 text-faint transition-transform ${open ? 'rotate-90' : ''}`} />
        {s.status === 'running' ? <Loader2 size={13} className="shrink-0 animate-spin text-cyan" /> : <Icon size={13} className="shrink-0 text-accent" />}
        <span className="shrink-0 font-medium text-text">{meta.label}</span>
        <span className="min-w-0 flex-1 truncate font-mono text-muted" title={argSummary(s)}>{argSummary(s)}</span>
        {s.source === 'text' && <span className="chip shrink-0" title="Модель записала вызов текстом; Kovrelon распознал его и выполнил после проверки">из текста</span>}
        <span className={`shrink-0 ${st.cls}`}>{st.label}</span>
        {s.ms !== undefined && <span className="shrink-0 text-faint">{s.ms < 1000 ? `${s.ms} мс` : `${(s.ms / 1000).toFixed(1)} с`}</span>}
      </button>
      {(open || waiting) && (
        <div className="space-y-2 border-t border-line-soft px-2.5 py-2">
          {s.risk && s.risk !== 'safe' && (
            <div className="flex items-center gap-1.5 text-faint"><ShieldAlert size={12} className={s.risk === 'routine' ? 'text-muted' : 'text-warn'} /> {RISK[s.risk] ?? s.risk}{s.reason ? `: ${s.reason}` : ''}</div>
          )}
          {s.approval?.command && <pre className="rounded border border-line-soft bg-code p-1.5 font-mono text-[11px]">{s.approval.command}</pre>}
          {s.approval?.diff && <DiffText diff={s.approval.diff} max={waiting ? 420 : 240} />}
          {waiting && (
            <div className="space-y-1.5">
              <input className="input text-xs" placeholder="Комментарий для модели (необязательно)" value={note} onChange={(e) => setNote(e.target.value)} />
              <div className="flex gap-1.5">
                <button className="btn btn-primary" disabled={busy} onClick={() => decide(true)}><Check size={13} /> {s.name === 'run_command' ? 'Выполнить' : s.name === 'delete_file' ? 'Удалить' : s.name.startsWith('computer_') ? 'Разрешить' : 'Применить'}</button>
                <button className="btn" disabled={busy} onClick={() => decide(false)}><X size={13} /> Отклонить</button>
              </div>
            </div>
          )}
          {s.output && (
            <pre className={`max-h-64 overflow-auto whitespace-pre-wrap rounded border border-line-soft bg-black/25 p-1.5 font-mono text-[11px] ${s.status === 'error' || s.status === 'invalid' ? 'text-danger' : 'text-muted'}`}>{s.output}</pre>
          )}
          {!s.output && !waiting && s.status === 'running' && <div className="text-faint">Выполняется…</div>}
          <details className="text-faint">
            <summary className="cursor-pointer">Аргументы</summary>
            <pre className="mt-1 max-h-48 overflow-auto whitespace-pre-wrap font-mono text-[10.5px]">{JSON.stringify(s.args, null, 2)}</pre>
          </details>
        </div>
      )}
    </div>
  );
});

/** A tool-using answer: text and tool steps in order, then the files it produced. */
export function StepsView({ m, streaming, ws }: { m: Message; streaming: boolean; ws: WsRef | null }) {
  const streamId = useApp((s) => (streaming ? s.stream?.streamId ?? null : null));
  const steps = m.steps ?? [];
  const tools = steps.filter((s): s is ToolStep => s.kind === 'tool');
  return (
    <div>
      <TaskProgress steps={tools} streaming={streaming} />
      {steps.map((s, i) =>
        s.kind === 'text' ? (
          <div key={i}>
            {s.thinking && <ThinkingBlock thinking={s.thinking} active={streaming && i === steps.length - 1 && !s.content} />}
            {s.content && <Markdown text={s.content} streaming={streaming && i === steps.length - 1} />}
          </div>
        ) : (
          <ToolCard key={s.callId} s={s} streamId={streamId} />
        ),
      )}
      {streaming && (!steps.length || steps.at(-1)!.kind === 'tool') && <div className="caret py-1 text-xs text-faint">{steps.length ? 'Модель продолжает…' : 'Модель загружается / думает…'}</div>}
      {ws && !!m.artifacts?.length && <ArtifactCards artifacts={m.artifacts} ws={ws} />}
    </div>
  );
}

const KIND_ICON: Record<string, typeof FileText> = { web: Globe, code: FileCode2, document: FileType2, spreadsheet: FileSpreadsheet, image: ImageIcon, archive: FileArchive, data: Braces, text: Type, other: FileText };
const KIND_LABEL: Record<string, string> = { web: 'веб', code: 'код', document: 'документ', spreadsheet: 'таблица', image: 'изображение', archive: 'архив', data: 'данные', text: 'текст', other: 'файл' };

export function ArtifactCards({ artifacts, ws }: { artifacts: Artifact[]; ws: WsRef }) {
  const openPreview = useApp((s) => s.openPreview);
  const toast = useApp((s) => s.toast);
  const live = artifacts.filter((a) => a.op !== 'delete');
  if (!live.length) return null;
  const html = live.find((a) => a.ext === 'html' || a.ext === 'htm');
  return (
    <div className="mt-3">
      <div className="mb-1.5 flex items-center gap-2">
        <span className="label">Файлы ({live.length})</span>
        {html && <button className="btn btn-primary !py-0.5 text-xs" onClick={() => openPreview({ ws, path: html.path })}><Eye size={12} /> Предпросмотр {html.name}</button>}
        <a className="btn !py-0.5 text-xs" href={wsZip(ws)} download title="Скачать всю рабочую папку архивом"><Download size={12} /> Всё в ZIP</a>
      </div>
      <div className="grid grid-cols-[repeat(auto-fill,minmax(250px,1fr))] gap-2">
        {live.map((a) => {
          const Icon = KIND_ICON[a.kind] ?? FileText;
          return (
            <div key={a.path} className="card flex min-w-0 flex-col gap-1.5 p-2.5">
              <div className="flex min-w-0 items-center gap-2">
                <div className="grid h-8 w-8 shrink-0 place-items-center rounded-md bg-accent/15 text-accent"><Icon size={16} /></div>
                <div className="min-w-0 flex-1">
                  <div className="truncate text-[13px] font-medium" title={a.path}>{a.rootName && `[${a.rootName}] `}{a.name}</div>
                  <div className="truncate text-[11px] text-faint" title={a.path}>{a.ext.toUpperCase() || KIND_LABEL[a.kind]} · {bytes(a.size)} · {a.op === 'modify' ? 'изменён' : a.op === 'move' ? 'перемещён' : 'создан'}{a.relativePath ? ` · ${a.relativePath}` : a.path.includes('/') ? ` · ${a.path.slice(0, a.path.lastIndexOf('/'))}` : ''}</div>
                </div>
              </div>
              <div className="flex flex-wrap gap-0.5">
                <button className="icon-btn" title="Открыть" onClick={() => openPreview({ ws, path: a.path, mode: 'view' })}><ExternalLink size={14} /></button>
                <button className="icon-btn" title={a.kind === 'web' ? 'Предпросмотр (запуск в песочнице)' : 'Предпросмотр'} disabled={!a.previewable} onClick={() => openPreview({ ws, path: a.path })}><Eye size={14} /></button>
                <a className="icon-btn" title="Скачать" href={wsRaw(ws, a.path, true)} download={a.name}><Download size={14} /></a>
                <button className="icon-btn" title="Сохранить как…" onClick={() => saveAs(wsRaw(ws, a.path, true), a.name, a.mime).then((r) => r === 'saved' && toast('ok', `Сохранено: ${a.name}`)).catch((e) => toast('error', (e as Error).message))}><Save size={14} /></button>
                <button className="icon-btn" title="Показать в проводнике" onClick={() => api.wsReveal(ws, a.path).catch((e) => toast('error', (e as Error).message))}><FolderOpen size={14} /></button>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
