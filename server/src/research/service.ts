/**
 * Research service: settings + encrypted API keys + history + export. Network use only when the user
 * switched web search on (Settings → Network) and picked a mode for the chat.
 */
import { getCurrentDatetime } from '../services/runtimeContext.js';
import { LocalBackends } from './backends.js';
import { LocalWeb } from './local.js';
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import type { DB } from '../db.js';
import type { Settings } from '../services/settings.js';
import type { TokenStore } from '../services/github.js';
import { makeDocx, makePdf } from '../toolkit/docgen.js';
import { PROVIDER_INFO, searchProvider, type SearchProviderId } from './providers.js';
import { LEVELS, research, wantsSearch, type ResearchLevel, type ResearchMode, type ResearchProgress, type ResearchResult } from './research.js';

const KEY_NAME: Partial<Record<SearchProviderId, string>> = { google: 'search-google', serpapi: 'search-serpapi', brave: 'search-brave', tavily:'search-tavily' };

export class ResearchService {
  readonly local:LocalWeb;
  private keyCache = new Map<string, string | null>();
  constructor(
    private o: { db: DB; settings: () => Settings; secrets: TokenStore; exportsDir: string; fetchImpl?: typeof fetch; bases?: Partial<Record<SearchProviderId, string>>; allowLocal?: boolean },
  ) {this.local=new LocalWeb(o.db,o.settings,new LocalBackends(path.dirname(o.exportsDir),o.fetchImpl));}

  private async key(p: SearchProviderId) {
    const name = KEY_NAME[p];
    if (!name) return null;
    if (!this.keyCache.has(name)) this.keyCache.set(name, await this.o.secrets.load(name).catch(() => null));
    return this.keyCache.get(name) ?? null;
  }
  async setKey(p: SearchProviderId, key: string | null) {
    const name = KEY_NAME[p];
    if (!name) throw new Error('Этому провайдеру ключ не нужен');
    if (key) await this.o.secrets.save(key.trim(), name);
    else this.o.secrets.clear(name);
    this.keyCache.delete(name);
  }
  /** Which providers are configured; keys themselves are never returned. */
  info() {
    const st = this.o.settings();
    return {
      enabled: st.network.web, local:this.local.status,
      provider: st.research.provider,
      providers: Object.values(PROVIDER_INFO).map((p) => ({ ...p, hasKey: KEY_NAME[p.id] ? this.o.secrets.has(KEY_NAME[p.id]!) : null, configured: this.configured(p.id) })),
      levels: Object.fromEntries(Object.entries(LEVELS).map(([k, v]) => [k, { label: v.label, seconds: v.seconds, requests: v.requests, pages: v.pages, rounds: v.rounds }])),
      protection: this.o.secrets.protection,
    };
  }
  async effectiveProvider() {
    const provider = this.o.settings().research.provider;
    if (!this.configured(provider)) return {provider:'searxng' as const, note:'Поисковик не настроен. Используется локальный SearXNG.'};
    return {provider, note:null};
  }
  configured(p: SearchProviderId) {
    const st = this.o.settings();
    if (p === 'google') return this.o.secrets.has('search-google') && !!st.research.googleCx.trim();
    if (p === 'serpapi' || p === 'brave' || p==='tavily') return this.o.secrets.has(KEY_NAME[p]!);
    if (p === 'searxng') return !!st.research.searxngUrl.trim();
    return true;
  }

  /** Settings → "Check provider": one real query, results shown to the user. */
  async test(q = 'Ollama documentation') {
    const st = this.o.settings();
    if (!st.network.web) throw new Error('Веб-поиск выключен (Настройки → Сеть)');
    const {provider:p}=await this.effectiveProvider();
    const t0 = Date.now();
    if(p==='searxng'){
      const out=await this.local.search(q);
      if(!out.results.length)throw Error('BLOCKED: search failed');
      return {provider:p,engine:out.backend,ms:Date.now()-t0,results:out.results.map((h,i)=>({...h,snippet:h.content,rank:i+1}))};
    }
    const hits = await searchProvider(p, q, { key: await this.key(p), cx: st.research.googleCx, url: st.research.searxngUrl }, AbortSignal.timeout(20_000), { n: 5, fetchImpl: this.o.fetchImpl, bases: this.o.bases });
    return { provider: p, engine: PROVIDER_INFO[p].engine, ms: Date.now() - t0, results: hits };
  }

