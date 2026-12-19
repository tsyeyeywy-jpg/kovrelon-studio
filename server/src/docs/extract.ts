import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { run, which } from '../lib/proc.js';
import { extractPptxText } from './pptx.js';

export interface DocPage {
  n: number; // 1-based page (or section for non-paged formats)
  text: string;
}
export interface ExtractedDoc {
  format: string;
  pages: DocPage[];
  paged: boolean; // true when `n` is a real page number (PDF)
  chars: number;
  ocrPages: number[];
  warnings: string[];
  meta: Record<string, unknown>;
}

const TEXT_EXT: Record<string, string> = {
  '.txt': 'text', '.md': 'markdown', '.markdown': 'markdown', '.csv': 'csv', '.tsv': 'csv', '.json': 'json', '.yaml': 'yaml', '.yml': 'yaml', '.log': 'log', '.ini': 'ini', '.toml': 'toml', '.xml': 'xml',
  '.c': 'c', '.h': 'c', '.cpp': 'cpp', '.cc': 'cpp', '.cxx': 'cpp', '.hpp': 'cpp', '.hh': 'cpp', '.inl': 'cpp', '.cs': 'csharp', '.py': 'python', '.js': 'javascript', '.mjs': 'javascript', '.ts': 'typescript', '.tsx': 'typescript', '.jsx': 'javascript',
  '.html': 'html', '.css': 'css', '.rs': 'rust', '.go': 'go', '.java': 'java', '.kt': 'kotlin', '.lua': 'lua', '.hlsl': 'hlsl', '.hlsli': 'hlsl', '.fx': 'hlsl', '.glsl': 'glsl', '.vert': 'glsl', '.frag': 'glsl', '.comp': 'glsl', '.shader': 'shader', '.sh': 'shell', '.ps1': 'powershell', '.bat': 'batch', '.cmd': 'batch', '.cmake': 'cmake', '.sql': 'sql',
};
export const DOC_EXTENSIONS = ['.pdf', '.docx', '.pptx', ...Object.keys(TEXT_EXT)];
export const MAX_DOC_BYTES = 50 * 1024 * 1024;

export function docFormat(name: string): string | null {
  const ext = path.extname(name).toLowerCase();
  if (path.basename(name).toLowerCase() === 'cmakelists.txt') return 'cmake';
  if (ext === '.pdf') return 'pdf';
  if (ext === '.docx') return 'docx';
  if (ext === '.pptx') return 'pptx';
  return TEXT_EXT[ext] ?? null;
}

/** Heuristic: NUL bytes or >10% control chars in the first 8 KB means binary. */
export function looksBinary(buf: Buffer): boolean {
  const n = Math.min(buf.length, 8192);
  let ctrl = 0;
  for (let i = 0; i < n; i++) {
    const b = buf[i]!;
    if (b === 0) return true;
    if (b < 9 || (b > 13 && b < 32)) ctrl++;
  }
  return n > 0 && ctrl / n > 0.1;
}

function decodeText(buf: Buffer): string {
  if (buf[0] === 0xff && buf[1] === 0xfe) return new TextDecoder('utf-16le').decode(buf.subarray(2));
  if (buf[0] === 0xfe && buf[1] === 0xff) return new TextDecoder('utf-16be').decode(buf.subarray(2));
  const s = new TextDecoder('utf-8', { fatal: false }).decode(buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf ? buf.subarray(3) : buf);
  // Fallback for legacy Windows-1251 text (common for Russian logs): many U+FFFD means it was not UTF-8.
  const bad = (s.match(/\uFFFD/g) ?? []).length;
  if (bad > 20 && bad / s.length > 0.01) return new TextDecoder('windows-1251').decode(buf);
  return s;
}

/** Split long non-paged text into ~sections of N lines so references stay useful ("строки 201–400"). */
function sectionize(text: string, linesPer = 200): DocPage[] {
  const lines = text.split(/\r?\n/);
  const out: DocPage[] = [];
  for (let i = 0; i < lines.length; i += linesPer) out.push({ n: i + 1, text: lines.slice(i, i + linesPer).join('\n') });
  return out.length ? out : [{ n: 1, text: '' }];
}

