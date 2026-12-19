import { useState } from 'react';
import { AlertTriangle, BookOpen, CheckCircle2, ChevronRight, Download, ExternalLink, Globe, Loader2, Search, FileSearch, GitCompare, PenLine, ListChecks } from 'lucide-react';
import type { Message } from '../../lib/api';
import { api } from '../../lib/api';
import { desktop } from '../../lib/desktop';
import { useApp, type ResearchProgress } from '../../store';

type WF = NonNullable<Message['workflow']>[number];
type Src = NonNullable<WF['sources']>[number];

const TIER_CLS = (t?: number) => (t === undefined ? 'badge' : t >= 4 ? 'badge badge-ok' : t === 3 ? 'badge badge-accent' : t <= 1 ? 'badge badge-warn' : 'badge');

const open = (url: string) => (desktop() ? void desktop()!.openExternal(url) : window.open(url, '_blank', 'noopener'));

/**
 * Phase 138: the Sources panel under an answer — every source that was really read, with site,
 * title, URL, date, the supporting passage and its type. Plus the honest summary of the research
 * (provider actually used, limits, citation check) and the export of a cited report.
 */
export function SourcesPanel({ m, step }: { m: Message; step: WF }) {
  const web = (step.sources ?? []).filter((s) => s.kind === 'web');
  const kb = (step.sources ?? []).filter((s) => s.kind === 'kb');
  const r = step.research;
  const [openP, setOpenP] = useState(false);
  const read = web.filter((s) => s.fetched);
  const failed = web.filter((s) => !s.fetched);
  const check = r?.check;
  const retry = useApp(s=>s.regenerate);
  const canRetry = useApp(s=>!s.stream && s.messages.at(-1)?.id === m.id);
  const stale = read.some(s=>s.outdated);
  const weak = !read.length || !check?.cited.length || check.invalid.length || check.weak.length || check.unverifiedApis.length;

  return (
    <div className="surface-flat mb-3 text-[12.5px]" data-testid="sources">
      <button className="flex w-full flex-wrap items-center gap-2 px-3 py-2 text-left" onClick={() => setOpenP(!openP)} aria-expanded={openP}>
        <ChevronRight size={13} className={`text-faint transition-transform ${openP ? 'rotate-90' : ''}`} />
        <Globe size={14} style={{ color: 'var(--accent-soft)' }} />
        <span className="font-medium">{r ? r.engine+' · прочитано '+read.length+' из '+web.length : 'База знаний · '+kb.length}</span>
        {r && <span className="text-faint">{(r.ms/1000).toFixed(1)} с</span>}
        <div className="flex-1" />
        {r && <span className={weak || stale?'badge badge-warn':'badge'}>{(weak || stale) && <AlertTriangle size={12}/>}{weak?'Нет подтверждения':stale?'Проверьте дату':'Ссылки найдены'}</span>}
      </button>
      {r && <div className="flex items-center gap-2 px-3 pb-2 text-xs text-muted">
        <Search size={13}/><span className="min-w-0 flex-1 truncate" title={r.queries.join(' · ')}>{r.queries[0] || 'Запрос не отправлен'}</span>
        {canRetry && <button className="btn btn-ghost text-xs" onClick={()=>void retry()} title="Заново выполнить поиск и заменить последний ответ">Повторить поиск</button>}
      </div>}
      {!openP && read.length > 0 && (
        <div className="flex flex-wrap gap-1.5 px-3 pb-2.5">
          {read.slice(0, 6).map((s) => (
            <button key={s.url} className="badge max-w-[240px] hover:text-text" title={s.url} onClick={() => open(s.url!)}>
              <span className="font-semibold" style={{ color: 'var(--accent-soft)' }}>{s.n}</span> <span className="truncate">{s.site ?? s.title}</span>
            </button>
          ))}
        </div>
      )}
      {openP && (
        <div className="space-y-2 border-t border-line-soft p-3">
          {r && <p className="text-muted">Совпадение ссылок и слов не доказывает точность ответа. Проверьте фрагменты и даты публикаций.</p>}
          {r?.keyless && <div className="flex flex-wrap items-center gap-2 text-xs text-muted">
            <span className={r.searxng?'badge badge-ok':'badge badge-warn'}>SearXNG · {r.searxng?'запущен':'недоступен'}</span>
            <span>{r.queries.length} запр. · {r.evidence??0} фрагм.</span>
            <span>{Array.from(new Set(web.map(s=>s.engine).filter(Boolean))).join(' · ')}</span>
          </div>}
          {check && (check.invalid.length > 0 || check.unverifiedApis.length > 0 || check.weak.length > 0) && (
            <div className="rounded-lg border border-warn/30 bg-warn/10 px-3 py-2 text-warn">
              {check.invalid.length > 0 && <div>Ссылки на источники, которых нет: {check.invalid.map((n) => `[${n}]`).join(', ')} — эти утверждения не подтверждены.</div>}
              {check.unverifiedApis.length > 0 && <div>Не найдены в прочитанных источниках (не проверены): <span className="font-mono">{check.unverifiedApis.join(', ')}</span></div>}
              {check.weak.length > 0 && <div>Требуют проверки слова или числа в {check.weak.length} утверждениях.</div>}
            </div>
          )}
          {read.map((s) => <SourceCard key={s.url} s={s} />)}
          {kb.map((s, i) => (
            <div key={`kb${i}`} className="surface-flat p-2.5"><div className="flex items-center gap-1.5 font-medium"><BookOpen size={13} /> {s.title}</div><div className="mt-1 text-muted">{s.snippet}</div></div>
          ))}
          {failed.length > 0 && (
            <details className="text-muted">
              <summary className="cursor-pointer text-faint">Не открылись ({failed.length}) — не использованы как источники</summary>
              <ul className="mt-1 space-y-0.5 pl-4">
                {failed.map((s) => <li key={s.url} className="break-words"><a className="underline" href={s.url} target="_blank" rel="noreferrer">{s.title}</a> · {s.engine} · {s.error==='timeout'?'timeout':'blocked · '+s.error}<div className="text-faint">{s.url} · {s.snippet}</div></li>)}
              </ul>
            </details>
          )}
          {r && (
            <details className="text-muted" open={r.keyless}>
              <summary className="cursor-pointer text-faint">Как искали: {r.queries.length} запрос(ов), {r.requests} обращений к сети</summary>
              <ul className="mt-1 list-disc pl-5">{r.queries.map((q) => <li key={q}>{q}</li>)}</ul>
              {r.notes.length > 0 && <ul className="mt-1 list-disc pl-5 text-warn">{r.notes.map((n) => <li key={n}>{n}</li>)}</ul>}
            </details>
          )}
          {read.length > 0 && <ExportMenu messageId={m.id} />}
        </div>
      )}
    </div>
  );
}

