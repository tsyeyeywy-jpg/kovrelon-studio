import { useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, ExternalLink, KeyRound, Loader2, Trash2 } from 'lucide-react';
import { useApp } from '../../store';
import { api, type ResearchInfo, type SearchProviderId, type Settings } from '../../lib/api';
import { desktop } from '../../lib/desktop';
import { relTime } from '../../lib/format';
import { confirmDialog } from '../Dialogs';

const DEFAULT_RESEARCH: NonNullable<Settings['research']> = { provider: 'searxng', googleCx: '', searxngUrl: 'http://127.0.0.1:11888', fetchLimit:12000,evidenceBudget:2000, level: 'standard', deepLevel: 'deep', modelQueries: true, history: true };
const openUrl = (u: string) => (desktop() ? void desktop()!.openExternal(u) : window.open(u, '_blank', 'noopener'));

/** Phases 132, 141: provider choice with honest pricing/limits, encrypted keys, test query, history. */
export function WebSettings() {
  const { settings, saveSettings, toast } = useApp();
  const [info, setInfo] = useState<ResearchInfo | null>(null);
  const [key, setKey] = useState('');
  const [test, setTest] = useState<Awaited<ReturnType<typeof api.researchTest>> | { error: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [hist, setHist] = useState<Awaited<ReturnType<typeof api.researchHistory>>['items'] | null>(null);
  const r = { ...DEFAULT_RESEARCH, ...(settings?.research ?? {}) };
  const net = settings?.network ?? { github: true, modelLibrary: true };
  useEffect(() => void api.researchInfo().then(setInfo).catch(() => {}), []);
  const save = async (p: Partial<typeof r>) => {
    try {
      await saveSettings({ research: { ...r, ...p } });
      setInfo(await api.researchInfo());
    } catch (e) {
      toast('error', (e as Error).message);
    }
  };
  const p = info?.providers.find((x) => x.id === r.provider);
  return (
    <div className="space-y-5">
      <label className="flex items-start gap-2 text-[13px]">
        <input type="checkbox" className="mt-1" checked={!!net.web} onChange={(e) => void saveSettings({ network: { ...net, web: e.target.checked } })} />
        <span>Разрешить веб-поиск<br /><span className="text-[12px] text-faint">Выключено — ни один запрос не уходит в интернет. Включено — только в чатах, где выбран режим в меню «глобус». Провайдеру уходит текст поискового запроса (не ваши файлы, код проекта или история чата). Страницы читаются как непроверенные данные.</span></span>
      </label>
      <div className="surface-flat space-y-2 p-3 text-xs">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-semibold text-cyan">Поиск без ключей</span>
          <span className={info?.local?.running?'badge badge-ok':'badge'}>SearXNG · {!net.web?'выключен':info?.local?.running?'запущен':'не запущен'}</span>
          {!!info?.local?.ms && <span>{info.local.backend} · {(info.local.ms/1000).toFixed(1)} с</span>}
          <button className="btn btn-ghost h-7 text-xs" onClick={()=>void api.researchInfo().then(setInfo)}>Обновить</button>
        </div>
        <p className="text-muted">Для автозапуска установите uv. При первом запросе uvx загружает Python 3.12 и SearXNG на порту 11888. Если результатов нет, запускается free-search-mcp. Запросы получают внешние поисковики.</p>
        {info?.local?.detail&&<div className="text-warn">{info.local.detail}</div>}
        {r.provider!=='searxng'&&<button className="btn h-8" onClick={()=>void save({provider:'searxng',searxngUrl:r.searxngUrl||DEFAULT_RESEARCH.searxngUrl})}>Выбрать SearXNG</button>}
        {r.provider==='searxng'&&<div className="grid gap-2 sm:grid-cols-2">
          <label>Символов на страницу<input type="number" min={1000} max={40000} className="input h-8" defaultValue={r.fetchLimit} onBlur={e=>void save({fetchLimit:e.target.valueAsNumber})}/></label>
          <label>Бюджет фрагментов, ≈ токенов<input type="number" min={256} max={8000} className="input h-8" defaultValue={r.evidenceBudget} onBlur={e=>void save({evidenceBudget:e.target.valueAsNumber})}/></label>
        </div>}
      </div>
      <div>
        <div className="label mb-2">Поисковый провайдер</div>
        <div className="grid gap-2">
          {info?.providers.slice().sort((a,b)=>Number(b.id==='searxng')-Number(a.id==='searxng')).map((x) => (
            <label key={x.id} className="surface-flat flex cursor-pointer gap-3 p-3" style={r.provider === x.id ? { borderColor: 'color-mix(in srgb, var(--accent) 55%, transparent)', background: 'color-mix(in srgb, var(--accent) 9%, transparent)' } : undefined}>
              <input type="radio" name="provider" className="mt-1" checked={r.provider === x.id} onChange={() => void save({ provider: x.id })} />
              <span className="min-w-0 flex-1 text-[12.5px]">
                <span className="flex flex-wrap items-center gap-2 text-[13.5px] font-medium">{x.name}{x.configured ? <span className="badge badge-ok">настроен</span> : <span className="badge">нужна настройка</span>}</span>
                <span className="mt-0.5 block text-muted">{x.pricing}</span>
                <span className="block text-faint">{x.limits}</span>
                {x.warning && <span className="mt-1 flex items-start gap-1 text-warn"><AlertTriangle size={12} className="mt-0.5 shrink-0" />{x.warning}</span>}
                <button type="button" className="mt-1 inline-flex items-center gap-1 text-cyan hover:underline" onClick={() => openUrl(x.docs)}>Документация <ExternalLink size={11} /></button>
              </span>
            </label>
          ))}
        </div>
      </div>
      {p && (
        <div className="space-y-2">
          {p.needs.includes('key') && (
            <div>
              <div className="label mb-1">API-ключ {p.engine === 'Google' && p.id === 'serpapi' ? 'SerpApi' : p.name}</div>
              <div className="flex gap-2">
                <input className="input h-9" type="password" autoComplete="off" placeholder={p.hasKey ? '•••••• сохранён (введите новый, чтобы заменить)' : 'Вставьте ключ'} value={key} onChange={(e) => setKey(e.target.value)} />
                <button className="btn h-9" disabled={!key.trim()} onClick={async () => { setInfo(await api.researchKey(p.id as SearchProviderId, key)); setKey(''); toast('ok', 'Ключ сохранён в зашифрованном хранилище'); }}><KeyRound size={13} /> Сохранить</button>
                {p.hasKey && <button className="btn h-9 btn-danger" onClick={async () => setInfo(await api.researchKey(p.id as SearchProviderId, ''))}><Trash2 size={13} /></button>}
              </div>
              <div className="mt-1 text-[11.5px] text-faint">Хранится {info?.protection === 'dpapi' ? 'через Windows DPAPI (только для вашей учётной записи)' : 'зашифрованным в папке данных Kovrelon'} и никогда не показывается в интерфейсе.</div>
            </div>
          )}
          {p.needs.includes('cx') && <label className="block"><span className="label mb-1 block">Идентификатор поисковой системы (cx)</span><input className="input h-9" value={r.googleCx} onChange={(e) => void save({ googleCx: e.target.value.trim() })} /></label>}
          {p.needs.includes('url') && <label className="block"><span className="label mb-1 block">Адрес сервера SearXNG</span><input className="input h-9" placeholder="http://127.0.0.1:11888" value={r.searxngUrl} onChange={(e) => void save({ searxngUrl: e.target.value.trim() })} /></label>}
          <div className="flex flex-wrap items-center gap-2">
            <button className="btn h-8 text-xs" disabled={busy || !net.web} onClick={async () => { setBusy(true); try { setTest(await api.researchTest()); } catch (e) { setTest({ error: (e as Error).message }); } finally { setBusy(false); setInfo(await api.researchInfo()); } }}>{busy ? <Loader2 size={12} className="animate-spin" /> : null} Проверить настоящим запросом</button>
            {!net.web && <span className="text-[12px] text-faint">сначала разрешите веб-поиск</span>}
          </div>
          {test && ('error' in test ? <div className="text-[12.5px] text-danger">Не работает: {test.error}</div> : (
            <div className="text-[12.5px]"><div className="text-ok"><CheckCircle2 size={13} className="mr-1 inline" />{test.engine}: {test.results.length} результатов за {test.ms} мс</div>
              <ul className="mt-1 space-y-0.5 text-muted">{test.results.slice(0, 5).map((x) => <li key={x.url} className="truncate">· {x.title} — <span className="text-faint">{x.url}</span></li>)}</ul></div>
          ))}
        </div>
      )}
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="text-[12.5px]"><span className="label mb-1 block">Уровень для «Поиск» и «Документация»</span>
          <select className="input h-9" value={r.level} onChange={(e) => void save({ level: e.target.value as typeof r.level })}>
            {Object.entries(info?.levels ?? {}).map(([k, v]) => <option key={k} value={k}>{v.label} · {r.provider==='searxng'?(['deep','maximum'].includes(k)?'3 запроса, до 5 страниц':'2 запроса, 3 страницы + 2 запасные'):`до ${v.pages} стр., ${v.requests} запросов, ${v.seconds} с`}</option>)}
          </select>
        </label>
        <label className="text-[12.5px]"><span className="label mb-1 block">Уровень «Глубокого исследования»</span>
          <select className="input h-9" value={r.deepLevel} onChange={(e) => void save({ deepLevel: e.target.value as typeof r.deepLevel })}>
            {(['deep', 'maximum'] as const).map((k) => <option key={k} value={k}>{info?.levels[k]?.label ?? k} · {r.provider==='searxng'?`до ${k==='maximum'?4:3} фрагментов на страницу`:`${info?.levels[k]?.rounds} раунд(а), до ${info?.levels[k]?.seconds} с`}</option>)}
          </select>
        </label>
      </div>
      {r.provider!=='searxng'&&<label className="flex items-start gap-2 text-[13px]"><input type="checkbox" className="mt-1" checked={r.modelQueries} onChange={(e) => void save({ modelQueries: e.target.checked })} /><span>Модель составляет поисковые запросы<br /><span className="text-[12px] text-faint">Модели передаётся только текст вопроса. Выключено — ищется сам вопрос (быстрее для маленьких моделей).</span></span></label>}
      <div>
        <label className="flex items-start gap-2 text-[13px]"><input type="checkbox" className="mt-1" checked={r.history} onChange={(e) => void save({ history: e.target.checked })} /><span>Хранить историю и локальный кэш страниц (15 минут)</span></label>
        <div className="mt-2 flex gap-2">
          <button className="btn h-8 text-xs" onClick={async () => setHist((await api.researchHistory()).items)}>Показать историю</button>
          <button className="btn h-8 text-xs btn-danger" onClick={async () => { if (await confirmDialog({ title: 'Удалить историю поиска?', body: 'Удаляются запросы и кэш страниц. Ответы в чатах и их источники не затрагиваются.', danger: true, okLabel: 'Удалить' })) { const d = await api.researchHistoryClear(); setHist([]); toast('ok', `Удалено записей: ${d.deleted}`); } }}><Trash2 size={12} /> Удалить историю</button>
        </div>
        {hist && <ul className="mt-2 max-h-48 overflow-y-auto text-[12px] text-muted">{hist.length === 0 ? <li className="text-faint">Пусто</li> : hist.map((h) => <li key={h.id} className="truncate">{relTime(h.at, 'ru')} · {h.provider} · {h.query}</li>)}</ul>}
      </div>
    </div>
  );
}
