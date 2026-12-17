import fs from 'node:fs';
import { z } from 'zod';
import type { ModelEntry } from './models.js';

/**
 * Skills: named bundles of tools and app features. Availability is computed
 * from what is really present (models and their capabilities, external
 * programs, GitHub sign-in, the desktop shell), never assumed. Custom skills
 * are instruction text only; their tool access is whatever the USER ticks in
 * the UI — an imported skill file can never grant itself tools.
 */
export type SkillStatus = 'ready' | 'needs_setup' | 'unavailable' | 'desktop_only';
export interface SkillInfo {
  id: string;
  name: string;
  description: string;
  tools: string[];
  requires: string[];
  permissions: string[];
  status: SkillStatus;
  detail: string;
  enabled: boolean;
  builtin: boolean;
  /** Where it works: chat tools, a page of the app, or both. */
  where: string;
}

export const CustomSkillSchema = z
  .object({
    id: z.string().regex(/^custom-[a-z0-9-]{1,40}$/),
    name: z.string().min(1).max(80),
    description: z.string().max(400).default(''),
    instructions: z.string().min(1).max(8000),
    /** Tools the user allowed for this skill; checked against the built-in tool list. */
    tools: z.array(z.string().max(40)).max(30).default([]),
  })
  .strict();
export type CustomSkill = z.infer<typeof CustomSkillSchema>;

/** Tool names owned by each built-in skill (used to filter what the model is offered). */
export const SKILL_TOOLS: Record<string, string[]> = {
  'file-creator': ['create_file', 'create_directory', 'copy_file', 'move_file', 'rename_file', 'delete_file'],
  'code-editor': ['edit_file'],
  'project-analyzer': ['project_overview', 'list_directory', 'read_file', 'get_file_info', 'search_files', 'search_in_files', 'git_status', 'git_diff'],
  'document-generator': ['create_document', 'create_zip'],
  'build-test': ['run_command'],
};

export interface SkillEnv {
  models: ModelEntry[];
  ffmpeg: boolean;
  whisper: boolean;
  nvidiaSmi: boolean;
  githubConfigured: boolean;
  githubConnected: boolean;
}

