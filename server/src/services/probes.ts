import zlib from 'node:zlib';
import type { DB } from '../db.js';
import type { OllamaClient } from '../ollama/client.js';
import type { ChatChunk, ChatRequest } from '../ollama/types.js';

/**
 * Phase 69: check what a model really does instead of trusting its declared capabilities.
 * Every probe is a real request to the local Ollama; nothing here is simulated.
 * Results are stored per model digest, so they are redone after the model changes.
 */
export type ProbeId = 'vision' | 'thinking' | 'tools';
export interface ProbeResult {
  id: ProbeId;
  status: 'pass' | 'fail' | 'skipped' | 'error';
  detail: string;
  ms: number;
}
export interface ProbeReport {
  model: string;
  digest: string;
  createdAt: number;
  results: ProbeResult[];
}

const TIMEOUT = 180_000;

export class CapabilityProber {
  constructor(
    private db: DB,
    private client: () => OllamaClient,
  ) {}

  last(model: string): ProbeReport | null {
    const row = this.db.prepare('SELECT digest, result, created_at FROM capability_probes WHERE model = ? ORDER BY created_at DESC LIMIT 1').get(model) as { digest: string; result: string; created_at: number } | undefined;
    return row ? { model, digest: row.digest, createdAt: row.created_at, results: JSON.parse(row.result) } : null;
  }

  async run(model: string, declared: string[], signal?: AbortSignal): Promise<ProbeReport> {
    const tag = (await this.client().tags(signal)).find((t) => t.name === model || t.model === model);
    if (!tag) throw new Error(`Модель не найдена в Ollama: ${model}`);
    const results: ProbeResult[] = [];
    results.push(declared.includes('vision') ? await this.probe('vision', () => this.vision(model, signal)) : skipped('vision'));
    results.push(declared.includes('thinking') ? await this.probe('thinking', () => this.thinking(model, signal)) : skipped('thinking'));
    results.push(declared.includes('tools') ? await this.probe('tools', () => this.tools(model, signal)) : skipped('tools'));
    const report: ProbeReport = { model, digest: tag.digest, createdAt: Date.now(), results };
    this.db
      .prepare('INSERT INTO capability_probes (model, digest, result, created_at) VALUES (?, ?, ?, ?) ON CONFLICT(model, digest) DO UPDATE SET result = excluded.result, created_at = excluded.created_at')
      .run(model, tag.digest, JSON.stringify(results), report.createdAt);
    return report;
  }

  private async probe(id: ProbeId, fn: () => Promise<{ ok: boolean; detail: string }>): Promise<ProbeResult> {
    const t0 = performance.now();
    try {
      const r = await fn();
      return { id, status: r.ok ? 'pass' : 'fail', detail: r.detail, ms: Math.round(performance.now() - t0) };
    } catch (e) {
      return { id, status: 'error', detail: (e as Error).message.slice(0, 300), ms: Math.round(performance.now() - t0) };
    }
  }

  private async collect(req: ChatRequest, signal?: AbortSignal) {
    const sig = signal ? AbortSignal.any([signal, AbortSignal.timeout(TIMEOUT)]) : AbortSignal.timeout(TIMEOUT);
    let content = '';
    let thinking = '';
    const calls: NonNullable<NonNullable<ChatChunk['message']>['tool_calls']> = [];
    for await (const c of this.client().chat(req, sig)) {
      content += c.message?.content ?? '';
      thinking += c.message?.thinking ?? '';
      if (c.message?.tool_calls) calls.push(...c.message.tool_calls);
    }
    return { content: content.trim(), thinking: thinking.trim(), calls };
  }

  /** A generated solid red picture: a model that really sees the image names the colour. */
  private async vision(model: string, signal?: AbortSignal) {
    const r = await this.collect(
      { model, messages: [{ role: 'user', content: 'What is the main colour of this image? Answer with one English word.', images: [solidPng(64, 64, [220, 30, 30]).toString('base64')] }], options: { temperature: 0, num_predict: 64 } },
      signal,
    );
    const ok = /\bred\b|красн/i.test(r.content);
    return { ok, detail: `Ответ: «${r.content.slice(0, 80)}» (ожидался красный цвет)` };
  }

  /** think:true must produce a separate reasoning stream. */
  private async thinking(model: string, signal?: AbortSignal) {
    const r = await this.collect({ model, think: true, messages: [{ role: 'user', content: 'What is 17*3? Reply with just the number.' }], options: { temperature: 0, num_predict: 1024 } }, signal);
    if (!r.thinking) return { ok: false, detail: 'Ollama не вернула отдельного рассуждения при think:true' };
    return { ok: true, detail: `Рассуждение: ${r.thinking.length} символов; ответ «${r.content.slice(0, 20)}»${/\b51\b/.test(r.content) ? ' (верно)' : ''}` };
  }

  /** A single tool must come back as a structured tool call, not as text. */
  private async tools(model: string, signal?: AbortSignal) {
    const r = await this.collect(
      {
        model,
        messages: [{ role: 'user', content: 'What is the weather in Kyiv right now? Use the get_weather tool.' }],
        tools: [{ type: 'function', function: { name: 'get_weather', description: 'Current weather for a city', parameters: { type: 'object', properties: { city: { type: 'string' } }, required: ['city'] } } }],
        options: { temperature: 0, num_predict: 256 },
      },
      signal,
    );
    const call = r.calls.find((c) => c.function?.name === 'get_weather');
    if (call) return { ok: true, detail: `Вызов get_weather(${JSON.stringify(call.function.arguments).slice(0, 60)})` };
    return { ok: false, detail: r.content ? `Ответ текстом вместо вызова: «${r.content.slice(0, 80)}»` : 'Вызова инструмента нет' };
  }
}

function skipped(id: ProbeId): ProbeResult {
  return { id, status: 'skipped', detail: 'Модель не заявляет эту возможность', ms: 0 };
}

/** Minimal PNG encoder (RGB, no filtering) for the vision probe. */
export function solidPng(w: number, h: number, rgb: [number, number, number]): Buffer {
  const row = Buffer.alloc(1 + w * 3);
  for (let x = 0; x < w; x++) row.set(rgb, 1 + x * 3);
  const raw = Buffer.concat(Array.from({ length: h }, () => row));
  const chunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(zlib.crc32(td) >>> 0);
    return Buffer.concat([len, td, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // colour type RGB
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
