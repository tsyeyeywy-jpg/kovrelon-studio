import { useCallback, useEffect, useState } from 'react';
import { api, type ProviderBoard, type ProviderRow } from '../../lib/api';
import { useApp } from '../../store';

const PRIVACY = [
  { id: 'local_only', label: 'Только локально', hint: 'Ollama и свой сервер. Облачный вызов блокируется с объяснением.' },
  { id: 'hybrid', label: 'Гибрид', hint: 'Облако только если в чате выбрана облачная модель. Сбой локальной модели туда не переносится.' },
  { id: 'cloud', label: 'Облако', hint: 'Облачные модели разрешены, когда вы их выбрали.' },
] as const;

export function AiProviders() {
  const toast = useApp((s) => s.toast);
  const refreshModels = useApp((s) => s.refreshModels);
  const [board, setBoard] = useState<ProviderBoard | null>(null);
  const [ollama, setOllama] = useState<string>('проверка…');
  const load = useCallback(() => {
    void api.providers().then(setBoard).catch((e) => toast('error', (e as Error).message));
    void api.status().then((s) => setOllama(s.connected ? `подключено${s.version ? `, ${s.version}` : ''}` : s.error?.message || 'нет связи')).catch(() => setOllama('нет связи'));
  }, [toast]);
  useEffect(() => { load(); }, [load]);
  if (!board) return <div className="card p-5 text-sm text-muted">Загрузка провайдеров…</div>;
  const save = async (run: () => Promise<ProviderBoard>) => {
    try { setBoard(await run()); } catch (e) { toast('error', (e as Error).message); }
  };
  const groups = [
    { id: 'local', title: 'Локальные' },
    { id: 'cloud', title: 'Облачные' },
    { id: 'custom', title: 'Свой сервер' },
  ] as const;
  return (
    <div className="space-y-4">
      <div className="card space-y-3 p-5">
        <div className="text-sm font-medium">Куда можно отправлять текст</div>
        <div className="flex flex-wrap gap-2">
          {PRIVACY.map((p) => (
            <button key={p.id} className={`btn ${board.privacy === p.id ? 'btn-primary' : ''}`} title={p.hint} onClick={() => void save(() => api.providerPrefs({ privacy: p.id }))}>{p.label}</button>
          ))}
        </div>
        <p className="text-xs text-faint">{PRIVACY.find((p) => p.id === board.privacy)?.hint} В чате этот режим можно сменить отдельно.</p>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="text-xs text-muted">Лимит запроса, USD
            <input className="input mt-1" inputMode="decimal" placeholder="не задан" value={board.requestUsd ?? ''} onChange={(e) => setBoard({ ...board, requestUsd: e.target.value === '' ? null : Number(e.target.value) })} onBlur={() => void save(() => api.providerPrefs({ requestUsd: board.requestUsd }))} />
          </label>
          <label className="text-xs text-muted">Дневной лимит, USD
            <input className="input mt-1" inputMode="decimal" placeholder="не задан" value={board.dailyUsd ?? ''} onChange={(e) => setBoard({ ...board, dailyUsd: e.target.value === '' ? null : Number(e.target.value) })} onBlur={() => void save(() => api.providerPrefs({ dailyUsd: board.dailyUsd }))} />
          </label>
        </div>
        <p className="text-xs text-faint">Считается только по ценам, которые вы ввели у модели. Баланс аккаунта не запрашивается. Сегодня учтено {board.spentUsd.toFixed(4)} USD.</p>
      </div>
      {groups.map((g) => (
        <div key={g.id} className="card space-y-3 p-5">
          <div className="text-sm font-medium">{g.title}</div>
          {g.id === 'local' && (
            <div className="rounded-lg border border-line px-3 py-2">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm font-medium">Ollama</span>
                <span className="text-xs text-faint">{ollama}</span>
                <span className="flex-1" />
                <button className="btn text-xs" onClick={() => void api.status().then((s) => setOllama(s.connected ? `подключено${s.version ? `, ${s.version}` : ''}` : s.error?.message || 'нет связи')).catch((e) => toast('error', (e as Error).message))}>Проверить</button>
                <button className="btn text-xs" onClick={() => void refreshModels().catch((e) => toast('error', (e as Error).message))}>Обновить модели</button>
              </div>
              <p className="mt-1 text-[11px] text-faint">Локальный адаптер. Адрес по-прежнему в разделе «Основное». Ключ не нужен.</p>
            </div>
          )}
          {board.providers.filter((p) => p.group === g.id).map((p) => <ProviderCard key={p.id} row={p} onChange={(next) => setBoard({ ...board, providers: board.providers.map((x) => (x.id === p.id ? next : x)) })} save={save} />)}
          {!board.providers.some((p) => p.group === g.id) && g.id !== 'local' && <p className="text-xs text-faint">Пока пусто. Модели этого раздела не показываются в меню, пока провайдер не добавлен и проверка не прошла.</p>}
          <AddRow group={g.id} title={g.title} catalog={board.catalog} save={save} />
        </div>
      ))}
    </div>
  );
}

