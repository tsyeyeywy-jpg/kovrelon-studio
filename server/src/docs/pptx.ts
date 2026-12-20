import { readZip, zip } from '../toolkit/zip.js';

/**
 * Minimal Office Open XML presentation (.pptx). Text lives in real slide parts
 * (`ppt/slides/slideN.xml`), not in a renamed markdown file.
 */

const xml = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '');

const decodeXml = (s: string) =>
  s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');

export interface SlideText {
  title: string;
  bullets: string[];
}

/** Split a small markdown subset into slides. Headings become slide titles. */
export function slidesFromMarkdown(title: string, markdown: string): SlideText[] {
  const text = markdown.replace(/\r\n/g, '\n').trim();
  const chunks = text ? text.split(/\n(?=#{1,2} )/) : [];
  const slides: SlideText[] = [];
  const bullet = (line: string) => line.replace(/^[-*+]\s+/, '').replace(/\*\*/g, '').trim();
  if (!chunks.length || (chunks.length === 1 && !/^#{1,2} /.test(chunks[0] ?? ''))) {
    const lines = text.split('\n').map(bullet).filter(Boolean);
    slides.push({ title: (title || 'Заметки').slice(0, 200), bullets: lines.slice(0, 12).map((l) => l.slice(0, 500)) });
  } else {
    for (const part of chunks) {
      const lines = part.split('\n');
      const head = (lines[0] ?? '').replace(/^#{1,2}\s+/, '').trim() || title || 'Слайд';
      const bullets = lines
        .slice(1)
        .map(bullet)
        .filter((l) => l && !/^#{1,6}\s/.test(l))
        .slice(0, 12)
        .map((l) => l.slice(0, 500));
      slides.push({ title: head.slice(0, 200), bullets });
    }
  }
  const deck = (title || '').trim();
  if (deck && slides[0]?.title !== deck) slides.unshift({ title: deck.slice(0, 200), bullets: [] });
  return slides.slice(0, 20);
}

function para(text: string, size: number) {
  if (!text) return `<a:p><a:endParaRPr lang="en-US" sz="${size}"/></a:p>`;
  return `<a:p><a:r><a:rPr lang="en-US" sz="${size}" dirty="0"/><a:t>${xml(text)}</a:t></a:r></a:p>`;
}

function shape(id: number, name: string, x: number, y: number, cx: number, cy: number, body: string) {
  return `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="${xml(name)}"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="${x}" y="${y}"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:noFill/></p:spPr><p:txBody><a:bodyPr wrap="square" lIns="91440" tIns="45720" rIns="91440" bIns="45720"/><a:lstStyle/>${body}</p:txBody></p:sp>`;
}

const GRP = `<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>`;

function slideXml(s: SlideText) {
  const title = para(s.title, 3200);
  const body = s.bullets.length ? s.bullets.map((b) => para(b, 2000)).join('') : para('', 2000);
  const tree = `${GRP}${shape(2, 'Title', 457200, 274320, 11277600, 1143000, title)}${shape(3, 'Body', 457200, 1600200, 11277600, 4800600, body)}`;
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"><p:cSld><p:spTree>${tree}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>`;
}

const THEME = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="Kovrelon"><a:themeElements><a:clrScheme name="Kovrelon"><a:dk1><a:srgbClr val="1A1A1A"/></a:dk1><a:lt1><a:srgbClr val="FFFFFF"/></a:lt1><a:dk2><a:srgbClr val="3F3F46"/></a:dk2><a:lt2><a:srgbClr val="E4E4E7"/></a:lt2><a:accent1><a:srgbClr val="8B5CF6"/></a:accent1><a:accent2><a:srgbClr val="22D3EE"/></a:accent2><a:accent3><a:srgbClr val="6366F1"/></a:accent3><a:accent4><a:srgbClr val="A78BFA"/></a:accent4><a:accent5><a:srgbClr val="67E8F9"/></a:accent5><a:accent6><a:srgbClr val="71717A"/></a:accent6><a:hlink><a:srgbClr val="8B5CF6"/></a:hlink><a:folHlink><a:srgbClr val="A1A1AA"/></a:folHlink></a:clrScheme><a:fontScheme name="Kovrelon"><a:majorFont><a:latin typeface="Calibri"/><a:ea typeface=""/><a:cs typeface=""/></a:majorFont><a:minorFont><a:latin typeface="Calibri"/><a:ea typeface=""/><a:cs typeface=""/></a:minorFont></a:fontScheme><a:fmtScheme name="Kovrelon"><a:fillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:fillStyleLst><a:lnStyleLst><a:ln w="6350"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln><a:ln w="12700"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln><a:ln w="19050"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln></a:lnStyleLst><a:effectStyleLst><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle></a:effectStyleLst><a:bgFillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:bgFillStyleLst></a:fmtScheme></a:themeElements></a:theme>`;

const MASTER = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:sldMaster xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"><p:cSld><p:spTree>${GRP}</p:spTree></p:cSld><p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/><p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst></p:sldMaster>`;

const LAYOUT = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:sldLayout xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" type="blank" preserve="1"><p:cSld name="Blank"><p:spTree>${GRP}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>`;

const REL = 'http://schemas.openxmlformats.org/package/2006/relationships';
const OFF = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';

function rels(items: { id: string; type: string; target: string }[]) {
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="${REL}">${items.map((i) => `<Relationship Id="${i.id}" Type="${i.type}" Target="${i.target}"/>`).join('')}</Relationships>`;
}

/** A real PPTX package. `slides` is what the file contains; markdown is only the authoring input. */
export function makePptx(title: string, markdown: string): Buffer {
  const slides = slidesFromMarkdown(title, markdown);
  const now = new Date().toISOString().replace(/\.\d+Z$/, 'Z');
  const slideOverrides = slides.map((_, i) => `<Override PartName="/ppt/slides/slide${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>`).join('');
  const contentTypes = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/><Override PartName="/ppt/slideMasters/slideMaster1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideMaster+xml"/><Override PartName="/ppt/slideLayouts/slideLayout1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideLayout+xml"/><Override PartName="/ppt/theme/theme1.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/>${slideOverrides}<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/><Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/></Types>`;
  const presentation = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:presentation xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="${OFF}" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst><p:sldIdLst>${slides.map((_, i) => `<p:sldId id="${256 + i}" r:id="rId${i + 2}"/>`).join('')}</p:sldIdLst><p:sldSz cx="12192000" cy="6858000" type="widescreen"/><p:notesSz cx="6858000" cy="9144000"/></p:presentation>`;
  const core = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>${xml(title || 'Презентация')}</dc:title><dc:creator>Kovrelon Studio</dc:creator><dcterms:created xsi:type="dcterms:W3CDTF">${now}</dcterms:created></cp:coreProperties>`;
  const app = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"><Application>Kovrelon Studio</Application><Slides>${slides.length}</Slides></Properties>`;
  return zip([
    { name: '[Content_Types].xml', data: contentTypes },
    { name: '_rels/.rels', data: rels([{ id: 'rId1', type: `${OFF}/officeDocument`, target: 'ppt/presentation.xml' }, { id: 'rId2', type: `${REL}/metadata/core-properties`, target: 'docProps/core.xml' }, { id: 'rId3', type: `${OFF}/extended-properties`, target: 'docProps/app.xml' }]) },
    { name: 'ppt/presentation.xml', data: presentation },
    { name: 'ppt/_rels/presentation.xml.rels', data: rels([{ id: 'rId1', type: `${OFF}/slideMaster`, target: 'slideMasters/slideMaster1.xml' }, ...slides.map((_, i) => ({ id: `rId${i + 2}`, type: `${OFF}/slide`, target: `slides/slide${i + 1}.xml` }))]) },
    { name: 'ppt/slideMasters/slideMaster1.xml', data: MASTER },
    { name: 'ppt/slideMasters/_rels/slideMaster1.xml.rels', data: rels([{ id: 'rId1', type: `${OFF}/slideLayout`, target: '../slideLayouts/slideLayout1.xml' }, { id: 'rId2', type: `${OFF}/theme`, target: '../theme/theme1.xml' }]) },
    { name: 'ppt/slideLayouts/slideLayout1.xml', data: LAYOUT },
    { name: 'ppt/slideLayouts/_rels/slideLayout1.xml.rels', data: rels([{ id: 'rId1', type: `${OFF}/slideMaster`, target: '../slideMasters/slideMaster1.xml' }]) },
    { name: 'ppt/theme/theme1.xml', data: THEME },
    ...slides.map((s, i) => ({ name: `ppt/slides/slide${i + 1}.xml`, data: slideXml(s) })),
    ...slides.map((_, i) => ({ name: `ppt/slides/_rels/slide${i + 1}.xml.rels`, data: rels([{ id: 'rId1', type: `${OFF}/slideLayout`, target: '../slideLayouts/slideLayout1.xml' }]) })),
    { name: 'docProps/core.xml', data: core },
    { name: 'docProps/app.xml', data: app },
  ]);
}

/** Pull visible text from `ppt/slides/slideN.xml` (`a:t` runs). No OCR. */
export function extractPptxText(buf: Buffer): { slides: { n: number; text: string }[]; warnings: string[] } {
  if (buf.subarray(0, 2).toString('ascii') !== 'PK') throw new Error('Файл не является PPTX');
  let files: Map<string, Buffer>;
  try {
    files = readZip(buf);
  } catch (e) {
    throw new Error(`PPTX не прочитан: ${(e as Error).message}`);
  }
  const names = [...files.keys()].filter((n) => /^ppt\/slides\/slide\d+\.xml$/i.test(n));
  names.sort((a, b) => {
    const na = Number(/\d+/.exec(a)?.[0] ?? 0);
    const nb = Number(/\d+/.exec(b)?.[0] ?? 0);
    return na - nb;
  });
  if (!names.length) throw new Error('В PPTX нет слайдов ppt/slides/slideN.xml');
  const slides = names.map((name) => {
    const n = Number(/\d+/.exec(name)?.[0] ?? 0);
    const raw = files.get(name)?.toString('utf8') ?? '';
    const texts = [...raw.matchAll(/<a:t(?:\s[^>]*)?>([^<]*)<\/a:t>/g)].map((m) => decodeXml(m[1] ?? ''));
    return { n, text: texts.join('\n').replace(/\n{3,}/g, '\n\n').trim() };
  });
  return { slides, warnings: [] };
}
