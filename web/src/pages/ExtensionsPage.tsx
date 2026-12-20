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
    description: 'Line numbering',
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
      !(await confirmDialog({ title: id + ' · ' + action, body: details, okLabel: 'Confirm', danger: action === 'remove' }))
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
      if (!x.id) throw Error('ID required');
      if (mcp) {
        void act(
          'save',
          x.id,
          'Replace the configuration and disable the server? Permissions will be reset. There will be no launch until the connection is checked.',
          { config: secret ? { ...x, token: secret } : x },
        );
      } else {
        if (x.api !== 1) throw Error('API 1 supported');
        void act(
          collection.installed.some((i) => i.current.manifest.id === x.id) ? 'update' : 'install',
          x.id,
          source + ' · ' + x.version + ' · ' + x.permissions.join(', ') + ' · ' + x.operations.join(' → '),
          { custom: { source, raw, sha256: hash.toLowerCase().trim() } },
        );
      }
    } catch {
      report('Check the JSON format, manifest fields and API version 1.');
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
          {mcp ? 'MCP servers' : 'Plugins'}
          <small>{mcp ? servers.length : 'API 1'}</small>
        </h1>
        <div className="cu-space" />
        <button className="cu-button" title="Update" onClick={() => load().catch((e) => report(e.message))}>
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
          {form ? 'Hide' : mcp ? 'Add server' : 'Your source'}
        </button>
      </div>
      {error && <p role="alert">{error}</p>}
      {form && (
        <section className="cu-panel">
          <h2>{mcp ? 'MCP connection' : 'Installation from JSON'}</h2>
          <p>
            {mcp
              ? 'Insert one configuration. The command is launched with the rights of your account. Use only trusted programs. Pass secrets via env or token field.'
              : 'Verify SHA-256 with a trusted source. The extension can only perform operations on the transmitted text.'}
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
              aria-label="JSON import"
              type="file"
              accept=".json"
              onChange={async (e) => {
                const f = e.target.files?.[0];
                if (f && f.size < 65536) change(await f.text());
                else report('The file must be less than 64 KB');
              }}
            />
          </div>
          <textarea aria-label="JSON configuration" spellCheck={false} value={raw} onChange={(e) => change(e.target.value)} />
          <div className="cu-row">
            {mcp ? (
              <input
                placeholder="HTTP Bearer (optional)"
                autoComplete="off"
                type="password"
                value={secret}
                onChange={(e) => token(e.target.value)}
              />
            ) : (
              <>
                <input placeholder="Source" value={source} onChange={(e) => setSource(e.target.value)} />
                <input placeholder="SHA-256 file" value={hash} onChange={(e) => setHash(e.target.value)} />
              </>
            )}
            <button className="cu-start" disabled={busy} onClick={submit}>
              {mcp ? 'Save' : 'Check and install'}
            </button>
          </div>
        </section>
      )}
      {mcp ? (
        <>
          <section className="cu-panel">
            <h2>Connecting instruments</h2>
            <p>
              Add the server, turn it on and check the connection. Select allowed tools. Chat with a local model
              start your message with <code>/mcp servername</code>. Each call requires confirmation.
            </p>
          </section>
          {servers.map((s) => (
            <article key={s.id} className="cu-panel">
              <div className="cu-row">
                <h2>{s.id}</h2>
                <span className={'cu-signal ' + (s.online ? 'on' : '')}>
                  <i />
                  {s.online ? 'Connected' : s.enabled ? 'No connection' : 'Off'}
                </span>
                <span className="cu-space" />
                <button className="cu-button" disabled={busy} onClick={() => act(s.enabled ? 'disable' : 'enable', s.id)}>
                  <Power size={14} />
                  {s.enabled ? 'Disable' : 'Enable'}
                </button>
                <button
                  className="cu-button"
                  disabled={busy || !s.enabled}
                  onClick={() =>
                    act(
                      s.online ? 'restart' : 'test',
                      s.id,
                      s.transport === 'stdio'
                        ? 'Run local command ' + s.endpoint + ' with saved arguments and variables?'
                        : 'Connect to ' + s.endpoint + '?',
                    )
                  }
                >
                  {s.online ? 'Restart' : 'Check'}
                </button>
                <button
                  className="cu-button stop"
                  disabled={busy}
                  onClick={() => act('remove', s.id, 'Delete the connection and its secrets?')}
                >
                  <Trash2 size={14} />
                </button>
              </div>
              <p>
                {s.transport} · {s.endpoint} · {s.timeoutMs} ms · {s.tools.length} tools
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
                <summary>Connection log</summary>
                <pre>{s.logs.join('\n')}</pre>
              </details>
            </article>
          ))}
        </>
      ) : (
        <>
          <div className="cu-row">
            <Search size={17} />
            <input type="search" placeholder="Catalog search" value={query} onChange={(e) => search(e.target.value)} />
            <span className="cu-space" />
            <small>In chat, use /plugin plugin-name and task text</small>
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
                    <p>{installed?.current.source ?? 'Kovrelon Studio'} · Sent text only</p>
                    <div className="cu-row">
                      {(!installed || update) && (
                        <button
                          className="cu-start"
                          disabled={busy}
                          onClick={() =>
                            act(
                              update ? 'update' : 'install',
                              m.id,
                              'Version ' + m.version + ' · ' + m.permissions.join(', ') + ' · ' + m.operations.join(' → '),
                            )
                          }
                        >
                          <ArrowDownToLine size={14} />
                          {update ? 'Update' : 'Install'}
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
                            {installed.enabled ? 'Disable' : 'Enable'}
                          </button>
                          {installed.previous && (
                            <button
                              className="cu-button"
                              disabled={busy}
                              onClick={() => act('rollback', m.id, 'Revert to the previous version and disable the plugin?')}
                            >
                              Rollback
                            </button>
                          )}
                          <button
                            className="cu-button stop"
                            disabled={busy}
                            onClick={() => act('remove', m.id, 'Should I remove the plugin along with the previous version?')}
                          >
                            Delete
                          </button>
                        </>
                      )}
                    </div>
                  </article>
                );
              })}
          </div>
          <details>
            <summary>Changelog</summary>
            <pre>{collection.logs.join('\n')}</pre>
          </details>
        </>
      )}
    </main>
  );
}