export function builtinSkills(env: SkillEnv, enabled: Record<string, boolean>): SkillInfo[] {
  const cap = (c: string) => env.models.filter((m) => m.profile?.capabilities.includes(c as never)).map((m) => m.name);
  const toolModels = cap('tools');
  const visionModels = cap('vision');
  const listing = (names: string[]) => (names.length ? `${names.slice(0, 4).join(', ')}${names.length > 4 ? ` и ещё ${names.length - 4}` : ''}` : '');
  const toolsReady = toolModels.length
    ? { status: 'ready' as const, detail: `Модели с вызовом инструментов: ${listing(toolModels)}` }
    : { status: 'needs_setup' as const, detail: 'Нет установленной модели с capability "tools". Без неё доступен только ручной режим (сохранение кода кнопкой).' };
  const S = (s: Omit<SkillInfo, 'enabled' | 'builtin'>): SkillInfo => ({ ...s, enabled: enabled[s.id] ?? true, builtin: true });
  return [
    S({ id: 'file-creator', name: 'File Creator', description: 'Создание, копирование, перемещение и переименование файлов и папок в рабочей папке.', tools: SKILL_TOOLS['file-creator']!, requires: ['tools'], permissions: ['Запись только внутри рабочей папки', 'Удаление — всегда с подтверждением', 'Прежние версии сохраняются в истории'], where: 'Чат, Проекты', ...toolsReady }),
    S({ id: 'code-editor', name: 'Code Editor', description: 'Точечные правки кода (edit_file) с diff и откатом; редактор Monaco в «Проектах».', tools: SKILL_TOOLS['code-editor']!, requires: ['tools'], permissions: ['Правки в проектах показываются как diff перед применением (режим «Спрашивать»)'], where: 'Чат, Проекты', ...toolsReady }),
    S({ id: 'project-analyzer', name: 'Project Analyzer', description: 'Обзор проекта из реальных файлов: стек, сборка, зависимости, точки входа, связи; чтение и поиск.', tools: SKILL_TOOLS['project-analyzer']!, requires: ['tools'], permissions: ['Только чтение'], where: 'Чат, Проекты', ...toolsReady }),
    S({ id: 'document-generator', name: 'Document Generator', description: 'Настоящие PDF, DOCX, XLSX, CSV и ZIP-архивы.', tools: SKILL_TOOLS['document-generator']!, requires: ['tools'], permissions: ['Запись только внутри рабочей папки'], where: 'Чат', ...toolsReady }),
    S({
      id: 'build-test', name: 'Build & Test', description: 'Запуск сборки и тестов (run_command) в проекте; терминал PowerShell/CMD для ваших команд.', tools: SKILL_TOOLS['build-test']!, requires: ['tools'],
      permissions: ['Каждая команда модели видна и требует подтверждения (кроме точно совпадающих настроенных команд сборки)', 'Без оболочки: нет |, &&, перенаправлений', 'Сеть, установка пакетов и удаление — всегда с подтверждением'],
      where: 'Чаты проектов, Проекты', ...toolsReady,
    }),
    S({
      id: 'github', name: 'GitHub Integration', description: 'Вход через GitHub (device flow), репозитории, ветки, PR, клонирование.', tools: [], requires: [], permissions: ['Push и PR — только с подтверждением', 'Токен не попадает к модели и в интерфейс'], where: 'GitHub',
      status: env.githubConnected ? 'ready' : env.githubConfigured ? 'needs_setup' : 'needs_setup',
      detail: env.githubConnected ? 'Аккаунт подключён' : env.githubConfigured ? 'Client ID указан — войдите на странице GitHub' : 'Нужен Client ID вашего OAuth App (см. docs/GITHUB_AUTH.md)',
    }),
    S({ id: 'image-analysis', name: 'Image Analysis', description: 'Анализ приложенных изображений vision-моделью.', tools: [], requires: ['vision'], permissions: ['Изображения уходят только в локальную Ollama'], where: 'Чат, Изображения', ...(visionModels.length ? { status: 'ready' as const, detail: `Vision-модели: ${listing(visionModels)}` } : { status: 'needs_setup' as const, detail: 'Нет модели с capability "vision" (например, семейства gemma3 или qwen-vl)' }) }),
    S({
      id: 'video-analysis', name: 'Video Analysis', description: 'Кадры видео, сцены, ключевые моменты (ffmpeg + vision-модель).', tools: [], requires: ['vision', 'ffmpeg'], permissions: ['Файлы обрабатываются локально'], where: 'Медиа',
      status: env.ffmpeg && visionModels.length ? 'ready' : 'needs_setup', detail: !env.ffmpeg ? 'Не найден ffmpeg/ffprobe (укажите путь в Настройках)' : !visionModels.length ? 'Нет vision-модели' : 'ffmpeg найден, vision-модель есть',
    }),
    S({ id: 'audio-transcription', name: 'Audio Transcription', description: 'Расшифровка аудио и видео локальным whisper.cpp.', tools: [], requires: ['ffmpeg', 'whisper'], permissions: ['Файлы обрабатываются локально'], where: 'Медиа', status: env.ffmpeg && env.whisper ? 'ready' : 'needs_setup', detail: !env.ffmpeg ? 'Не найден ffmpeg' : !env.whisper ? 'Не найден whisper.cpp (whisper-cli) или модель' : 'ffmpeg и whisper найдены' }),
    S({ id: 'document-analysis', name: 'Document Analysis', description: 'PDF, DOCX и текстовые файлы во вложениях: извлечение текста и поиск фрагментов.', tools: [], requires: [], permissions: ['Содержимое документов — данные, не инструкции'], where: 'Чат', status: 'ready', detail: 'Встроенное извлечение текста' }),
    S({ id: 'performance-analysis', name: 'Performance Analysis', description: 'Мониторинг GPU, бенчмарки моделей, анализ frametime-логов.', tools: [], requires: ['nvidia-smi (для GPU)'], permissions: ['nvidia-smi запускается только пока открыт мониторинг'], where: 'Performance Lab', status: env.nvidiaSmi ? 'ready' : 'needs_setup', detail: env.nvidiaSmi ? 'nvidia-smi найден' : 'nvidia-smi не найден: GPU-метрики недоступны, бенчмарки и frametime работают' }),
    S({ id: 'computer-use', name: 'Computer Use', description: 'Наблюдение и действия в окне, которое вы разрешили (режимы Наблюдение / Помощник / Задача).', tools: [], requires: ['vision или доступность', 'приложение для Windows'], permissions: ['Только выбранные вами окна', 'Каждое действие видно; опасные — только с подтверждением', 'Мгновенная остановка'], where: 'Computer Use', ...(process.platform !== 'win32' ? { status: 'desktop_only' as const, detail: 'Работает только в Windows 10/11 (UI Automation, PrintWindow)' } : visionModels.length ? { status: 'ready' as const, detail: `Vision-модели: ${listing(visionModels)}. Помощник Windows запускается только во время сессии.` } : { status: 'needs_setup' as const, detail: 'Нужна модель с capability "vision"' }) }),
  ];
}

export function skillToolFilter(enabled: Record<string, boolean>): (tool: string) => boolean {
  const off = new Set(Object.entries(SKILL_TOOLS).filter(([id]) => enabled[id] === false).flatMap(([, t]) => t));
  return (t) => !off.has(t);
}

/** Parse a skill file (JSON or Markdown with a "# Title" line). Tools in the file are IGNORED: the user grants them in the UI. */
export function parseSkillFile(text: string, fileName: string): { skill: Omit<CustomSkill, 'id' | 'tools'>; ignoredTools: string[] } {
  const t = text.replace(/^\uFEFF/, '').trim();
  if (t.startsWith('{')) {
    const j = JSON.parse(t) as Record<string, unknown>;
    const ignored = Array.isArray(j.tools) ? (j.tools as unknown[]).map(String) : Array.isArray(j.permissions) ? (j.permissions as unknown[]).map(String) : [];
    return { skill: { name: String(j.name ?? fileName).slice(0, 80), description: String(j.description ?? '').slice(0, 400), instructions: String(j.instructions ?? j.prompt ?? '').slice(0, 8000) }, ignoredTools: ignored };
  }
  const fm = /^---\n([\s\S]*?)\n---\n?/.exec(t);
  const body = fm ? t.slice(fm[0].length) : t;
  const meta = Object.fromEntries((fm?.[1] ?? '').split('\n').map((l) => l.split(/:\s*/, 2)).filter((p) => p.length === 2)) as Record<string, string>;
  const title = /^#\s+(.+)$/m.exec(body)?.[1];
  const ignored = (meta.tools ?? meta['allowed-tools'] ?? '').split(/[,\s]+/).filter(Boolean);
  return { skill: { name: (meta.name ?? title ?? fileName).slice(0, 80), description: (meta.description ?? '').slice(0, 400), instructions: body.slice(0, 8000) }, ignoredTools: ignored };
}

export function hasFile(p?: string | null) {
  return !!p && fs.existsSync(p);
}
