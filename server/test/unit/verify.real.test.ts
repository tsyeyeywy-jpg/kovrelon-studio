// REAL compilers (g++/clang, node, python when present) + header fixture laid out like the Windows SDK.
import { describe, it, expect, beforeEach } from 'vitest';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { analyzeDirectX, detectTools, extractBlocks, parseDiagnostics, verifyBlocks } from '../../src/verify/verify.js';
import { loadSdk, resetSdkCache } from '../../src/verify/sdk.js';

const FIX = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'fixtures', 'dxsdk');

describe('code verification', () => {
  beforeEach(() => resetSdkCache());

  it('extracts fenced blocks with languages', () => {
    const b = extractBlocks('Текст\n```cpp\nint main(){}\n```\nи\n```python\nprint(1)\n```\n');
    expect(b.map((x) => x.language)).toEqual(['cpp', 'py']);
  });

  it('parses gcc, MSVC and tsc diagnostics', () => {
    expect(parseDiagnostics('/t/snippet.cpp:3:5: error: expected ‘;’ before ‘}’ token', '/t/snippet.cpp')[0]).toMatchObject({ line: 3, severity: 'error' });
    expect(parseDiagnostics('snippet.cpp(12): error C2065: \'x\': undeclared identifier', 'snippet.cpp')[0]).toMatchObject({ line: 12, code: 'C2065' });
    expect(parseDiagnostics('snippet.ts(2,7): error TS1005: \';\' expected.', 'snippet.ts')[0]).toMatchObject({ line: 2, code: 'TS1005' });
  });

  it('confirms DirectX API errors against headers and leaves unknowns as hypotheses', () => {
    const sdk = loadSdk([FIX])!;
    expect(sdk.interfaces.get('ID3D12Device')!.methods.get('GetNodeCount')).toBe('UINT');
    expect(sdk.interfaces.get('ID3D12DescriptorHeap')!.methods.get('GetCPUDescriptorHandleForHeapStart')).toBe('D3D12_CPU_DESCRIPTOR_HANDLE');
    const code = [
      'ComPtr<ID3D12Device> device;',
      'ID3D12DescriptorHeap* heap = nullptr;',
      'HRESULT hr = heap->GetCPUDescriptorHandleForHeapStart();', // wrong return type
      'device->CreateCommandQueue(&desc, IID_PPV_ARGS(&q));', // fine
      'device->CreateCommandQueueEx(&desc);', // no such method
      'D3D12_COMMAND_LIST_TYPE t = D3D12_COMMAND_LIST_TYPE_DIRECT;',
      'D3D12_COMMAND_LIST_TYPE_COMPUTE_EX;', // not declared
      'if (FAILED(device->GetNodeCount())) {}', // UINT, not HRESULT
      'UINT n = device->GetNodeCount();', // fine
      'renderer->DrawFrame();', // own class: hypothesis
      '// ID3D12Fake in a comment is ignored',
    ].join('\n');
    const f = analyzeDirectX(code, sdk).findings;
    const confirmed = f.filter((x) => x.certainty === 'confirmed').map((x) => `${x.line}: ${x.message}`);
    expect(confirmed.some((m) => m.startsWith('3:') && /возвращает D3D12_CPU_DESCRIPTOR_HANDLE/.test(m))).toBe(true);
    expect(confirmed.some((m) => m.startsWith('5:') && /нет метода CreateCommandQueueEx/.test(m))).toBe(true);
    expect(confirmed.some((m) => m.startsWith('7:') && /D3D12_COMMAND_LIST_TYPE_COMPUTE_EX/.test(m))).toBe(true);
    expect(confirmed.some((m) => m.startsWith('8:') && /не HRESULT/.test(m))).toBe(true);
    expect(confirmed.some((m) => /CreateCommandQueue[^E]|GetNodeCount»|UINT n/.test(m) && m.startsWith('9:'))).toBe(false);
    expect(confirmed.some((m) => /ID3D12Fake/.test(m))).toBe(false);
    expect(f.find((x) => /DrawFrame/.test(x.message))?.certainty).toBe('hypothesis');
  });

  it('without SDK headers says nothing is proven', () => {
    const f = analyzeDirectX('ID3D12Device* d; d->Foo();', null).findings;
    expect(f).toHaveLength(1);
    expect(f[0]).toMatchObject({ certainty: 'hypothesis', severity: 'info' });
  });

  it('runs real syntax checks without executing code', async () => {
    const tools = await detectTools();
    const blocks = [
      { language: 'cpp', code: '#include <vector>\nint main() { std::vector<int> v; return v.size() }\n' },
      { language: 'cpp', code: '#include <cstdio>\nint main() { std::puts("ok"); return 0; }\n' },
      { language: 'js', code: 'const a = 1;\nfunction f( {\n' },
      { language: 'json', code: '{"a": 1,}' },
      { language: 'cpp', code: '#include <d3d12.h>\nint main() { return 0; }\n' },
      { language: 'text', code: 'просто текст' },
    ];
    const r = await verifyBlocks(blocks, { includeDirs: [] });
    if (tools.cpp) {
      expect(r.blocks[0]!.verdict).toBe('errors');
      expect(r.blocks[0]!.findings[0]).toMatchObject({ line: 2, certainty: 'confirmed' });
      expect(r.blocks[1]!.verdict).toBe('clean');
      // Missing system header is an environment limit, not a code error.
      expect(r.blocks[4]!.checks[0]!.status).toBe('unavailable');
      expect(r.blocks[4]!.findings.filter((f) => f.certainty === 'confirmed')).toHaveLength(0);
    }
    expect(r.blocks[2]!.verdict).toBe('errors');
    expect(r.blocks[3]!.verdict).toBe('errors');
    expect(r.blocks[5]!.verdict).toBe('unverified');
    expect(r.note).toMatch(/не запускался/);
  });
});
