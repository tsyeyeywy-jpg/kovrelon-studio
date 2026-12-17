import fs from 'node:fs';
import path from 'node:path';

/**
 * Index of DirectX 12 / DXGI declarations read from real SDK headers on this
 * computer (Windows SDK "Include/<ver>/{um,shared}" or a DirectX-Headers
 * checkout). Nothing is bundled: without headers every DirectX finding is a
 * hypothesis, never a confirmed error.
 */
export interface SdkIndex {
  source: string;
  version: string | null;
  headers: string[];
  identifiers: Set<string>;
  interfaces: Map<string, { base: string | null; methods: Map<string, string> }>;
  functions: Map<string, string>;
  hasD3dx12: boolean;
}

const HEADER_RE = /^(d3d12.*|dxgi.*|d3dcommon|d3dx12.*|dxgicommon|dxgiformat|dxgitype)\.h$/i;

/** Candidate include directories, most specific first. */
export function sdkCandidates(extra: string[] = []): string[] {
  const out = [...extra];
  if (process.env.NEXUS_DX_INCLUDE) out.push(...process.env.NEXUS_DX_INCLUDE.split(path.delimiter));
  if (process.platform === 'win32') {
    for (const pf of [process.env['ProgramFiles(x86)'], process.env.ProgramFiles].filter(Boolean) as string[]) {
      const inc = path.join(pf, 'Windows Kits', '10', 'Include');
      let vers: string[] = [];
      try {
        vers = fs.readdirSync(inc).filter((v) => /^10\.\d+\.\d+\.\d+$/.test(v)).sort(cmpVer).reverse();
      } catch {
        /* no SDK */
      }
      for (const v of vers) out.push(path.join(inc, v, 'um'), path.join(inc, v, 'shared'));
    }
  }
  return out;
}
const cmpVer = (a: string, b: string) => {
  const x = a.split('.').map(Number);
  const y = b.split('.').map(Number);
  for (let i = 0; i < 4; i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) - (y[i] ?? 0);
  return 0;
};

let cache: { key: string; index: SdkIndex | null } | null = null;

export function loadSdk(extra: string[] = []): SdkIndex | null {
  const dirs = sdkCandidates(extra).filter((d) => {
    try {
      return fs.statSync(d).isDirectory();
    } catch {
      return false;
    }
  });
  const key = dirs.join('|');
  if (cache?.key === key) return cache.index;
  const files: string[] = [];
  for (const d of dirs) {
    let names: string[] = [];
    try {
      names = fs.readdirSync(d);
    } catch {
      continue;
    }
    for (const n of names) if (HEADER_RE.test(n) && !files.some((f) => path.basename(f).toLowerCase() === n.toLowerCase())) files.push(path.join(d, n));
  }
  if (!files.some((f) => /^d3d12\.h$/i.test(path.basename(f)))) {
    cache = { key, index: null };
    return null;
  }
  const index: SdkIndex = { source: path.dirname(files.find((f) => /^d3d12\.h$/i.test(path.basename(f)))!), version: null, headers: files.map((f) => path.basename(f)), identifiers: new Set(), interfaces: new Map(), functions: new Map(), hasD3dx12: false };
  index.version = /Include[\\/](10\.\d+\.\d+\.\d+)/.exec(index.source)?.[1] ?? null;
  for (const f of files) parseHeader(fs.readFileSync(f, 'utf8'), index);
  index.hasD3dx12 = files.some((f) => /^d3dx12/i.test(path.basename(f)));
  cache = { key, index };
  return index;
}

/** Parses declarations; exported for tests. */
export function parseHeader(src: string, index: SdkIndex) {
  for (const m of src.matchAll(/\b(?:I?D3D12\w*|IDXGI\w*|DXGI_\w+|D3D_\w+|CD3DX12_\w+|D3D12\w*)\b/g)) index.identifiers.add(m[0]);
  // C++ interface blocks: `ID3D12Device : public ID3D12Object { public: virtual RET STDMETHODCALLTYPE Name(`
  const re = /\n\s*(I(?:D3D12|DXGI)\w*)\s*:\s*public\s+(\w+)\s*\{\s*public:([\s\S]*?)\n\s*\};/g;
  for (const m of src.matchAll(re)) {
    const name = m[1]!;
    if (index.interfaces.has(name)) continue;
    const methods = new Map<string, string>();
    for (const mm of m[3]!.matchAll(/virtual\s+([\w\s*]+?)\s*STDMETHODCALLTYPE\s+(\w+)\s*\(/g)) {
      const ret = mm[1]!.replace(/\s+/g, ' ').trim();
      if (!methods.has(mm[2]!)) methods.set(mm[2]!, ret);
    }
    index.interfaces.set(name, { base: m[2] === 'IUnknown' ? 'IUnknown' : m[2]!, methods });
  }
  for (const m of src.matchAll(/\b(HRESULT|void|UINT)\s+WINAPI\s+(\w+)\s*\(/g)) index.functions.set(m[2]!, m[1]!);
}

const IUNKNOWN = new Map([['QueryInterface', 'HRESULT'], ['AddRef', 'ULONG'], ['Release', 'ULONG']]);

/** Looks a method up along the interface's base chain. */
export function findMethod(index: SdkIndex, iface: string, method: string): { ret: string; owner: string } | null {
  let cur: string | null = iface;
  for (let i = 0; cur && i < 20; i++) {
    if (cur === 'IUnknown') return IUNKNOWN.has(method) ? { ret: IUNKNOWN.get(method)!, owner: 'IUnknown' } : null;
    const it = index.interfaces.get(cur);
    if (!it) return null;
    const r = it.methods.get(method);
    if (r) return { ret: r, owner: cur };
    cur = it.base;
  }
  return null;
}
export function methodAnywhere(index: SdkIndex, method: string): string[] {
  const owners: string[] = [];
  for (const [n, it] of index.interfaces) if (it.methods.has(method)) owners.push(n);
  return owners;
}
export function resetSdkCache() {
  cache = null;
}
