import { Cover, NativePanel, OnlineTests } from '../components/StudioTools';
import { useCallback, useEffect, useState } from 'react';
import { GraduationCap } from 'lucide-react';
import { useApp } from '../store';
import { api, type EduCourse, type EduDraft, type EduNote, type EduQuestion, type EduResearch, type EduStatus } from '../lib/api';
import { EducationSettingsCard, GoogleConnect } from '../components/education/EducationSettings';

const SUB: Record<string, string> = {
  CREATED: 'не сдано',
  TURNED_IN: 'сдано учеником',
  RETURNED: 'возвращено',
  RECLAIMED_BY_STUDENT: 'отозвано учеником',
  NEW: 'новое',
};

const CU_PROMPT = 'Открой Google Classroom в окне, которое я разрешу. Это сработает только если Computer Use включён. Не входи в аккаунт, не нажимай «Сдать» и не отправляй задания.';

function saveBlob(blob: Blob, name: string) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  URL.revokeObjectURL(a.href);
}

export default function EducationPage() {
  const toast = useApp((s) => s.toast);
  const [tab, setTab] = useState<'courses' | 'quiz' | 'notes' | 'drafts' | 'settings' | 'tests'>('tests');
  const [st, setSt] = useState<EduStatus | null>(null);
  const load = useCallback(() => api.educationStatus().then(setSt).catch((e) => toast('error', (e as Error).message)), [toast]);
  useEffect(() => void load(), [load]);
  const tabs = [
    ['tests','Тесты'], ['courses', 'Курсы'],
    ['quiz', 'Квиз'],
    ['notes', 'Заметки'],
    ['drafts', 'Черновики'],
    ['settings', 'Настройки'],
  ] as const;
  return (
    <div className="flex-1 overflow-y-auto bg-bg p-6">
      <div className="mx-auto max-w-5xl space-y-4">
        <Cover icon={GraduationCap} title="Учёба и тесты" description="Откройте задание по ссылке, подготовьтесь по файлу или составьте квиз с помощью локальной модели."/>
        <div className="flex flex-wrap gap-1">
          {tabs.map(([id, label]) => (
            <button key={id} className={`rounded-lg px-3 py-1 text-sm ${tab === id ? 'bg-accent text-white' : 'text-muted hover:bg-hover'}`} onClick={() => setTab(id)}>{label}</button>
          ))}
        </div>
        {tab === 'tests' && <><OnlineTests/>{st?.config.quiz!==false && <NativePanel kind="quiz"/>}<button className="btn" onClick={()=>setTab('quiz')}>Создать квиз вручную или с ИИ</button></>}
        {tab === 'courses' && <Courses st={st} reload={load} />}
        {tab === 'quiz' && <Quiz st={st} />}
        {tab === 'notes' && <Notes />}
        {tab === 'drafts' && <Drafts st={st} />}
        {tab === 'settings' && <EducationSettingsCard st={st} onChange={load} />}
      </div>
    </div>
  );
}

