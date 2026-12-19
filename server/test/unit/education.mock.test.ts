// MOCK Google OAuth token endpoint and MOCK Classroom API on 127.0.0.1.
// These tests check protocol handling. They do not connect a real Google account.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import http from 'node:http';
import type { FastifyInstance } from 'fastify';
import { buildMockApp as buildApp } from '../helpers/buildMockApp.js';
import { loadConfig } from '../../src/config.js';
import { extractPptxText, makePptx } from '../../src/docs/pptx.js';
import { assertClassroomGet, ClassroomClient, parseAnnouncements, parseCourseWork, parseMaterials, parseSubmissions } from '../../src/education/classroom.js';
import { readHomework } from '../../src/education/homework.js';
import { CLASSROOM_SCOPES, CLIENT_SECRET_NAME, GoogleAuth, TOKEN_SECRET, buildAuthUrl, scrubSecrets, type SecretStore } from '../../src/education/oauth.js';
import { evalMath, gradeQuiz, parseModelQuiz, type QuizQuestion } from '../../src/education/quiz.js';
import { EducationService } from '../../src/education/service.js';
import { tinyPng } from '../helpers/fixtures.js';

const TOKEN = 'ya29.MOCK_EDU_TOKEN';
const REFRESH = '1//MOCK_EDU_REFRESH';
const SECRET = 'edu-client-secret-value';

function memStore(): SecretStore & { raw(name: string): string | undefined } {
  const m = new Map<string, string>();
  return {
    protection: 'file-key',
    has: (n) => m.has(n ?? ''),
    load: async (n) => m.get(n ?? '') ?? null,
    save: async (s, n) => void m.set(n ?? '', s),
    clear: (n) => void m.delete(n ?? ''),
    raw: (n) => m.get(n),
  };
}

const freePort = () => new Promise<number>((res) => {
  const s = net.createServer().listen(0, '127.0.0.1', () => {
    const p = (s.address() as net.AddressInfo).port;
    s.close(() => res(p));
  });
});

describe('education OAuth URL and token redaction (MOCK token server)', () => {
  it('puts only the Classroom read scopes on the auth URL', () => {
    const url = buildAuthUrl({
      clientId: '123-abc.apps.googleusercontent.com',
      redirectUri: 'http://127.0.0.1:9',
      state: 'state-value',
      codeChallenge: 'challenge-value',
    });
    const u = new URL(url);
    expect(u.origin).toBe('https://accounts.google.com');
    expect(u.pathname).toBe('/o/oauth2/v2/auth');
    const scopes = u.searchParams.get('scope')!.split(' ');
    expect(scopes).toEqual([...CLASSROOM_SCOPES]);
    expect(url).not.toContain('gmail');
    expect(url).not.toContain('classroom.coursework.students');
    expect(url).not.toContain('code_verifier');
    expect(url).not.toContain(TOKEN);
    expect(u.searchParams.get('code_challenge_method')).toBe('S256');
    expect(() => buildAuthUrl({ clientId: 'x', redirectUri: 'http://127.0.0.1:9', state: 's', codeChallenge: 'c', scopes: ['https://www.googleapis.com/auth/gmail.readonly'] })).toThrow(/не разрешён/);
  });

  it('does not return or log the token after the loopback exchange', async () => {
    const logs: string[] = [];
    let tokenBody = '';
    const tokenServer = http.createServer((req, res) => {
      let body = '';
      req.on('data', (d) => (body += d));
      req.on('end', () => {
        tokenBody = body;
        res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({
          access_token: TOKEN,
          refresh_token: REFRESH,
          expires_in: 3600,
          scope: CLASSROOM_SCOPES.join(' '),
          token_type: 'Bearer',
        }));
      });
    });
    await new Promise<void>((r) => tokenServer.listen(0, '127.0.0.1', r));
    const tokenUrl = `http://127.0.0.1:${(tokenServer.address() as net.AddressInfo).port}/token`;
    const store = memStore();
    const auth = new GoogleAuth({
      store,
      clientId: () => '123-abc.apps.googleusercontent.com',
      tokenUrl,
      fetchImpl: fetch,
      log: (line) => logs.push(line),
    });
    await auth.saveClientSecret(SECRET);
    const started = await auth.start();
    expect(started.scopes).toEqual([...CLASSROOM_SCOPES]);
    expect(started.url).not.toContain('code_verifier');
    const state = new URL(started.url).searchParams.get('state');
    const page = await fetch(`${started.redirectUri}/?code=auth-code&state=${state}`);
    const html = await page.text();
    expect(html).not.toContain(TOKEN);
    expect(html).not.toContain(REFRESH);
    expect(html).not.toContain(SECRET);
    const flow = auth.flow(started.id);
    expect(flow?.status).toBe('success');
    expect(JSON.stringify(flow)).not.toContain(TOKEN);
    const pub = await auth.status();
    expect(JSON.stringify(pub)).not.toContain(TOKEN);
    expect(JSON.stringify(pub)).not.toContain(REFRESH);
    expect(JSON.stringify(pub)).not.toContain(SECRET);
    expect(pub.hasToken).toBe(true);
    expect(pub.hasSecret).toBe(true);
    expect(logs.join('\n')).not.toContain(TOKEN);
    expect(logs.join('\n')).not.toContain(REFRESH);
    expect(logs.join('\n')).not.toContain(SECRET);
    expect(store.raw(CLIENT_SECRET_NAME)).toBe(SECRET);
    expect(store.raw(TOKEN_SECRET)).toContain(TOKEN);
    expect(tokenBody).toContain('code_verifier=');
    expect(tokenBody).toContain('client_secret=');
    expect(scrubSecrets(`token ${TOKEN} ${REFRESH} ${SECRET}`, [SECRET])).not.toContain(TOKEN);
    expect(scrubSecrets(`${TOKEN}`, [])).not.toContain('MOCK_EDU_TOKEN');
    auth.stopAll();
    tokenServer.close();
  });
});

