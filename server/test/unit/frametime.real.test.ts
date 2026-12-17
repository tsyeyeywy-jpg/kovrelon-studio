// REAL: pure frametime parsing and statistics on synthetic captures with known answers.
import { describe, it, expect } from 'vitest';
import { compareStats, envelope, fpsPerSecond, frameStats, FrametimeError, histogram, histogramRange, parseFrametimeLog } from '../../src/perf/frametime.js';

describe('[real] frametime parsing', () => {
  it('reads PresentMon CSV (MsBetweenPresents)', () => {
    const csv = ['Application,ProcessID,SwapChainAddress,Runtime,TimeInSeconds,MsBetweenPresents,MsBetweenDisplayChange', 'game.exe,1,0x1,DXGI,0.0,16.6,16.6', 'game.exe,1,0x1,DXGI,0.0166,16.8,16.7', 'game.exe,1,0x1,DXGI,0.0334,33.1,33.3'].join('\r\n');
    const p = parseFrametimeLog(csv);
    expect(p.format).toBe('presentmon');
    expect(p.column).toBe('MsBetweenPresents');
    expect(p.unit).toBe('ms');
    expect([...p.frametimesMs]).toEqual([16.6, 16.8, 33.1]);
  });

  it('skips the MangoHud preamble', () => {
    const csv = ['os,cpu,gpu,ram,kernel,driver,cpuscheduler', 'Linux,Ryzen,RTX,32,6.1,550,', 'fps,frametime,cpu_load,gpu_load,cpu_temp,gpu_temp', '60,16.67,20,90,50,60', '59,16.9,21,91,50,60'].join('\n');
    const p = parseFrametimeLog(csv);
    expect(p.format).toBe('mangohud');
    expect(p.frametimesMs.length).toBe(2);
    expect(p.notes.join(' ')).toMatch(/перед заголовком: 2/);
  });

  it('generic semicolon log with decimal commas and an explicit column', () => {
    const log = 'frame;cpu_ms;gpu_ms\n1;4,5;8,25\n2;4,7;8,5\n3;5,0;9,0';
    const p = parseFrametimeLog(log, { column: 'gpu_ms' });
    expect([...p.frametimesMs]).toEqual([8.25, 8.5, 9]);
    expect(() => parseFrametimeLog(log, { column: 'nope' })).toThrow(/не найдена/);
  });

  it('timestamps in seconds become frame deltas; dt in seconds is detected and labelled', () => {
    const p = parseFrametimeLog('time\n0\n0.016\n0.033\n0.050', {});
    expect(p.format).toBe('timestamps');
    expect(p.frametimesMs.length).toBe(3);
    // 'time' has no unit hint: the median (0.017) is detected as seconds.
    expect(p.unit).toBe('s');
    expect(p.unitDetected).toBe(true);
    expect(p.frametimesMs[0]).toBeCloseTo(16, 6);
    const dt = parseFrametimeLog('dt\n0.0166\n0.0170\n0.0168');
    expect(dt.unit).toBe('s');
    expect(dt.frametimesMs[1]).toBeCloseTo(17, 6);
    expect(parseFrametimeLog('dt\n0.0166\n0.0170', { unit: 'ms' }).frametimesMs[0]).toBeCloseTo(0.0166, 6);
  });

  it('plain lists, invalid values and empty input', () => {
    const p = parseFrametimeLog('# capture\n16.6\n16.7\n0\n-1\n17');
    expect(p.format).toBe('plain');
    expect([...p.frametimesMs]).toEqual([16.6, 16.7, 17]);
    expect(p.dropped).toBe(2);
    expect(() => parseFrametimeLog('16.6\nabc\n17')).toThrow(FrametimeError);
    expect(() => parseFrametimeLog('\n\n')).toThrow(/пуст/);
  });
});

describe('[real] frametime statistics', () => {
  it('computes avg FPS from frames / total time and both 1% low definitions', () => {
    // 990 frames at 10 ms + 10 frames at 50 ms: 1000 frames in 10.4 s.
    const ft = [...Array(990).fill(10), ...Array(10).fill(50)];
    const s = frameStats(ft);
    expect(s.frames).toBe(1000);
    expect(s.durationS).toBeCloseTo(10.4, 6);
    expect(s.avgFps).toBeCloseTo(1000 / 10.4, 2);
    expect(s.low1Fps).toBeCloseTo(20, 6); // mean of the worst 10 frames = 50 ms
    expect(s.medianMs).toBe(10);
    expect(s.maxMs).toBe(50);
    // P99 sits between the last 10 ms frame and the first 50 ms frame (index 989.01).
    expect(s.p99Ms).toBeCloseTo(10.4, 6);
  });

  it('detects stutters against the trailing median, not a fixed FPS', () => {
    const ft = Array(300).fill(8);
    ft[100] = 30;
    ft[200] = 12; // 1.5× — not a stutter with factor 2
    const s = frameStats(ft);
    expect(s.stutters).toBe(1);
    expect(s.topStutters[0]).toMatchObject({ index: 100, ms: 30, baselineMs: 8 });
    expect(frameStats(ft, { factor: 1.4, minExcessMs: 2 }).stutters).toBe(2);
  });

  it('envelope keeps spikes, per-second FPS, shared histogram bins, comparison direction', () => {
    const ft = Array(1000).fill(10);
    ft[555] = 100;
    const env = envelope(ft, 100);
    expect(env.length).toBe(100);
    expect(Math.max(...env.map((e) => e[2]))).toBe(100);
    const fps = fpsPerSecond(ft);
    expect(fps[0]).toEqual([0, 100]);
    const s = frameStats(ft);
    const h = histogram(ft, histogramRange(s), 20);
    expect(h.reduce((a, b) => a + b.count, 0)).toBe(1000);
    const better = frameStats(Array(1000).fill(8));
    const cmp = compareStats(s, better);
    const avg = cmp.find((c) => c.key === 'avgFps')!;
    expect(avg.deltaPct).toBeGreaterThan(0);
    expect(avg.better).toBe(true);
    expect(cmp.find((c) => c.key === 'p99Ms')!.better).toBe(true);
    expect(() => frameStats([5])).toThrow(FrametimeError);
  });
});
