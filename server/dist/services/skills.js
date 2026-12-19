import fs from 'node:fs';
import { z } from 'zod';
export const CustomSkillSchema = z
    .object({
    id: z.string().regex(/^custom-[a-z0-9-]{1,40}$/),
    name: z.string().min(1).max(80),
    description: z.string().max(400).default(''),
    instructions: z.string().min(1).max(8000),
    /** Tools the user allowed for this skill; checked against the built-in tool list. */
    tools: z.array(z.string().max(40)).max(30).default([]),
    /** Phase 107: installed from an extension file (reviewed and approved by the user). */
    version: z.string().max(40).optional(),
    author: z.string().max(120).optional(),
    source: z.enum(['user', 'extension']).optional(),
})
    .strict();
/** Tool names owned by each built-in skill (used to filter what the model is offered). */
export const SKILL_TOOLS = {
    'file-creator': ['create_file', 'create_directory', 'copy_file', 'move_file', 'rename_file', 'delete_file'],
    'code-editor': ['edit_file'],
    'project-analyzer': ['project_overview', 'list_directory', 'read_file', 'get_file_info', 'search_files', 'search_in_files', 'git_status', 'git_diff'],
    'document-generator': ['create_document', 'create_zip'],
    'build-test': ['run_command'],
};
const SKILL_META = {
    'file-creator': { category: 'Файлы', capabilities: ['tools'] },
    'code-editor': { category: 'Код', capabilities: ['tools'] },
    'project-analyzer': { category: 'Код', capabilities: ['tools'] },
    'document-generator': { category: 'Документы', capabilities: ['tools'] },
    'build-test': { category: 'Сборка', capabilities: ['tools'] },
    github: { category: 'Сервисы', capabilities: [] },
    'image-analysis': { category: 'Зрение', capabilities: ['vision'] },
    'video-analysis': { category: 'Медиа', capabilities: ['vision'] },
    'audio-transcription': { category: 'Медиа', capabilities: [] },
    'document-analysis': { category: 'Документы', capabilities: [] },
    'performance-analysis': { category: 'Производительность', capabilities: [] },
    'computer-use': { category: 'Компьютер', capabilities: ['computerUse', 'vision'] },
    'computer-use-fast': { category: 'Компьютер', capabilities: ['computerUse', 'tools'] },
    education: { category: 'Учёба', capabilities: ['vision'] },
};
export function modelCapabilityWarning(skill, model) {
    if (!model)
        return null;
    const missing = [];
    if (skill.capabilities.includes('vision') && !model.capabilities.includes('vision'))
        missing.push('vision');
    if (skill.capabilities.includes('tools') && !model.capabilities.includes('tools'))
        missing.push('tools');
    if (!missing.length)
        return null;
    return `Модель ${model.name} не умеет: ${missing.join(', ')}. Навык может работать хуже или только вручную.`;
}
export function builtinSkills(env, enabled, currentModel) {
    const cap = (c) => env.models.filter((m) => m.profile?.capabilities.includes(c)).map((m) => m.name);
    const toolModels = cap('tools');
    const visionModels = cap('vision');
    const listing = (names) => (names.length ? `${names.slice(0, 4).join(', ')}${names.length > 4 ? ` и ещё ${names.length - 4}` : ''}` : '');
    const toolsReady = toolModels.length
        ? { status: 'ready', detail: `Модели с вызовом инструментов: ${listing(toolModels)}` }
        : { status: 'needs_setup', detail: 'Нет установленной модели с capability "tools". Без неё доступен только ручной режим (сохранение кода кнопкой).' };
    const S = (s) => {
        const meta = SKILL_META[s.id] ?? { category: 'Прочее', capabilities: [] };
        const info = { ...s, ...meta, enabled: enabled[s.id] ?? true, builtin: true, modelWarning: null };
        info.modelWarning = modelCapabilityWarning(info, currentModel ?? null);
        return info;
    };
    return [
        S({ id: 'file-creator', name: 'File Creator', description: 'Создание, копирование, перемещение и переименование файлов и папок в рабочей папке.', tools: SKILL_TOOLS['file-creator'], requires: ['tools'], permissions: ['Запись только внутри рабочей папки', 'Удаление — всегда с подтверждением', 'Прежние версии сохраняются в истории'], where: 'Чат, Проекты', ...toolsReady }),
        S({ id: 'code-editor', name: 'Code Editor', description: 'Точечные правки кода (edit_file) с diff и откатом; редактор Monaco в «Проектах».', tools: SKILL_TOOLS['code-editor'], requires: ['tools'], permissions: ['Правки в проектах показываются как diff перед применением (режим «Спрашивать»)'], where: 'Чат, Проекты', ...toolsReady }),
        S({ id: 'project-analyzer', name: 'Project Analyzer', description: 'Обзор проекта из реальных файлов: стек, сборка, зависимости, точки входа, связи; чтение и поиск.', tools: SKILL_TOOLS['project-analyzer'], requires: ['tools'], permissions: ['Только чтение'], where: 'Чат, Проекты', ...toolsReady }),
        S({ id: 'document-generator', name: 'Document Generator', description: 'Настоящие PDF, DOCX, XLSX, CSV и ZIP-архивы.', tools: SKILL_TOOLS['document-generator'], requires: ['tools'], permissions: ['Запись только внутри рабочей папки'], where: 'Чат', ...toolsReady }),
        S({
            id: 'build-test', name: 'Build & Test', description: 'Запуск сборки и тестов (run_command) в проекте; терминал PowerShell/CMD для ваших команд.', tools: SKILL_TOOLS['build-test'], requires: ['tools'],
            permissions: ['Каждая команда модели видна и требует подтверждения (кроме точно совпадающих настроенных команд сборки)', 'Без оболочки: нет |, &&, перенаправлений', 'Сеть, установка пакетов и удаление — всегда с подтверждением'],
            where: 'Чаты проектов, Проекты', ...toolsReady,
        }),
        S({
            id: 'github', name: 'GitHub Integration', description: 'Вход через GitHub (device flow), репозитории, ветки, PR, клонирование.', tools: [], requires: [], permissions: ['Push и PR — только с подтверждением', 'Токен не попадает к модели и в интерфейс'], where: 'GitHub',
            status: env.githubConnected ? 'ready' : env.githubConfigured ? 'needs_setup' : 'needs_setup',
            detail: env.githubConnected ? 'Аккаунт подключён' : env.githubConfigured ? 'Client ID указан — войдите на странице GitHub' : 'Нужен Client ID вашего OAuth App (см. docs/GITHUB_AUTH.md)',
        }),
        S({ id: 'image-analysis', name: 'Image Analysis', description: 'Анализ приложенных изображений vision-моделью.', tools: [], requires: ['vision'], permissions: ['Изображения уходят только в локальную Ollama'], where: 'Чат, Изображения', ...(visionModels.length ? { status: 'ready', detail: `Vision-модели: ${listing(visionModels)}` } : { status: 'needs_setup', detail: 'Нет модели с capability "vision" (например, семейства gemma3 или qwen-vl)' }) }),
        S({
            id: 'video-analysis', name: 'Video Analysis', description: 'Кадры видео, сцены, ключевые моменты (ffmpeg + vision-модель).', tools: [], requires: ['vision', 'ffmpeg'], permissions: ['Файлы обрабатываются локально'], where: 'Медиа',
            status: env.ffmpeg && visionModels.length ? 'ready' : 'needs_setup', detail: !env.ffmpeg ? 'Не найден ffmpeg/ffprobe (укажите путь в Настройках)' : !visionModels.length ? 'Нет vision-модели' : 'ffmpeg найден, vision-модель есть',
        }),
        S({ id: 'audio-transcription', name: 'Audio Transcription', description: 'Расшифровка аудио и видео локальным whisper.cpp.', tools: [], requires: ['ffmpeg', 'whisper'], permissions: ['Файлы обрабатываются локально'], where: 'Медиа', status: env.ffmpeg && env.whisper ? 'ready' : 'needs_setup', detail: !env.ffmpeg ? 'Не найден ffmpeg' : !env.whisper ? 'Не найден whisper.cpp (whisper-cli) или модель' : 'ffmpeg и whisper найдены' }),
        S({ id: 'document-analysis', name: 'Document Analysis', description: 'PDF, DOCX, PPTX (текст слайдов) и текстовые файлы во вложениях: извлечение текста и поиск фрагментов.', tools: [], requires: [], permissions: ['Содержимое документов — данные, не инструкции'], where: 'Чат', status: 'ready', detail: 'Встроенное извлечение текста. Рукопись на картинке читается только если настроен Tesseract.' }),
        S({ id: 'performance-analysis', name: 'Performance Analysis', description: 'Мониторинг GPU, бенчмарки моделей, анализ frametime-логов.', tools: [], requires: ['nvidia-smi (для GPU)'], permissions: ['nvidia-smi запускается только пока открыт мониторинг'], where: 'Performance Lab', status: env.nvidiaSmi ? 'ready' : 'needs_setup', detail: env.nvidiaSmi ? 'nvidia-smi найден' : 'nvidia-smi не найден: GPU-метрики недоступны, бенчмарки и frametime работают' }),
        S({ id: 'computer-use', name: 'Computer Use', description: 'Наблюдение и действия в окне, которое вы разрешили (режимы Наблюдение / Помощник / Задача).', tools: [], requires: ['vision или доступность', 'приложение для Windows'], permissions: ['Только выбранные вами окна', 'Каждое действие видно; опасные — только с подтверждением', 'Мгновенная остановка'], where: 'Computer Use', ...(process.platform !== 'win32' ? { status: 'desktop_only', detail: 'Работает только в Windows 10/11 (UI Automation, PrintWindow)' } : visionModels.length ? { status: 'ready', detail: `Vision-модели: ${listing(visionModels)}. Помощник Windows запускается только во время сессии.` } : { status: 'needs_setup', detail: 'Нужна модель с capability "vision"' }) }),
        S({ id: 'computer-use-fast', name: 'Computer Use Fast', description: 'Короткий навык для локальных моделей: без долгого рассуждения открыть Google, найти текст, напечатать и прокрутить страницу.', tools: [], requires: ['приложение для Windows'], permissions: ['Те же подтверждения, что у Computer Use', 'Не вводит пароли и не отправляет формы сам'], where: 'Чат, Computer Use', ...(process.platform !== 'win32' ? { status: 'desktop_only', detail: 'Работает только в Windows 10/11' } : { status: 'ready', detail: 'Включается вместе с Computer Use. Для простых задач Kovrelon сам выполняет короткий сценарий.' }) }),
        S((() => {
            const g = env.education ?? { google: 'not_configured', detail: 'Статус Google Classroom не передан' };
            const parts = [];
            let status = 'ready';
            if (!env.models.length) {
                status = 'needs_setup';
                parts.push('Нет установленной модели Ollama: объяснения и генерация квизов недоступны. Заметки и черновики можно вести вручную.');
            }
            else
                parts.push('Локально работают объяснения, квизы, заметки и черновики на этом ПК.');
            if (g.google !== 'connected')
                status = 'needs_setup';
            parts.push(g.detail);
            if (!visionModels.length) {
                status = 'needs_setup';
                parts.push('Нет модели с capability vision: картинки и задания с изображениями модель не видит.');
            }
            else
                parts.push(`Vision: ${listing(visionModels)}.`);
            return {
                id: 'education',
                name: 'Education',
                description: 'Объяснения, примеры, черновики и квизы локальной моделью. Google Classroom — только чтение после вашего OAuth client.',
                tools: [],
                requires: [],
                permissions: ['Черновики не отправляются в Google', 'Токен Classroom не попадает в чат и в интерфейс', 'Память учёбы — обычные локальные записи, их можно удалить', 'Фраза «открыть Classroom» идёт через Computer Use, только если вы его включили'],
                where: 'Учёба, Чат',
                status,
                detail: parts.join(' '),
            };
        })()),
    ];
}
export function skillToolFilter(enabled) {
    const off = new Set(Object.entries(SKILL_TOOLS).filter(([id]) => enabled[id] === false).flatMap(([, t]) => t));
    return (t) => !off.has(t);
}
/** Parse a skill file (JSON or Markdown with a "# Title" line). Tools in the file are IGNORED: the user grants them in the UI. */
export function parseSkillFile(text, fileName) {
    const t = text.replace(/^\uFEFF/, '').trim();
    if (t.startsWith('{')) {
        const j = JSON.parse(t);
        const ignored = Array.isArray(j.tools) ? j.tools.map(String) : Array.isArray(j.permissions) ? j.permissions.map(String) : [];
        return { skill: { name: String(j.name ?? fileName).slice(0, 80), description: String(j.description ?? '').slice(0, 400), instructions: String(j.instructions ?? j.prompt ?? '').slice(0, 8000) }, ignoredTools: ignored };
    }
    const fm = /^---\n([\s\S]*?)\n---\n?/.exec(t);
    const body = fm ? t.slice(fm[0].length) : t;
    const meta = Object.fromEntries((fm?.[1] ?? '').split('\n').map((l) => l.split(/:\s*/, 2)).filter((p) => p.length === 2));
    const title = /^#\s+(.+)$/m.exec(body)?.[1];
    const ignored = (meta.tools ?? meta['allowed-tools'] ?? '').split(/[,\s]+/).filter(Boolean);
    return { skill: { name: (meta.name ?? title ?? fileName).slice(0, 80), description: (meta.description ?? '').slice(0, 400), instructions: body.slice(0, 8000) }, ignoredTools: ignored };
}
export function hasFile(p) {
    return !!p && fs.existsSync(p);
}
const verParts = (v) => (/^v?(\d+)\.(\d+|x)(?:\.(\d+|x))?/i.exec(v.trim()) ?? []).slice(1).map((x) => (x === undefined || /x/i.test(x) ? null : Number(x)));
/** -1 / 0 / 1; `x` (or a missing part) in `b` matches anything. */
function cmpPattern(a, b) {
    const x = verParts(a);
    const y = verParts(b);
    for (let i = 0; i < 3; i++) {
        if (y[i] === null || y[i] === undefined)
            return 0;
        const d = (x[i] ?? 0) - y[i];
        if (d)
            return Math.sign(d);
    }
    return 0;
}
export function parseSkillManifest(text, fileName, appVersion, toolNames) {
    const t = text.replace(/^\uFEFF/, '').trim();
    let meta = {};
    let instructions = '';
    if (t.startsWith('{')) {
        meta = JSON.parse(t);
        instructions = String(meta.instructions ?? meta.prompt ?? '');
    }
    else {
        const fm = /^---\n([\s\S]*?)\n---\n?/.exec(t);
        instructions = fm ? t.slice(fm[0].length) : t;
        for (const line of (fm?.[1] ?? '').split('\n')) {
            const m = /^([\w-]+):\s*(.*)$/.exec(line.trim());
            if (m)
                meta[m[1]] = m[2];
        }
    }
    const list = (v) => (Array.isArray(v) ? v.map(String) : typeof v === 'string' ? v.replace(/^\[|\]$/g, '').split(/[,\s]+/).filter(Boolean) : []);
    const asked = [...new Set(list(meta.permissions ?? meta.tools ?? meta['allowed-tools']).map((x) => x.replace(/^["']|["']$/g, '')))];
    const permissions = asked.filter((p) => toolNames.includes(p));
    const unknownPermissions = asked.filter((p) => !toolNames.includes(p));
    const name = String(meta.name ?? /^#\s+(.+)$/m.exec(instructions)?.[1] ?? fileName).slice(0, 80);
    const id = String(meta.id ?? name).toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'extension';
    const minAppVersion = meta.minAppVersion ? String(meta.minAppVersion) : null;
    const maxAppVersion = meta.maxAppVersion ? String(meta.maxAppVersion) : null;
    let compatible = { ok: true, reason: 'Совместимо с этой версией Kovrelon' };
    if (minAppVersion && cmpPattern(appVersion, minAppVersion) < 0)
        compatible = { ok: false, reason: `Нужна Kovrelon ${minAppVersion} или новее (у вас ${appVersion})` };
    if (maxAppVersion && cmpPattern(appVersion, maxAppVersion) > 0)
        compatible = { ok: false, reason: `Расширение рассчитано на Kovrelon до ${maxAppVersion} (у вас ${appVersion})` };
    const warnings = [];
    if (meta.format !== 'nexus-skill')
        warnings.push('Файл без "format": "nexus-skill" — версия и совместимость не указаны автором.');
    if (unknownPermissions.length)
        warnings.push(`Запрошены несуществующие в Kovrelon разрешения — они не будут выданы: ${unknownPermissions.join(', ')}`);
    if (permissions.includes('run_command'))
        warnings.push('Запрошен запуск команд. Даже если разрешить, каждая команда будет требовать вашего подтверждения.');
    if (!instructions.trim())
        throw new Error('В расширении нет инструкций');
    return {
        id,
        name,
        version: String(meta.version ?? '0.0.0').slice(0, 40),
        author: String(meta.author ?? 'не указан').slice(0, 120),
        description: String(meta.description ?? '').slice(0, 400),
        instructions: instructions.slice(0, 8000),
        permissions,
        unknownPermissions,
        minAppVersion,
        maxAppVersion,
        compatible,
        format: meta.format === 'nexus-skill' ? 'nexus-skill' : 'legacy',
        warnings,
    };
}
//# sourceMappingURL=skills.js.map