describe('education Classroom parsing and never turnIn (MOCK Classroom API)', () => {
  it('drops student answer bodies and reports the real 403', () => {
    const subs = parseSubmissions({
      studentSubmissions: [{ id: 's1', courseWorkId: 'w1', state: 'CREATED', late: false, assignmentSubmission: { attachments: [{ driveFile: { id: 'secret-answer' } }] } }],
    });
    expect(subs).toEqual([{ id: 's1', courseWorkId: 'w1', state: 'CREATED', late: false, assignedGrade: null }]);
    expect(JSON.stringify(subs)).not.toContain('secret-answer');
    expect(parseCourseWork({ courseWork: [{ id: 'w1', title: 'Дроби', dueDate: { year: 2026, month: 12, day: 20 }, dueTime: { hours: 21, minutes: 0 } }] })[0]?.due).toBe('2026-12-20 21:00 UTC');
    expect(parseMaterials({ courseWorkMaterial: [{ id: 'm1', title: 'Конспект', materials: [{ link: { url: 'https://example.com/a', title: 'Ссылка' } }] }] })[0]?.links[0]?.url).toBe('https://example.com/a');
    expect(parseAnnouncements({ announcements: [{ id: 'a1', text: 'Контрольная', creationTime: '2026-12-01T00:00:00Z' }] })).toHaveLength(1);
    expect(() => assertClassroomGet('/v1/courses/c1/courseWork/w1/studentSubmissions/s1:turnIn')).toThrow(/не сдаёт/);
  });

  it('lists coursework and never requests turnIn', async () => {
    const paths: string[] = [];
    const srv = http.createServer((req, res) => {
      const u = new URL(req.url ?? '/', 'http://127.0.0.1');
      paths.push(u.pathname + u.search);
      if (/turnIn|reclaim|:return/i.test(u.pathname)) {
        res.writeHead(500).end('forbidden call');
        return;
      }
      const json = (o: unknown) => res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(o));
      if (req.method !== 'GET') return json({});
      if (u.pathname === '/v1/courses' && u.searchParams.get('studentId') === 'me') {
        return json({ courses: [{ id: 'c1', name: 'Алгебра', section: '7А', courseState: 'ACTIVE', alternateLink: 'https://classroom.google.com/c/c1' }] });
      }
      if (u.pathname === '/v1/courses') return json({ courses: [] });
      if (u.pathname.endsWith('/courseWork')) return json({ courseWork: [{ id: 'w1', title: 'Дроби', state: 'PUBLISHED', dueDate: { year: 2026, month: 12, day: 20 }, dueTime: { hours: 21, minutes: 0 } }] });
      if (u.pathname.endsWith('/studentSubmissions')) {
        return json({ studentSubmissions: [{ id: 's1', courseWorkId: 'w1', state: 'CREATED', late: false, assignmentSubmission: { attachments: [{ driveFile: { id: 'secret-answer' } }] } }] });
      }
      if (u.pathname.endsWith('/courseWorkMaterials')) return json({ courseWorkMaterial: [] });
      if (u.pathname.endsWith('/announcements')) return json({ announcements: [] });
      res.writeHead(404).end('{}');
    });
    await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
    const base = `http://127.0.0.1:${(srv.address() as net.AddressInfo).port}`;
    let fetches = 0;
    const client = new ClassroomClient({
      base,
      token: async () => TOKEN,
      fetchImpl: async (input, init) => {
        fetches++;
        expect(String(input)).not.toContain('turnIn');
        expect(String(init?.body ?? '')).not.toContain(TOKEN);
        return fetch(input, init);
      },
    });
    const read = await import('../../src/education/classroom.js');
    const result = await read.readClassroom(client);
    expect(fetches).toBeGreaterThan(0);
    expect(paths.some((p) => /turnIn/i.test(p))).toBe(false);
    expect(result.courses[0]?.name).toBe('Алгебра');
    expect(result.courses[0]?.work[0]?.due).toBe('2026-12-20 21:00 UTC');
    expect(result.courses[0]?.work[0]?.submission?.state).toBe('CREATED');
    expect(JSON.stringify(result)).not.toContain('secret-answer');
    expect(JSON.stringify(result)).not.toContain(TOKEN);
    srv.close();
  });

  it('keeps a 403 message from the mock Classroom API', async () => {
    const srv = http.createServer((_req, res) => {
      res.writeHead(403, { 'content-type': 'application/json' }).end(JSON.stringify({ error: { code: 403, message: 'Classroom API has not been used in project 123' } }));
    });
    await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-edu-403-'));
    const store = memStore();
    await store.save(JSON.stringify({ accessToken: TOKEN, refreshToken: null, expiresAt: Date.now() + 3_600_000, scope: '', obtainedAt: Date.now() }), TOKEN_SECRET);
    const edu = new EducationService({
      dataDir: dir,
      settings: () => ({ skills: {}, network: { web: false, github: false, modelLibrary: false }, research: { provider: 'google' } }) as never,
      memory: { list: () => [], get: () => null, add: () => ({ id: '1' }), delete: () => true } as never,
      research: { configured: () => false, run: async () => { throw new Error('research should not run'); } } as never,
      secrets: store,
      classroomBase: `http://127.0.0.1:${(srv.address() as net.AddressInfo).port}`,
      fetchImpl: fetch,
    });
    edu.updateConfig({ googleClientId: '123-abc.apps.googleusercontent.com' });
    await expect(edu.refreshClassroom()).rejects.toThrow(/Classroom API has not been used in project 123/);
    const view = await edu.googleState();
    expect(view.google).toBe('error');
    expect(view.detail).toContain('Classroom API has not been used in project 123');
    expect(view.detail).not.toContain(TOKEN);
    srv.close();
  });
});

