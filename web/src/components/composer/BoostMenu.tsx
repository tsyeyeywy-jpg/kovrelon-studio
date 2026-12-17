import { useEffect, useRef, useState } from 'react';
import { BookOpen, ChevronDown, Globe, Library, Mic, Sparkles, Square, Workflow } from 'lucide-react';
import { useApp } from '../../store';
import { api, type PromptItem } from '../../lib/api';
import { Popover } from './Popover';

/**
 * Composer chip «Возможности» (0.8): per-chat switches for the model pipeline (Phase 101),
 * the local knowledge base (103) and web search (104). Each line says honestly what will happen.
 */
export function BoostMenu() {
  const current = useApp((s) => s.current);
  const settings = useApp((s) => s.settings);
  const update = useApp((s) => s.updateConversation);
  const setView = useApp((s) => s.setView);
  const [kbDocs, setKbDocs] = useState<number | null>(null);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (open) void api.kb().then((r) => setKbDocs(r.docs.length)).catch(() => setKbDocs(null));
  }, [open]);
  if (!current) return null;
  const o = current.options;
  const on = [o.pipeline && 'конвейер', o.knowledge && 'база', o.web && 'веб'].filter(Boolean) as string[];
  const set = (k: 'pipeline' | 'knowledge' | 'web', v: boolean) => update(current.id, { options: { ...o, [k]: v || undefined } });
  const r = settings?.routing?.models ?? {};
  const webOn = !!settings?.network?.web;
  const Row = ({ k, icon, title, hint, warn }: { k: 'pipeline' | 'knowledge' | 'web'; icon: React.ReactNode; title: string; hint: string; warn?: string | null }) => (
    <label className="flex cursor-pointer items-start gap-2 rounded-md px-2 py-1.5 hover:bg-raised">
      <input type="checkbox" className="mt-1" checked={!!o[k]} onChange={(e) => set(k, e.target.checked)} />
      <span className="mt-0.5 shrink-0">{icon}</span>
      <span className="min-w-0">
        <span className="block text-[13px] font-medium text-text">{title}</span>
        <span className="block text-[11.5px] text-muted">{hint}</span>
        {warn && <span className="block text-[11.5px] text-warn">{warn}</span>}
      </span>
    </label>
  );
  return (
    <Popover
      open={open}
      onOpenChange={setOpen}
      width={360}
      label="Возможности чата"
      title={on.length ? `Включено: ${on.join(', ')}` : 'Конвейер моделей, база знаний, веб-поиск'}
      trigger={<><Sparkles size={14} className={on.length ? 'text-accent' : 'text-faint'} /><span className="hidden 2xl:inline">{on.length ? on.join(' · ') : 'возможности'}</span><ChevronDown size={12} className="text-faint" /></>}
    >
      <div className="p-1.5 text-xs">
        <Row
          k="pipeline"
          icon={<Workflow size={15} className="text-cyan" />}
          title="Конвейер моделей"
          hint={`План (${r.plan || 'модель чата'}) → код (модель чата) → проверка (${r.review || 'модель чата'}) → компилятор. Модели загружаются по очереди.`}
          warn={!r.plan && !r.review ? 'Отдельные модели для плана и проверки не выбраны (Настройки → Маршрутизация) — все этапы сделает модель чата.' : null}
        />
        <Row
          k="knowledge"
          icon={<BookOpen size={15} className="text-accent" />}
          title="База знаний"
          hint="Подходящие фрагменты ваших документов добавляются в контекст; в ответе видны файлы и страницы."
          warn={kbDocs === 0 ? 'База пуста — добавьте документы.' : null}
        />
        <Row
          k="web"
          icon={<Globe size={15} className="text-cyan" />}
          title="Веб-поиск и документация"
          hint={`Поиск (${settings?.network?.webProvider ?? 'duckduckgo'}) и чтение 2 страниц. Результаты — непроверенные данные, со ссылками.`}
          warn={webOn ? null : 'Выключено в Настройках → Сеть: пока не включите там, в интернет ничего не уходит.'}
        />
        <div className="mt-1 flex gap-1 border-t border-line-soft px-2 pt-1.5">
          <button className="btn btn-ghost h-7 text-xs" onClick={() => (setView('knowledge'), setOpen(false))}>База знаний…</button>
          <button className="btn btn-ghost h-7 text-xs" onClick={() => (setView('settings'), setOpen(false))}>Настройки…</button>
        </div>
      </div>
    </Popover>
  );
}