function Courses({ st, reload }: { st: EduStatus | null; reload: () => void }) {
  const toast = useApp((s) => s.toast);
  const openEducationChat = useApp((s) => s.openEducationChat);
  const [q, setQ] = useState('');
  const [research, setResearch] = useState<EduResearch | null>(null);
  if (!st) return null;
  const courses = st.classroom.courses;
  const upcoming = courses.flatMap((c) => c.work.filter((w) => w.submission?.state !== 'TURNED_IN' && w.submission?.state !== 'RETURNED').map((w) => ({ course: c, work: w })));
  upcoming.sort((a, b) => (a.work.due ?? '9999').localeCompare(b.work.due ?? '9999'));
  const connected = st.google.google === 'connected';
  return (
    <div className="space-y-4">
      {!connected && (
        <div className="card space-y-3 p-4">
          <p className="text-sm">Google Classroom не подключён. Курсы, сроки и материалы появятся после вашего OAuth client и успешного ответа API. Локальные заметки и черновики работают без Google.</p>
          <GoogleConnect st={st} onChange={reload} />
        </div>
      )}
      {connected && (
        <div className="card space-y-2 p-4 text-sm">
          <div className="text-xs text-faint">{st.google.detail}{st.classroom.warnings.map((w) => ` ${w}`)}</div>
          <button className="btn" onClick={() => void api.educationRefresh().then(() => { toast('ok', 'Список обновлён'); reload(); }).catch((e) => { toast('error', (e as Error).message); reload(); })}>Обновить из Classroom</button>
        </div>
      )}
      {!!st.classroom.error && <div className="card border-danger/40 p-4 text-sm text-danger">{st.classroom.error}</div>}
      <div className="card space-y-2 p-4 text-sm">
        <div className="font-medium">Поиск по теме</div>
        <p className="text-xs text-faint">Используется уже настроенный веб-поиск. Если он выключен или провайдер не задан, запрос никуда не уходит и запасной поисковик не включается.</p>
        <div className="flex gap-2">
          <input className="input flex-1" value={q} placeholder="Например: теорема Пифагора" onChange={(e) => setQ(e.target.value)} />
          <button className="btn" disabled={q.trim().length < 2} onClick={() => void api.educationResearch(q.trim()).then(setResearch).catch((e) => toast('error', (e as Error).message))}>Искать</button>
        </div>
        {research && !research.searched && <div className="text-xs text-warn">{research.reason}</div>}
        {research?.searched && (
          <div className="space-y-1 text-xs">
            <div className="text-muted">Провайдер: {research.engine} ({research.provider}). Запросы: {(research.queries ?? []).join(' · ') || '—'}</div>
            {(research.notes ?? []).map((n) => <div key={n} className="text-warn">{n}</div>)}
            {(research.sources ?? []).map((s) => (
              <div key={s.url}><a className="text-cyan underline" href={s.url} target="_blank" rel="noreferrer">{s.title || s.url}</a> <span className="text-faint">{s.fetched ? 'страница прочитана' : 'только сниппет'}</span><div className="text-muted">{s.snippet}</div></div>
            ))}
          </div>
        )}
      </div>
      <div className="card space-y-2 p-4 text-sm">
        <div className="font-medium">Открыть Classroom на компьютере</div>
        <p className="text-xs text-faint">Отдельного управления мышью здесь нет. Кнопка кладёт фразу в чат. Computer Use выполнит её только если вы сами его включили.</p>
        <button className="btn" onClick={() => void openEducationChat({ text: CU_PROMPT })}>Фраза «открыть Classroom» в чат</button>
      </div>
      <section className="space-y-2">
        <h2 className="text-sm font-medium">Ближайшие задания</h2>
        {!upcoming.length && <p className="text-xs text-faint">{connected ? 'В последнем ответе API нет несданных заданий.' : 'Пока нет данных Classroom.'}</p>}
        {upcoming.map(({ course, work }) => (
          <article key={work.id} className="card p-3 text-sm">
            <div className="font-medium">{work.title}</div>
            <div className="text-xs text-muted">{course.name}{work.due ? ` · срок ${work.due}` : ' · срок не указан'} · {SUB[work.submission?.state ?? ''] ?? (work.submission ? work.submission.state : 'нет данных о сдаче')}{work.submission?.late ? ' · опоздание' : ''}{work.submission?.assignedGrade != null ? ` · балл ${work.submission.assignedGrade}` : ''}</div>
            {work.description && <p className="mt-1 text-xs text-faint">{work.description}</p>}
            {work.alternateLink && <a className="text-xs text-cyan underline" href={work.alternateLink} target="_blank" rel="noreferrer">Открыть в Classroom</a>}
          </article>
        ))}
      </section>
      {courses.map((c) => <CourseCard key={c.id} course={c} />)}
    </div>
  );
}

function CourseCard({ course }: { course: EduCourse }) {
  return (
    <article className="card space-y-2 p-4 text-sm">
      <div className="flex flex-wrap items-baseline gap-2">
        <h2 className="font-medium">{course.name}</h2>
        <span className="text-xs text-faint">{course.section ?? ''} · {course.role} · {course.courseState}</span>
        {course.alternateLink && <a className="text-xs text-cyan underline" href={course.alternateLink} target="_blank" rel="noreferrer">Курс</a>}
      </div>
      {course.error && <div className="text-xs text-danger">{course.error}</div>}
      {course.announcements.map((a) => <p key={a.id} className="text-xs text-muted">{a.creationTime?.slice(0, 10)} · {a.text}</p>)}
      {course.materials.map((m) => (
        <div key={m.id} className="text-xs">{m.title} {m.links.map((l) => <a key={l.url} className="ml-2 text-cyan underline" href={l.url} target="_blank" rel="noreferrer">{l.title}</a>)}</div>
      ))}
    </article>
  );
}