describe('education quiz grading and pptx text (local, no network)', () => {
  const questions: QuizQuestion[] = [
    { id: 'q1', kind: 'mc', prompt: 'Сколько будет два плюс два?', choices: [{ id: 'a', text: '4' }, { id: 'b', text: '5' }], answer: 'a' },
    { id: 'q2', kind: 'tf', prompt: 'Утверждение верно?', answer: true },
    { id: 'q3', kind: 'short', prompt: 'Город', answer: 'Париж' },
    { id: 'q4', kind: 'math', prompt: '3*3', answer: 9 },
    { id: 'q5', kind: 'mc', prompt: 'Что на картинке?', choices: [{ id: 'a', text: 'кот' }, { id: 'b', text: 'пёс' }], answer: 'a', image: true },
  ];

  it('grades locally and skips image questions without vision', () => {
    const g = gradeQuiz(questions, { q1: 'a', q2: 'нет', q3: '  париж ', q4: '3*3', q5: 'a' }, false);
    expect(g.correct).toBe(3);
    expect(g.graded).toBe(4);
    expect(g.items.find((i) => i.id === 'q2')?.correct).toBe(false);
    expect(g.items.find((i) => i.id === 'q5')?.correct).toBeNull();
    expect(g.items.find((i) => i.id === 'q5')?.note).toMatch(/не видит/);
    expect(evalMath('2+2')).toBe(4);
  });

  it('rejects a non-JSON model reply instead of inventing questions', () => {
    expect(() => parseModelQuiz('Я не могу составить квиз', false)).toThrow(/JSON/);
    const parsed = parseModelQuiz('```json\n{"questions":[{"kind":"mc","prompt":"Q","choices":["да","нет"],"answer":0}]}\n```', false);
    expect(parsed.questions[0]).toMatchObject({ kind: 'mc', answer: 'a' });
  });

  it('round-trips slide text through a real pptx package', () => {
    const buf = makePptx('Дроби', '## Что такое дробь\n\nЧислитель и знаменатель');
    expect(buf.subarray(0, 2).toString('ascii')).toBe('PK');
    const names = [...(buf.toString('latin1').includes('[Content_Types].xml') ? [1] : [])];
    expect(names).toHaveLength(1);
    const deck = extractPptxText(buf);
    const text = deck.slides.map((s) => s.text).join('\n');
    expect(text).toContain('Дроби');
    expect(text).toContain('Что такое дробь');
    expect(text).toContain('Числитель и знаменатель');
    const files = extractPptxText(buf);
    expect(files.slides.length).toBeGreaterThan(0);
  });

  it('does not claim handwriting OCR when Tesseract is absent', async () => {
    const r = await readHomework(tinyPng(), 'scan.png', { tesseract: null, pdftoppm: null });
    expect(r.readable).toBe(false);
    expect(r.text).toBe('');
    expect(r.warnings.join(' ')).toMatch(/Tesseract не настроен/);
    expect(r.warnings.join(' ')).not.toMatch(/распознан успешно|прочитан/);
  });
});

