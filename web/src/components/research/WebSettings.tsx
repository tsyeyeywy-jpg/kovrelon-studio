import { useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, ExternalLink, KeyRound, Loader2, Trash2 } from 'lucide-react';
import { useApp } from '../../store';
import { api, type ResearchInfo, type SearchProviderId, type Settings } from '../../lib/api';
import { desktop } from '../../lib/desktop';
import { relTime } from '../../lib/format';
import { confirmDialog } from '../Dialogs';

const DEFAULT_RESEARCH: NonNullable<Settings['research']> = { provider: 'google', googleCx: '', geminiModel: 'gemini-3.6-flash', onFailure: 'stop', modelTools: true, searxngUrl: '', level: 'standard', deepLevel: 'deep', modelQueries: true, history: true };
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
      <div>
        <div className="label mb-2">Поисковый провайдер</div>
        <div className="grid gap-2">
          {info?.providers.map((x) => (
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
              <div className="label mb-1">{p.id === 'google' ? 'Ключ Gemini API' : p.id === 'serpapi' ? 'API-ключ SerpApi' : `API-ключ: ${p.name}`}</div>
              <div className="flex gap-2">
                <input className="input h-9" type="password" autoComplete="off" placeholder={p.hasKey ? '•••••• сохранён (введите новый, чтобы заменить)' : 'Вставьте ключ'} value={key} onChange={(e) => setKey(e.target.value)} />
                <button className="btn h-9" disabled={!key.trim()} onClick={async () => { setInfo(await api.researchKey(p.id as SearchProviderId, key)); setKey(''); toast('ok', 'Ключ сохранён в зашифрованном хранилище'); }}><KeyRound size={13} /> Сохранить</button>
                {p.hasKey && <button className="btn h-9 btn-danger" onClick={async () => setInfo(await api.researchKey(p.id as SearchProviderId, ''))}><Trash2 size={13} /></button>}
              </div>
              <div className="mt-1 text-[11.5px] text-faint">Хранится {info?.protection === 'dpapi' ? 'через Windows DPAPI (только для вашей учётной записи)' : 'зашифрованным в папке данных Nexus'} и никогда не показывается в интерфейсе.</div>
            </div>
          )}
          {p.id === 'google' && (
            <div className="space-y-1 text-[12px] text-muted">
              <div>Ключ создаётся бесплатно на <button type="button" className="text-cyan hover:underline" onClick={() => openUrl('https://aistudio.google.com/apikey')}>aistudio.google.com/apikey</button>. Google выполняет поиск инструментом google_search, Nexus читает найденные страницы сам.</div>
              <label className="block"><span className="label mb-1 block">Модель Gemini для поиска</span><input className="input h-9" value={r.geminiModel} onChange={(e) => void save({ geminiModel: e.target.value.trim() })} placeholder="gemini-3.6-flash" /></label>
            </div>
          )}
          {p.needs.includes('cx') && <label className="block"><span className="label mb-1 block">Идентификатор поисковой системы (cx)</span><input className="input h-9" value={r.googleCx} onChange={(e) => void save({ googleCx: e.target.value.trim() })} /></label>}
          {p.needs.includes('url') && <label className="block"><span className="label mb-1 block">Адрес сервера SearXNG</span><input className="input h-9" placeholder="http://127.0.0.1:8888" value={r.searxngUrl} onChange={(e) => void save({ searxngUrl: e.target.value.trim() })} /></label>}
          <div className="flex flex-wrap items-center gap-2">
            <button className="btn h-8 text-xs" disabled={busy || !net.web} onClick={async () => { setBusy(true); try { setTest(await api.researchTest()); } catch (e) { setTest({ error: (e as Error).message }); } finally { setBusy(false); } }}>{busy ? <Loader2 size={12} className="animate-spin" /> : null} Проверить настоящим запросом</button>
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
            {Object.entries(info?.levels ?? {}).map(([k, v]) => <option key={k} value={k}>{v.label} — до {v.pages} стр., {v.requests} запросов, {v.seconds} с</option>)}
          </select>
        </label>
        <label className="text-[12.5px]"><span className="label mb-1 block">Уровень «Глубокого исследования»</span>
          <select className="input h-9" value={r.deepLevel} onChange={(e) => void save({ deepLevel: e.target.value as typeof r.deepLevel })}>
            {(['deep', 'maximum'] as const).map((k) => <option key={k} value={k}>{info?.levels[k]?.label ?? k} — {info?.levels[k]?.rounds} раунд(а), до {info?.levels[k]?.seconds} с</option>)}
          </select>
        </label>
      </div>
      <div>
        <div className="label mb-1">Если явно включённый поиск не удался</div>
        <select className="input h-9" value={r.onFailure} onChange={(e) => void save({ onFailure: e.target.value as 'stop' | 'answer' })}>
          <option value="stop">Не отвечать и показать причину (модель не вызывается)</option>
          <option value="answer">Ответить без источников с явным предупреждением</option>
        </select>
      </div>
      <label className="flex items-start gap-2 text-[13px]"><input type="checkbox" className="mt-1" checked={r.modelTools} onChange={(e) => void save({ modelTools: e.target.checked })} /><span>Давать модели инструменты web_search и web_open<br /><span className="text-[12px] text-faint">Только моделям с вызовом инструментов и только в чатах, где включён веб-поиск. Поиск выполняет Nexus, модель получает настоящие результаты.</span></span></label>
      <label className="flex items-start gap-2 text-[13px]"><input type="checkbox" className="mt-1" checked={r.modelQueries} onChange={(e) => void save({ modelQueries: e.target.checked })} /><span>Модель составляет поисковые запросы<br /><span className="text-[12px] text-faint">Модели передаётся только текст вопроса. Выключено — ищется сам вопрос (быстрее для маленьких моделей).</span></span></label>
      <div>
        <label className="flex items-start gap-2 text-[13px]"><input type="checkbox" className="mt-1" checked={r.history} onChange={(e) => void save({ history: e.target.checked })} /><span>Хранить историю поисковых запросов на этом компьютере</span></label>
        <div className="mt-2 flex gap-2">
          <button className="btn h-8 text-xs" onClick={async () => setHist((await api.researchHistory()).items)}>Показать историю</button>
          <button className="btn h-8 text-xs btn-danger" onClick={async () => { if (await confirmDialog({ title: 'Удалить историю поиска?', body: 'Удаляются сохранённые поисковые запросы. Ответы в чатах и их источники не затрагиваются.', danger: true, okLabel: 'Удалить' })) { const d = await api.researchHistoryClear(); setHist([]); toast('ok', `Удалено записей: ${d.deleted}`); } }}><Trash2 size={12} /> Удалить историю</button>
        </div>
        {hist && <ul className="mt-2 max-h-48 overflow-y-auto text-[12px] text-muted">{hist.length === 0 ? <li className="text-faint">Пусто</li> : hist.map((h) => <li key={h.id} className="truncate">{relTime(h.at, 'ru')} · {h.provider} · {h.query}</li>)}</ul>}
      </div>
    </div>
  );
}
