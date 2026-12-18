import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { makePptx } from '../docs/pptx.js';
import type { ResearchService } from '../research/service.js';
import type { MemoryRepo } from '../services/memory.js';
import type { Settings } from '../services/settings.js';
import { makeDocx, makePdf, makeXlsx, parseTable } from '../toolkit/docgen.js';
import { ClassroomClient, ClassroomHttpError, readClassroom, type CourseView } from './classroom.js';
import { formatStudyNote, parseStudyNote, studyLine } from './notes.js';
import { CLASSROOM_SCOPES, GoogleAuth, scrubSecrets, type SecretStore } from './oauth.js';
import { educationPrompt, studyNotesBlock, type EducationMode } from './prompt.js';

export const EducationConfigSchema = z.object({
  quiz: z.boolean().default(true),
  documents: z.boolean().default(true),
  injectMemory: z.boolean().default(false),
  mode: z.enum(['short', 'lesson', 'steps']).default('short'),
  /** Public OAuth client id. Not a secret. Empty until the user creates one. */
  googleClientId: z.string().max(200).regex(/^[A-Za-z0-9._~-]*$/).default(''),
});
export type EducationConfig = z.infer<typeof EducationConfigSchema>;

export interface EduDraft {
  id: string;
  title: string;
  body: string;
  /** Local label only. Never sent to Google. */
  courseId: string | null;
  courseworkId: string | null;
  updatedAt: number;
}

interface CacheFile {
  fetchedAt: number | null;
  ok: boolean;
  httpStatus: number | null;
  error: string | null;
  courses: CourseView[];
  warnings: string[];
}

const EMPTY_CACHE: CacheFile = { fetchedAt: null, ok: false, httpStatus: null, error: null, courses: [], warnings: [] };

function readJson(file: string): unknown {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}
function writeJson(file: string, value: unknown) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${randomUUID()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(value));
  fs.renameSync(tmp, file);
}

export type GoogleConnection = 'not_configured' | 'not_connected' | 'connected' | 'error';

/**
 * Education feature state lives in data/education*.json, not in the shared settings schema,
 * so it does not collide with other settings edits. Secrets stay in TokenStore.
 */
export class EducationService {
  readonly auth: GoogleAuth;
  constructor(private o: {
    dataDir: string;
    settings: () => Settings;
    memory: MemoryRepo;
    research: ResearchService;
    secrets: SecretStore;
    fetchImpl?: typeof fetch;
    tokenUrl?: string;
    authUrl?: string;
    classroomBase?: string;
    log?: (line: string) => void;
  }) {
    this.auth = new GoogleAuth({ store: o.secrets, clientId: () => this.config().googleClientId, tokenUrl: o.tokenUrl, authUrl: o.authUrl, fetchImpl: o.fetchImpl, log: o.log });
  }

  private file(name: string) {
    return path.join(this.o.dataDir, name);
  }

  config(): EducationConfig {
    const parsed = EducationConfigSchema.safeParse(readJson(this.file('education.json')) ?? {});
    return parsed.success ? parsed.data : EducationConfigSchema.parse({});
  }
  updateConfig(patch: Partial<EducationConfig>): EducationConfig {
    const next = EducationConfigSchema.parse({ ...this.config(), ...patch });
    writeJson(this.file('education.json'), next);
    return next;
  }

  private readCache(): CacheFile {
    const j = readJson(this.file('education-classroom.json'));
    const parsed = z.object({
      fetchedAt: z.number().nullable().default(null),
      ok: z.boolean().default(false),
      httpStatus: z.number().nullable().default(null),
      error: z.string().nullable().default(null),
      courses: z.array(z.unknown()).default([]),
      warnings: z.array(z.string()).default([]),
    }).safeParse(j ?? {});
    if (!parsed.success) return { ...EMPTY_CACHE };
    return { ...parsed.data, courses: parsed.data.courses as CourseView[] };
  }
  private writeCache(c: CacheFile) {
    writeJson(this.file('education-classroom.json'), { ...c, error: c.error ? scrubSecrets(c.error) : null });
  }

