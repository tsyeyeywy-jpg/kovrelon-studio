import { it, expect } from 'vitest';
import { Runtime, NoProgress, jsonCommand, cleanReply, PermissionManager } from '../../src/agent/runtime.js';
import { executeCall } from '../../src/toolkit/registry.js';
it('enforces transitions and restores pause', () => {
  const r = new Runtime(3, () => {});
  expect(() => r.move('EXECUTING')).toThrow();
  r.move('OBSERVING');
  r.move('PAUSED');
  r.resume();
  expect(r.phase).toBe('OBSERVING');
  r.move('CANCELLED');
  expect(() => r.move('PLANNING')).toThrow();
});
it('detects cycles and normalized repeated intentions', () => {
  const r = new Runtime(3, () => {});
  r.plan('check the file');
  r.plan('inspect file');
  expect(() => r.plan('review file')).toThrow(NoProgress);
  expect(() => {
    for (let i = 0; i < 6; i++) r.result('read', { f: i % 2 }, true, 'same');
  }).toThrow(NoProgress);
});
it('rejects extra JSON fields and hides thinking', () => {
  expect(jsonCommand('{"name":"read","arguments":{},"trusted":true}')).toBeNull();
  expect(jsonCommand(cleanReply('<think>test</think>{"name":"read","arguments":{}}'))?.function.name).toBe('read');
});
it('grants are scoped to one tool and root', () => {
  const p = new PermissionManager('always_ask');
  p.allowRead('read', 'a', 'safe');
  expect(p.decide('read', 'b', 'safe')).toBe('ask');
  expect(p.decide('read', 'a', 'routine')).toBe('ask');
});
it('times out a hung operation', async () => {
  const result = await executeCall(
    'read_file',
    { path: 'foo' },
    { scope: { ws: { check() {}, read: () => new Promise(() => {}) } }, signal: new AbortController().signal } as any,
    25,
  );
  expect(result.ok).toBe(false);
  expect(result.output).toContain('TIMEOUT');
});
import { diagnoseLog } from '../../src/agent/analysis.js';
it('extracts only supplied engine samples, separating proposed checks from data', () => {
  const data = diagnoseLog('D3D12 GPU 16.5ms CPU 8ms\nFrame time 23ms\nShader compilation failed\nRender.cpp:90\nVK_ERROR_DEVICE_LOST');
  expect(data.findings.find((f) => f.kind === 'MEMORY')?.status).toBe('NO_DATA');
  expect(data.findings.find((f) => f.kind === 'STACK')?.samples[0]?.line).toBe(4);
  expect(data.findings.find((f) => f.kind === 'CRASH')?.samples[0]?.line).toBe(5);
  expect(data.hypotheses).toHaveLength(2);
});
