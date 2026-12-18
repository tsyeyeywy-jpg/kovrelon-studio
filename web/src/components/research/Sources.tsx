import { useState } from 'react';
import { AlertTriangle, BookOpen, CheckCircle2, ChevronRight, Download, ExternalLink, Globe, Loader2, ShieldCheck, Search, FileSearch, GitCompare, PenLine, ListChecks } from 'lucide-react';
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
  const problems = !!check && (check.invalid.length > 0 || check.unverifiedApis.length > 0 || check.weak.length > 0 || !!check.unsourcedUrls?.length || !!check.simulatedSearch);
  if (r?.failed && !read.length)
    return (
      <div className="mb-3 rounded-xl border border-danger/40 bg-danger/10 px-3 py-2.5 text-[12.5px]" data-testid="sources" role="alert">
        <div className="flex items-center gap-2 font-medium text-danger"><AlertTriangle size={14} /> Поиск не выполнен{r.blocked ? ' — модель не вызывалась' : ' — ответ ниже без проверки источниками'}</div>
        <div className="mt-1 text-text">{r.failed}</div>
        {r.queries.length > 0 && <div className="mt-1 text-muted">Запросы ({r.engine}): {r.queries.map((q) => `«${q}»`).join(', ')}</div>}
        {failed.length > 0 && <ul className="mt-1 list-disc pl-5 text-muted">{failed.map((x) => <li key={x.url} className="truncate">{x.site ?? x.url} — {x.error ?? 'не открыт'}</li>)}</ul>}
        <button className="mt-1.5 text-cyan hover:underline" onClick={() => { location.hash = '#settings-web'; useApp.getState().setView('settings'); }}>Настройки веб-поиска →</button>
      </div>
    );
  return (
    <div className="surface-flat mb-3 text-[12.5px]" data-testid="sources">
      <button className="flex w-full items-center gap-2 px-3 py-2 text-left" onClick={() => setOpenP(!openP)} aria-expanded={openP}>
        <ChevronRight size={13} className={`text-faint transition-transform ${openP ? 'rotate-90' : ''}`} />
        <Globe size={14} style={{ color: 'var(--accent-soft)' }} />
        <span className="font-medium">Источники ({read.length}{kb.length ? ` + ${kb.length} из базы знаний` : ''})</span>
        {r && <span className="text-faint">· {r.engine} · {LEVEL[r.level] ?? r.level} · {r.domains} независ. сайт(а) · {(r.ms / 1000).toFixed(1)} с</span>}
        <div className="flex-1" />
        {problems ? <span className="badge badge-warn"><AlertTriangle size={11} /> есть непроверенное</span> : check && check.cited.length ? <span className="badge badge-ok"><ShieldCheck size={11} /> ссылки проверены</span> : null}
      </button>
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
          {problems && check && (
            <div className="rounded-lg border border-warn/30 bg-warn/10 px-3 py-2 text-warn">
              {check.simulatedSearch && <div>Модель написала, что «симулирует» поиск («{check.simulatedSearch}»). Опирайтесь только на источники ниже — их действительно прочитал Nexus.</div>}
              {!!check.unsourcedUrls?.length && <div>Ссылки в ответе, которых нет среди прочитанных источников (не проверены): {check.unsourcedUrls.join(', ')}</div>}
              {check.invalid.length > 0 && <div>Ссылки на источники, которых нет: {check.invalid.map((n) => `[${n}]`).join(', ')} — эти утверждения не подтверждены.</div>}
              {!!check.sdkConfirmed?.length && <div className="text-ok">Найдены в заголовках Windows SDK на этом ПК: <span className="font-mono">{check.sdkConfirmed.join(', ')}</span></div>}
              {check.unverifiedApis.length > 0 && <div>Не найдены в прочитанных источниках (не проверены): <span className="font-mono">{check.unverifiedApis.join(', ')}</span></div>}
              {check.weak.length > 0 && <div>Слабая опора на источник: {check.weak.length} утвержд. (слова фразы почти не встречаются в цитируемом фрагменте).</div>}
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
                {failed.map((s) => <li key={s.url} className="truncate"><a className="underline" href={s.url} target="_blank" rel="noreferrer">{s.site ?? s.url}</a> — {s.error ?? 'не открыт'}</li>)}
              </ul>
            </details>
          )}
          {r && (
            <details className="text-muted">
              <summary className="cursor-pointer text-faint">Как искали: {r.queries.length} запрос(ов), {r.requests} обращений к сети</summary>
              <ul className="mt-1 list-disc pl-5">{r.queries.map((q) => <li key={q}>{q}</li>)}</ul>
              {!!r.providerQueries?.length && <div className="mt-1">Google выполнил запросы: {r.providerQueries.map((q) => `«${q}»`).join(', ')}</div>}
              {!!r.toolCalls?.length && <ul className="mt-1 list-disc pl-5">{r.toolCalls.map((c, i) => <li key={i}>{c.name}({c.arg}) — {c.ok ? `найдено ${c.found}` : 'не удалось'}</li>)}</ul>}
              {r.notes.length > 0 && <ul className="mt-1 list-disc pl-5 text-warn">{r.notes.map((n) => <li key={n}>{n}</li>)}</ul>}
            </details>
          )}
          {r?.entryPointHtml && (
            <div>
              <div className="mb-1 text-faint">Подсказки Google Search (показываются по условиям Google)</div>
              <iframe title="Google Search suggestions" sandbox="allow-popups allow-popups-to-escape-sandbox" srcDoc={r.entryPointHtml} className="h-16 w-full rounded-lg border border-line-soft bg-white" />
            </div>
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
            {s.published && <span className="text-faint">· {s.published}</span>}
            {s.outdated && <span className="badge badge-warn">может быть устаревшим</span>}
          </div>
          <a className="block truncate text-[11.5px] text-cyan hover:underline" href={s.url} target="_blank" rel="noopener noreferrer nofollow" onClick={(e) => desktop() && (e.preventDefault(), open(s.url!))}>{s.url}</a>
          {s.passages?.[0] && <blockquote className="mt-1.5 border-l-2 border-line pl-2.5 text-muted">«{s.passages[0].slice(0, 360)}{s.passages[0].length > 360 ? '…' : ''}»</blockquote>}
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