const LEVEL: Record<string, string> = { quick: 'быстро', standard: 'стандартно', deep: 'глубоко', maximum: 'максимум' };

function SourceCard({ s }: { s: Src }) {
  return (
    <div className="surface-flat p-3" id={`src-${s.n}`}>
      <div className="flex items-start gap-2">
        <span className="cite mt-0.5">{s.n}</span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
            <span className="font-medium text-text">{s.title}</span>
            <span className="text-faint">{s.site}</span>
            {s.engine&&<span className="badge">{s.engine}{!s.passages?.length?' · без фрагментов':''}{s.cached?' · кэш':''}</span>}
            {s.fetchedAt&&<span className="text-faint">Прочитано {new Date(s.fetchedAt).toLocaleString('ru-RU')}</span>}
            {(s.modified || s.published) && <span className="text-faint">{s.modified?'Обновлено':'Опубликовано'} {s.modified ?? s.published}</span>}
            {!s.published && !s.modified && <span className="text-faint">Дата неизвестна</span>}
            {s.outdated && <span className="badge badge-warn">может быть устаревшим</span>}
          </div>
          <a className="block truncate text-[11.5px] text-cyan hover:underline" href={s.url} target="_blank" rel="noopener noreferrer nofollow" onClick={(e) => desktop() && (e.preventDefault(), open(s.url!))}>{s.url}</a>
          {!s.passages?.length&&s.snippet&&<p className="text-muted">{s.snippet}</p>}
          {s.passages?.[0] && <blockquote className="mt-1.5 border-l-2 border-line pl-2.5 text-muted">«{s.passages[0].slice(0, 360)}{s.passages[0].length > 360 ? '…' : ''}»</blockquote>}
          {s.passages && (s.passages.length>1 || s.passages[0]?.length>360) && <details className="mt-2 text-muted">
            <summary className="cursor-pointer">Все фрагменты ({s.passages.length})</summary>
            {s.passages.map((p,i)=><p className="my-2" key={i}>{p}</p>)}
          </details>}
          {s.quality && <div className="mt-1.5"><span className={TIER_CLS(s.quality.tier)}>{s.quality.label}</span></div>}
        </div>
        <button className="icon-btn" title="Открыть страницу" onClick={() => open(s.url!)}><ExternalLink size={13} /></button>
      </div>
    </div>
  );
}