/** Prompt library (Phase 108): insert a template into the composer. */
export function PromptMenu({ onInsert }: { onInsert: (text: string) => void }) {
  const [items, setItems] = useState<PromptItem[] | null>(null);
  const [q, setQ] = useState('');
  const setView = useApp((s) => s.setView);
  return (
    <Popover
      width={380}
      label="Библиотека промптов"
      title="Библиотека промптов"
      onOpenChange={(v) => v && !items && void api.prompts().then((r) => setItems(r.prompts)).catch(() => setItems([]))}
      trigger={<Library size={15} />}
    >
      {(close) => {
        const list = (items ?? []).filter((p) => !q || `${p.title} ${p.category} ${p.body}`.toLowerCase().includes(q.toLowerCase()));
        const cats = [...new Set(list.map((p) => p.category))];
        return (
          <div className="p-1.5 text-xs">
            <input className="input mb-1.5 h-8 text-xs" placeholder="Поиск шаблона…" value={q} onChange={(e) => setQ(e.target.value)} autoFocus />
            <div className="max-h-80 overflow-y-auto">
              {items === null && <div className="p-2 text-faint">Загрузка…</div>}
              {cats.map((c) => (
                <div key={c} className="mb-1">
                  <div className="px-2 py-1 text-[11px] uppercase tracking-wide text-faint">{c}</div>
                  {list.filter((p) => p.category === c).map((p) => (
                    <button key={p.id} className="block w-full rounded-md px-2 py-1 text-left hover:bg-raised" onClick={() => (onInsert(p.body), close())} title={p.body}>
                      <span className="block text-[13px] text-text">{p.title}</span>
                      <span className="block truncate text-[11.5px] text-muted">{p.body.replace(/\s+/g, ' ')}</span>
                    </button>
                  ))}
                </div>
              ))}
            </div>
            <div className="border-t border-line-soft px-2 pt-1.5 text-faint">
              <button className="btn btn-ghost h-7 text-xs" onClick={() => (setView('prompts'), close())}>Управлять библиотекой…</button>
              <span className="ml-1">{'{{…}}'} — места для замены</span>
            </div>
          </div>
        );
      }}
    </Popover>
  );
}

/**
 * Push-to-talk (Phase 105): records ONLY while the button is held (or until the second click),
 * shows a red indicator while recording, sends the audio to the local whisper.cpp and inserts the text.
 * The microphone track is stopped as soon as recording ends.
 */
export function VoiceButton({ onText }: { onText: (text: string) => void }) {
  const toast = useApp((s) => s.toast);
  const [state, setState] = useState<'idle' | 'rec' | 'busy'>('idle');
  const rec = useRef<{ mr: MediaRecorder; stream: MediaStream; chunks: Blob[]; t0: number } | null>(null);
  const start = async () => {
    if (state !== 'idle') return;
    window.speechSynthesis?.cancel(); // interrupt speech output when the user starts talking
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mr = new MediaRecorder(stream);
      const chunks: Blob[] = [];
      mr.ondataavailable = (e) => e.data.size && chunks.push(e.data);
      mr.start();
      rec.current = { mr, stream, chunks, t0: Date.now() };
      setState('rec');
    } catch (e) {
      toast('error', `Микрофон недоступен: ${(e as Error).message}`);
    }
  };
  const finish = async () => {
    const r = rec.current;
    if (!r) return;
    rec.current = null;
    await new Promise<void>((res) => ((r.mr.onstop = () => res()), r.mr.stop()));
    r.stream.getTracks().forEach((t) => t.stop());
    if (Date.now() - r.t0 < 300) return setState('idle');
    setState('busy');
    try {
      const { text } = await api.voiceTranscribe(new Blob(r.chunks, { type: r.mr.mimeType || 'audio/webm' }));
      if (text) onText(text);
      else toast('info', 'Речь не распознана');
    } catch (e) {
      toast('error', (e as Error).message);
    } finally {
      setState('idle');
    }
  };
  useEffect(() => () => rec.current?.stream.getTracks().forEach((t) => t.stop()), []);
  return (
    <button
      type="button"
      className={`cmp-chip ${state === 'rec' ? 'bg-danger/20 text-danger' : ''}`}
      title={state === 'rec' ? 'Идёт запись — отпустите, чтобы распознать' : state === 'busy' ? 'Распознаю локально…' : 'Голосовой ввод: удерживайте (или нажмите, говорите, нажмите ещё раз). Запись только пока кнопка активна.'}
      aria-label="Голосовой ввод"
      aria-pressed={state === 'rec'}
      onPointerDown={(e) => (e.preventDefault(), state === 'idle' ? void start() : state === 'rec' ? void finish() : undefined)}
      onPointerUp={() => state === 'rec' && rec.current && Date.now() - rec.current.t0 > 600 && void finish()}
      onKeyDown={(e) => e.key === 'Enter' && (e.preventDefault(), state === 'idle' ? void start() : void finish())}
      disabled={state === 'busy'}
    >
      {state === 'rec' ? <Square size={13} className="animate-pulse fill-current" /> : <Mic size={15} className={state === 'busy' ? 'animate-pulse' : ''} />}
    </button>
  );
}

/** Speech output with the OS voices (local on Windows); interruptible. */
export function speak(text: string, s?: { ttsVoice: string; rate: number; language: string }) {
  const syn = window.speechSynthesis;
  if (!syn) return false;
  syn.cancel();
  const plain = text.replace(/```[\s\S]*?```/g, ' (код пропущен) ').replace(/[#*_`>|]/g, ' ').slice(0, 6000);
  const u = new SpeechSynthesisUtterance(plain);
  const v = syn.getVoices().find((x) => x.name === s?.ttsVoice);
  if (v) u.voice = v;
  u.lang = v?.lang ?? (s?.language === 'en' ? 'en-US' : s?.language === 'uk' ? 'uk-UA' : 'ru-RU');
  u.rate = s?.rate ?? 1;
  syn.speak(u);
  return true;
}
