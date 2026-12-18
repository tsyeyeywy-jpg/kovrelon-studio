/**
 * Read-only Google Classroom client.
 * Documented list methods only. There is no turn-in, no patch, and no student-answer write.
 * https://developers.google.com/classroom/reference/rest
 */

export class ClassroomHttpError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

/** Pathname (no query) that Kovrelon is allowed to GET. */
const ALLOWED: RegExp[] = [
  /^\/v1\/courses$/,
  /^\/v1\/courses\/[^/]+\/courseWork$/,
  /^\/v1\/courses\/[^/]+\/courseWork\/(?:[^/]+|-)\/studentSubmissions$/,
  /^\/v1\/courses\/[^/]+\/courseWorkMaterials$/,
  /^\/v1\/courses\/[^/]+\/announcements$/,
];

export function assertClassroomGet(urlPath: string): void {
  if (/^https?:/i.test(urlPath)) throw new Error('Адрес Classroom должен быть путём API, не произвольным URL');
  if (/turnIn|reclaim|modifyAssignees|:return|:modify/i.test(urlPath)) {
    throw new Error('Kovrelon не сдаёт задания и не меняет ответы в Classroom');
  }
  const path = urlPath.split('?')[0] ?? '';
  if (!ALLOWED.some((r) => r.test(path))) throw new Error(`Запрос Classroom не входит в разрешённый список чтения: ${path}`);
}

export interface CourseView {
  id: string;
  name: string;
  section: string | null;
  courseState: string;
  alternateLink: string | null;
  role: 'student' | 'teacher' | 'both';
  error: string | null;
  work: WorkView[];
  materials: MaterialView[];
  announcements: AnnouncementView[];
}
export interface WorkView {
  id: string;
  title: string;
  description: string | null;
  state: string | null;
  due: string | null;
  alternateLink: string | null;
  maxPoints: number | null;
  workType: string | null;
  submission: { id: string; state: string; late: boolean | null; assignedGrade: number | null } | null;
}
export interface MaterialView {
  id: string;
  title: string;
  description: string | null;
  alternateLink: string | null;
  links: { title: string; url: string }[];
}
export interface AnnouncementView {
  id: string;
  text: string;
  creationTime: string | null;
  alternateLink: string | null;
}

const str = (v: unknown, max = 4000) => (typeof v === 'string' ? v.slice(0, max) : null);
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);

/** Calendar date plus UTC time-of-day, as Classroom returns them. */
export function formatDue(row: { dueDate?: { year?: number; month?: number; day?: number }; dueTime?: { hours?: number; minutes?: number } } | null | undefined): string | null {
  const d = row?.dueDate;
  if (!d || typeof d.year !== 'number' || typeof d.month !== 'number' || typeof d.day !== 'number') return null;
  const date = `${d.year}-${String(d.month).padStart(2, '0')}-${String(d.day).padStart(2, '0')}`;
  const t = row?.dueTime;
  if (t && (typeof t.hours === 'number' || typeof t.minutes === 'number')) {
    return `${date} ${String(t.hours ?? 0).padStart(2, '0')}:${String(t.minutes ?? 0).padStart(2, '0')} UTC`;
  }
  return date;
}

export function parseCourses(body: unknown): { courses: { id: string; name: string; section: string | null; courseState: string; alternateLink: string | null }[]; nextPageToken: string | null } {
  const o = (body ?? {}) as { courses?: unknown; nextPageToken?: unknown };
  const list = Array.isArray(o.courses) ? o.courses : [];
  const courses = [];
  for (const raw of list) {
    const c = raw as Record<string, unknown>;
    const id = str(c.id, 128);
    const name = str(c.name, 300);
    if (!id || !name) continue;
    courses.push({ id, name, section: str(c.section, 200), courseState: str(c.courseState, 40) ?? 'UNKNOWN', alternateLink: str(c.alternateLink, 500) });
  }
  return { courses, nextPageToken: typeof o.nextPageToken === 'string' ? o.nextPageToken : null };
}

interface RawWork {
  id: string;
  title: string;
  description: string | null;
  state: string | null;
  due: string | null;
  alternateLink: string | null;
  maxPoints: number | null;
  workType: string | null;
}

export function parseCourseWork(body: unknown): RawWork[] {
  const list = ((body ?? {}) as { courseWork?: unknown }).courseWork;
  if (!Array.isArray(list)) return [];
  const out: RawWork[] = [];
  for (const raw of list) {
    const w = raw as Record<string, unknown>;
    const id = str(w.id, 128);
    const title = str(w.title, 300);
    if (!id || !title) continue;
    out.push({
      id,
      title,
      description: str(w.description, 2000),
      state: str(w.state, 40),
      due: formatDue(w as { dueDate?: { year?: number; month?: number; day?: number }; dueTime?: { hours?: number; minutes?: number } }),
      alternateLink: str(w.alternateLink, 500),
      maxPoints: num(w.maxPoints),
      workType: str(w.workType, 40),
    });
  }
  return out;
}