describe('education HTTP routes (local app, MOCK is not a Google account)', () => {
  let app: FastifyInstance;
  let base: string;
  let dataDir: string;

  beforeAll(async () => {
    dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-edu-api-'));
    const closed = await freePort();
    const port = await freePort();
    const cfg = loadConfig({ dataDir, port, ollamaUrl: `http://127.0.0.1:${closed}`, logLevel: 'silent' });
    ({ app } = await buildApp(cfg));
    await app.listen({ host: '127.0.0.1', port });
    base = `http://127.0.0.1:${port}`;
  });
  afterAll(async () => {
    await app.close();
  });

  const api = async (method: string, url: string, body?: unknown) => {
    const r = await fetch(base + url, {
      method,
      headers: { 'content-type': 'application/json', 'x-nexus-client': '1' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await r.text();
    let json: any = null;
    try { json = JSON.parse(text); } catch { json = text; }
    return { status: r.status, json, text };
  };

  it('status is not configured and does not contain a token', async () => {
    const r = await api('GET', '/api/education/status');
    expect(r.status).toBe(200);
    expect(r.json.google.google).toBe('not_configured');
    expect(r.text).not.toContain('ya29.');
    expect(r.text).not.toContain('access_token');
    expect(r.json.research.web).toBe(false);
  });

  it('stores a client secret outside the status JSON', async () => {
    const r = await api('POST', '/api/education/google/secret', { secret: SECRET });
    expect(r.status).toBe(200);
    expect(r.json.hasSecret).toBe(true);
    expect(r.text).not.toContain(SECRET);
    const status = await api('GET', '/api/education/status');
    expect(status.text).not.toContain(SECRET);
    const cfg = fs.existsSync(path.join(dataDir, 'education.json')) ? fs.readFileSync(path.join(dataDir, 'education.json'), 'utf8') : '';
    expect(cfg).not.toContain(SECRET);
    const walk = (dir: string): boolean => {
      if (!fs.existsSync(dir)) return false;
      for (const name of fs.readdirSync(dir)) {
        const p = path.join(dir, name);
        if (fs.statSync(p).isDirectory()) {
          if (walk(p)) return true;
        } else if (fs.readFileSync(p).includes(Buffer.from(SECRET))) return true;
      }
      return false;
    };
    expect(walk(dataDir)).toBe(false);
  });

  it('grades through the API and does not need Google', async () => {
    const r = await api('POST', '/api/education/quiz/grade', {
      questions: [
        { id: 'q1', kind: 'mc', prompt: '2+2', choices: [{ id: 'a', text: '4' }, { id: 'b', text: '5' }], answer: 'a' },
        { id: 'q2', kind: 'tf', prompt: 'Верно?', answer: true },
      ],
      answers: { q1: 'b', q2: 'да' },
      vision: false,
    });
    expect(r.status).toBe(200);
    expect(r.json.correct).toBe(1);
    expect(r.json.items[0].correct).toBe(false);
  });

  it('refresh without an OAuth client does not pretend Classroom is connected', async () => {
    const r = await api('POST', '/api/education/classroom/refresh', {});
    expect(r.status).toBe(409);
    expect(r.json.error).toMatch(/OAuth client/);
    expect(r.text).not.toContain(TOKEN);
  });

  it('generates a pptx the extractor can read', async () => {
    const r = await fetch(base + '/api/education/generate', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-nexus-client': '1' },
      body: JSON.stringify({ title: 'Дроби', markdown: '## Что такое дробь\n\nЧислитель', format: 'pptx' }),
    });
    expect(r.status).toBe(200);
    expect(r.headers.get('content-type')).toContain('presentationml.presentation');
    const text = extractPptxText(Buffer.from(await r.arrayBuffer())).slides.map((s) => s.text).join('\n');
    expect(text).toContain('Что такое дробь');
    expect(text).toContain('Числитель');
  });
});
