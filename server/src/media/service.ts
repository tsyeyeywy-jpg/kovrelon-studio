import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import type { DB } from '../db.js';
import { newId, now } from '../lib/ids.js';
import type { OllamaClient } from '../ollama/client.js';
import type { ModelService } from '../services/models.js';
import type { JobCtx } from '../services/jobs.js';
import { detectScenes, extractFrame, type MediaInfo } from './ffmpeg.js';
import type { Segment } from './transcribe.js';
import { fmtTime } from './transcribe.js';

export interface MediaRow {
  id: string;
  kind: 'video' | 'audio';
  originalName: string;
  fileName: string;
  size: number;
  info: MediaInfo;
  createdAt: number;
}

export const VIDEO_EXT = ['.mp4', '.webm', '.mov', '.mkv', '.avi', '.m4v'];
export const AUDIO_EXT = ['.mp3', '.wav', '.ogg', '.flac', '.m4a', '.opus', '.aac'];

export class MediaRepo {
  constructor(private db: DB, public dir: string) {
    fs.mkdirSync(dir, { recursive: true });
  }
  folder(id: string) {
    return path.join(this.dir, path.basename(id));
  }
  file(m: MediaRow) {
    return path.join(this.folder(m.id), path.basename(m.fileName));
  }
  add(m: Omit<MediaRow, 'createdAt'>): MediaRow {
    this.db.prepare('INSERT INTO media (id, kind, original_name, file_name, size, info, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run(m.id, m.kind, m.originalName, m.fileName, m.size, JSON.stringify(m.info), now());
    return this.get(m.id)!;
  }
  get(id: string): MediaRow | null {
    const r = this.db.prepare('SELECT * FROM media WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    return r ? this.row(r) : null;
  }
  list(): MediaRow[] {
    return (this.db.prepare('SELECT * FROM media ORDER BY created_at DESC').all() as Record<string, unknown>[]).map((r) => this.row(r));
  }
  async delete(id: string) {
    this.db.prepare('DELETE FROM media WHERE id = ?').run(id);
    await fsp.rm(this.folder(id), { recursive: true, force: true });
  }
  private row(r: Record<string, unknown>): MediaRow {
    return { id: r.id as string, kind: r.kind as MediaRow['kind'], originalName: r.original_name as string, fileName: r.file_name as string, size: Number(r.size), info: JSON.parse(r.info as string), createdAt: Number(r.created_at) };
  }
  transcript(id: string): Segment[] | null {
    const p = path.join(this.folder(id), 'transcript.json');
    return fs.existsSync(p) ? JSON.parse(fs.readFileSync(p, 'utf8')) : null;
  }
  saveTranscript(id: string, segs: Segment[]) {
    fs.writeFileSync(path.join(this.folder(id), 'transcript.json'), JSON.stringify(segs));
  }
  analyses(id: string) {
    return (this.db.prepare('SELECT * FROM media_analyses WHERE media_id = ? ORDER BY created_at DESC').all(id) as Record<string, unknown>[]).map((r) => ({
      id: r.id as string,
      mediaId: r.media_id as string,
      model: r.model as string,
      params: JSON.parse(r.params as string),
      observations: JSON.parse(r.observations as string),
      report: r.report as string,
      createdAt: Number(r.created_at),
    }));
  }
  saveAnalysis(a: { mediaId: string; model: string; params: unknown; observations: unknown; report: string }) {
    const id = newId();
    this.db.prepare('INSERT INTO media_analyses (id, media_id, model, params, observations, report, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run(id, a.mediaId, a.model, JSON.stringify(a.params), JSON.stringify(a.observations), a.report, now());
    return id;
  }
}

export interface AnalyzeParams {
  model: string;
  mode: 'quick' | 'balanced' | 'detailed' | 'interval' | 'manual';
  start?: number;
  end?: number;
  intervalSec?: number;
  frames?: number[];
  sceneDetect?: boolean;
  gameplay?: boolean;
  includeTranscript?: boolean;
  prompt?: string;
  batchSize?: number;
  maxWidth?: number;
  language?: 'ru' | 'uk' | 'en';
}

const MODE_COUNT = { quick: 6, balanced: 12, detailed: 24 } as const;
export const MAX_FRAMES = 64;

/** Pure: which timestamps to sample. Exported for tests. */
export function planTimestamps(p: Pick<AnalyzeParams, 'mode' | 'start' | 'end' | 'intervalSec' | 'frames'>, duration: number, scenes: number[] = []): number[] {
  const start = Math.max(0, p.start ?? 0);
  const end = Math.min(duration, p.end ?? duration);
  if (end <= start) throw new Error('Пустой диапазон времени');
  let ts: number[];
  if (p.mode === 'manual') {
    ts = (p.frames ?? []).filter((t) => t >= start && t <= end);
    if (!ts.length) throw new Error('Не выбраны кадры для анализа');
  } else if (p.mode === 'interval') {
    const step = Math.max(0.2, p.intervalSec ?? 5);
    ts = [];
    for (let t = start + step / 2; t < end && ts.length < MAX_FRAMES; t += step) ts.push(t);
  } else {
    const n = MODE_COUNT[p.mode];
    const span = end - start;
    ts = Array.from({ length: n }, (_, i) => start + (span * (i + 0.5)) / n);
  }
  // Merge scene cuts (slightly after the cut, to avoid transition frames), dedupe within 0.5 s.
  const merged = [...ts, ...scenes.filter((t) => t >= start && t < end).map((t) => Math.min(end - 0.01, t + 0.15))].sort((a, b) => a - b);
  const out: number[] = [];
  for (const t of merged) if (!out.length || t - out[out.length - 1]! > 0.5) out.push(Math.round(t * 1000) / 1000);
  return out.slice(0, MAX_FRAMES);
}

const LANG_NAME = { ru: 'Russian', uk: 'Ukrainian', en: 'English' };

export function framePrompt(batch: number[], p: AnalyzeParams): string {
  const list = batch.map((t, i) => `Image ${i + 1} = timestamp ${fmtTime(t, '.')}`).join('\n');
  const focus = p.gameplay
    ? 'This is a recording of a video game. For each frame list visible rendering problems if any: texture flickering, blur, artifacts, missing textures, black screen, unexpected lighting, texture pop-in, z-fighting, aliasing. If a frame looks clean, say so. Single frames cannot show stutter or frame rate — never estimate FPS or frame times.'
    : 'Describe what is visible in each frame: scene, people/objects, on-screen text, UI, notable changes compared to the previous frame.';
  return `You are given ${batch.length} still frames sampled from a video (NOT continuous video).\n${list}\n\n${focus}\n${p.prompt ? `User focus: ${p.prompt}\n` : ''}Describe only what is actually visible; say "unclear" when unsure.\nAnswer in ${LANG_NAME[p.language ?? 'ru']}. Output exactly one line per image in the form:\n[HH:MM:SS.mmm] observation`;
}

export function parseObservations(text: string, batch: number[]): { t: number; text: string }[] {
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const out: { t: number; text: string }[] = [];
  for (const l of lines) {
    const m = /^\**\[?(\d{1,2}):(\d{2}):(\d{2})(?:[.,](\d{1,3}))?\]?\**\s*[-—:]*\s*(.+)$/.exec(l);
    if (m) {
      const t = Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]) + Number((m[4] ?? '0').padEnd(3, '0')) / 1000;
      // Snap to the nearest requested timestamp (models round times).
      const near = batch.reduce((a, b) => (Math.abs(b - t) < Math.abs(a - t) ? b : a), batch[0]!);
      out.push({ t: Math.abs(near - t) < 1.5 ? near : t, text: m[5]!.trim() });
    }
  }
  // Fallback: the model ignored the format — keep its text, attributed to the whole batch.
  if (!out.length && text.trim()) out.push({ t: batch[0]!, text: `(кадры ${batch.map((t) => fmtTime(t, '.')).join(', ')}) ${text.trim()}` });
  return out;
}

export async function runAnalysis(
  deps: { repo: MediaRepo; client: OllamaClient; models: ModelService; ffmpeg: string },
  media: MediaRow,
  p: AnalyzeParams,
  ctx: JobCtx,
): Promise<{ analysisId: string; report: string }> {
  if (media.kind !== 'video') throw new Error('Покадровый анализ доступен только для видео');
  const profile = await deps.models.profile(p.model);
  if (!profile.capabilities.includes('vision'))
    throw new Error(`Модель ${p.model} не поддерживает изображения (нет vision). Выберите vision-модель — без неё анализ кадров невозможен, и Kovrelon не будет его имитировать.`);
  const file = deps.repo.file(media);
  let scenes: number[] = [];
  if (p.sceneDetect && p.mode !== 'manual') {
    ctx.progress(-1, 'Поиск смены сцен…');
    scenes = await detectScenes(deps.ffmpeg, file, { start: p.start, end: p.end, signal: ctx.signal });
  }
  const ts = planTimestamps(p, media.info.duration, scenes);
  const framesDir = path.join(deps.repo.folder(media.id), 'frames');
  fs.mkdirSync(framesDir, { recursive: true });
  const batchSize = Math.max(1, Math.min(8, p.batchSize ?? 4));
  const observations: { t: number; text: string; frame: string }[] = [];
  const t0 = Date.now();
  const metrics = { prompt_eval_count: 0, eval_count: 0, eval_duration: 0, requests: 0 };

  for (let i = 0; i < ts.length; i += batchSize) {
    if (ctx.signal.aborted) throw new Error('aborted');
    const batch = ts.slice(i, i + batchSize);
    ctx.progress(i / ts.length, `Кадры ${i + 1}–${i + batch.length} из ${ts.length}: извлечение`);
    const images: string[] = [];
    const names: string[] = [];
    for (const t of batch) {
      const name = `f_${Math.round(t * 1000)}_${p.maxWidth ?? 768}.jpg`;
      const out = path.join(framesDir, name);
      if (!fs.existsSync(out)) await extractFrame(deps.ffmpeg, file, t, out, p.maxWidth ?? 768, ctx.signal);
      images.push((await fsp.readFile(out)).toString('base64'));
      names.push(name);
    }
    ctx.progress((i + batch.length / 2) / ts.length, `Кадры ${i + 1}–${i + batch.length} из ${ts.length}: анализ моделью ${p.model}`);
    let text = '';
    for await (const c of deps.client.chat({ model: p.model, messages: [{ role: 'user', content: framePrompt(batch, p), images }], options: { temperature: 0.2, num_predict: 160 * batch.length } }, ctx.signal)) {
      text += c.message?.content ?? '';
      if (c.done) {
        metrics.prompt_eval_count += c.prompt_eval_count ?? 0;
        metrics.eval_count += c.eval_count ?? 0;
        metrics.eval_duration += c.eval_duration ?? 0;
        metrics.requests++;
      }
    }
    for (const o of parseObservations(text, batch)) {
      const k = batch.indexOf(o.t);
      observations.push({ ...o, frame: names[k >= 0 ? k : 0]! });
    }
  }

  const transcript = p.includeTranscript ? deps.repo.transcript(media.id) : null;
  const inRange = (s: Segment) => s.end >= (p.start ?? 0) && s.start <= (p.end ?? media.info.duration);
  const transcriptText = transcript ? transcript.filter(inRange).map((s) => `[${fmtTime(s.start, '.')}] ${s.text}`).join('\n').slice(0, 12_000) : '';

  ctx.progress(0.95, 'Итоговая сводка…');
  const summaryPrompt = [
    `Below are timestamped observations of ${ts.length} still frames sampled from a video of ${media.info.duration.toFixed(1)} s (analysed range ${fmtTime(p.start ?? 0, '.')}–${fmtTime(p.end ?? media.info.duration, '.')}).`,
    'Observations:',
    observations.map((o) => `[${fmtTime(o.t, '.')}] ${o.text}`).join('\n'),
    transcriptText ? `\nAudio transcript (local speech-to-text):\n${transcriptText}` : '',
    `\nWrite a concise summary in ${LANG_NAME[p.language ?? 'ru']}: key events with timestamps, important visual changes${p.gameplay ? ', a list of suspected rendering problems with timestamps and your confidence' : ''}.`,
    'Rules: the frames are samples — events between them may be missed; do not invent anything not present in the observations; never state FPS or frame times.',
  ].join('\n');
  let summary = '';
  for await (const c of deps.client.chat({ model: p.model, messages: [{ role: 'user', content: summaryPrompt }], options: { temperature: 0.2, num_predict: 1200 } }, ctx.signal)) {
    summary += c.message?.content ?? '';
    if (c.done) {
      metrics.eval_count += c.eval_count ?? 0;
      metrics.eval_duration += c.eval_duration ?? 0;
      metrics.requests++;
    }
  }

  const v = media.info.video;
  const report = [
    `# Анализ видео: ${media.originalName}`,
    '',
    `> **Метод:** ${ts.length} выборочных кадров${scenes.length ? ` (включая ${scenes.length} смен сцен)` : ''} из диапазона ${fmtTime(p.start ?? 0, '.')}–${fmtTime(p.end ?? media.info.duration, '.')}, модель \`${p.model}\`, кадры уменьшены до ${p.maxWidth ?? 768} px.`,
    '> Это **не непрерывный анализ видео**: модель видела только эти кадры, события между ними могли быть пропущены.',
    transcript ? '> Аудио: использована локальная транскрипция (whisper.cpp).' : '> Аудио не анализировалось.',
    p.gameplay ? '> Частоту кадров игры и frametime по видео определить нельзя: частота контейнера (' + (v?.containerFps ?? '?') + ' fps) — это параметр записи, а не FPS игры.' : '',
    '',
    '## Сводка',
    summary.trim(),
    '',
    '## Наблюдения по кадрам',
    ...observations.map((o) => `- **${fmtTime(o.t, '.')}** — ${o.text}`),
    '',
    `## Файл`,
    `- ${media.info.container}, ${media.info.duration.toFixed(2)} с${v ? `, ${v.width}×${v.height}, ${v.codec}` : ''}${media.info.audio ? `, аудио ${media.info.audio.codec} ${media.info.audio.sampleRate} Гц` : ''}`,
    `- Время анализа: ${((Date.now() - t0) / 1000).toFixed(1)} с, запросов к модели: ${metrics.requests}, сгенерировано токенов: ${metrics.eval_count}${metrics.eval_duration ? ` (${(metrics.eval_count / (metrics.eval_duration / 1e9)).toFixed(1)} ток/с)` : ''}`,
  ]
    .filter((l) => l !== '')
    .join('\n');
  const analysisId = deps.repo.saveAnalysis({ mediaId: media.id, model: p.model, params: { ...p, timestamps: ts, scenes }, observations, report });
  return { analysisId, report };
}