/** Submission state only. Attachment and answer bodies from the API are dropped. */
export function parseSubmissions(body: unknown): { courseWorkId: string; id: string; state: string; late: boolean | null; assignedGrade: number | null }[] {
  const list = ((body ?? {}) as { studentSubmissions?: unknown }).studentSubmissions;
  if (!Array.isArray(list)) return [];
  const out = [];
  for (const raw of list) {
    const s = raw as Record<string, unknown>;
    const id = str(s.id, 128);
    const courseWorkId = str(s.courseWorkId, 128);
    const state = str(s.state, 40);
    if (!id || !courseWorkId || !state) continue;
    out.push({ id, courseWorkId, state, late: typeof s.late === 'boolean' ? s.late : null, assignedGrade: num(s.assignedGrade) });
  }
  return out;
}

function linksOf(materials: unknown): { title: string; url: string }[] {
  if (!Array.isArray(materials)) return [];
  const out: { title: string; url: string }[] = [];
  for (const raw of materials) {
    const m = raw as Record<string, unknown>;
    const link = m.link as { url?: unknown; title?: unknown } | undefined;
    if (typeof link?.url === 'string') out.push({ title: typeof link.title === 'string' ? link.title.slice(0, 200) : link.url.slice(0, 200), url: link.url.slice(0, 500) });
    const yt = m.youtubeVideo as { alternateLink?: unknown; title?: unknown } | undefined;
    if (typeof yt?.alternateLink === 'string') out.push({ title: typeof yt.title === 'string' ? yt.title.slice(0, 200) : 'YouTube', url: yt.alternateLink.slice(0, 500) });
    const drive = (m.driveFile as { driveFile?: { title?: unknown; alternateLink?: unknown } } | undefined)?.driveFile;
    if (typeof drive?.alternateLink === 'string') out.push({ title: typeof drive.title === 'string' ? drive.title.slice(0, 200) : 'Drive', url: drive.alternateLink.slice(0, 500) });
  }
  return out.slice(0, 12);
}

export function parseMaterials(body: unknown): MaterialView[] {
  const o = (body ?? {}) as { courseWorkMaterial?: unknown };
  const list = Array.isArray(o.courseWorkMaterial) ? o.courseWorkMaterial : [];
  const out: MaterialView[] = [];
  for (const raw of list) {
    const m = raw as Record<string, unknown>;
    const id = str(m.id, 128);
    const title = str(m.title, 300);
    if (!id || !title) continue;
    out.push({ id, title, description: str(m.description, 1000), alternateLink: str(m.alternateLink, 500), links: linksOf(m.materials) });
  }
  return out;
}

export function parseAnnouncements(body: unknown): AnnouncementView[] {
  const list = ((body ?? {}) as { announcements?: unknown }).announcements;
  if (!Array.isArray(list)) return [];
  const out: AnnouncementView[] = [];
  for (const raw of list) {
    const a = raw as Record<string, unknown>;
    const id = str(a.id, 128);
    const text = str(a.text, 2000);
    if (!id || text === null) continue;
    out.push({ id, text, creationTime: str(a.creationTime, 40), alternateLink: str(a.alternateLink, 500) });
  }
  return out;
}

function courseId(id: string) {
  if (!/^[\w.-]{1,128}$/.test(id)) throw new Error('Некорректный id курса');
  return encodeURIComponent(id);
}

export interface ClassroomReader {
  courses(role: 'student' | 'teacher', signal?: AbortSignal): Promise<unknown[]>;
  courseWork(courseId: string, signal?: AbortSignal): Promise<unknown[]>;
  submissions(courseId: string, signal?: AbortSignal): Promise<unknown[]>;
  materials(courseId: string, signal?: AbortSignal): Promise<unknown[]>;
  announcements(courseId: string, signal?: AbortSignal): Promise<unknown[]>;
}