function AddRow({ group, title, catalog, save }: { group: ProviderBoard['catalog'][number]['group']; title: string; catalog: ProviderBoard['catalog']; save(run: () => Promise<ProviderBoard>): Promise<void> }) {
  const options = catalog.filter((c) => c.group === group && !c.added);
  const [id, setId] = useState(options[0]?.id ?? '');
  useEffect(() => { if (id && !options.some((o) => o.id === id)) setId(options[0]?.id ?? ''); }, [id, options]);
  if (!options.length) return null;
  return (
    <div className="flex flex-wrap items-center gap-2">
      <select className="input" value={id} onChange={(e) => setId(e.target.value)} aria-label={`Добавить в группу ${title}`}>
        {options.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
      </select>
      <button className="btn" disabled={!id} onClick={() => void save(() => api.addProvider(id))}>Добавить</button>
    </div>
  );
}

function ProviderCard({ row, onChange, save }: { row: ProviderRow; onChange(row: ProviderRow): void; save(run: () => Promise<ProviderBoard>): Promise<void> }) {
  const [key, setKey] = useState('');
  const patch = (p: Partial<ProviderRow>) => void save(async () => {
    const board = await api.patchProvider(row.id, p);
    return board;
  });
  return (
    <div className="space-y-2 rounded-lg border border-line px-3 py-2">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm font-medium">{row.name}</span>
        <span className={`text-xs ${row.testOk ? 'text-ok' : row.urlMissing ? 'text-warn' : 'text-faint'}`}>{row.urlMissing ? 'адрес не задан' : row.status}</span>
        <span className="flex-1" />
        <button className="btn text-xs" onClick={() => void save(() => api.testProvider(row.id))}>Проверить</button>
        <button className="btn text-xs" onClick={() => void save(() => api.refreshProviderModels(row.id))}>Обновить модели</button>
        <label className="flex items-center gap-1 text-xs"><input type="checkbox" checked={row.enabled} onChange={(e) => void patch({ enabled: e.target.checked })} />включён</label>
        <button className="btn text-xs text-danger" onClick={() => void save(() => api.removeProvider(row.id))}>Удалить</button>
      </div>
      <p className="text-[11px] text-faint">{row.urlNote}{row.tools ? '' : ' Формат инструментов не подтверждён: чат пойдёт без них.'}{row.reasoning === 'none' ? ' Уровень рассуждения этому API не отправляется.' : ''}</p>
      <input className="input" value={row.baseUrl} placeholder={row.urlMissing ? 'адрес не задан' : 'https://'} aria-label={`Адрес ${row.name}`} onChange={(e) => onChange({ ...row, baseUrl: e.target.value })} onBlur={() => void patch({ baseUrl: row.baseUrl.trim() })} />
      <div className="flex flex-wrap gap-2">
        <input className="input min-w-0 flex-1" type="password" value={key} placeholder={row.hasKey ? '••••••••  ключ сохранён' : 'API-ключ'} autoComplete="off" aria-label={`Ключ ${row.name}`} onChange={(e) => setKey(e.target.value)} />
        <button className="btn text-xs" disabled={!key.trim()} onClick={() => void save(async () => { const next = await api.setProviderKey(row.id, key); setKey(''); return next; })}>Заменить</button>
        <button className="btn text-xs" disabled={!row.hasKey || row.keySource === 'env'} onClick={() => void save(() => api.setProviderKey(row.id, ''))}>Удалить ключ</button>
      </div>
      <input className="input" value={row.envVar} placeholder="Имя переменной окружения, например OPENAI_API_KEY" aria-label={`Переменная ${row.name}`} onChange={(e) => onChange({ ...row, envVar: e.target.value })} onBlur={() => void patch({ envVar: row.envVar.trim() })} />
      {!row.listOk && <input className="input" value={row.manualModel} placeholder="Один id модели, если список не пришёл" aria-label={`Модель вручную ${row.name}`} onChange={(e) => onChange({ ...row, manualModel: e.target.value })} onBlur={() => void patch({ manualModel: row.manualModel.trim() })} />}
      {row.listOk && <p className="text-[11px] text-faint">Список получен: {row.models.length}. В меню попадут только эти id.</p>}
      <div className="grid gap-2 sm:grid-cols-2">
        <input className="input" inputMode="decimal" placeholder="Цена входа за 1M токенов, USD" value={row.priceInPerM ?? ''} aria-label={`Цена входа ${row.name}`} onChange={(e) => onChange({ ...row, priceInPerM: e.target.value === '' ? null : Number(e.target.value) })} onBlur={() => void patch({ priceInPerM: row.priceInPerM })} />
        <input className="input" inputMode="decimal" placeholder="Цена выхода за 1M токенов, USD" value={row.priceOutPerM ?? ''} aria-label={`Цена выхода ${row.name}`} onChange={(e) => onChange({ ...row, priceOutPerM: e.target.value === '' ? null : Number(e.target.value) })} onBlur={() => void patch({ priceOutPerM: row.priceOutPerM })} />
      </div>
    </div>
  );
}