  async googleState(): Promise<{ google: GoogleConnection; detail: string }> {
    const cfg = this.config();
    const cache = this.readCache();
    const auth = await this.auth.status();
    if (!cfg.googleClientId) {
      return { google: 'not_configured', detail: 'OAuth client не указан. Создайте Desktop client в Google Cloud Console и вставьте client id. Готового client id в Kovrelon нет.' };
    }
    if (!cache.ok && cache.error) return { google: 'error', detail: cache.error };
    if (cache.ok && cache.fetchedAt) {
      return { google: 'connected', detail: `Последний успешный ответ Classroom API: ${new Date(cache.fetchedAt).toISOString()}. Список сам не обновляется.` };
    }
    if (auth.hasToken) return { google: 'not_connected', detail: 'Токен сохранён локально и в интерфейс не отдаётся. Список курсов ещё не загружался.' };
    return { google: 'not_connected', detail: 'Client ID указан. Вход — кнопка «Войти через Google» (loopback на 127.0.0.1). Вставлять токен не нужно.' };
  }

  async overview() {
    const cfg = this.config();
    const google = await this.googleState();
    const auth = await this.auth.status();
    const st = this.o.settings();
    const cache = cfg.googleClientId ? this.readCache() : { ...EMPTY_CACHE };
    return {
      config: cfg,
      assistance: st.skills.education !== false,
      google: {
        ...google,
        configured: auth.configured,
        hasSecret: auth.hasSecret,
        hasToken: auth.hasToken,
        grantedScope: auth.grantedScope,
        expiresAt: auth.expiresAt,
        protection: auth.protection,
        scopes: [...CLASSROOM_SCOPES],
      },
      classroom: cache,
      research: {
        web: st.network.web,
        provider: st.research.provider,
        configured: this.o.research.configured(st.research.provider),
      },
      privacy: 'Заметки, черновики и квизы лежат в базе Kovrelon на этом ПК. Токен Google шифруется и не попадает в чат. Kovrelon не сдаёт задания.',
    };
  }

  /** System-prompt fragment. Empty when the skill or this chat has education off. */
  promptFor(opts: { enabled: boolean; education?: boolean; educationMode?: EducationMode }): string {
    if (!opts.enabled || opts.education === false) return '';
    const cfg = this.config();
    const mode = opts.educationMode ?? cfg.mode;
    const notes = cfg.injectMemory ? this.noteLines(1200) : [];
    return [educationPrompt(mode), studyNotesBlock(notes)].filter(Boolean).join('\n\n');
  }

  private noteLines(maxChars: number): string[] {
    const lines: string[] = [];
    let used = 0;
    for (const m of this.o.memory.list({ kind: 'education' })) {
      const line = studyLine(m.content);
      if (used + line.length > maxChars) break;
      lines.push(line);
      used += line.length;
    }
    return lines;
  }

  notes() {
    return this.o.memory.list({ kind: 'education' }).map((m) => ({ id: m.id, ...parseStudyNote(m.content), createdAt: m.createdAt, updatedAt: m.updatedAt }));
  }
  addNote(n: { subject: string; topic: string; mistake: string }) {
    return this.o.memory.add({ kind: 'education', content: formatStudyNote(n), source: 'user' });
  }
  deleteNote(id: string) {
    const m = this.o.memory.get(id);
    if (!m || m.kind !== 'education') return false;
    return this.o.memory.delete(id);
  }

  drafts(): EduDraft[] {
    const j = readJson(this.file('education-drafts.json'));
    const parsed = z.array(z.object({
      id: z.string(),
      title: z.string(),
      body: z.string(),
      courseId: z.string().nullable(),
      courseworkId: z.string().nullable(),
      updatedAt: z.number(),
    })).safeParse(j ?? []);
    return parsed.success ? parsed.data.sort((a, b) => b.updatedAt - a.updatedAt) : [];
  }
  private saveDrafts(rows: EduDraft[]) {
    writeJson(this.file('education-drafts.json'), rows);
  }
  saveDraft(d: { id?: string; title: string; body: string; courseId?: string | null; courseworkId?: string | null }): EduDraft {
    const rows = this.drafts();
    const id = d.id && rows.some((r) => r.id === d.id) ? d.id : randomUUID();
    const row: EduDraft = {
      id,
      title: d.title.slice(0, 200),
      body: d.body.slice(0, 100_000),
      courseId: d.courseId?.slice(0, 128) || null,
      courseworkId: d.courseworkId?.slice(0, 128) || null,
      updatedAt: Date.now(),
    };
    this.saveDrafts([row, ...rows.filter((r) => r.id !== id)]);
    return row;
  }
  deleteDraft(id: string) {
    const rows = this.drafts();
    this.saveDrafts(rows.filter((r) => r.id !== id));
    return rows.some((r) => r.id === id);
  }