export async function readClassroom(api: ClassroomReader, signal?: AbortSignal): Promise<{ courses: CourseView[]; warnings: string[] }> {
  const warnings: string[] = [];
  const byId = new Map<string, CourseView>();
  for (const role of ['student', 'teacher'] as const) {
    let rows: unknown[];
    try {
      rows = await api.courses(role, signal);
    } catch (e) {
      if (e instanceof ClassroomHttpError && e.status === 401) throw e;
      const label = role === 'student' ? 'Курсы ученика' : 'Курсы учителя';
      warnings.push(e instanceof ClassroomHttpError ? `${label}: HTTP ${e.status}: ${e.message}` : `${label}: ${(e as Error).message}`);
      continue;
    }
    for (const raw of rows) {
      const parsed = parseCourses({ courses: [raw] }).courses[0];
      if (!parsed) continue;
      const prev = byId.get(parsed.id);
      if (prev) prev.role = 'both';
      else byId.set(parsed.id, { ...parsed, role, error: null, work: [], materials: [], announcements: [] });
    }
  }
  const courses = [...byId.values()].slice(0, 40);
  if (byId.size > courses.length) warnings.push(`Показаны первые ${courses.length} курсов.`);
  for (const course of courses) {
    try {
      const work = parseCourseWork({ courseWork: await api.courseWork(course.id, signal) });
      const subs = parseSubmissions({ studentSubmissions: await api.submissions(course.id, signal) });
      const byWork = new Map(subs.map((s) => [s.courseWorkId, s]));
      course.work = work.slice(0, 80).map((w) => {
        const s = byWork.get(w.id);
        return { ...w, submission: s ? { id: s.id, state: s.state, late: s.late, assignedGrade: s.assignedGrade } : null };
      });
      course.materials = parseMaterials({ courseWorkMaterial: await api.materials(course.id, signal) }).slice(0, 40);
      course.announcements = parseAnnouncements({ announcements: await api.announcements(course.id, signal) }).slice(0, 20);
    } catch (e) {
      if (e instanceof ClassroomHttpError && e.status === 401) throw e;
      course.error = e instanceof ClassroomHttpError ? `HTTP ${e.status}: ${e.message}` : (e as Error).message;
    }
  }
  return { courses, warnings };
}

export class ClassroomClient implements ClassroomReader {
  constructor(private o: { base?: string; fetchImpl?: typeof fetch; token: () => Promise<string> }) {}

  private base() {
    return (this.o.base ?? 'https://classroom.googleapis.com').replace(/\/$/, '');
  }

  private async pages(path: string, key: string, signal?: AbortSignal): Promise<unknown[]> {
    const all: unknown[] = [];
    let page: string | null = null;
    for (let i = 0; i < 8; i++) {
      const joiner = path.includes('?') ? '&' : '?';
      const urlPath = page ? `${path}${joiner}pageToken=${encodeURIComponent(page)}` : path;
      const body = await this.getJson(urlPath, signal);
      const chunk = (body as Record<string, unknown>)[key];
      if (Array.isArray(chunk)) all.push(...chunk);
      const next = (body as { nextPageToken?: unknown }).nextPageToken;
      if (typeof next !== 'string' || !next || next.length > 500) break;
      page = next;
    }
    return all;
  }

  private async getJson(urlPath: string, signal?: AbortSignal): Promise<unknown> {
    assertClassroomGet(urlPath);
    const token = await this.o.token();
    const fetchImpl = this.o.fetchImpl ?? fetch;
    let res: Response;
    try {
      res = await fetchImpl(`${this.base()}${urlPath}`, {
        method: 'GET',
        headers: { authorization: `Bearer ${token}`, accept: 'application/json' },
        signal,
      });
    } catch (e) {
      throw new ClassroomHttpError(`Classroom API недоступен: ${(e as Error).message}`, 502);
    }
    const text = await res.text();
    let json: unknown = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      json = null;
    }
    if (!res.ok) {
      const msg = (json as { error?: { message?: string } } | null)?.error?.message || text.slice(0, 400) || res.statusText;
      throw new ClassroomHttpError(msg.slice(0, 500), res.status);
    }
    return json ?? {};
  }

  courses(role: 'student' | 'teacher', signal?: AbortSignal) {
    const who = role === 'student' ? 'studentId=me' : 'teacherId=me';
    return this.pages(`/v1/courses?courseStates=ACTIVE&pageSize=50&${who}`, 'courses', signal);
  }
  courseWork(id: string, signal?: AbortSignal) {
    return this.pages(`/v1/courses/${courseId(id)}/courseWork?pageSize=50&orderBy=dueDate%20asc`, 'courseWork', signal);
  }
  submissions(id: string, signal?: AbortSignal) {
    return this.pages(`/v1/courses/${courseId(id)}/courseWork/-/studentSubmissions?userId=me&pageSize=50`, 'studentSubmissions', signal);
  }
  materials(id: string, signal?: AbortSignal) {
    return this.pages(`/v1/courses/${courseId(id)}/courseWorkMaterials?pageSize=40`, 'courseWorkMaterial', signal);
  }
  announcements(id: string, signal?: AbortSignal) {
    return this.pages(`/v1/courses/${courseId(id)}/announcements?pageSize=20`, 'announcements', signal);
  }
}
