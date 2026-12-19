import { Cover } from '../components/StudioTools';
import { Boxes as CoverIcon } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Download, Trash2, Power, Play, X, RefreshCw, Info, Settings2, Search, Wrench } from 'lucide-react';
import { VERDICT } from '../components/ToolsChip';
import { useApp } from '../store';
import { useT } from '../lib/i18n';
import { api, postSse, type Capability, type ModelEntry, type ProbeReport } from '../lib/api';
import { bytes, compact } from '../lib/format';
import { CapBadges } from '../components/CapBadges';
import { confirmDialog, promptDialog } from '../components/Dialogs';

interface PullState {
  name: string;
  status: string;
  completed?: number;
  total?: number;
  streamId?: string;
  abort: AbortController;
  error?: string;
}

const ALL_CAPS: Capability[] = ['completion', 'vision', 'tools', 'thinking', 'embedding'];

export default function ModelsPage() {
  const t = useT();
  const { models, modelsError, refreshModels, refreshStatus, toast, modelsLoading, toolTests } = useApp();
  const [q, setQ] = useState('');
  const [capFilter, setCapFilter] = useState<Capability | ''>('');
  const shown = models.filter((m) => m.name.toLowerCase().includes(q.toLowerCase()) && (!capFilter || m.profile?.capabilities.includes(capFilter)));
  const [name, setName] = useState('');
  const [pulls, setPulls] = useState<Record<string, PullState>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [details, setDetails] = useState<string | null>(null);
  const pullsRef = useRef(pulls);
  pullsRef.current = pulls;
  useEffect(() => void refreshModels(), [refreshModels]);

  const pull = async (n: string) => {
    n = n.trim();
    if (!n || pullsRef.current[n]) return;
    const abort = new AbortController();
    setPulls((p) => ({ ...p, [n]: { name: n, status: 'starting', abort } }));
    const upd = (patch: Partial<PullState>) => setPulls((p) => (p[n] ? { ...p, [n]: { ...p[n]!, ...patch } } : p));
    try {
      await postSse('/api/models/pull', { name: n }, (ev, d) => {
        if (ev === 'start') upd({ streamId: d.streamId });
        if (ev === 'progress') upd({ status: d.status, completed: d.completed, total: d.total });
        if (ev === 'error') upd({ error: d.hint ? `${d.message} — ${d.hint}` : d.message });
        if (ev === 'done') toast('ok', `${n}: скачано`);
        if (ev === 'cancelled') toast('info', `${n}: загрузка отменена (Ollama продолжит с места остановки при повторе)`);
      }, abort.signal);
    } catch (e) {
      if ((e as Error).name !== 'AbortError') upd({ error: (e as Error).message });
    }
    setPulls((p) => {
      if (p[n]?.error) return p;
      const { [n]: _, ...rest } = p;
      return rest;
    });
    await refreshModels();
  };

  const cancel = async (p: PullState) => {
    if (p.streamId) await api.stopStream(p.streamId).catch(() => p.abort.abort());
    else p.abort.abort();
  };

  const act = async (key: string, fn: () => Promise<unknown>) => {
    setBusy(key);
    try {
      await fn();
      await Promise.all([refreshModels(), refreshStatus()]);
    } catch (e) {
      toast('error', (e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const del = async (m: ModelEntry) => {
    const typed = await promptDialog({ title: `${t('models.delete')} ${m.name}`, body: t('models.confirmDelete', { name: m.name }), mustMatch: m.name, danger: true, okLabel: t('models.delete') });
    if (typed === null) return;
    void act(`del:${m.name}`, () => api.deleteModel(m.name));
  };

  return (
    <div className="flex-1 overflow-y-auto bg-bg p-6">
      <div className="mx-auto max-w-6xl">
          <Cover icon={CoverIcon} title="Модели" description="Установка, загрузка в память, параметры генерации и возможности моделей."/>
        <div className="mb-4 flex items-center gap-3">
          <h2 className="font-semibold">На устройстве</h2>
          <span className="text-sm text-faint">{models.length} установлено · {bytes(models.reduce((a, m) => a + m.size, 0))}</span>
          <div className="flex-1" />
          <div className="relative">
            <Search size={14} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-faint" />
            <input className="input w-56 pl-8" placeholder="Поиск модели…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Поиск модели" />
          </div>
          <select className="input w-36" value={capFilter} onChange={(e) => setCapFilter(e.target.value as Capability | '')} aria-label="Фильтр по возможностям">
            <option value="">Все</option>
            {ALL_CAPS.map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
          <button className="btn" onClick={() => void refreshModels()} disabled={modelsLoading}><RefreshCw size={14} className={modelsLoading ? 'animate-spin' : ''} /> Обновить</button>
        </div>

        <div className="card mb-4 p-4">
          <form className="flex gap-2" onSubmit={(e) => (e.preventDefault(), pull(name), setName(''))}>
            <input className="input flex-1" placeholder={t('models.pullPh')} value={name} onChange={(e) => setName(e.target.value)} pattern="[A-Za-z0-9._\-:/]+" />
            <button className="btn btn-primary" disabled={!name.trim()}><Download size={14} /> {t('models.pull')}</button>
          </form>
          <div className="mt-2 text-xs text-faint">
            Имена моделей — из библиотеки ollama.com/library (например <code>gemma3:12b</code>, <code>qwen3:8b</code>, <code>deepseek-r1:14b</code>, <code>gpt-oss:20b</code>). Для RTX 3060 12 ГБ модели до ~14B в Q4 обычно помещаются в VRAM целиком. Модели сохраняются туда, где их хранит Ollama (OLLAMA_MODELS).
          </div>
          {Object.values(pulls).map((p) => {
            const pct = p.total ? Math.round(((p.completed ?? 0) / p.total) * 100) : null;
            return (
              <div key={p.name} className="mt-3 rounded-lg border border-line p-3">
                <div className="flex items-center gap-2 text-sm">
                  <span className="font-medium">{p.name}</span>
                  <span className={`text-xs ${p.error ? 'text-danger' : 'text-faint'}`}>{p.error ?? p.status}</span>
                  <div className="flex-1" />
                  {pct !== null && !p.error && <span className="text-xs tabular-nums text-muted">{bytes(p.completed)} / {bytes(p.total)} · {pct}%</span>}
                  {p.error ? (
                    <button className="icon-btn" onClick={() => setPulls(({ [p.name]: _, ...r }) => r)}><X size={14} /></button>
                  ) : (
                    <button className="btn btn-ghost" onClick={() => cancel(p)}><X size={13} /> {t('models.cancel')}</button>
                  )}
                </div>
                {pct !== null && !p.error && <div className="mt-2 h-1.5 overflow-hidden rounded bg-line"><div className="h-full bg-gradient-to-r from-accent to-cyan" style={{ width: `${pct}%` }} /></div>}
              </div>
            );
          })}
        </div>

        {modelsError && <div className="card mb-4 border-danger/40 p-4 text-sm text-danger">{modelsError}</div>}

        <div className="card overflow-hidden">
          <table className="w-full text-left text-[13px]">
            <thead className="border-b border-line bg-raised text-xs text-faint">
              <tr>
                <th className="px-4 py-2 font-medium">Модель</th>
                <th className="px-2 py-2 font-medium">Параметры</th>
                <th className="px-2 py-2 font-medium">Квант.</th>
                <th className="px-2 py-2 font-medium">{t('models.size')}</th>
                <th className="px-2 py-2 font-medium">{t('models.caps')}</th>
                <th className="px-2 py-2 font-medium">{t('models.ctx')}</th>
                <th className="px-2 py-2 font-medium">Инструменты</th>
                <th className="px-2 py-2 font-medium">Состояние</th>
                <th className="px-4 py-2" />
              </tr>
            </thead>
            <tbody>
              {modelsLoading && models.length === 0 && [0, 1, 2].map((i) => <tr key={i}><td colSpan={9} className="px-4 py-3"><div className="h-6 animate-pulse rounded bg-raised" /></td></tr>)}
              {!modelsLoading && models.length === 0 && !modelsError && <tr><td colSpan={9} className="px-4 py-8 text-center text-faint">{t('models.none')}</td></tr>}
              {models.length > 0 && shown.length === 0 && <tr><td colSpan={9} className="px-4 py-6 text-center text-faint">Ничего не найдено</td></tr>}
              {shown.map((m) => (
                <tr key={m.name} className="border-b border-line-soft last:border-0 hover:bg-hover/40">
                  <td className="px-4 py-2.5">
                    <div className="font-medium">{m.name.split(':')[0]}<span className="text-faint">:{m.name.split(':')[1] ?? 'latest'}</span></div>
                    <div className="text-[11px] text-faint" title={m.digest}>{m.family} · {m.format} · {new Date(m.modifiedAt).toLocaleDateString()} · {m.digest.replace('sha256:', '').slice(0, 12)}</div>
                  </td>
                  <td className="px-2">{m.parameterSize ?? '—'}</td>
                  <td className="px-2">{m.quantization ?? '—'}</td>
                  <td className="px-2 tabular-nums">{bytes(m.size)}</td>
                  <td className="px-2">{m.profile ? <CapBadges caps={m.profile.capabilities} labels /> : <span className="text-xs text-danger" title={m.profileError}>?</span>}{m.profile?.source === 'override' && <span className="ml-1 text-[10px] text-warn">вручную</span>}</td>
                  <td className="px-2 tabular-nums">{compact(m.profile?.contextLength)}</td>
                  <td className="px-2 text-xs">
                    {(() => {
                      const tt = toolTests[m.name];
                      const stale = tt && tt.digest !== m.digest;
                      const v = tt ? VERDICT[tt.verdict] : null;
                      return (
                        <div className="flex items-center gap-1">
                          {v ? <span className={v.cls} title={`${v.hint}${tt.error ? `\n${tt.error}` : ''}\n${tt.rounds} шаг(ов), ${(tt.ms / 1000).toFixed(1)} с`}>{v.label}{stale ? ' (модель обновлена)' : ''}</span> : <span className="text-faint">{m.profile?.capabilities.includes('tools') ? 'не проверено' : 'нет'}</span>}
                          {m.profile?.capabilities.includes('tools') && (
                            <button className="icon-btn" disabled={busy !== null} title="Проверить инструменты: модель должна реально создать и прочитать файл во временной папке" onClick={() => act(`tt:${m.name}`, () => api.toolTest(m.name).then((r) => toast(r.verdict === 'reliable' || r.verdict === 'adapter' ? 'ok' : 'error', `${m.name}: ${VERDICT[r.verdict]?.label ?? r.verdict}`)))}>
                              <Wrench size={13} className={busy === `tt:${m.name}` ? 'animate-pulse text-accent' : ''} />
                            </button>
                          )}
                        </div>
                      );
                    })()}
                  </td>
                  <td className="px-2">
                    {m.loaded ? (
                      <span className="text-xs"><span className="text-ok">● {t('models.loaded')}</span><br /><span className="text-faint">GPU {m.loaded.gpuPercent}% · {bytes(m.loaded.sizeInMemory)}</span></span>
                    ) : (
                      <span className="text-xs text-faint">на диске</span>
                    )}
                  </td>
                  <td className="whitespace-nowrap px-4 text-right">
                    <button className="icon-btn" title="Подробнее / возможности" onClick={() => setDetails(m.name)}><Info size={14} /></button>
                    {m.loaded ? (
                      <button className="icon-btn" disabled={busy !== null} title={t('models.unload')} onClick={() => act(`un:${m.name}`, () => api.unload(m.name))}><Power size={14} /></button>
                    ) : (
                      <button className="icon-btn" disabled={busy !== null || !m.profile?.capabilities.includes('completion')} title={t('models.load')} onClick={() => act(`ld:${m.name}`, () => api.load(m.name).then((r) => toast('ok', `${m.name}: загружена за ${(r.loadMs / 1000).toFixed(1)} с`)))}><Play size={14} /></button>
                    )}
                    <button className="icon-btn hover:text-danger" disabled={busy !== null} title={t('models.delete')} onClick={() => del(m)}><Trash2 size={14} /></button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="mt-3 text-xs text-faint">«GPU %» — доля памяти модели, размещённая в VRAM (из /api/ps). Это не загрузка видеокарты.</p>
        <StorageCard />
      </div>
      {details && <ModelDetails name={details} onClose={() => setDetails(null)} />}
    </div>
  );
}

function ModelDetails({ name, onClose }: { name: string; onClose(): void }) {
  const t = useT();
  const { refreshModels, toast } = useApp();
  const [data, setData] = useState<Awaited<ReturnType<typeof api.showModel>> | null>(null);
  const [caps, setCaps] = useState<Capability[]>([]);
  useEffect(() => {
    api.showModel(name).then((d) => (setData(d), setCaps(d.profile.capabilities))).catch((e) => toast('error', e.message));
  }, [name, toast]);
  const save = async (c: Capability[] | null) => {
    try {
      const r = await api.setCaps(name, c);
      setCaps(r.profile.capabilities);
      setData((d) => d && { ...d, profile: r.profile, override: c });
      await refreshModels();
      toast('ok', t('settings.saved'));
    } catch (e) {
      toast('error', (e as Error).message);
    }
  };
  const params = typeof data?.show.parameters === 'string' ? (data.show.parameters as string) : '';
  return (
    <div className="fixed inset-0 z-40 grid place-items-center bg-black/60 p-6" onClick={onClose}>
      <div className="card max-h-[85vh] w-full max-w-2xl overflow-y-auto p-5" onClick={(e) => e.stopPropagation()} role="dialog" aria-label={name}>
        <div className="mb-3 flex items-center gap-2"><Settings2 size={16} className="text-accent" /><h2 className="font-semibold">{name}</h2><div className="flex-1" /><button className="icon-btn" onClick={onClose}><X size={16} /></button></div>
        {!data ? <div className="text-faint">…</div> : (
          <>
            <div className="label mb-1">{t('models.caps')} <span className="normal-case text-faint">— источник: {data.profile.source === 'ollama' ? 'Ollama (/api/show)' : data.profile.source === 'override' ? 'переопределено вами' : 'эвристика'}</span></div>
            <div className="mb-2 flex flex-wrap gap-3">
              {ALL_CAPS.map((c) => (
                <label key={c} className="flex items-center gap-1.5 text-sm">
                  <input type="checkbox" checked={caps.includes(c)} onChange={(e) => setCaps(e.target.checked ? [...caps, c] : caps.filter((x) => x !== c))} /> {c}
                </label>
              ))}
            </div>
            <div className="mb-4 flex gap-2">
              <button className="btn btn-primary" onClick={() => save(caps)}>{t('models.override')}</button>
              <button className="btn" disabled={!data.override} onClick={() => save(null)}>{t('models.reset')}</button>
            </div>
            <p className="mb-4 text-xs text-faint">Переопределение нужно, если Ollama ошибается. Если включить vision для модели без vision-энкодера, Ollama вернёт ошибку — Kovrelon её покажет, а не выдумает ответ.</p>
            <Probes name={name} />
            <ModelDefaults name={name} />
            <div className="label mb-1">Сведения</div>
            <div className="mb-3 grid grid-cols-2 gap-x-4 text-xs">
              <span className="text-muted">Архитектура</span><span>{data.profile.architecture ?? '—'}</span>
              <span className="text-muted">Параметров</span><span>{data.profile.parameterCount ? `${(data.profile.parameterCount / 1e9).toFixed(2)} B` : '—'}</span>
              <span className="text-muted">Макс. контекст</span><span>{data.profile.contextLength ?? '—'}</span>
              <span className="text-muted">Reasoning</span><span>{data.profile.thinkStyle}</span>
              <span className="text-muted">Семейство</span><span>{String((data.show.details as { family?: string } | undefined)?.family ?? '—')}</span>
              <span className="text-muted">Квантование</span><span>{String((data.show.details as { quantization_level?: string } | undefined)?.quantization_level ?? '—')}</span>
            </div>
            {params && (<><div className="label mb-1">Параметры Modelfile</div><pre className="mb-3 overflow-x-auto rounded-md bg-code p-2 font-mono text-xs">{params}</pre></>)}
            {typeof data.show.template === 'string' && (<><div className="label mb-1">Шаблон</div><pre className="max-h-48 overflow-auto rounded-md bg-code p-2 font-mono text-[11px] text-muted">{data.show.template as string}</pre></>)}
          </>
        )}
      </div>
    </div>
  );
}

/** Phase 82: model folder, its size and free space; changing it is an explicit, confirmed setx on Windows. */
function StorageCard() {
  const toast = useApp((s) => s.toast);
  const [st, setSt] = useState<Awaited<ReturnType<typeof api.modelStorage>> | null>(null);
  const [path, setPath] = useState('');
  const [next, setNext] = useState<string | null>(null);
  const load = () => api.modelStorage().then((r) => (setSt(r), setPath((p) => p || r.userValue || r.dir))).catch(() => {});
  useEffect(() => void load(), []);
  if (!st) return null;
  const change = async () => {
    const ok = await confirmDialog({ title: 'Сменить папку моделей Ollama?', body: `Kovrelon выполнит «setx OLLAMA_MODELS ${path}» для вашего пользователя Windows. Скачанные модели не переносятся. После этого Ollama нужно перезапустить вручную.`, okLabel: 'Выполнить setx' });
    if (!ok) return;
    try {
      const r = await api.setModelStorage(path.trim());
      setNext(r.next);
      void load();
    } catch (e) {
      toast('error', (e as Error).message);
    }
  };
  return (
    <div className="card mt-4 space-y-2 p-4 text-sm">
      <div className="font-medium">Где хранятся модели</div>
      <div className="font-mono text-xs">{st.dir} <span className="font-sans text-faint">({st.source === 'env' ? 'из OLLAMA_MODELS' : 'папка по умолчанию'})</span></div>
      <div className="text-xs text-muted">
        {st.usage ? `Занято: ${bytes(st.usage.bytes)} в ${st.usage.files}${st.usage.truncated ? '+' : ''} файлах` : 'Папка не найдена'}
        {st.freeBytes != null && ` · свободно на диске: ${bytes(st.freeBytes)}`}
      </div>
      {st.userValue && st.userValue !== st.dir && <div className="text-xs text-warn">Для пользователя Windows задано {st.userValue}; это применится после перезапуска Ollama и Kovrelon.</div>}
      <p className="text-xs text-faint">{st.note}</p>
      {st.canChange ? (
        <div className="flex gap-2">
          <input className="input flex-1 font-mono text-xs" value={path} onChange={(e) => setPath(e.target.value)} placeholder="D:\\Ollama\\Models" aria-label="Новая папка моделей" />
          <button className="btn" disabled={!path.trim() || path.trim() === st.dir} onClick={change}>Сменить…</button>
        </div>
      ) : <p className="text-xs text-faint">Сменить папку отсюда можно только в Windows.</p>}
      {next && <div className="rounded-md border border-warn/40 bg-warn/10 p-2 text-xs">{next}</div>}
    </div>
  );
}

const PROBE_LABEL = { vision: 'Зрение', thinking: 'Рассуждение', tools: 'Инструменты' } as const;
const PROBE_STATUS = { pass: { t: 'работает', c: 'text-ok' }, fail: { t: 'не работает', c: 'text-danger' }, error: { t: 'ошибка', c: 'text-danger' }, skipped: { t: 'не заявлено', c: 'text-faint' } } as const;

/** Phase 69: real requests that check the declared capabilities (a red test image, think:true, one tool). */
function Probes({ name }: { name: string }) {
  const { toast, models } = useApp();
  const [rep, setRep] = useState<ProbeReport | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => void api.probe(name).then((r) => setRep(r.report)).catch(() => {}), [name]);
  const digest = models.find((m) => m.name === name)?.digest;
  const run = async () => {
    setBusy(true);
    try {
      setRep((await api.runProbe(name)).report);
    } catch (e) {
      toast('error', (e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="mb-4">
      <div className="mb-1 flex items-center gap-2">
        <div className="label">Проверка возможностей</div>
        <div className="flex-1" />
        <button className="btn text-xs" disabled={busy} onClick={run}>{busy ? 'Проверяю… (модель загрузится)' : rep ? 'Проверить снова' : 'Проверить'}</button>
      </div>
      {!rep && <p className="text-xs text-faint">Не проверялось. Проверка отправляет модели три коротких запроса: красную картинку, задачу с think:true и вызов одного инструмента.</p>}
      {rep && (
        <div className="space-y-1 text-xs">
          {rep.digest !== digest && <div className="text-warn">Модель изменилась после проверки — результат может быть устаревшим.</div>}
          {rep.results.map((r) => (
            <div key={r.id} className="flex gap-2">
              <span className="w-24 shrink-0 text-muted">{PROBE_LABEL[r.id]}</span>
              <span className={`w-24 shrink-0 ${PROBE_STATUS[r.status].c}`}>{PROBE_STATUS[r.status].t}</span>
              <span className="min-w-0 flex-1 text-faint">{r.detail}{r.ms ? ` · ${(r.ms / 1000).toFixed(1)} с` : ''}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

const DEF_FIELDS: { k: 'num_ctx' | 'temperature' | 'top_p' | 'top_k' | 'num_predict' | 'repeat_penalty'; label: string; step: number }[] = [
  { k: 'num_ctx', label: 'num_ctx', step: 1024 },
  { k: 'temperature', label: 'temperature', step: 0.05 },
  { k: 'top_p', label: 'top_p', step: 0.05 },
  { k: 'top_k', label: 'top_k', step: 1 },
  { k: 'num_predict', label: 'num_predict', step: 256 },
  { k: 'repeat_penalty', label: 'repeat_penalty', step: 0.05 },
];

/** Per-model default options: applied to every chat with this model unless the chat overrides them. */
function ModelDefaults({ name }: { name: string }) {
  const { models, refreshModels, toast } = useApp();
  const m = models.find((x) => x.name === name);
  const [v, setV] = useState<Record<string, number | string | undefined>>((m?.defaults as Record<string, number | string>) ?? {});
  const save = async (opts: Record<string, number | string | undefined> | null) => {
    try {
      const clean = opts ? Object.fromEntries(Object.entries(opts).filter(([, x]) => (typeof x === 'number' && Number.isFinite(x)) || (typeof x === 'string' && x))) : null;
      await api.setModelDefaults(name, clean && Object.keys(clean).length ? clean : null);
      await refreshModels();
      toast('ok', 'Умолчания модели сохранены');
    } catch (e) {
      toast('error', (e as Error).message);
    }
  };
  return (
    <div className="mb-4">
      <div className="label mb-1">Параметры по умолчанию для этой модели</div>
      <div className="grid grid-cols-3 gap-2">
        {DEF_FIELDS.map((f) => (
          <label key={f.k} className="text-xs text-muted">
            {f.label}
            <input type="number" step={f.step} className="input mt-0.5" placeholder="Ollama" value={v[f.k] ?? ''} onChange={(e) => setV({ ...v, [f.k]: e.target.value === '' ? undefined : Number(e.target.value) })} />
          </label>
        ))}
        <label className="text-xs text-muted">
          Уровень рассуждения
          <select className="input mt-0.5" value={(v.reasoning as string) ?? ''} onChange={(e) => setV({ ...v, reasoning: e.target.value || undefined })}>
            <option value="">как у модели</option>
            <option value="off">Выкл.</option><option value="low">Низкий</option><option value="medium">Средний ★</option><option value="high">Высокий</option><option value="ultra">Сверхвысокий</option><option value="max">Максимальный</option>
          </select>
        </label>
      </div>
      <div className="mt-2 flex gap-2">
        <button className="btn btn-primary" onClick={() => save(v)}>Сохранить умолчания</button>
        <button className="btn" onClick={() => (setV({}), save(null))}>Сбросить к Ollama</button>
      </div>
    </div>
  );
}
