// REAL TESTS: real pdfjs-dist and mammoth parsers on generated PDF/DOCX files (no mocks).
import { describe, it, expect } from 'vitest';
import { extractDocument, docFormat, looksBinary } from '../../src/docs/extract.js';
import { chunkPages, rankChunks, selectContext } from '../../src/docs/retrieve.js';
import { makeDocx, makePdf } from '../helpers/docFixtures.js';

describe('[real] document extraction', () => {
  it('extracts text per page from a real PDF', async () => {
    const pdf = makePdf([
      ['Kovrelon manual', 'Chapter one: installation on drive D.'],
      ['Chapter two: the render pipeline', 'Shadow maps use cascaded splits.'],
      ['Appendix: troubleshooting VRAM'],
    ]);
    const d = await extractDocument(pdf, 'manual.pdf');
    expect(d.format).toBe('pdf');
    expect(d.paged).toBe(true);
    expect(d.pages).toHaveLength(3);
    expect(d.pages[1]!.text).toContain('cascaded splits');
    expect(d.pages[0]!.text).toContain('installation on drive D');
    expect(d.warnings).toEqual([]);
  });

  it('flags pages without a text layer as possible scans', async () => {
    const pdf = makePdf([['Real text page here, long enough.'], []]);
    const d = await extractDocument(pdf, 'scan.pdf', { tesseract: null, pdftoppm: null });
    expect(d.warnings.join(' ')).toMatch(/без текстового слоя/);
  });

  it('rejects a file that only pretends to be a PDF', async () => {
    await expect(extractDocument(Buffer.from('hello'), 'fake.pdf')).rejects.toThrow(/не является PDF/);
  });

  it('extracts paragraphs from a real DOCX (Cyrillic included)', async () => {
    const d = await extractDocument(makeDocx(['Техническое задание', 'Модуль теней: каскадные карты.', 'Second paragraph in English.']), 'tz.docx');
    expect(d.format).toBe('docx');
    expect(d.pages[0]!.text).toContain('каскадные карты');
    expect(d.pages[0]!.text).toContain('Second paragraph');
  });

  it('reads code and logs, detects binary and falls back to cp1251', async () => {
    const code = await extractDocument(Buffer.from('#include <d3d12.h>\nint main() { return 0; }\n'), 'main.cpp');
    expect(code.format).toBe('cpp');
    expect(code.pages[0]!.text).toContain('d3d12');
    expect(docFormat('CMakeLists.txt')).toBe('cmake');
    expect(docFormat('shader.hlsl')).toBe('hlsl');
    expect(docFormat('evil.exe')).toBeNull();
    expect(looksBinary(Buffer.from([0x4d, 0x5a, 0x00, 0x01]))).toBe(true);
    await expect(extractDocument(Buffer.from([0x4d, 0x5a, 0x00, 0x01, 0x02]), 'x.log')).rejects.toThrow(/двоичный/);
    const cp = Buffer.from(new Uint8Array(Array.from({ length: 300 }, (_, i) => [0xcf, 0xf0, 0xe8, 0xe2, 0xe5, 0xf2, 0x20][i % 7]!)));
    const t = await extractDocument(cp, 'old.log');
    expect(t.pages[0]!.text.startsWith('Привет ')).toBe(true);
  });

  it('parses CSV header and JSON shape', async () => {
    const csv = await extractDocument(Buffer.from('frame;ms;gpu\n1;16.6;80\n2;17.1;82\n'), 'bench.csv');
    expect(csv.meta.columns).toEqual(['frame', 'ms', 'gpu']);
    expect(csv.meta.rows).toBe(3);
    const js = await extractDocument(Buffer.from('[1,2,3]'), 'a.json');
    expect(js.meta.jsonType).toBe('array[3]');
  });
});

describe('retrieval', () => {
  const pages = Array.from({ length: 40 }, (_, i) => ({
    n: i + 1,
    text: i === 27 ? 'The shadow cascade split distances are configured in ShadowConfig.ini.' : `Filler page ${i + 1} about unrelated topics like audio mixing and menus.`,
  }));
  it('ranks the relevant page first with BM25', () => {
    const chunks = chunkPages('book.pdf', pages, true);
    const top = rankChunks(chunks, 'where are shadow cascade splits configured?')[0]!;
    expect(top.chunk.ref).toBe('стр. 28');
  });
  it('includes small documents whole and reports partial selection honestly', () => {
    const chunks = chunkPages('book.pdf', pages, true);
    expect(selectContext(chunks, 'x', 1_000_000).whole).toBe(true);
    const sel = selectContext(chunks, 'shadow cascade', 400);
    expect(sel.whole).toBe(false);
    expect(sel.used.length).toBeLessThan(sel.total);
    expect(sel.text).toContain('[book.pdf, стр. 28]');
  });
});