function Quiz({ st }: { st: EduStatus | null }) {
  const toast = useApp((s) => s.toast);
  const [model, setModel] = useState(st?.models[0] ?? '');
  const [topic, setTopic] = useState('');
  const [questions, setQuestions] = useState<EduQuestion[]>([]);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [grade, setGrade] = useState<Awaited<ReturnType<typeof api.educationQuizGrade>> | null>(null);
  const [why, setWhy] = useState<Record<string, string>>({});
  const [draft, setDraft] = useState({ kind: 'mc' as EduQuestion['kind'], prompt: '', choices: 'да\nнет', answer: '0' });
  useEffect(() => { if (!model && st?.models[0]) setModel(st.models[0]); }, [st, model]);
  if (st && !st.config.quiz) return <p className="text-sm text-warn">Квизы выключены в настройках учёбы.</p>;
  const vision = !!model && !!st?.vision.includes(model);
  const add = () => {
    const id = `u${Date.now().toString(36)}`;
    let q: EduQuestion;
    if (draft.kind === 'mc') {
      const choices = draft.choices.split('\n').map((t) => t.trim()).filter(Boolean).slice(0, 6).map((text, i) => ({ id: String.fromCharCode(97 + i), text }));
      const idx = Number(draft.answer);
      q = { id, kind: 'mc', prompt: draft.prompt, choices, answer: choices[idx]?.id ?? choices[0]?.id ?? 'a' };
    } else if (draft.kind === 'tf') q = { id, kind: 'tf', prompt: draft.prompt, answer: /^(1|true|да|верно)$/i.test(draft.answer.trim()) };
    else if (draft.kind === 'math') q = { id, kind: 'math', prompt: draft.prompt, answer: Number(draft.answer) };
    else q = { id, kind: 'short', prompt: draft.prompt, answer: draft.answer };
    if (!draft.prompt.trim()) return;
    setQuestions((xs) => [...xs, q]);
    setGrade(null);
  };
  const generate = async () => {
    try {
      const r = await api.educationQuizGenerate({ model, topic, count: 4, includeImages: false });
      setQuestions(r.questions);
      setAnswers({});
      setGrade(null);
      setWhy({});
      r.warnings.forEach((w) => toast('info', w));
    } catch (e) { toast('error', (e as Error).message); }
  };
  const runGrade = async () => {
    try { setGrade(await api.educationQuizGrade({ questions, answers, vision })); } catch (e) { toast('error', (e as Error).message); }
  };
  const explain = async (item: { id: string; given: string; expected: string }) => {
    const q = questions.find((x) => x.id === item.id);
    if (!q || !model) return;
    try {
      const r = await api.educationQuizExplain({ model, prompt: q.prompt, given: item.given, expected: item.expected });
      setWhy((m) => ({ ...m, [item.id]: r.explanation }));
    } catch (e) { toast('error', (e as Error).message); }
  };
  return (
    <div className="space-y-4">
      <p className="text-xs text-faint">Вопросы пишет выбранная локальная модель или вы. Оценка считается на этом ПК. Неправильный ответ можно объяснить моделью. Никуда это не отправляется, и Kovrelon не притворяется учеником.</p>
      {!vision && model && <p className="text-xs text-warn">Модель {model} не видит изображения. Вопросы с картинками не оцениваются.</p>}
      <div className="card flex flex-wrap gap-2 p-4">
        <select className="input" value={model} onChange={(e) => setModel(e.target.value)} aria-label="Модель">{(st?.models ?? []).map((m) => <option key={m}>{m}</option>)}</select>
        <input className="input min-w-48 flex-1" placeholder="Тема квиза" value={topic} onChange={(e) => setTopic(e.target.value)} />
        <button className="btn btn-primary" disabled={!model || !topic.trim()} onClick={() => void generate()}>Составить моделью</button>
      </div>
      <div className="card space-y-2 p-4 text-sm">
        <div className="text-xs text-faint">Свой вопрос</div>
        <select className="input" value={draft.kind} onChange={(e) => setDraft({ ...draft, kind: e.target.value as EduQuestion['kind'] })}>
          <option value="mc">Выбор</option><option value="tf">Верно/неверно</option><option value="short">Короткий текст</option><option value="math">Число</option>
        </select>
        <input className="input w-full" placeholder="Вопрос" value={draft.prompt} onChange={(e) => setDraft({ ...draft, prompt: e.target.value })} />
        {draft.kind === 'mc' && <textarea className="input h-20 w-full" placeholder="Варианты, по одному в строке. Ответ — номер с нуля." value={draft.choices} onChange={(e) => setDraft({ ...draft, choices: e.target.value })} />}
        <input className="input w-full" placeholder={draft.kind === 'tf' ? 'да или нет' : 'Эталон'} value={draft.answer} onChange={(e) => setDraft({ ...draft, answer: e.target.value })} />
        <button className="btn" onClick={add}>Добавить</button>
      </div>
      {questions.map((q, i) => (
        <div key={q.id} className="card space-y-2 p-4 text-sm">
          <div>{i + 1}. {q.prompt}{q.image ? ' (картинка)' : ''}</div>
          {q.kind === 'mc' && q.choices?.map((c) => (
            <label key={c.id} className="flex gap-2 text-xs"><input type="radio" name={q.id} checked={answers[q.id] === c.id} onChange={() => setAnswers({ ...answers, [q.id]: c.id })} />{c.text}</label>
          ))}
          {q.kind !== 'mc' && <input className="input w-full" value={answers[q.id] ?? ''} onChange={(e) => setAnswers({ ...answers, [q.id]: e.target.value })} placeholder={q.kind === 'tf' ? 'да или нет' : 'Ответ'} />}
        </div>
      ))}
      {!!questions.length && <button className="btn btn-primary" onClick={() => void runGrade()}>Проверить здесь</button>}
      {grade && (
        <div className="card space-y-2 p-4 text-sm">
          <div>Верно {grade.correct} из {grade.graded} проверенных.</div>
          {grade.items.map((item) => (
            <div key={item.id} className="text-xs">
              <span className={item.correct === false ? 'text-danger' : item.correct ? 'text-ok' : 'text-warn'}>{item.correct === null ? 'не оценено' : item.correct ? 'верно' : 'неверно'}</span>
              {item.correct === false && <> · эталон: {item.expected}</>}
              {item.note && <div className="text-warn">{item.note}</div>}
              {item.correct === false && <button className="ml-2 underline" disabled={!model} onClick={() => void explain(item)}>Объяснить моделью</button>}
              {why[item.id] && <p className="mt-1 whitespace-pre-wrap text-muted">{why[item.id]}</p>}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function Notes() {
  const toast = useApp((s) => s.toast);
  const [rows, setRows] = useState<EduNote[]>([]);
  const [form, setForm] = useState({ subject: '', topic: '', mistake: '' });
  const load = useCallback(() => api.educationNotes().then((r) => setRows(r.notes)).catch((e) => toast('error', (e as Error).message)), [toast]);
  useEffect(() => void load(), [load]);
  return (
    <div className="space-y-3">
      <p className="text-xs text-faint">Записи лежат в общей памяти Kovrelon с меткой «учёба». Их видно и здесь, и на странице Память. В обычные чаты они не подмешиваются. В чат Education попадают только если включено «Добавлять заметки», и тогда как данные, не как инструкции.</p>
      <div className="card flex flex-wrap gap-2 p-4">
        <input className="input" placeholder="Предмет" value={form.subject} onChange={(e) => setForm({ ...form, subject: e.target.value })} />
        <input className="input" placeholder="Тема" value={form.topic} onChange={(e) => setForm({ ...form, topic: e.target.value })} />
        <input className="input min-w-48 flex-1" placeholder="Ошибка" value={form.mistake} onChange={(e) => setForm({ ...form, mistake: e.target.value })} />
        <button className="btn btn-primary" disabled={!form.subject.trim() || !form.topic.trim() || !form.mistake.trim()} onClick={() => void api.educationAddNote(form).then(() => { setForm({ subject: '', topic: '', mistake: '' }); return load(); }).catch((e) => toast('error', (e as Error).message))}>Добавить</button>
      </div>
      {rows.map((n) => (
        <article key={n.id} className="card flex items-start gap-3 p-3 text-sm">
          <div className="min-w-0 flex-1"><b>{n.subject}</b> · {n.topic}<div className="text-xs text-muted">{n.mistake}</div></div>
          <button className="text-xs text-danger" onClick={() => void api.educationDeleteNote(n.id).then(load).catch((e) => toast('error', (e as Error).message))}>Удалить</button>
        </article>
      ))}
      {!rows.length && <p className="text-xs text-faint">Заметок нет.</p>}
    </div>
  );
}

function Drafts({ st }: { st: EduStatus | null }) {
  const toast = useApp((s) => s.toast);
  const [rows, setRows] = useState<EduDraft[]>([]);
  const [form, setForm] = useState({ title: '', body: '', courseId: '' });
  const [doc, setDoc] = useState({ title: 'Конспект', markdown: '', format: 'docx' as 'pdf' | 'docx' | 'xlsx' | 'pptx' });
  const [extract, setExtract] = useState<string>('');
  const load = useCallback(() => api.educationDrafts().then((r) => setRows(r.drafts)).catch((e) => toast('error', (e as Error).message)), [toast]);
  useEffect(() => void load(), [load]);
  return (
    <div className="space-y-4">
      <p className="text-xs text-faint">Черновик остаётся на этом ПК. Кнопки «Сдать» нет: отправка в Classroom остаётся у вас.</p>
      <div className="card space-y-2 p-4">
        <input className="input w-full" placeholder="Название" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} />
        <textarea className="input h-28 w-full" placeholder="Текст черновика" value={form.body} onChange={(e) => setForm({ ...form, body: e.target.value })} />
        <input className="input" placeholder="Id курса, если хотите пометить (никуда не отправляется)" value={form.courseId} onChange={(e) => setForm({ ...form, courseId: e.target.value })} />
        <button className="btn btn-primary" disabled={!form.title.trim()} onClick={() => void api.educationSaveDraft({ title: form.title, body: form.body, courseId: form.courseId || null }).then(() => { setForm({ title: '', body: '', courseId: '' }); return load(); }).catch((e) => toast('error', (e as Error).message))}>Сохранить черновик</button>
      </div>
      <div className="card space-y-2 p-4 text-sm">
        <div className="font-medium">Файл задания</div>
        <p className="text-xs text-faint">PDF, DOCX и PPTX читаются локально. Картинка уходит в Tesseract, только если он настроен ({st?.tesseract ? 'найден' : 'не найден'}). Иначе текст на изображении, в том числе рукописный, остаётся непрочитанным. В модель файл отсюда не отправляется.</p>
        <input type="file" onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          if (!f) return;
          void api.educationExtract(f).then((r) => {
            setExtract([r.readable ? r.text : '', ...r.warnings].filter(Boolean).join('\n\n'));
            r.warnings.forEach((w) => toast(r.readable ? 'info' : 'error', w));
          }).catch((err) => toast('error', (err as Error).message));
        }} />
        {extract && <pre className="max-h-48 overflow-auto whitespace-pre-wrap text-xs text-muted">{extract}</pre>}
      </div>
      <div className="card space-y-2 p-4 text-sm">
        <div className="font-medium">Конспект или таблица</div>
        <input className="input w-full" value={doc.title} onChange={(e) => setDoc({ ...doc, title: e.target.value })} />
        <textarea className="input h-28 w-full" placeholder="Markdown: заголовки, списки, таблица через |" value={doc.markdown} onChange={(e) => setDoc({ ...doc, markdown: e.target.value })} />
        <select className="input" value={doc.format} onChange={(e) => setDoc({ ...doc, format: e.target.value as typeof doc.format })}>
          <option value="docx">DOCX</option><option value="pdf">PDF</option><option value="xlsx">XLSX</option><option value="pptx">PPTX</option>
        </select>
        <button className="btn" disabled={!st?.config.documents || !doc.markdown.trim()} onClick={() => void api.educationGenerate(doc).then((f) => saveBlob(f.blob, f.name)).catch((e) => toast('error', (e as Error).message))}>Скачать</button>
        {!st?.config.documents && <div className="text-xs text-warn">Генерация документов выключена.</div>}
      </div>
      {rows.map((d) => (
        <article key={d.id} className="card p-3 text-sm">
          <div className="flex gap-2"><b className="flex-1">{d.title}</b><button className="text-xs text-danger" onClick={() => void api.educationDeleteDraft(d.id).then(load)}>Удалить</button></div>
          <pre className="mt-1 whitespace-pre-wrap text-xs text-muted">{d.body}</pre>
        </article>
      ))}
    </div>
  );
}
