import { useEffect, useState } from 'react';
import { Blocks, Cable, Plus, Search, RotateCw, Trash2, Power, ArrowDownToLine } from 'lucide-react';
import { req } from '../lib/api';
import { useApp } from '../store';
import { confirmDialog } from '../components/Dialogs';

type Server = {
  id: string;
  transport: string;
  online: boolean;
  enabled: boolean;
  endpoint: string;
  timeoutMs: number;
  allow: string[];
  tools: { name: string; description: string; inputSchema: object; outputSchema?: object }[];
  logs: string[];
};
type Manifest = { id: string; version: string; api: number; description: string; permissions: string[]; operations: string[] };
type Collection = {
  catalog: Manifest[];
  installed: { current: { manifest: Manifest; source: string }; enabled: boolean; previous?: object }[];
  logs: string[];
};
const examples = {
  stdio: { id: 'local', transport: 'stdio', command: 'node', args: ['C:/tools/server.mjs'], env: {}, timeoutMs: 15000 },
  http: { id: 'remote', transport: 'http', url: 'https://example.org/mcp', timeoutMs: 15000 },
  plugin: {
    id: 'line-numbers',
    version: '1.0.0',
    api: 1,
    description: 'Нумерация строк',
    permissions: ['text:input'],
    dependencies: [],
    operations: ['number'],
  },
};
export default function ExtensionsPage({ kind }: { kind: 'mcp' | 'plugins' }) {
  const mcp = kind === 'mcp';
  const [servers, show] = useState<Server[]>([]);
  const [collection, list] = useState<Collection>({ catalog: [], installed: [], logs: [] });
  const [query, search] = useState('');
  const [form, edit] = useState(false);
  const [source, setSource] = useState('');
  const [hash, setHash] = useState('');
  const [secret, token] = useState('');
  const [raw, change] = useState(JSON.stringify(mcp ? examples.stdio : examples.plugin, null, 2));
  const [busy, wait] = useState(false);
  const [error, report] = useState('');
  const toast = useApp((s) => s.toast);
  async function load(data?: object) {
    const result = await req<Collection | Server[]>(data ? 'POST' : 'GET', '/api/' + kind, data);
    if (Array.isArray(result)) show(result);
    else list(result);
  }
  useEffect(() => {
    void load().catch((e) => report(e.message));
  }, []);
  async function act(action: string, id: string, details?: string, extra?: object) {
    if (busy) return;
    if (
      details &&
      !(await confirmDialog({ title: id + ' · ' + action, body: details, okLabel: 'Подтвердить', danger: action === 'remove' }))
    )
      return;
    wait(true);
    report('');
    try {
      await load({ action, id, approved: true, ...extra });
      if (['save', 'install', 'update'].includes(action)) {
        edit(false);
        token('');
        change('');
        setHash('');
        setSource('');
      }
      toast('ok', id + ' · ' + action);
    } catch (e) {
      report((e as Error).message);
      await load().catch(() => {});
    } finally {
      wait(false);
    }
  }
  function submit() {
    try {
      const x = JSON.parse(raw);
      if (!x.id) throw Error('Нужен id');
      if (mcp) {
        void act(
          'save',
          x.id,
          'Заменить конфигурацию и отключить сервер? Разрешения сбросятся. Запуска до проверки подключения не будет.',
          { config: secret ? { ...x, token: secret } : x },
        );
      } else {
        if (x.api !== 1) throw Error('Поддерживается API 1');
        void act(
          collection.installed.some((i) => i.current.manifest.id === x.id) ? 'update' : 'install',
          x.id,
          source + ' · ' + x.version + ' · ' + x.permissions.join(', ') + ' · ' + x.operations.join(' → '),
          { custom: { source, raw, sha256: hash.toLowerCase().trim() } },
        );
      }
    } catch {
      report('Проверьте формат JSON, поля манифеста и версию API 1.');
    }
  }
  const catalog = [
    ...collection.catalog,
    ...collection.installed.map((i) => i.current.manifest).filter((x) => !collection.catalog.some((m) => m.id === x.id)),
  ];
  return (
    <main className="ext6">
      <div className="cu-head">
        {mcp ? <Cable /> : <Blocks />}
        <h1>
          {mcp ? 'MCP-серверы' : 'Плагины'}
          <small>{mcp ? servers.length : 'API 1'}</small>
        </h1>
        <div className="cu-space" />
        <button className="cu-button" title="Обновить" onClick={() => load().catch((e) => report(e.message))}>
          <RotateCw size={15} />
        </button>
        <button
          className="cu-start"
          onClick={() => {
            edit(!form);
            token('');
            change(JSON.stringify(mcp ? examples.stdio : examples.plugin, null, 2));
          }}
        >
          <Plus size={15} />
          {form ? 'Скрыть' : mcp ? 'Добавить сервер' : 'Свой источник'}
        </button>
      </div>
      {error && <p role="alert">{error}</p>}
      {form && (
        <section className="cu-panel">
          <h2>{mcp ? 'Подключение MCP' : 'Установка из JSON'}</h2>
          <p>
            {mcp
              ? 'Вставьте одну конфигурацию. Команда запускается с правами вашей учётной записи. Используйте только доверенные программы. Секреты передавайте через env или поле токена.'
              : 'Сверьте SHA-256 с доверенным источником. Расширению доступны только операции с переданным текстом.'}
          </p>
          <div className="cu-row">
            {mcp &&
              (['stdio', 'http'] as const).map((t) => (
                <button
                  key={t}
                  className="cu-button"
                  onClick={() => {
                    token('');
                    change(JSON.stringify(examples[t], null, 2));
                  }}
                >
                  {t}
                </button>
              ))}
            <input
              aria-label="Импорт JSON"
              type="file"
              accept=".json"
              onChange={async (e) => {
                const f = e.target.files?.[0];
                if (f && f.size < 65536) change(await f.text());
                else report('Файл должен быть меньше 64 КБ');
              }}
            />
          </div>
          <textarea aria-label="Конфигурация JSON" spellCheck={false} value={raw} onChange={(e) => change(e.target.value)} />
          <div className="cu-row">
            {mcp ? (
              <input
                placeholder="HTTP Bearer (необязательно)"
                autoComplete="off"
                type="password"
                value={secret}
                onChange={(e) => token(e.target.value)}
              />
            ) : (
              <>
                <input placeholder="Источник" value={source} onChange={(e) => setSource(e.target.value)} />
                <input placeholder="SHA-256 файла" value={hash} onChange={(e) => setHash(e.target.value)} />
              </>
            )}
            <button className="cu-start" disabled={busy} onClick={submit}>
              {mcp ? 'Сохранить' : 'Проверить и установить'}
            </button>
          </div>
        </section>
      )}
      {mcp ? (
        <>
          <section className="cu-panel">
            <h2>Подключение инструментов</h2>
            <p>
              Добавьте сервер, включите его и проверьте соединение. Выберите разрешённые инструменты. В чате с локальной моделью
              начните сообщение с <code>/mcp имя-сервера</code>. Каждый вызов требует подтверждения.
            </p>
          </section>
          {servers.map((s) => (
            <article key={s.id} className="cu-panel">
              <div className="cu-row">
                <h2>{s.id}</h2>
                <span className={'cu-signal ' + (s.online ? 'on' : '')}>
                  <i />
                  {s.online ? 'Подключён' : s.enabled ? 'Нет соединения' : 'Выключен'}
                </span>
                <span className="cu-space" />
                <button className="cu-button" disabled={busy} onClick={() => act(s.enabled ? 'disable' : 'enable', s.id)}>
                  <Power size={14} />
                  {s.enabled ? 'Отключить' : 'Включить'}
                </button>
                <button
                  className="cu-button"
                  disabled={busy || !s.enabled}
                  onClick={() =>
                    act(
                      s.online ? 'restart' : 'test',
                      s.id,
                      s.transport === 'stdio'
                        ? 'Запустить локальную команду ' + s.endpoint + ' с сохранёнными аргументами и переменными?'
                        : 'Подключиться к ' + s.endpoint + '?',
                    )
                  }
                >
                  {s.online ? 'Перезапустить' : 'Проверить'}
                </button>
                <button
                  className="cu-button stop"
                  disabled={busy}
                  onClick={() => act('remove', s.id, 'Удалить подключение и его секреты?')}
                >
                  <Trash2 size={14} />
                </button>
              </div>
              <p>
                {s.transport} · {s.endpoint} · {s.timeoutMs} мс · {s.tools.length} инструментов
              </p>
              {s.tools.map((t) => (
                <div key={t.name} className="cu-row">
                  <input
                    type="checkbox"
                    aria-label={t.name}
                    disabled={busy}
                    checked={s.allow.includes(t.name)}
                    onChange={(e) =>
                      act('allow', s.id, undefined, {
                        allow: e.target.checked ? [...s.allow, t.name] : s.allow.filter((x) => x !== t.name),
                      })
                    }
                  />
                  <details>
                    <summary>{t.name}</summary>
                    <p>{t.description}</p>
                    <pre>{JSON.stringify({ input: t.inputSchema, output: t.outputSchema }, null, 2)}</pre>
                  </details>
                </div>
              ))}
              <details>
                <summary>Журнал подключения</summary>
                <pre>{s.logs.join('\n')}</pre>
              </details>
            </article>
          ))}
        </>
      ) : (
        <>
          <div className="cu-row">
            <Search size={17} />
            <input type="search" placeholder="Поиск по каталогу" value={query} onChange={(e) => search(e.target.value)} />
            <span className="cu-space" />
            <small>В чате используйте /plugin имя-плагина и текст задачи</small>
          </div>
          <div className="ext-grid">
            {catalog
              .filter((m) => (m.id + ' ' + m.description).toLowerCase().includes(query.toLowerCase()))
              .map((m) => {
                const installed = collection.installed.find((i) => i.current.manifest.id === m.id);
                const update = installed && m.version !== installed.current.manifest.version;
                return (
                  <article key={m.id} className="cu-panel">
                    <div className="cu-row">
                      <Blocks size={20} />
                      <h2>{m.id}</h2>
                      <small>v{installed?.current.manifest.version ?? m.version}</small>
                    </div>
                    <p>{m.description}</p>
                    <p>{installed?.current.source ?? 'Kovrelon Studio'} · Только переданный текст</p>
                    <div className="cu-row">
                      {(!installed || update) && (
                        <button
                          className="cu-start"
                          disabled={busy}
                          onClick={() =>
                            act(
                              update ? 'update' : 'install',
                              m.id,
                              'Версия ' + m.version + ' · ' + m.permissions.join(', ') + ' · ' + m.operations.join(' → '),
                            )
                          }
                        >
                          <ArrowDownToLine size={14} />
                          {update ? 'Обновить' : 'Установить'}
                        </button>
                      )}
                      {installed && (
                        <>
                          <button
                            className="cu-button"
                            disabled={busy}
                            onClick={() => act(installed.enabled ? 'disable' : 'enable', m.id)}
                          >
                            <Power size={14} />
                            {installed.enabled ? 'Отключить' : 'Включить'}
                          </button>
                          {installed.previous && (
                            <button
                              className="cu-button"
                              disabled={busy}
                              onClick={() => act('rollback', m.id, 'Вернуть предыдущую версию и отключить плагин?')}
                            >
                              Откатить
                            </button>
                          )}
                          <button
                            className="cu-button stop"
                            disabled={busy}
                            onClick={() => act('remove', m.id, 'Удалить плагин вместе с предыдущей версией?')}
                          >
                            Удалить
                          </button>
                        </>
                      )}
                    </div>
                  </article>
                );
              })}
          </div>
          <details>
            <summary>Журнал изменений</summary>
            <pre>{collection.logs.join('\n')}</pre>
          </details>
        </>
      )}
    </main>
  );
}