  /** Mode and level for a chat; `null` when no search should run for this message. */
  plan(conv: { options: { web?: boolean; webMode?: string; researchLevel?: string } }, question: string): { mode: ResearchMode; level: ResearchLevel } | { skip: string } | null {
    const st = this.o.settings();
    const mode = (conv.options.webMode ?? ((conv.options.web ?? st.network.web) ? 'auto' : 'off')) as ResearchMode | 'off';
    if (mode === 'off') return null;
    if (!st.network.web) return { skip: 'Веб-поиск выбран в чате, но выключен в Настройках → Сеть: поиск не выполнялся, запросы никуда не отправлены.' };
    if (mode === 'auto' && !wantsSearch(question)) return { skip: 'Автоматический поиск: вопрос не требует внешних сведений, поиск не выполнялся.' };
    const level = (conv.options.researchLevel as ResearchLevel | undefined) ?? (mode === 'auto' ? 'quick' : mode === 'deep' ? st.research.deepLevel : st.research.level);
    return { mode, level };
  }

  async run(question: string, mode: ResearchMode, level: ResearchLevel, signal: AbortSignal, progress: (p: ResearchProgress) => void, llm?: (prompt: string, signal: AbortSignal) => Promise<string>, conversationId?: string,budget?:number): Promise<ResearchResult> {
    const st = this.o.settings();
    const wantsGoogle = /(?:^|\s)(?:в google|в гугле|через google|через гугл|погугли|загугли|google search)(?=\s|[,.:?!]|$)/i.test(question);
    const google = wantsGoogle && (['google','serpapi'] as const).find(id=>this.configured(id));
    const {provider:p,note}=google ? {provider:google,note:null} : await this.effectiveProvider();
    let r = p==='searxng'? await this.local.run(question,mode,level,signal,progress,budget):await research(question, mode, level, { provider: p, config: { key: await this.key(p), cx: st.research.googleCx, url: st.research.searxngUrl }, fetchImpl: this.o.fetchImpl, bases: this.o.bases, llm: st.research.modelQueries ? llm : undefined, allowLocal: this.o.allowLocal }, signal, progress);
    signal.throwIfAborted();
    if(note) r.notes.unshift(note);
    const history = [r];
    if(p!=='searxng' && !r.sources.some(s=>s.fetched && s.passages.length) && this.o.settings().network.web) {
      progress({stage:'search',label:r.engine+' не дал подтверждения. Проверяю локальный поиск.'});
      const backup=await this.local.run(question,mode,level,signal,progress,budget);
      signal.throwIfAborted();
      backup.notes.unshift(r.engine+' не дал пригодных фрагментов. Резервный поиск — '+backup.engine+'.',...r.notes);
      history.push(backup);
      const queries=[...r.queries,...backup.queries];
      backup.ms+=r.ms;
      backup.requests+=r.requests;
      r={...backup,queries};
    }
    if(wantsGoogle && !/google/i.test(r.engine)) r.notes.unshift('Google не подтверждён как источник выдачи. Использован '+r.engine+'.');
    if (st.research.history) {
      const ins = this.o.db.prepare('INSERT INTO research_history (id, at, query, provider, mode, level, sources, conversation_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
      for (const run of history) for (const q of run.queries) ins.run(randomUUID(), Date.now(), q.slice(0, 400), run.engine, mode, level, run.sources.filter((s) => s.fetched).length, conversationId ?? null);
    }
    return r;
  }

  history(limit = 200) {
    return this.o.db.prepare('SELECT id, at, query, provider, mode, level, sources FROM research_history ORDER BY at DESC LIMIT ?').all(limit);
  }
  clearHistory() {
    this.o.db.prepare('DELETE FROM web_page_cache').run();
    return Number(this.o.db.prepare('DELETE FROM research_history').run().changes);
  }

  /** Phase 142: a report file that really exists on disk (md, html, txt, docx, pdf). */
  async export(o: { title: string; question: string; answer: string; sources: NonNullable<import('../services/conversations.js').WorkflowStep['sources']>; research?: import('../services/conversations.js').WorkflowStep['research']; format: 'md' | 'html' | 'txt' | 'docx' | 'pdf' }) {
    const web = o.sources.filter((s) => s.kind === 'web');
    const r = o.research;
    const date = getCurrentDatetime().date;
    const lines = [
      `# ${o.title}`,
      '',
      `Дата отчёта: ${date}${r ? ` · Поиск: ${r.engine} · Уровень: ${r.level} · Прочитано источников: ${web.filter((s) => s.fetched).length} · Независимых сайтов: ${r.domains}` : ''}`,
      '',
      '## Вопрос',
      '',
      o.question,
      '',
      '## Ответ',
      '',
      o.answer,
      '',
      '## Источники',
      '',
      ...web.map((s) => `${s.n ?? '-'}. ${s.title} — ${s.site ?? ''}${s.published ? `, ${s.published}` : ''}${s.fetched ? '' : ' (не открыт)'}\n   ${s.url}${s.quality ? `\n   Тип: ${s.quality.label}` : ''}${s.passages?.[0] ? `\n   Фрагмент: «${s.passages[0].slice(0, 300)}»` : ''}`),
      '',
      '## Ограничения',
      '',
      ...(r?.notes.length ? r.notes.map((n) => `- ${n}`) : ['- Ограничений не отмечено.']),
      ...(r?.check?.invalid.length ? [`- В ответе есть ссылки на несуществующие источники: ${r.check.invalid.map((n) => `[${n}]`).join(', ')}.`] : []),
      ...(r?.check?.unverifiedApis.length ? [`- Не найдены в прочитанных источниках (не проверены): ${r.check.unverifiedApis.join(', ')}.`] : []),
      '- Ответ написан локальной моделью по фрагментам страниц; перед важными решениями откройте первоисточники.',
    ];
    const md = lines.join('\n');
    fs.mkdirSync(this.o.exportsDir, { recursive: true });
    const name = `research-${date}-${randomUUID().slice(0, 8)}.${o.format}`;
    const file = path.join(this.o.exportsDir, name);
    let buf: Buffer;
    if (o.format === 'md') buf = Buffer.from(md, 'utf8');
    else if (o.format === 'txt') buf = Buffer.from(md.replace(/^#+\s*/gm, '').replace(/\*\*/g, ''), 'utf8');
    else if (o.format === 'html') buf = Buffer.from(toHtml(o.title, md), 'utf8');
    else if (o.format === 'docx') buf = makeDocx(o.title, md);
    else buf = await makePdf(o.title, md);
    fs.writeFileSync(file, buf);
    return { name, file, bytes: fs.statSync(file).size };
  }
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
function toHtml(title: string, md: string) {
  const body = md
    .split('\n')
    .map((l) => {
      if (/^# /.test(l)) return `<h1>${esc(l.slice(2))}</h1>`;
      if (/^## /.test(l)) return `<h2>${esc(l.slice(3))}</h2>`;
      if (/^\s+https?:\/\//.test(l)) return `<div class="u"><a href="${esc(l.trim())}">${esc(l.trim())}</a></div>`;
      return l.trim() ? `<p>${esc(l).replace(/\[(\d+)\]/g, '<a href="#s$1">[$1]</a>')}</p>` : '';
    })
    .join('\n');
  return `<!DOCTYPE html><html lang="ru"><head><meta charset="utf-8"><title>${esc(title)}</title><style>body{font:15px/1.6 system-ui,Segoe UI,sans-serif;max-width:820px;margin:40px auto;padding:0 20px;color:#1b1b22}h1{font-size:24px}h2{margin-top:28px;font-size:18px}.u{margin:-6px 0 6px 20px;font-size:13px}a{color:#6d28d9}</style></head><body>${body}</body></html>`;
}
