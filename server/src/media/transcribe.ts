import fs from 'node:fs';
import path from 'node:path';
import { run, which } from '../lib/proc.js';

export interface Segment {
  start: number; // seconds
  end: number;
  text: string;
}

/**
 * Optional local speech-to-text via whisper.cpp (https://github.com/ggml-org/whisper.cpp).
 * Kovrelon never claims a transcript exists unless this binary actually produced it.
 */
export async function findWhisper(configured?: string): Promise<string | null> {
  if (configured && fs.existsSync(configured)) return configured;
  for (const n of ['whisper-cli', 'whisper-cpp', 'whisper']) {
    const p = await which(n);
    if (p) return p;
  }
  return null;
}

export async function transcribe(bin: string, model: string, wav: string, opts: { language?: string; signal?: AbortSignal; onProgress?(p: number): void }): Promise<Segment[]> {
  if (!fs.existsSync(model)) throw new Error(`Модель whisper не найдена: ${model}`);
  const outBase = wav.replace(/\.wav$/i, '');
  const r = await run(bin, ['-m', model, '-f', wav, '-l', opts.language ?? 'auto', '-oj', '-of', outBase, '-pp'], {
    signal: opts.signal,
    onStderr: (c) => {
      const m = /progress\s*=\s*(\d+)%/.exec(c);
      if (m) opts.onProgress?.(Number(m[1]) / 100);
    },
  });
  if (r.aborted) throw new Error('aborted');
  if (r.code !== 0) throw new Error(`whisper.cpp завершился с ошибкой: ${r.stderr.trim().split('\n').slice(-3).join(' ').slice(0, 300)}`);
  const json = `${outBase}.json`;
  if (!fs.existsSync(json)) throw new Error('whisper.cpp не создал JSON-результат');
  return parseWhisperJson(fs.readFileSync(json, 'utf8'));
}

export function parseWhisperJson(text: string): Segment[] {
  const j = JSON.parse(text) as { transcription?: { offsets?: { from: number; to: number }; timestamps?: { from: string; to: string }; text: string }[] };
  return (j.transcription ?? [])
    .map((s) => ({
      start: s.offsets ? s.offsets.from / 1000 : parseTs(s.timestamps?.from),
      end: s.offsets ? s.offsets.to / 1000 : parseTs(s.timestamps?.to),
      text: s.text.trim(),
    }))
    .filter((s) => s.text);
}

function parseTs(s?: string): number {
  const m = /(\d+):(\d+):(\d+)[,.](\d+)/.exec(s ?? '');
  return m ? Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]) + Number(m[4]) / 1000 : 0;
}

const pad = (n: number, w = 2) => String(Math.floor(n)).padStart(w, '0');
export function fmtTime(sec: number, sep: ',' | '.' = ','): string {
  const ms = Math.round((sec % 1) * 1000);
  return `${pad(sec / 3600)}:${pad((sec % 3600) / 60)}:${pad(sec % 60)}${sep}${pad(ms, 3)}`;
}
export function toSrt(segs: Segment[]): string {
  return segs.map((s, i) => `${i + 1}\n${fmtTime(s.start)} --> ${fmtTime(s.end)}\n${s.text}\n`).join('\n');
}
export function toVtt(segs: Segment[]): string {
  return 'WEBVTT\n\n' + segs.map((s) => `${fmtTime(s.start, '.')} --> ${fmtTime(s.end, '.')}\n${s.text}\n`).join('\n');
}
export const defaultWhisperModelDir = (dataDir: string) => path.join(dataDir, 'models', 'whisper');
