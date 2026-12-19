import fs from 'node:fs';
import { run, which } from '../lib/proc.js';

export interface ProbeStream {
  index: number;
  codec_type: 'video' | 'audio' | 'subtitle' | 'data';
  codec_name?: string;
  width?: number;
  height?: number;
  r_frame_rate?: string;
  avg_frame_rate?: string;
  sample_rate?: string;
  channels?: number;
  duration?: string;
  bit_rate?: string;
  pix_fmt?: string;
}
export interface ProbeResult {
  format: { format_name?: string; duration?: string; size?: string; bit_rate?: string; tags?: Record<string, string> };
  streams: ProbeStream[];
}

export interface MediaInfo {
  kind: 'video' | 'audio';
  duration: number;
  container: string;
  video?: { codec: string; width: number; height: number; containerFps: number | null; pixFmt?: string };
  audio?: { codec: string; sampleRate: number; channels: number };
  bitRate?: number;
  /** Whether a browser can most likely play the file directly. */
  browserPlayable: boolean;
}

export class MediaToolsMissing extends Error {
  constructor(tool: string) {
    super(`${tool} не найден. Установите FFmpeg: winget install Gyan.FFmpeg (или укажите путь в настройках).`);
  }
}

export async function tools(cfg: { ffmpegPath?: string; ffprobePath?: string } = {}) {
  const ffmpeg = cfg.ffmpegPath && fs.existsSync(cfg.ffmpegPath) ? cfg.ffmpegPath : await which('ffmpeg');
  const ffprobe = cfg.ffprobePath && fs.existsSync(cfg.ffprobePath) ? cfg.ffprobePath : await which('ffprobe');
  return { ffmpeg, ffprobe };
}

const num = (s?: string) => (s && Number.isFinite(Number(s)) ? Number(s) : undefined);
function rate(s?: string): number | null {
  if (!s || s === '0/0') return null;
  const [a, b] = s.split('/').map(Number);
  return b ? Math.round(((a ?? 0) / b) * 1000) / 1000 : (a ?? null);
}