export async function extractDocument(buf: Buffer, name: string, opts: { tesseract?: string | null; pdftoppm?: string | null; ocrLang?: string } = {}): Promise<ExtractedDoc> {
  const format = docFormat(name);
  if (!format) throw new Error(`Формат файла ${path.extname(name) || name} не поддерживается`);
  const warnings: string[] = [];
  if (format === 'pdf') {
    if (buf.toString('ascii', 0, 5) !== '%PDF-') throw new Error('Файл не является PDF');
    const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
    const task = pdfjs.getDocument({ data: new Uint8Array(buf), disableFontFace: true, useSystemFonts: false, verbosity: 0 });
    const doc = await task.promise;
    const pages: DocPage[] = [];
    for (let i = 1; i <= doc.numPages; i++) {
      const p = await doc.getPage(i);
      const tc = await p.getTextContent();
      let text = '';
      let lastY: number | null = null;
      for (const it of tc.items as { str: string; transform: number[]; hasEOL?: boolean }[]) {
        const y = it.transform?.[5] ?? 0;
        if (lastY !== null && Math.abs(y - lastY) > 2 && !text.endsWith('\n')) text += '\n';
        text += it.str;
        if (it.hasEOL) text += '\n';
        lastY = y;
      }
      pages.push({ n: i, text: text.replace(/[ \t]+\n/g, '\n').trim() });
      p.cleanup();
    }
    const info = (await doc.getMetadata().catch(() => null))?.info as Record<string, unknown> | undefined;
    await task.destroy();
    const ocrPages: number[] = [];
    const scanned = pages.filter((p) => p.text.replace(/\s+/g, "").length < 3).map((p) => p.n);
    if (scanned.length) {
      if (opts.tesseract && opts.pdftoppm) {
        for (const n of scanned.slice(0, 50)) {
          const text = await ocrPdfPage(opts.pdftoppm, opts.tesseract, buf, n, opts.ocrLang ?? 'rus+ukr+eng').catch((e) => (warnings.push(`OCR стр. ${n}: ${(e as Error).message}`), ''));
          if (text) (pages[n - 1]!.text = text), ocrPages.push(n);
        }
        if (scanned.length > 50) warnings.push(`OCR выполнен только для первых 50 из ${scanned.length} страниц без текста`);
      } else warnings.push(`${scanned.length} стр. без текстового слоя (вероятно, скан). Для распознавания установите Tesseract OCR и poppler (pdftoppm).`);
    }
    return { format, pages, paged: true, chars: pages.reduce((a, p) => a + p.text.length, 0), ocrPages, warnings, meta: { pages: pages.length, title: info?.Title, author: info?.Author, producer: info?.Producer } };
  }
  if (format === 'docx') {
    if (buf.toString('ascii', 0, 2) !== 'PK') throw new Error('Файл не является DOCX');
    const mammoth = await import('mammoth');
    const r = await mammoth.extractRawText({ buffer: buf });
    for (const m of r.messages.slice(0, 5)) warnings.push(m.message);
    const pages = sectionize(r.value.replace(/\n{3,}/g, '\n\n'), 120);
    return { format, pages, paged: false, chars: r.value.length, ocrPages: [], warnings, meta: { sections: pages.length } };
  }
  if (format === 'pptx') {
    const deck = extractPptxText(buf);
    const pages = deck.slides.map((s) => ({ n: s.n, text: s.text }));
    return { format, pages, paged: true, chars: pages.reduce((a, p) => a + p.text.length, 0), ocrPages: [], warnings: deck.warnings, meta: { slides: pages.length } };
  }
  if (looksBinary(buf)) throw new Error('Файл похож на двоичный, а не на текст');
  const text = decodeText(buf);
  const pages = sectionize(text);
  const meta: Record<string, unknown> = { lines: text.split(/\r?\n/).length };
  if (format === 'csv') {
    const first = text.split(/\r?\n/, 1)[0] ?? '';
    const delim = [',', ';', '\t'].sort((a, b) => first.split(b).length - first.split(a).length)[0]!;
    meta.columns = first.split(delim).map((c) => c.trim().replace(/^"|"$/g, ''));
    meta.rows = Math.max(0, (meta.lines as number) - 1);
  }
  if (format === 'json') {
    try {
      const j = JSON.parse(text);
      meta.jsonType = Array.isArray(j) ? `array[${j.length}]` : typeof j;
    } catch (e) {
      warnings.push(`JSON не разобран: ${(e as Error).message}`);
    }
  }
  return { format, pages, paged: false, chars: text.length, ocrPages: [], warnings, meta };
}

async function ocrPdfPage(pdftoppm: string, tesseract: string, pdf: Buffer, page: number, lang: string): Promise<string> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-ocr-'));
  try {
    const src = path.join(dir, 'in.pdf');
    fs.writeFileSync(src, pdf);
    const r = await run(pdftoppm, ['-f', String(page), '-l', String(page), '-r', '200', '-png', src, path.join(dir, 'p')], { timeoutMs: 120_000 });
    if (r.code !== 0) throw new Error(r.stderr.slice(0, 200));
    const img = fs.readdirSync(dir).find((f) => f.endsWith('.png'));
    if (!img) throw new Error('pdftoppm не создал изображение');
    return ocrImage(tesseract, path.join(dir, img), lang);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

export async function ocrImage(tesseract: string, file: string, lang = 'rus+ukr+eng'): Promise<string> {
  const r = await run(tesseract, [file, 'stdout', '-l', lang], { timeoutMs: 120_000 });
  if (r.code !== 0) throw new Error(`tesseract: ${r.stderr.trim().slice(0, 200)}`);
  return r.stdout.trim();
}

export async function ocrTools(cfg: { tesseractPath?: string }) {
  const tesseract = cfg.tesseractPath && fs.existsSync(cfg.tesseractPath) ? cfg.tesseractPath : await which('tesseract');
  const pdftoppm = await which('pdftoppm');
  return { tesseract, pdftoppm };
}
