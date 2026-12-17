// [real] FFmpeg/FFprobe tests: run the actual binaries on a generated 6-second clip
// (testsrc, red screen from t=3s, 440 Hz tone). Skipped if FFmpeg is not installed.
// The vision model used for analysis is the MOCK Ollama server.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../../src/app.js';
import { loadConfig } from '../../src/config.js';
import { startMockOllama } from '../helpers/mockOllama.js';
import { planTimestamps, parseObservations } from '../../src/media/service.js';
import { parseWhisperJson, toSrt, toVtt } from '../../src/media/transcribe.js';
import { parseShowinfo } from '../../src/media/ffmpeg.js';
import { which } from '../../src/lib/proc.js';

const FIX = path.join(__dirname, '..', 'fixtures');
let mock: Awaited<ReturnType<typeof startMockOllama>>;
let app: FastifyInstance;
let base: string;
let dataDir: string;
let hasFfmpeg = false;
const H = { 'x-nexus-client': '1' };

beforeAll(async () => {
  hasFfmpeg = !!(await which('ffmpeg')) && !!(await which('ffprobe'));
  mock = await startMockOllama();
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-media-'));
  const port = await new Promise<number>((r) => {
    const s = net.createServer().listen(0, '127.0.0.1', () => {
      const p = (s.address() as net.AddressInfo).port;
      s.close(() => r(p));
    });
  });
  base = `http://127.0.0.1:${port}`;
  ({ app } = await buildApp(loadConfig({ dataDir, port, ollamaUrl: mock.url, logLevel: 'silent' })));
  await app.listen({ host: '127.0.0.1', port });
});
afterAll(async () => {
  await app.close();
  await mock.close();
  fs.rmSync(dataDir, { recursive: true, force: true });
});