export async function probe(ffprobe: string, file: string, signal?: AbortSignal): Promise<{ raw: ProbeResult; info: MediaInfo }> {
  const r = await run(ffprobe, ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', '--', file], { signal, timeoutMs: 30_000 });
  if (r.code !== 0) throw new Error(`ffprobe не смог прочитать файл: ${r.stderr.trim().slice(0, 300) || `код ${r.code}`}`);
  const raw = JSON.parse(r.stdout) as ProbeResult;
  return { raw, info: summarize(raw) };
}

export function summarize(raw: ProbeResult): MediaInfo {
  // Cover art in audio files appears as a "video" stream with attached_pic; ignore 1-frame mjpeg/png streams.
  const v = raw.streams.find((s) => s.codec_type === 'video' && !['mjpeg', 'png'].includes(s.codec_name ?? ''));
  const a = raw.streams.find((s) => s.codec_type === 'audio');
  if (!v && !a) throw new Error('В файле нет видео- или аудиопотоков');
  const container = raw.format.format_name ?? '';
  const duration = num(raw.format.duration) ?? num(v?.duration) ?? num(a?.duration) ?? 0;
  const playableVideo = !v || (['h264', 'vp8', 'vp9', 'av1'].includes(v.codec_name ?? '') && /mp4|mov|webm|matroska/.test(container) && !(v.pix_fmt ?? '').includes('10'));
  const playableAudio = !a || ['aac', 'mp3', 'opus', 'vorbis', 'flac', 'pcm_s16le', 'pcm_f32le'].includes(a.codec_name ?? '');
  return {
    kind: v ? 'video' : 'audio',
    duration,
    container,
    video: v ? { codec: v.codec_name ?? '?', width: v.width ?? 0, height: v.height ?? 0, containerFps: rate(v.avg_frame_rate) ?? rate(v.r_frame_rate), pixFmt: v.pix_fmt } : undefined,
    audio: a ? { codec: a.codec_name ?? '?', sampleRate: num(a.sample_rate) ?? 0, channels: a.channels ?? 0 } : undefined,
    bitRate: num(raw.format.bit_rate),
    browserPlayable: playableVideo && playableAudio && !/avi/.test(container),
  };
}

const ts = (t: number) => Math.max(0, t).toFixed(3);

/** Extract one frame as JPEG, downscaled to maxWidth. Fast seek (-ss before -i). */
export async function extractFrame(ffmpeg: string, file: string, t: number, out: string, maxWidth = 768, signal?: AbortSignal): Promise<void> {
  const r = await run(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', '-ss', ts(t), '-i', file, '-frames:v', '1', '-vf', `scale='min(${maxWidth},iw)':-2`, '-q:v', '4', out], { signal, timeoutMs: 60_000 });
  if (r.code !== 0 || !fs.existsSync(out)) throw new Error(`Не удалось извлечь кадр ${t.toFixed(2)} с: ${r.stderr.trim().slice(0, 200)}`);
}

/** 16 kHz mono WAV, the input format of whisper.cpp. */
export async function extractAudio(ffmpeg: string, file: string, out: string, opts: { start?: number; end?: number; signal?: AbortSignal; onProgress?(sec: number): void } = {}) {
  const args = ['-hide_banner', '-y', '-nostats', '-progress', 'pipe:2'];
  if (opts.start) args.push('-ss', ts(opts.start));
  args.push('-i', file);
  if (opts.end !== undefined) args.push('-t', ts(opts.end - (opts.start ?? 0)));
  args.push('-vn', '-ac', '1', '-ar', '16000', '-c:a', 'pcm_s16le', out);
  const r = await run(ffmpeg, args, { signal: opts.signal, onStderr: progressParser(opts.onProgress) });
  if (r.aborted) throw new Error('aborted');
  if (r.code !== 0) throw new Error(`Не удалось извлечь аудио: ${lastLines(r.stderr)}`);
}

/** Browser-playable H.264/AAC MP4 preview for MKV/AVI/10-bit files. */
export async function transcodePreview(ffmpeg: string, file: string, out: string, opts: { signal?: AbortSignal; onProgress?(sec: number): void; maxHeight?: number } = {}) {
  const h = opts.maxHeight ?? 720;
  const r = await run(
    ffmpeg,
    ['-hide_banner', '-y', '-nostats', '-progress', 'pipe:2', '-i', file, '-vf', `scale=-2:'min(${h},ih)'`, '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '26', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '128k', '-movflags', '+faststart', out],
    { signal: opts.signal, onStderr: progressParser(opts.onProgress) },
  );
  if (r.aborted) throw new Error('aborted');
  if (r.code !== 0) throw new Error(`Перекодирование не удалось: ${lastLines(r.stderr)}`);
}

/** Lossless clip (stream copy) between start and end. */
export async function cutClip(ffmpeg: string, file: string, start: number, end: number, out: string, signal?: AbortSignal) {
  const r = await run(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', '-ss', ts(start), '-i', file, '-t', ts(end - start), '-c', 'copy', '-avoid_negative_ts', 'make_zero', out], { signal, timeoutMs: 10 * 60_000 });
  if (r.code !== 0) throw new Error(`Не удалось вырезать фрагмент: ${lastLines(r.stderr)}`);
}

/** Scene-change timestamps via the `scene` score (0..1). */
export async function detectScenes(ffmpeg: string, file: string, opts: { start?: number; end?: number; threshold?: number; signal?: AbortSignal }): Promise<number[]> {
  const args = ['-hide_banner', '-nostats'];
  if (opts.start) args.push('-ss', ts(opts.start));
  args.push('-i', file);
  if (opts.end !== undefined) args.push('-t', ts(opts.end - (opts.start ?? 0)));
  // Downscale first: scene scoring on 160px frames is ~50x cheaper and as reliable for cuts.
  args.push('-an', '-vf', `scale=160:-2,select='gt(scene,${opts.threshold ?? 0.3})',showinfo`, '-f', 'null', '-');
  const r = await run(ffmpeg, args, { signal: opts.signal, maxOutput: 8 * 1024 * 1024 });
  if (r.aborted) throw new Error('aborted');
  return parseShowinfo(r.stderr).map((t) => t + (opts.start ?? 0));
}

export function parseShowinfo(stderr: string): number[] {
  return [...stderr.matchAll(/pts_time:\s*([\d.]+)/g)].map((m) => Number(m[1])).filter((n) => Number.isFinite(n));
}

/** Peak envelope for waveform display, computed from 8 kHz mono PCM streamed from ffmpeg (bounded memory). */
export async function waveform(ffmpeg: string, file: string, buckets: number, duration: number, signal?: AbortSignal): Promise<number[]> {
  const rateHz = 8000;
  const total = Math.max(1, Math.ceil(duration * rateHz));
  const per = Math.max(1, Math.floor(total / buckets));
  const peaks = new Array(buckets).fill(0);
  let idx = 0;
  let carry: Buffer = Buffer.alloc(0);
  const { spawn } = await import('node:child_process');
  await new Promise<void>((resolve, reject) => {
    const p = spawn(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-i', file, '-vn', '-ac', '1', '-ar', String(rateHz), '-f', 's16le', '-'], { shell: false, windowsHide: true });
    const kill = () => p.kill();
    signal?.addEventListener('abort', kill, { once: true });
    p.stdout.on('data', (d: Buffer) => {
      const buf = carry.length ? Buffer.concat([carry, d]) : d;
      const n = Math.floor(buf.length / 2);
      for (let i = 0; i < n; i++) {
        const b = Math.min(buckets - 1, Math.floor(idx / per));
        const v = Math.abs(buf.readInt16LE(i * 2)) / 32768;
        if (v > peaks[b]) peaks[b] = v;
        idx++;
      }
      carry = buf.subarray(n * 2);
    });
    p.on('error', reject);
    p.on('close', (code) => (signal?.aborted ? reject(new Error('aborted')) : code === 0 ? resolve() : reject(new Error(`ffmpeg exited ${code}`))));
  });
  return peaks.map((v) => Math.round(v * 1000) / 1000);
}

function progressParser(cb?: (sec: number) => void) {
  if (!cb) return undefined;
  return (chunk: string) => {
    const m = /out_time_(?:ms|us)=(\d+)/.exec(chunk);
    if (m) cb(Number(m[1]) / 1e6);
  };
}
const lastLines = (s: string) => s.trim().split(/\r?\n/).slice(-3).join(' ').slice(0, 300);
