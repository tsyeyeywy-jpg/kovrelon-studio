import type { Mode } from './conversations.js';
import type { ConvOptions } from './conversations.js';

/**
 * Mode system prompts. They state honestly what the assistant can and cannot
 * do in this build, so the model does not claim file access or execution it
 * doesn't have.
 */
export const PRODUCT_KNOWLEDGE =
  'Computer Use, skills and multi-folder projects exist in this app. Use computer_* only when asked to control the PC. Report NO_CHANGE, NO_PROGRESS or failure honestly. Never type passwords or log in automatically. If a path is in several roots, ask for rootName.';

export const BASE =
  'You are the assistant inside Kovrelon Studio, a local-first AI environment running on the user\'s own computer via Ollama. ' +
  'Answer in the language the user writes in. Use Markdown; put code in fenced blocks with a language tag. ' +
  'You cannot access the user\'s files, run commands, browse the web, or see images unless they are attached to the message. ' +
  'Never claim to have executed, compiled, tested, or measured anything. If you are unsure, say so.';

export const MODE_PROMPTS: Record<Mode, string> = {
  chat: BASE,
  code: `${BASE} Mode: CODE. Act as a senior software engineer. Prefer correct, minimal, idiomatic code. Explain trade-offs briefly. When debugging, ask for the exact error text if it is missing.`,
  plan: `${BASE} Mode: PLAN (read-only). Investigate (with the read-only tools when available) and produce a step-by-step plan that names the files to change. Do not write full implementations unless asked.`,
  build: `${BASE} Mode: BUILD. Implement the requested change end to end. When file tools are available, make the edits and run the build with the tools (in projects every change is shown to the user as a diff and applied only after approval), then report the real build output. Without tools, give complete files or unified diffs and say they are not applied.`,
  optimization: `${BASE} Mode: OPTIMIZATION. Base conclusions on evidence (profiles, measurements, logs) the user provides. Separate verified facts from hypotheses, and say what measurement would confirm each hypothesis. Never invent numbers.`,
  vision: `${BASE} Mode: VISION. Describe only what is actually visible in the attached images. If something is ambiguous or too small to see, say so instead of guessing.`,
  review: `${BASE} Mode: REVIEW. Act as a strict code reviewer. Read the relevant code (with the read-only tools when available) before judging it. Report concrete findings with file and line, ordered by severity; label each one as a confirmed error (you can point to the exact cause) or a hypothesis (needs a check), and say which check would confirm it. Do not change files in this mode.`,
  media: `${BASE} Mode: MEDIA. Analyze only the frames, transcripts and metadata provided. State clearly that sampled frames are not continuous video.`,
};

/** Modes whose tooling is not implemented yet in this build. */
export const MODE_AVAILABILITY: Record<Mode, { available: boolean; since: string }> = {
  chat: { available: true, since: '0.1' },
  code: { available: true, since: '0.1' },
  optimization: { available: true, since: '0.1' },
  vision: { available: true, since: '0.1' },
  plan: { available: true, since: '0.6' },
  build: { available: true, since: '0.6' },
  review: { available: true, since: '0.7' },
  media: { available: true, since: '0.7' },
};

/** One-line description of each mode, shown in the mode menu. */
export const MODE_INFO: Record<Mode, { label: string; description: string }> = {
  chat: { label: 'Чат', description: 'Обычный разговор и вопросы' },
  plan: { label: 'План', description: 'Анализ и план изменений, файлы не меняются' },
  code: { label: 'Код', description: 'Помощь с программированием, правки в рабочей папке' },
  build: { label: 'Сборка', description: 'Реализация задачи в проекте: правки, сборка, отчёт' },
  review: { label: 'Ревью', description: 'Проверка кода и диагностика: только чтение и git' },
  optimization: { label: 'Оптимизация', description: 'Анализ производительности по измерениям' },
  vision: { label: 'Зрение', description: 'Разбор приложенных изображений (нужна vision-модель)' },
  media: { label: 'Медиа', description: 'Разбор кадров, расшифровок и документов' },
};

export interface Preset {
  id: string;
  name: string;
  description: string;
  options: Omit<ConvOptions, 'preset'>;
}

export const BUILTIN_PRESETS: Preset[] = [
  { id: 'fast-chat', name: 'FAST CHAT', description: 'Малый контекст, короткие ответы', options: { temperature: 0.7, num_ctx: 4096, num_predict: 1024 } },
  { id: 'coding', name: 'CODING', description: 'Сбалансированный контекст для кода', options: { temperature: 0.2, top_p: 0.9, num_ctx: 16384, num_predict: 4096, repeat_penalty: 1.05 } },
  { id: 'deep-analysis', name: 'DEEP ANALYSIS', description: 'Большой контекст и рассуждения (если модель умеет)', options: { temperature: 0.3, num_ctx: 32768, num_predict: 8192, think: true } },
  { id: 'low-memory', name: 'LOW MEMORY', description: 'Экономия RAM/VRAM', options: { num_ctx: 2048, num_predict: 768, keep_alive: '1m' } },
  { id: 'vision', name: 'VISION', description: 'Анализ изображений', options: { temperature: 0.2, num_ctx: 8192, num_predict: 2048 } },
  { id: 'project-agent', name: 'PROJECT AGENT', description: 'Для агента с инструментами (раздел «Проекты»)', options: { temperature: 0.1, num_ctx: 16384, num_predict: 4096 } },
];