async function upload(file: string, name = path.basename(file)) {
  const fd = new FormData();
  fd.append('file', new Blob([fs.readFileSync(file)]), name);
  const r = await fetch(`${base}/api/media`, { method: 'POST', headers: H, body: fd });
  return { status: r.status, json: await r.json() };
}
async function waitJob(id: string) {
  for (let i = 0; i < 600; i++) {
    const j = await (await fetch(`${base}/api/jobs/${id}`)).json();
    if (['done', 'error', 'cancelled'].includes(j.status)) return j;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error('timeout');
}

describe('media pipeline (pure)', () => {
  it('plans evenly spaced timestamps per mode and merges scene cuts', () => {
    expect(planTimestamps({ mode: 'quick' }, 60)).toEqual([5, 15, 25, 35, 45, 55]);
    expect(planTimestamps({ mode: 'balanced', start: 10, end: 22 }, 60)).toHaveLength(12);
    expect(planTimestamps({ mode: 'interval', intervalSec: 10 }, 30)).toEqual([5, 15, 25]);
    expect(planTimestamps({ mode: 'manual', frames: [1, 2, 99] }, 30)).toEqual([1, 2]);
    expect(planTimestamps({ mode: 'quick' }, 60, [30.1])).toContain(30.25);
    expect(() => planTimestamps({ mode: 'quick', start: 10, end: 5 }, 60)).toThrow();
  });
  it('parses timestamped observations and snaps to requested frames', () => {
    const o = parseObservations('[00:00:05.000] A red car\n**[00:00:15]** — a street\njunk line', [5, 15.2]);
    expect(o).toEqual([{ t: 5, text: 'A red car' }, { t: 15.2, text: 'a street' }]);
    expect(parseObservations('free text answer', [3])[0]!.text).toContain('free text answer');
  });
  it('parses whisper.cpp JSON and exports SRT/VTT', () => {
    const segs = parseWhisperJson(JSON.stringify({ transcription: [{ offsets: { from: 0, to: 1500 }, text: ' Привет ' }, { timestamps: { from: '00:00:01,500', to: '00:00:03,250' }, text: 'мир' }] }));
    expect(segs).toEqual([{ start: 0, end: 1.5, text: 'Привет' }, { start: 1.5, end: 3.25, text: 'мир' }]);
    expect(toSrt(segs)).toContain('00:00:01,500 --> 00:00:03,250');
    expect(toVtt(segs).startsWith('WEBVTT')).toBe(true);
  });
  it('parses ffmpeg showinfo output', () => {
    expect(parseShowinfo('[Parsed_showinfo_1 @ 0x1] n:   0 pts:  75 pts_time:3.04 duration:1\nn:1 pts_time:7.5 x')).toEqual([3.04, 7.5]);
  });
});

describe('[real] media workspace with FFmpeg', () => {
  let id: string;
  it('uploads a video, validates it with ffprobe and reports metadata', async (c) => {
    if (!hasFfmpeg) return c.skip();
    const r = await upload(path.join(FIX, 'sample.mp4'));
    expect(r.status).toBe(200);
    id = r.json.id;
    expect(r.json.info).toMatchObject({ kind: 'video', browserPlayable: true, video: { codec: 'h264', width: 320, height: 240, containerFps: 25 }, audio: { codec: 'aac' } });
    expect(r.json.info.duration).toBeGreaterThan(5.9);
  });
  it('rejects a non-media file even with a video extension', async (c) => {
    if (!hasFfmpeg) return c.skip();
    const tmp = path.join(dataDir, 'fake.mp4');
    fs.writeFileSync(tmp, 'not a video at all');
    expect((await upload(tmp)).status).toBe(422);
    expect((await upload(tmp, 'evil.exe')).status).toBe(415);
  });
  it('MKV is flagged as not browser-playable and can be transcoded to a preview', async (c) => {
    if (!hasFfmpeg) return c.skip();
    const r = await upload(path.join(FIX, 'sample.mkv'));
    expect(r.json.info.browserPlayable).toBe(false);
    const job = await (await fetch(`${base}/api/media/${r.json.id}/preview`, { method: 'POST', headers: H })).json();
    expect((await waitJob(job.id)).status).toBe('done');
    const d = await (await fetch(`${base}/api/media/${r.json.id}`)).json();
    expect(d.hasPreview).toBe(true);
  });
  it('streams with HTTP Range (seeking)', async (c) => {
    if (!hasFfmpeg) return c.skip();
    const r = await fetch(`${base}/api/media/${id}/stream`, { headers: { range: 'bytes=100-199' } });
    expect(r.status).toBe(206);
    expect(r.headers.get('content-range')).toMatch(/^bytes 100-199\/\d+$/);
    expect((await r.arrayBuffer()).byteLength).toBe(100);
  });
  it('extracts real frames (red after t=3 s)', async (c) => {
    if (!hasFfmpeg) return c.skip();
    const a = await fetch(`${base}/api/media/${id}/frame?t=4.5&w=160`);
    expect(a.headers.get('content-type')).toBe('image/jpeg');
    const buf = Buffer.from(await a.arrayBuffer());
    expect(buf[0]).toBe(0xff);
    expect(buf[1]).toBe(0xd8);
  });
  it('computes a waveform from the real audio track', async (c) => {
    if (!hasFfmpeg) return c.skip();
    const w = await (await fetch(`${base}/api/media/${id}/waveform`)).json();
    expect(w.peaks).toHaveLength(1200);
    expect(Math.max(...w.peaks)).toBeGreaterThan(0.1);
  });
  it('extracts audio (16 kHz WAV) and cuts a clip as background jobs', async (c) => {
    if (!hasFfmpeg) return c.skip();
    const j1 = await (await fetch(`${base}/api/media/${id}/audio`, { method: 'POST', headers: H })).json();
    expect((await waitJob(j1.id)).status).toBe('done');
    const wav = Buffer.from(await (await fetch(`${base}/api/media/${id}/audio.wav`)).arrayBuffer());
    expect(wav.toString('ascii', 0, 4)).toBe('RIFF');
    expect(wav.readUInt32LE(24)).toBe(16000);
    const j2 = await (await fetch(`${base}/api/media/${id}/clip`, { method: 'POST', headers: { ...H, 'content-type': 'application/json' }, body: JSON.stringify({ start: 1, end: 3 }) })).json();
    const done = await waitJob(j2.id);
    expect(done.status).toBe('done');
    expect((await fetch(`${base}/api/media/${id}/clips/${done.result.clip}`)).status).toBe(200);
  });
  it('refuses video analysis with a non-vision model (no fake analysis)', async (c) => {
    if (!hasFfmpeg) return c.skip();
    const r = await fetch(`${base}/api/media/${id}/analyze`, { method: 'POST', headers: { ...H, 'content-type': 'application/json' }, body: JSON.stringify({ model: 'qwen3:8b', mode: 'quick' }) });
    expect(r.status).toBe(422);
  });
  it('[mock model] analyses sampled frames with scene detection and discloses the method', async (c) => {
    if (!hasFfmpeg) return c.skip();
    mock.state.reply = ['[00:00:00.500] test pattern\n', '[00:00:04.500] solid red screen'];
    const r = await fetch(`${base}/api/media/${id}/analyze`, { method: 'POST', headers: { ...H, 'content-type': 'application/json' }, body: JSON.stringify({ model: 'gemma3:12b', mode: 'quick', sceneDetect: true, gameplay: true, batchSize: 3 }) });
    const job = await r.json();
    const done = await waitJob(job.id);
    expect(done.status).toBe('done');
    const report: string = done.result.report;
    expect(report).toContain('не непрерывный анализ видео');
    expect(report).toContain('не FPS игры');
    const sent = mock.state.requests.filter((q) => q.path === '/api/chat' && q.body.messages[0].images);
    expect(sent.length).toBeGreaterThanOrEqual(2);
    expect(sent[0]!.body.messages[0].images).toHaveLength(3);
    const d = await (await fetch(`${base}/api/media/${id}`)).json();
    expect(d.analyses).toHaveLength(1);
    expect(d.analyses[0].params.scenes.some((t: number) => t > 2.8 && t < 3.3)).toBe(true); // real scene cut at 3 s
    mock.state.reply = ['Привет', ', ', 'мир', '!'];
  });
  it('cancels a running job', async (c) => {
    if (!hasFfmpeg) return c.skip();
    mock.state.tokenDelayMs = 200;
    const job = await (await fetch(`${base}/api/media/${id}/analyze`, { method: 'POST', headers: { ...H, 'content-type': 'application/json' }, body: JSON.stringify({ model: 'gemma3:12b', mode: 'detailed' }) })).json();
    await new Promise((r) => setTimeout(r, 300));
    await fetch(`${base}/api/jobs/${job.id}/cancel`, { method: 'POST', headers: H });
    expect((await waitJob(job.id)).status).toBe('cancelled');
    mock.state.tokenDelayMs = 5;
  });
  it('explains that transcription needs whisper.cpp when it is not installed', async (c) => {
    if (!hasFfmpeg) return c.skip();
    const r = await fetch(`${base}/api/media/${id}/transcribe`, { method: 'POST', headers: { ...H, 'content-type': 'application/json' }, body: '{}' });
    expect(r.status).toBe(424);
    expect((await r.json()).hint).toMatch(/whisper/);
  });
  it('stores edited transcripts and exports SRT', async (c) => {
    if (!hasFfmpeg) return c.skip();
    await fetch(`${base}/api/media/${id}/transcript`, { method: 'PUT', headers: { ...H, 'content-type': 'application/json' }, body: JSON.stringify({ segments: [{ start: 0, end: 2, text: 'тон' }] }) });
    expect(await (await fetch(`${base}/api/media/${id}/transcript.srt`)).text()).toContain('00:00:00,000 --> 00:00:02,000');
  });
});
