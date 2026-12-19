/**
 * Frametime log parsing and statistics for the Performance Lab.
 *
 * Supported inputs (detected from the header, case-insensitive):
 *  - PresentMon / OCAT / CapFrameX CSV: `MsBetweenPresents` (or `FrameTime`
 *    in PresentMon 2.x), optionally `TimeInSeconds`.
 *  - MangoHud CSV: system-info preamble, then a header with `frametime` (ms).
 *  - Generic CSV/TSV/semicolon logs (e.g. a CognacEngine dump) with a column
 *    named frametime / frame_time / ft / ms / dt / delta, or only a timestamp
 *    column (time / timestamp / t), from which frame deltas are computed.
 *  - Plain text with one frametime per line.
 *
 * Nothing here guesses FPS from anything other than real per-frame times.
 */

export type Unit = 'ms' | 's' | 'us';
export type UnitSetting = Unit | 'auto';

export interface ParseOptions {
  /** Column to use (header name, case-insensitive). Defaults to auto-detect. */
  column?: string;
  unit?: UnitSetting;
  /** Max frames accepted (protects memory). */
  maxFrames?: number;
}

export interface ParsedLog {
  frametimesMs: Float64Array;
  format: 'presentmon' | 'mangohud' | 'generic-csv' | 'timestamps' | 'plain';
  column: string | null;
  columns: string[];
  unit: Unit;
  unitDetected: boolean;
  dropped: number;
  notes: string[];
}

const FT_COLUMNS = ['msbetweenpresents', 'frametime', 'frame_time', 'frametime_ms', 'frame_time_ms', 'frametimems', 'frametime(ms)', 'ft', 'ft_ms', 'frame_ms', 'ms', 'dt', 'delta', 'delta_ms', 'deltatime', 'msbetweendisplaychange'];
const TS_COLUMNS = ['timeinseconds', 'timestamp', 'time', 'time_ms', 'time_s', 't', 'cputimestamp'];

export class FrametimeError extends Error {}

function splitLine(line: string, delim: string): string[] {
  return line.split(delim).map((c) => c.trim().replace(/^"(.*)"$/, '$1'));
}

function detectDelim(lines: string[]): string {
  const sample = lines.slice(0, 20).join('\n');
  const counts = [',', ';', '\t'].map((d) => [d, sample.split(d).length - 1] as const);
  counts.sort((a, b) => b[1] - a[1]);
  return counts[0]![1] > 0 ? counts[0]![0] : ',';
}

/** Parse a number that may use a decimal comma (when the delimiter is not a comma). */
function num(s: string | undefined, decimalComma: boolean): number {
  if (s === undefined || s === '') return NaN;
  return Number(decimalComma ? s.replace(',', '.') : s);
}