  async research(query: string, signal: AbortSignal) {
    const st = this.o.settings();
    const provider = st.research.provider;
    if (!st.network.web) {
      return { searched: false as const, reason: 'Веб-поиск выключен (Настройки → Сеть). Запрос никуда не отправлялся.' };
    }
    if (!this.o.research.configured(provider)) {
      return { searched: false as const, reason: `Веб-поиск включён, но провайдер «${provider}» не настроен. Другой поисковик не подставляется.` };
    }
    const r = await this.o.research.run(query, 'google', 'quick', signal, () => {});
    return {
      searched: true as const,
      provider: r.provider,
      engine: r.engine,
      queries: r.queries,
      notes: r.notes,
      sources: r.sources.map((s) => ({ n: s.n, title: s.title, url: s.url, site: s.site, fetched: s.fetched, snippet: (s.passages[0] ?? s.snippet).slice(0, 400) })),
    };
  }

  async generate(o: { title: string; markdown: string; format: 'pdf' | 'docx' | 'xlsx' | 'pptx' }) {
    if (!this.config().documents) {
      const err = new Error('Генерация документов выключена в настройках учёбы');
      (err as Error & { statusCode: number }).statusCode = 403;
      throw err;
    }
    const title = o.title.trim().slice(0, 200) || 'Заметки';
    const md = o.markdown.slice(0, 200_000);
    if (o.format === 'pdf') return { filename: 'study-notes.pdf', mime: 'application/pdf', body: await makePdf(title, md) };
    if (o.format === 'docx') return { filename: 'study-notes.docx', mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', body: makeDocx(title, md) };
    if (o.format === 'pptx') return { filename: 'study-notes.pptx', mime: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', body: makePptx(title, md) };
    const rows = parseTable(md);
    const table = rows.length ? rows : md.split('\n').map((l) => l.trim()).filter(Boolean).map((l) => [l]);
    return { filename: 'study-notes.xlsx', mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', body: makeXlsx([{ name: (title || 'Лист1').slice(0, 31), rows: table.length ? table : [['']] }]) };
  }

  private client() {
    return new ClassroomClient({
      base: this.o.classroomBase,
      fetchImpl: this.o.fetchImpl,
      token: async () => {
        const t = await this.auth.accessToken();
        if (!t) throw new ClassroomHttpError('Нет токена Google', 401);
        return t;
      },
    });
  }

  /** Fetch courses and coursework. Does not submit anything. */
  async refreshClassroom(signal?: AbortSignal) {
    const cfg = this.config();
    if (!cfg.googleClientId) {
      const err = new Error('OAuth client не указан');
      (err as Error & { statusCode: number }).statusCode = 409;
      throw err;
    }
    if (!(await this.auth.status()).hasToken) {
      const err = new Error('Вход в Google не выполнен');
      (err as Error & { statusCode: number }).statusCode = 409;
      throw err;
    }
    const run = () => readClassroom(this.client(), signal);
    let result;
    try {
      result = await run();
    } catch (e) {
      if (e instanceof ClassroomHttpError && e.status === 401) {
        try {
          await this.auth.forceRefresh();
          result = await run();
        } catch (e2) {
          const msg = `HTTP ${e.status}: ${e.message}. ${scrubSecrets((e2 as Error).message)}`;
          this.writeCache({ ...this.readCache(), fetchedAt: Date.now(), ok: false, httpStatus: 401, error: msg });
          const err = new Error(msg);
          (err as Error & { statusCode: number }).statusCode = 401;
          throw err;
        }
      } else {
        this.failCache(e);
        throw e;
      }
    }
    if (!result.courses.length && result.warnings.length) {
      const error = result.warnings.join(' ');
      const httpStatus = /HTTP 403/.test(error) ? 403 : /HTTP 401/.test(error) ? 401 : null;
      this.writeCache({ fetchedAt: Date.now(), ok: false, httpStatus, error, courses: [], warnings: result.warnings });
      const err = new Error(error);
      (err as Error & { statusCode: number }).statusCode = httpStatus ?? 502;
      throw err;
    }
    this.writeCache({ fetchedAt: Date.now(), ok: true, httpStatus: 200, error: null, courses: result.courses, warnings: result.warnings });
    return this.readCache();
  }

  private failCache(e: unknown) {
    const status = e instanceof ClassroomHttpError ? e.status : null;
    const message = scrubSecrets(e instanceof Error ? e.message : 'Ошибка Classroom');
    this.writeCache({ ...this.readCache(), fetchedAt: Date.now(), ok: false, httpStatus: status, error: status ? `HTTP ${status}: ${message}` : message });
  }
}
