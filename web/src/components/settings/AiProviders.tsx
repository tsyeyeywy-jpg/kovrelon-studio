import { useCallback, useEffect, useState } from 'react';
import { api, type ProviderBoard, type ProviderRow } from '../../lib/api';
import { useApp } from '../../store';

const PRIVACY = [
  { id: 'local_only', label: 'Local only', hint: 'Ollama and your server. Cloud call is blocked with explanation.' },
  { id: 'hybrid', label: 'Hybrid', hint: 'Cloud only if the cloud model is selected in the chat. A local model failure is not carried over there.' },
  { id: 'cloud', label: 'cloud', hint: 'Cloud models are allowed when you choose them.' },
] as const;

export function AiProviders() {
  const toast = useApp((s) => s.toast);
  const refreshModels = useApp((s) => s.refreshModels);
  const [board, setBoard] = useState<ProviderBoard | null>(null);
  const [ollama, setOllama] = useState<string>('check...');
  const load = useCallback(() => {
    void api.providers().then(setBoard).catch((e) => toast('error', (e as Error).message));
    void api.status().then((s) => setOllama(s.connected ? `connected${s.version ? `, ${s.version}` : ''}` : s.error?.message || 'no connection')).catch(() => setOllama('no connection'));
  }, [toast]);
  useEffect(() => { load(); }, [load]);
  if (!board) return <div className="card p-5 text-sm text-muted">Loading providers...</div>;
  const save = async (run: () => Promise<ProviderBoard>) => {
    try { setBoard(await run()); } catch (e) { toast('error', (e as Error).message); }
  };
  const groups = [
    { id: 'local', title: 'Local' },
    { id: 'cloud', title: 'Cloud' },
    { id: 'custom', title: 'Your own server' },
  ] as const;
  return (
    <div className="space-y-4">
      <div className="card space-y-3 p-5">
        <div className="text-sm font-medium">Where can I send text?</div>
        <div className="flex flex-wrap gap-2">
          {PRIVACY.map((p) => (
            <button key={p.id} className={`btn ${board.privacy === p.id ? 'btn-primary' : ''}`} title={p.hint} onClick={() => void save(() => api.providerPrefs({ privacy: p.id }))}>{p.label}</button>
          ))}
        </div>
        <p className="text-xs text-faint">{PRIVACY.find((p) => p.id === board.privacy)?.hint} In chat, this mode can be changed separately.</p>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="text-xs text-muted">Request limit, USD
            <input className="input mt-1" inputMode="decimal" placeholder="not specified" value={board.requestUsd ?? ''} onChange={(e) => setBoard({ ...board, requestUsd: e.target.value === '' ? null : Number(e.target.value) })} onBlur={() => void save(() => api.providerPrefs({ requestUsd: board.requestUsd }))} />
          </label>
          <label className="text-xs text-muted">Daily limit, USD
            <input className="input mt-1" inputMode="decimal" placeholder="not specified" value={board.dailyUsd ?? ''} onChange={(e) => setBoard({ ...board, dailyUsd: e.target.value === '' ? null : Number(e.target.value) })} onBlur={() => void save(() => api.providerPrefs({ dailyUsd: board.dailyUsd }))} />
          </label>
        </div>
        <p className="text-xs text-faint">It is calculated only based on the prices you entered for the model. The account balance is not requested. Today taken into account {board.spentUsd.toFixed(4)} USD.</p>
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
                <button className="btn text-xs" onClick={() => void api.status().then((s) => setOllama(s.connected ? `connected${s.version ? `, ${s.version}` : ''}` : s.error?.message || 'no connection')).catch((e) => toast('error', (e as Error).message))}>Check</button>
                <button className="btn text-xs" onClick={() => void refreshModels().catch((e) => toast('error', (e as Error).message))}>Update Models</button>
              </div>
              <p className="mt-1 text-[11px] text-faint">Local adapter. The address is still in the “Basic” section. No key needed.</p>
            </div>
          )}
          {board.providers.filter((p) => p.group === g.id).map((p) => <ProviderCard key={p.id} row={p} onChange={(next) => setBoard({ ...board, providers: board.providers.map((x) => (x.id === p.id ? next : x)) })} save={save} />)}
          {!board.providers.some((p) => p.group === g.id) && g.id !== 'local' && <p className="text-xs text-faint">Empty for now. Models in this section are not shown in the menu until the provider has been added and the verification has passed.</p>}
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
      <select className="input" value={id} onChange={(e) => setId(e.target.value)} aria-label={`Add to group ${title}`}>
        {options.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
      </select>
      <button className="btn" disabled={!id} onClick={() => void save(() => api.addProvider(id))}>Add</button>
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
        <span className={`text-xs ${row.testOk ? 'text-ok' : row.urlMissing ? 'text-warn' : 'text-faint'}`}>{row.urlMissing ? 'address not specified' : row.status}</span>
        <span className="flex-1" />
        <button className="btn text-xs" onClick={() => void save(() => api.testProvider(row.id))}>Check</button>
        <button className="btn text-xs" onClick={() => void save(() => api.refreshProviderModels(row.id))}>Update Models</button>
        <label className="flex items-center gap-1 text-xs"><input type="checkbox" checked={row.enabled} onChange={(e) => void patch({ enabled: e.target.checked })} />included</label>
        <button className="btn text-xs text-danger" onClick={() => void save(() => api.removeProvider(row.id))}>Delete</button>
      </div>
      <p className="text-[11px] text-faint">{row.urlNote}{row.tools ? '' : 'The format of the tools has not been confirmed: the chat will continue without them.'}{row.reasoning === 'none' ? ' The reasoning layer is not sent to this API.' : ''}</p>
      <input className="input" value={row.baseUrl} placeholder={row.urlMissing ? 'address not specified' : 'https://'} aria-label={`Address ${row.name}`} onChange={(e) => onChange({ ...row, baseUrl: e.target.value })} onBlur={() => void patch({ baseUrl: row.baseUrl.trim() })} />
      <div className="flex flex-wrap gap-2">
        <input className="input min-w-0 flex-1" type="password" value={key} placeholder={row.hasKey ? '•••••••• key saved' : 'API key'} autoComplete="off" aria-label={`Key ${row.name}`} onChange={(e) => setKey(e.target.value)} />
        <button className="btn text-xs" disabled={!key.trim()} onClick={() => void save(async () => { const next = await api.setProviderKey(row.id, key); setKey(''); return next; })}>Replace</button>
        <button className="btn text-xs" disabled={!row.hasKey || row.keySource === 'env'} onClick={() => void save(() => api.setProviderKey(row.id, ''))}>Delete key</button>
      </div>
      <input className="input" value={row.envVar} placeholder="Environment variable name, for example OPENAI_API_KEY" aria-label={`Variable ${row.name}`} onChange={(e) => onChange({ ...row, envVar: e.target.value })} onBlur={() => void patch({ envVar: row.envVar.trim() })} />
      {!row.listOk && <input className="input" value={row.manualModel} placeholder="One model id, if the list is not received" aria-label={`Model by hand ${row.name}`} onChange={(e) => onChange({ ...row, manualModel: e.target.value })} onBlur={() => void patch({ manualModel: row.manualModel.trim() })} />}
      {row.listOk && <p className="text-[11px] text-faint">List received: {row.models.length}. Only these ids will appear in the menu.</p>}
      <div className="grid gap-2 sm:grid-cols-2">
        <input className="input" inputMode="decimal" placeholder="Entry price for 1M tokens, USD" value={row.priceInPerM ?? ''} aria-label={`Entry price ${row.name}`} onChange={(e) => onChange({ ...row, priceInPerM: e.target.value === '' ? null : Number(e.target.value) })} onBlur={() => void patch({ priceInPerM: row.priceInPerM })} />
        <input className="input" inputMode="decimal" placeholder="Exit price for 1M tokens, USD" value={row.priceOutPerM ?? ''} aria-label={`Exit price ${row.name}`} onChange={(e) => onChange({ ...row, priceOutPerM: e.target.value === '' ? null : Number(e.target.value) })} onBlur={() => void patch({ priceOutPerM: row.priceOutPerM })} />
      </div>
    </div>
  );
}