function ExportMenu({ messageId }: { messageId: string }) {
  const toast = useApp((s) => s.toast);
  const [busy, setBusy] = useState<string | null>(null);
  const go = async (format: 'md' | 'html' | 'txt' | 'docx' | 'pdf') => {
    setBusy(format);
    try {
      const r = await api.researchExport(messageId, format);
      const a = document.createElement('a');
      a.href = r.url;
      a.download = r.name;
      a.click();
      toast('ok', `Отчёт сохранён: ${r.file}`);
    } catch (e) {
      toast('error', (e as Error).message);
    } finally {
      setBusy(null);
    }
  };
  return (
    <div className="flex flex-wrap items-center gap-1.5 pt-1">
      <span className="text-faint"><Download size={12} className="mr-1 inline" />Экспорт отчёта с цитатами:</span>
      {(['pdf', 'docx', 'md', 'html', 'txt'] as const).map((f) => (
        <button key={f} className="btn h-7 px-2 text-[11.5px] uppercase" disabled={!!busy} onClick={() => void go(f)}>{busy === f ? <Loader2 size={12} className="animate-spin" /> : null}{f}</button>
      ))}
    </div>
  );
}

const STAGE_ICON = { plan: ListChecks, search: Search, open: Globe, extract: FileSearch, compare: GitCompare, answer: PenLine } as const;

/** Phase 137: what the research is really doing right now (only steps the server reported). */
export function ResearchProgressCard({ steps }: { steps: ResearchProgress[] }) {
  const last = steps.at(-1);
  return (
    <div className="msg-card mx-auto mb-3 w-full max-w-[920px] overflow-hidden" role="status" aria-live="polite">
      <div className="progress-line" />
      <div className="px-4 py-3 text-[13px]">
        <div className="mb-2 flex items-center gap-2 font-medium"><Globe size={15} style={{ color: 'var(--accent-soft)' }} /> Исследование в интернете</div>
        <ol className="space-y-1">
          {steps.map((s, i) => {
            const I = STAGE_ICON[s.stage];
            const active = s === last;
            return (
              <li key={`${s.stage}${s.label}${i}`} className={`flex items-center gap-2 ${active ? 'text-text' : 'text-muted'}`}>
                {active ? <Loader2 size={13} className="animate-spin" /> : <CheckCircle2 size={13} className="text-ok" />}
                <I size={13} className="text-faint" /> {s.label}
                {s.detail && <span className="min-w-0 truncate text-faint">— {s.detail}</span>}
                {s.total ? <span className="text-faint">({Math.min((s.done ?? 0) + 1, s.total)}/{s.total})</span> : null}
              </li>
            );
          })}
        </ol>
      </div>
    </div>
  );
}