export function parseFrametimeLog(text: string, opts: ParseOptions = {}): ParsedLog {
  const maxFrames = opts.maxFrames ?? 5_000_000;
  const notes: string[] = [];
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/).filter((l) => l.trim() && !/^\s*(#|\/\/)/.test(l));
  if (!lines.length) throw new FrametimeError('Файл пуст или не содержит данных');

  // Plain list of numbers?
  const plain = lines.slice(0, 50).every((l) => /^\s*-?\d+([.,]\d+)?([eE][-+]?\d+)?\s*$/.test(l));
  let values: number[] = [];
  let format: ParsedLog['format'];
  let column: string | null = null;
  let columns: string[] = [];
  let fromTimestamps = false;
  let dropped = 0;
  let unitHint: Unit | null = null;

  if (plain) {
    format = 'plain';
    for (const l of lines) values.push(num(l.trim(), true));
  } else {
    const delim = detectDelim(lines);
    const decimalComma = delim !== ',';
    // Find the header: the first line (within the first 60) that names a known column.
    const want = opts.column?.trim().toLowerCase();
    let headerIdx = -1;
    let colIdx = -1;
    for (let i = 0; i < Math.min(lines.length, 60) && headerIdx < 0; i++) {
      const cells = splitLine(lines[i]!, delim).map((c) => c.toLowerCase());
      if (want) {
        const j = cells.indexOf(want);
        if (j >= 0) (headerIdx = i), (colIdx = j);
        continue;
      }
      for (const name of FT_COLUMNS) {
        const j = cells.indexOf(name);
        if (j >= 0) {
          headerIdx = i;
          colIdx = j;
          break;
        }
      }
      if (headerIdx < 0) {
        for (const name of TS_COLUMNS) {
          const j = cells.indexOf(name);
          if (j >= 0 && cells.length >= 1) {
            headerIdx = i;
            colIdx = j;
            fromTimestamps = true;
            break;
          }
        }
      }
    }
    if (headerIdx < 0) {
      const first = splitLine(lines[0]!, delim);
      throw new FrametimeError(
        want
          ? `Колонка «${opts.column}» не найдена. Колонки в файле: ${first.join(', ')}`
          : `Не найдена колонка с временем кадра. Ожидается одна из: MsBetweenPresents, FrameTime, frametime, ft, ms, dt (или time/timestamp). Колонки в файле: ${first.slice(0, 20).join(', ')}`,
      );
    }
    const header = splitLine(lines[headerIdx]!, delim);
    columns = header;
    column = header[colIdx]!;
    const lc = column.toLowerCase();
    if (lc === 'msbetweenpresents' || lc === 'msbetweendisplaychange' || (lc === 'frametime' && header.some((h) => /^(timeinseconds|cputimestamp|application|processid)$/i.test(h)))) format = 'presentmon';
    else if (lc === 'frametime' && header.some((h) => /^(fps|cpu_load|gpu_load)$/i.test(h))) format = 'mangohud';
    else format = fromTimestamps ? 'timestamps' : 'generic-csv';
    if (format === 'presentmon' || format === 'mangohud' || /ms/.test(lc)) unitHint = 'ms';
    if (/_s$|seconds/.test(lc)) unitHint = 's';
    if (/_us$|micro/.test(lc)) unitHint = 'us';
    if (fromTimestamps && lc === 'timeinseconds') unitHint = 's';
    if (headerIdx > 0) notes.push(`Пропущено строк перед заголовком: ${headerIdx}`);

    for (let i = headerIdx + 1; i < lines.length; i++) {
      const cells = splitLine(lines[i]!, delim);
      if (cells.length === 1 && cells[0] === '') continue;
      // MangoHud and others may repeat the header; skip non-numeric rows.
      values.push(num(cells[colIdx], decimalComma));
      if (values.length > maxFrames + 1) throw new FrametimeError(`Слишком много кадров (больше ${maxFrames})`);
    }
    if (fromTimestamps) {
      const ts = values.filter((v) => Number.isFinite(v));
      dropped += values.length - ts.length;
      values = [];
      for (let i = 1; i < ts.length; i++) values.push(ts[i]! - ts[i - 1]!);
      notes.push(`Время кадра вычислено как разница соседних отметок колонки «${column}»`);
    }
  }

  if (values.length > maxFrames) throw new FrametimeError(`Слишком много кадров (больше ${maxFrames})`);
  const clean = values.filter((v) => Number.isFinite(v) && v > 0);
  dropped += values.length - clean.length;
  if (dropped) notes.push(`Отброшено некорректных или нулевых значений: ${dropped}`);
  if (clean.length < 2) throw new FrametimeError('Слишком мало корректных кадров для анализа (нужно хотя бы 2)');

  let unit: Unit;
  let unitDetected = false;
  if (opts.unit && opts.unit !== 'auto') unit = opts.unit;
  else if (unitHint) unit = unitHint;
  else {
    // Heuristic on the median: 0.5 ms (2000 FPS) .. 1000 ms (1 FPS) is plausible in ms.
    const med = quantileSorted([...clean].sort((a, b) => a - b), 0.5);
    unit = med < 0.5 ? 's' : med > 2000 ? 'us' : 'ms';
    unitDetected = true;
    notes.push(`Единицы определены автоматически по медиане (${round(med, 4)}): ${unit === 'ms' ? 'миллисекунды' : unit === 's' ? 'секунды' : 'микросекунды'}. Если неверно, укажите единицы вручную.`);
  }
  const k = unit === 's' ? 1000 : unit === 'us' ? 0.001 : 1;
  const out = new Float64Array(clean.length);
  for (let i = 0; i < clean.length; i++) out[i] = clean[i]! * k;
  return { frametimesMs: out, format, column, columns, unit, unitDetected, dropped, notes };
}

export function quantileSorted(sorted: ArrayLike<number>, q: number): number {
  const n = sorted.length;
  if (!n) return NaN;
  const pos = (n - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return sorted[lo]! + (sorted[hi]! - sorted[lo]!) * (pos - lo);
}

function round(v: number, d = 2) {
  const f = 10 ** d;
  return Math.round(v * f) / f;
}

export interface StutterOptions {
  /** A frame is a stutter when it exceeds factor × the trailing median ... */
  factor?: number;
  /** ... and is at least this many ms above it (ignores noise at very high FPS). */
  minExcessMs?: number;
  window?: number;
}

export interface FrameStats {
  frames: number;
  durationS: number;
  /** frames / total time. */
  avgFps: number;
  avgFrametimeMs: number;
  medianMs: number;
  p95Ms: number;
  p99Ms: number;
  p999Ms: number;
  minMs: number;
  maxMs: number;
  stdevMs: number;
  /** 1000 / mean of the slowest 1% of frames. */
  low1Fps: number;
  /** 1000 / mean of the slowest 0.1% of frames. */
  low01Fps: number;
  /** 1000 / P99 frametime (the other common definition of "1% low"). */
  p99Fps: number;
  p999Fps: number;
  stutters: number;
  stuttersPerMin: number;
  stutterOptions: Required<StutterOptions>;
  topStutters: { index: number; atS: number; ms: number; baselineMs: number }[];
}

/**
 * Statistics over real frame times. Percentiles use linear interpolation.
 * Both "1% low" definitions are reported, labelled, because tools differ.
 */
export function frameStats(ft: ArrayLike<number>, so: StutterOptions = {}): FrameStats {
  const n = ft.length;
  if (n < 2) throw new FrametimeError('Нужно хотя бы 2 кадра');
  const opts: Required<StutterOptions> = { factor: so.factor ?? 2, minExcessMs: so.minExcessMs ?? 4, window: so.window ?? 60 };
  const sorted = Float64Array.from(ft).sort();
  let sum = 0;
  for (let i = 0; i < n; i++) sum += ft[i]!;
  const mean = sum / n;
  let varSum = 0;
  for (let i = 0; i < n; i++) varSum += (ft[i]! - mean) ** 2;
  const worstMean = (frac: number) => {
    const k = Math.max(1, Math.ceil(n * frac));
    let s = 0;
    for (let i = n - k; i < n; i++) s += sorted[i]!;
    return s / k;
  };
  const p99 = quantileSorted(sorted, 0.99);
  const p999 = quantileSorted(sorted, 0.999);

  // Stutters: compare each frame with the median of the previous `window` frames.
  const stutterList: FrameStats['topStutters'] = [];
  const win: number[] = [];
  let t = 0;
  let count = 0;
  for (let i = 0; i < n; i++) {
    const v = ft[i]!;
    if (win.length >= Math.min(10, opts.window)) {
      const base = medianOf(win);
      if (v > base * opts.factor && v - base >= opts.minExcessMs) {
        count++;
        stutterList.push({ index: i, atS: round(t / 1000, 3), ms: round(v, 3), baselineMs: round(base, 3) });
      }
    }
    t += v;
    win.push(v);
    if (win.length > opts.window) win.shift();
  }
  stutterList.sort((a, b) => b.ms - a.ms);
  const durationS = sum / 1000;
  return {
    frames: n,
    durationS: round(durationS, 3),
    avgFps: round(n / durationS, 2),
    avgFrametimeMs: round(mean, 3),
    medianMs: round(quantileSorted(sorted, 0.5), 3),
    p95Ms: round(quantileSorted(sorted, 0.95), 3),
    p99Ms: round(p99, 3),
    p999Ms: round(p999, 3),
    minMs: round(sorted[0]!, 3),
    maxMs: round(sorted[n - 1]!, 3),
    stdevMs: round(Math.sqrt(varSum / n), 3),
    low1Fps: round(1000 / worstMean(0.01), 2),
    low01Fps: round(1000 / worstMean(0.001), 2),
    p99Fps: round(1000 / p99, 2),
    p999Fps: round(1000 / p999, 2),
    stutters: count,
    stuttersPerMin: round(count / (durationS / 60), 2),
    stutterOptions: opts,
    topStutters: stutterList.slice(0, 20),
  };
}

function medianOf(a: number[]): number {
  const s = [...a].sort((x, y) => x - y);
  const m = s.length >> 1;
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
}

/** Min/max envelope so spikes survive downsampling. Returns [timeS, minMs, maxMs][]. */
export function envelope(ft: ArrayLike<number>, maxPoints = 2000): [number, number, number][] {
  const n = ft.length;
  const bucket = Math.max(1, Math.ceil(n / maxPoints));
  const out: [number, number, number][] = [];
  let t = 0;
  for (let i = 0; i < n; i += bucket) {
    let lo = Infinity;
    let hi = -Infinity;
    const t0 = t;
    for (let j = i; j < Math.min(n, i + bucket); j++) {
      const v = ft[j]!;
      if (v < lo) lo = v;
      if (v > hi) hi = v;
      t += v;
    }
    out.push([round(t0 / 1000, 3), round(lo, 3), round(hi, 3)]);
  }
  return out;
}

/** Frames counted in each whole second of the capture: [secondStart, fps][]. */
export function fpsPerSecond(ft: ArrayLike<number>): [number, number][] {
  const out: [number, number][] = [];
  let t = 0;
  let sec = 0;
  let frames = 0;
  for (let i = 0; i < ft.length; i++) {
    t += ft[i]!;
    // A frame belongs to the second in which it finishes (one ending exactly at 1.000 s is in second 0).
    const bucket = Math.ceil(t / 1000) - 1;
    while (sec < bucket) {
      out.push([sec, frames]);
      sec++;
      frames = 0;
    }
    frames++;
  }
  // Partial last second is scaled only if it is at least half a second long.
  const rest = t - sec * 1000;
  if (rest >= 999.999) out.push([sec, frames]);
  else if (rest >= 500) out.push([sec, round((frames * 1000) / rest, 1)]);
  return out;
}

/** Default histogram range for one capture: covers everything up to just past P99.9 (the rest lands in the last bin). */
export function histogramRange(stats: Pick<FrameStats, 'p999Ms' | 'medianMs' | 'minMs'>): [number, number] {
  return [Math.max(0, Math.min(stats.minMs, stats.medianMs * 0.5)), Math.max(stats.p999Ms * 1.15, stats.medianMs * 2)];
}

export function histogram(ft: ArrayLike<number>, range: [number, number], bins = 60): { fromMs: number; toMs: number; count: number }[] {
  const [lo, hi] = range;
  const w = (hi - lo) / bins || 1;
  const counts = new Array<number>(bins).fill(0);
  for (let i = 0; i < ft.length; i++) {
    const v = ft[i]!;
    const b = Math.min(bins - 1, Math.max(0, Math.floor((v - lo) / w)));
    counts[b]!++;
  }
  return counts.map((count, i) => ({ fromMs: round(lo + i * w, 3), toMs: round(lo + (i + 1) * w, 3), count }));
}

export const COMPARE_KEYS = ['avgFps', 'low1Fps', 'low01Fps', 'p99Fps', 'medianMs', 'p95Ms', 'p99Ms', 'p999Ms', 'maxMs', 'stdevMs', 'stuttersPerMin'] as const;
/** Higher is better for FPS metrics, lower is better for frame times and stutters. */
export const HIGHER_IS_BETTER: Record<(typeof COMPARE_KEYS)[number], boolean> = {
  avgFps: true, low1Fps: true, low01Fps: true, p99Fps: true,
  medianMs: false, p95Ms: false, p99Ms: false, p999Ms: false, maxMs: false, stdevMs: false, stuttersPerMin: false,
};

export function compareStats(base: FrameStats, other: FrameStats) {
  return COMPARE_KEYS.map((k) => {
    const a = base[k];
    const b = other[k];
    const deltaPct = a === 0 ? null : round(((b - a) / a) * 100, 2);
    const better = deltaPct === null || deltaPct === 0 ? null : HIGHER_IS_BETTER[k] ? deltaPct > 0 : deltaPct < 0;
    return { key: k, base: a, other: b, deltaPct, better };
  });
}
