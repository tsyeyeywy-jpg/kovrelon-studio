import { Cover, NativePanel, OnlineTests } from '../components/StudioTools';
import { useCallback, useEffect, useState } from 'react';
import { GraduationCap } from 'lucide-react';
import { useApp } from '../store';
import { api, type EduCourse, type EduDraft, type EduNote, type EduQuestion, type EduResearch, type EduStatus } from '../lib/api';
import { EducationSettingsCard, GoogleConnect } from '../components/education/EducationSettings';

const SUB: Record<string, string> = {
  CREATED: 'not passed',
  TURNED_IN: 'passed by student',
  RETURNED: 'returned',
  RECLAIMED_BY_STUDENT: 'withdrawn by student',
  NEW: 'new',
};

const CU_PROMPT = 'Open Google Classroom in the window I will allow. This will only work if Computer Use is enabled. Do not log into your account, click “Submit” and do not submit assignments.';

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
    ['tests','Tests'], ['courses', 'Courses'],
    ['quiz', 'Quiz'],
    ['notes', 'Notes'],
    ['drafts', 'Drafts'],
    ['settings', 'Settings'],
  ] as const;
  return (
    <div className="flex-1 overflow-y-auto bg-bg p-6">
      <div className="mx-auto max-w-5xl space-y-4">
        <Cover icon={GraduationCap} title="Study and tests" description="Open the task via the link, prepare using the file, or create a quiz using the local model."/>
        <div className="flex flex-wrap gap-1">
          {tabs.map(([id, label]) => (
            <button key={id} className={`rounded-lg px-3 py-1 text-sm ${tab === id ? 'bg-accent text-white' : 'text-muted hover:bg-hover'}`} onClick={() => setTab(id)}>{label}</button>
          ))}
        </div>
        {tab === 'tests' && <><OnlineTests/>{st?.config.quiz!==false && <NativePanel kind="quiz"/>}<button className="btn" onClick={()=>setTab('quiz')}>Create a quiz manually or with AI</button></>}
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
          <p className="text-sm">Google Classroom is not connected. Courses, deadlines and materials will appear after your OAuth client and successful API response. Local notes and drafts work without Google.</p>
          <GoogleConnect st={st} onChange={reload} />
        </div>
      )}
      {connected && (
        <div className="card space-y-2 p-4 text-sm">
          <div className="text-xs text-faint">{st.google.detail}{st.classroom.warnings.map((w) => ` ${w}`)}</div>
          <button className="btn" onClick={() => void api.educationRefresh().then(() => { toast('ok', 'List updated'); reload(); }).catch((e) => { toast('error', (e as Error).message); reload(); })}>Update from Classroom</button>
        </div>
      )}
      {!!st.classroom.error && <div className="card border-danger/40 p-4 text-sm text-danger">{st.classroom.error}</div>}
      <div className="card space-y-2 p-4 text-sm">
        <div className="font-medium">Search by topic</div>
        <p className="text-xs text-faint">The already configured web search is used. If it is turned off or the provider is not specified, the request does not go anywhere and the backup search engine does not turn on.</p>
        <div className="flex gap-2">
          <input className="input flex-1" value={q} placeholder="For example: Pythagorean theorem" onChange={(e) => setQ(e.target.value)} />
          <button className="btn" disabled={q.trim().length < 2} onClick={() => void api.educationResearch(q.trim()).then(setResearch).catch((e) => toast('error', (e as Error).message))}>Search</button>
        </div>
        {research && !research.searched && <div className="text-xs text-warn">{research.reason}</div>}
        {research?.searched && (
          <div className="space-y-1 text-xs">
            <div className="text-muted">Provider: {research.engine} ({research.provider}). Requests: {(research.queries ?? []).join(' · ') || '—'}</div>
            {(research.notes ?? []).map((n) => <div key={n} className="text-warn">{n}</div>)}
            {(research.sources ?? []).map((s) => (
              <div key={s.url}><a className="text-cyan underline" href={s.url} target="_blank" rel="noreferrer">{s.title || s.url}</a> <span className="text-faint">{s.fetched ? 'page read' : 'snippet only'}</span><div className="text-muted">{s.snippet}</div></div>
            ))}
          </div>
        )}
      </div>
      <div className="card space-y-2 p-4 text-sm">
        <div className="font-medium">Open Classroom on your computer</div>
        <p className="text-xs text-faint">There are no separate mouse controls here. The button places the phrase in the chat. Computer Use will only perform this if you enabled it yourself.</p>
        <button className="btn" onClick={() => void openEducationChat({ text: CU_PROMPT })}>The phrase “open Classroom” in chat</button>
      </div>
      <section className="space-y-2">
        <h2 className="text-sm font-medium">Upcoming tasks</h2>
        {!upcoming.length && <p className="text-xs text-faint">{connected ? 'There are no outstanding jobs in the latest API response.' : 'No Classroom data available yet.'}</p>}
        {upcoming.map(({ course, work }) => (
          <article key={work.id} className="card p-3 text-sm">
            <div className="font-medium">{work.title}</div>
            <div className="text-xs text-muted">{course.name}{work.due ? ` · term ${work.due}` : ' · no deadline specified'} · {SUB[work.submission?.state ?? ''] ?? (work.submission ? work.submission.state : 'no delivery data')}{work.submission?.late ? ' · being late' : ''}{work.submission?.assignedGrade != null ? ` · score ${work.submission.assignedGrade}` : ''}</div>
            {work.description && <p className="mt-1 text-xs text-faint">{work.description}</p>}
            {work.alternateLink && <a className="text-xs text-cyan underline" href={work.alternateLink} target="_blank" rel="noreferrer">Open in Classroom</a>}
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
        {course.alternateLink && <a className="text-xs text-cyan underline" href={course.alternateLink} target="_blank" rel="noreferrer">Course</a>}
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
  const [draft, setDraft] = useState({ kind: 'mc' as EduQuestion['kind'], prompt: '', choices: 'yes\nno', answer: '0' });
  useEffect(() => { if (!model && st?.models[0]) setModel(st.models[0]); }, [st, model]);
  if (st && !st.config.quiz) return <p className="text-sm text-warn">Quiz tests are disabled in the study settings.</p>;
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
      <p className="text-xs text-faint">Questions are written by the selected local model or by you. The score is calculated on this PC. The wrong answer can be explained by the model. This is not sent anywhere, and Kovrelon does not pretend to be a student.</p>
      {!vision && model && <p className="text-xs text-warn">Model {model} doesn't see the image. Questions with pictures are not scored.</p>}
      <div className="card flex flex-wrap gap-2 p-4">
        <select className="input" value={model} onChange={(e) => setModel(e.target.value)} aria-label="Model">{(st?.models ?? []).map((m) => <option key={m}>{m}</option>)}</select>
        <input className="input min-w-48 flex-1" placeholder="Quiz topic" value={topic} onChange={(e) => setTopic(e.target.value)} />
        <button className="btn btn-primary" disabled={!model || !topic.trim()} onClick={() => void generate()}>Compose by model</button>
      </div>
      <div className="card space-y-2 p-4 text-sm">
        <div className="text-xs text-faint">Your question</div>
        <select className="input" value={draft.kind} onChange={(e) => setDraft({ ...draft, kind: e.target.value as EduQuestion['kind'] })}>
          <option value="mc">Choice</option><option value="tf">True/False</option><option value="short">Short text</option><option value="math">Number</option>
        </select>
        <input className="input w-full" placeholder="Question" value={draft.prompt} onChange={(e) => setDraft({ ...draft, prompt: e.target.value })} />
        {draft.kind === 'mc' && <textarea className="input h-20 w-full" placeholder="Options, one per line. The answer is a number from scratch." value={draft.choices} onChange={(e) => setDraft({ ...draft, choices: e.target.value })} />}
        <input className="input w-full" placeholder={draft.kind === 'tf' ? 'yes or no' : 'Standard'} value={draft.answer} onChange={(e) => setDraft({ ...draft, answer: e.target.value })} />
        <button className="btn" onClick={add}>Add</button>
      </div>
      {questions.map((q, i) => (
        <div key={q.id} className="card space-y-2 p-4 text-sm">
          <div>{i + 1}. {q.prompt}{q.image ? ' (picture)' : ''}</div>
          {q.kind === 'mc' && q.choices?.map((c) => (
            <label key={c.id} className="flex gap-2 text-xs"><input type="radio" name={q.id} checked={answers[q.id] === c.id} onChange={() => setAnswers({ ...answers, [q.id]: c.id })} />{c.text}</label>
          ))}
          {q.kind !== 'mc' && <input className="input w-full" value={answers[q.id] ?? ''} onChange={(e) => setAnswers({ ...answers, [q.id]: e.target.value })} placeholder={q.kind === 'tf' ? 'yes or no' : 'Answer'} />}
        </div>
      ))}
      {!!questions.length && <button className="btn btn-primary" onClick={() => void runGrade()}>Check here</button>}
      {grade && (
        <div className="card space-y-2 p-4 text-sm">
          <div>That's right {grade.correct} from {grade.graded} verified.</div>
          {grade.items.map((item) => (
            <div key={item.id} className="text-xs">
              <span className={item.correct === false ? 'text-danger' : item.correct ? 'text-ok' : 'text-warn'}>{item.correct === null ? 'not rated' : item.correct ? 'right' : 'incorrect'}</span>
              {item.correct === false && <> standard: {item.expected}</>}
              {item.note && <div className="text-warn">{item.note}</div>}
              {item.correct === false && <button className="ml-2 underline" disabled={!model} onClick={() => void explain(item)}>Explain with a model</button>}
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
      <p className="text-xs text-faint">The recordings are located in the general memory of Kovrelon with the label “study”. They can be seen both here and on the Memory page. They do not mix into regular chats. Education chat is included only if “Add notes” is enabled, and then as data, not as instructions.</p>
      <div className="card flex flex-wrap gap-2 p-4">
        <input className="input" placeholder="Item" value={form.subject} onChange={(e) => setForm({ ...form, subject: e.target.value })} />
        <input className="input" placeholder="Subject" value={form.topic} onChange={(e) => setForm({ ...form, topic: e.target.value })} />
        <input className="input min-w-48 flex-1" placeholder="Error" value={form.mistake} onChange={(e) => setForm({ ...form, mistake: e.target.value })} />
        <button className="btn btn-primary" disabled={!form.subject.trim() || !form.topic.trim() || !form.mistake.trim()} onClick={() => void api.educationAddNote(form).then(() => { setForm({ subject: '', topic: '', mistake: '' }); return load(); }).catch((e) => toast('error', (e as Error).message))}>Add</button>
      </div>
      {rows.map((n) => (
        <article key={n.id} className="card flex items-start gap-3 p-3 text-sm">
          <div className="min-w-0 flex-1"><b>{n.subject}</b> · {n.topic}<div className="text-xs text-muted">{n.mistake}</div></div>
          <button className="text-xs text-danger" onClick={() => void api.educationDeleteNote(n.id).then(load).catch((e) => toast('error', (e as Error).message))}>Delete</button>
        </article>
      ))}
      {!rows.length && <p className="text-xs text-faint">No notes.</p>}
    </div>
  );
}

function Drafts({ st }: { st: EduStatus | null }) {
  const toast = useApp((s) => s.toast);
  const [rows, setRows] = useState<EduDraft[]>([]);
  const [form, setForm] = useState({ title: '', body: '', courseId: '' });
  const [doc, setDoc] = useState({ title: 'Abstract', markdown: '', format: 'docx' as 'pdf' | 'docx' | 'xlsx' | 'pptx' });
  const [extract, setExtract] = useState<string>('');
  const load = useCallback(() => api.educationDrafts().then((r) => setRows(r.drafts)).catch((e) => toast('error', (e as Error).message)), [toast]);
  useEffect(() => void load(), [load]);
  return (
    <div className="space-y-4">
      <p className="text-xs text-faint">The draft remains on this PC. There is no “Submit” button: submission to Classroom is yours to keep.</p>
      <div className="card space-y-2 p-4">
        <input className="input w-full" placeholder="Title" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} />
        <textarea className="input h-28 w-full" placeholder="Draft text" value={form.body} onChange={(e) => setForm({ ...form, body: e.target.value })} />
        <input className="input" placeholder="Course ID, if you want to mark it (not sent anywhere)" value={form.courseId} onChange={(e) => setForm({ ...form, courseId: e.target.value })} />
        <button className="btn btn-primary" disabled={!form.title.trim()} onClick={() => void api.educationSaveDraft({ title: form.title, body: form.body, courseId: form.courseId || null }).then(() => { setForm({ title: '', body: '', courseId: '' }); return load(); }).catch((e) => toast('error', (e as Error).message))}>Save draft</button>
      </div>
      <div className="card space-y-2 p-4 text-sm">
        <div className="font-medium">Job file</div>
        <p className="text-xs text-faint">PDF, DOCX and PPTX are read locally. The image goes to Tesseract only if it is configured ({st?.tesseract ? 'found' : 'not found'}). Otherwise, the text on the image, including handwritten text, remains unread. The file is not sent to the model from here.</p>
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
        <div className="font-medium">Abstract or table</div>
        <input className="input w-full" value={doc.title} onChange={(e) => setDoc({ ...doc, title: e.target.value })} />
        <textarea className="input h-28 w-full" placeholder="Markdown: headers, lists, table via |" value={doc.markdown} onChange={(e) => setDoc({ ...doc, markdown: e.target.value })} />
        <select className="input" value={doc.format} onChange={(e) => setDoc({ ...doc, format: e.target.value as typeof doc.format })}>
          <option value="docx">DOCX</option><option value="pdf">PDF</option><option value="xlsx">XLSX</option><option value="pptx">PPTX</option>
        </select>
        <button className="btn" disabled={!st?.config.documents || !doc.markdown.trim()} onClick={() => void api.educationGenerate(doc).then((f) => saveBlob(f.blob, f.name)).catch((e) => toast('error', (e as Error).message))}>Download</button>
        {!st?.config.documents && <div className="text-xs text-warn">Document generation is disabled.</div>}
      </div>
      {rows.map((d) => (
        <article key={d.id} className="card p-3 text-sm">
          <div className="flex gap-2"><b className="flex-1">{d.title}</b><button className="text-xs text-danger" onClick={() => void api.educationDeleteDraft(d.id).then(load)}>Delete</button></div>
          <pre className="mt-1 whitespace-pre-wrap text-xs text-muted">{d.body}</pre>
        </article>
      ))}
    </div>
  );
}
