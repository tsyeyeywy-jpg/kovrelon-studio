import { createHash, randomUUID } from 'node:crypto';
import { readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import type { ExtraTool } from './mcp.js';

const id = z.string().regex(/^[a-z][a-z0-9-]{1,31}$/);
const version = z.string().regex(/^\d{1,5}\.\d{1,5}\.\d{1,5}$/);
const manifest = z.strictObject({
  id,
  version,
  api: z.int().positive(),
  description: z.string().trim().min(1).max(400),
  permissions: z.tuple([z.literal('text:input')]),
  dependencies: z.array(z.strictObject({ id, version })).max(8),
  operations: z
    .array(z.enum(['trim', 'deduplicate', 'sort', 'count', 'json', 'uppercase', 'lowercase', 'number']))
    .min(1)
    .max(6),
});
type Manifest = z.infer<typeof manifest>;
const catalog: Manifest[] = [
  {
    id: 'line-editor',
    version: '1.1.0',
    api: 1,
    description: 'Очистить список, убрать повторяющиеся строки и отсортировать результат.',
    permissions: ['text:input'],
    dependencies: [],
    operations: ['trim', 'deduplicate', 'sort'],
  },
  {
    id: 'json-format',
    version: '1.0.0',
    api: 1,
    description: 'Проверить JSON и вернуть его с отступами в два пробела.',
    permissions: ['text:input'],
    dependencies: [],
    operations: ['json'],
  },
  {
    id: 'word-count',
    version: '1.0.0',
    api: 1,
    description: 'Посчитать слова, символы и строки текста.',
    permissions: ['text:input'],
    dependencies: [],
    operations: ['count'],
  },
];
export function checksum(raw: string) {
  return createHash('sha256').update(raw).digest('hex');
}
const pack = z.strictObject({ manifest, source: z.string().max(250), hash: z.string().regex(/^[0-9a-f]{64}$/) });
type Pack = z.infer<typeof pack>;
const record = z.strictObject({ current: pack, previous: pack.optional(), enabled: z.boolean() });
type Entry = z.infer<typeof record>;
const state = z.object({ entries: z.array(record).max(64), logs: z.array(z.string().max(250)).max(128) });
function verify(p: Pack) {
  if (p.manifest.api !== 1 || checksum(JSON.stringify(p.manifest)) !== p.hash)
    throw Error('Повреждённый или несовместимый пакет');
}
function validateEntries(entries: Entry[]) {
  const index = new Map(entries.map((e) => [e.current.manifest.id, e]));
  if (index.size !== entries.length) throw Error('Повторяющийся id плагина');
  const seen = new Set<Entry>(),
    active = new Set<Entry>();
  function visit(e: Entry) {
    if (active.has(e)) throw Error('Цикл зависимостей');
    if (seen.has(e)) return;
    active.add(e);
    verify(e.current);
    for (const dep of e.current.manifest.dependencies) {
      const target = index.get(dep.id);
      if (!target || target.current.manifest.version !== dep.version || (e.enabled && !target.enabled))
        throw Error('Зависимость недоступна: ' + dep.id + ' ' + dep.version);
      visit(target);
    }
    active.delete(e);
    seen.add(e);
  }
  entries.forEach(visit);
}
function transform(m: Manifest, input: string) {
  let text = input;
  for (const op of m.operations) {
    if (text.length > 16000) throw Error('Слишком большой ввод');
    const lines = text.split(/\r?\n/);
    switch (op) {
      case 'trim':
        text = lines
          .map((x) => x.trim())
          .filter(Boolean)
          .join('\n');
        break;
      case 'uppercase':
        text = text.toUpperCase();
        break;
      case 'lowercase':
        text = text.toLowerCase();
        break;
      case 'json':
        text = JSON.stringify(JSON.parse(text), null, 2);
        break;
      case 'deduplicate':
        text = [...new Set(lines)].join('\n');
        break;
      case 'sort':
        text = lines.sort().join('\n');
        break;
      case 'number':
        text = lines.map((x, i) => i + 1 + '. ' + x).join('\n');
        break;
      case 'count':
        text = JSON.stringify({ words: text.match(/\S+/gu)?.length ?? 0, lines: lines.length, characters: [...text].length });
        break;
    }
  }
  if (text.length > 16000) throw Error('Слишком большой результат');
  return text;
}
export class Plugins {
  private entries: Entry[] = [];
  private logs: string[] = [];
  private file: string;
  private busy = false;
  constructor(dir: string) {
    this.file = path.join(dir, 'plugins-v1.json');
  }
  async init() {
    const saved = await readFile(this.file, 'utf8').catch((e: NodeJS.ErrnoException) => {
      if (e.code !== 'ENOENT') throw e;
      return '';
    });
    if (saved) {
      const data = state.parse(JSON.parse(saved));
      this.logs = data.logs;
      validateEntries(data.entries);
      this.entries = data.entries;
    }
  }
  list() {
    return { catalog, installed: this.entries, logs: this.logs };
  }
  async manage(input: unknown) {
    const b = z
      .strictObject({
        action: z.enum(['install', 'update', 'enable', 'disable', 'remove', 'rollback']),
        id,
        approved: z.literal(true),
        custom: z
          .strictObject({ source: z.string().min(1).max(250), raw: z.string().max(8192), sha256: z.string().length(64) })
          .optional(),
      })
      .parse(input);
    if (this.busy) throw Error('Подождите завершения установки');
    this.busy = true;
    try {
      const entries = structuredClone(this.entries);
      const old = entries.find((e) => e.current.manifest.id === b.id);
      if (b.action === 'install' || b.action === 'update') {
        if (!!old !== (b.action === 'update')) throw Error('Проверьте установленную версию');
        const builtin = catalog.find((m) => m.id === b.id);
        if (b.custom && (builtin || checksum(b.custom.raw) !== b.custom.sha256)) throw Error('Недопустимый источник или SHA-256');
        const m = manifest.parse(b.custom ? JSON.parse(b.custom.raw) : builtin);
        if (m.id !== b.id || m.dependencies.some((d) => d.id === m.id)) throw Error('Недопустимый id');
        const current = { manifest: m, source: b.custom?.source ?? 'Kovrelon Studio', hash: checksum(JSON.stringify(m)) };
        verify(current);
        if (old) {
          if (
            old.current.source !== current.source ||
            old.current.manifest.version.localeCompare(m.version, 'en', { numeric: true }) >= 0
          )
            throw Error('Нужна новая версия из того же источника');
          old.previous = old.current;
          old.current = current;
          old.enabled = false;
        } else entries.push({ current, enabled: false });
      } else if (!old) throw Error('Плагин не установлен');
      else if (b.action === 'remove') entries.splice(entries.indexOf(old), 1);
      else if (b.action === 'rollback') {
        if (!old.previous) throw Error('Нет предыдущей версии');
        verify(old.previous);
        old.current = old.previous;
        delete old.previous;
        old.enabled = false;
      } else old.enabled = b.action === 'enable';
      validateEntries(entries);
      const logs = [...this.logs, new Date().toISOString() + ' ' + b.action + ' ' + b.id].slice(-128);
      const tmp = this.file + '.' + randomUUID();
      await writeFile(tmp, JSON.stringify(state.parse({ entries, logs })), { mode: 0o600 });
      await rename(tmp, this.file);
      this.logs = logs;
      this.entries = entries;
      return this.list();
    } finally {
      this.busy = false;
    }
  }
  tools(key: string): ExtraTool[] {
    const e = this.entries.find((e) => e.enabled && e.current.manifest.id === key);
    if (!e) return [];
    const m = e.current.manifest;
    return [
      {
        label: 'Plugin / ' + key,
        def: {
          type: 'function',
          function: {
            name: 'plugin_' + key.replaceAll('-', '_'),
            description: m.description,
            parameters: {
              type: 'object',
              required: ['text'],
              properties: { text: { type: 'string' } },
              additionalProperties: false,
            },
          },
        },
        run: async (args, signal) => {
          signal.throwIfAborted();
          if (!this.entries.includes(e)) throw Error('Plugin changed');
          verify(e.current);
          return transform(m, z.strictObject({ text: z.string().max(16000) }).parse(args).text);
        },
      },
    ];
  }
}
