import path from 'node:path';
import { fileURLToPath } from 'node:url';
import PDFDocument from 'pdfkit';
import { zip } from './zip.js';
export function parseBlocks(md) {
    const out = [];
    const lines = md.replace(/\r\n?/g, '\n').split('\n');
    let para = [];
    const flush = () => {
        if (para.length)
            out.push({ t: 'p', text: para.join(' ').trim() }), (para = []);
    };
    for (let i = 0; i < lines.length; i++) {
        const l = lines[i];
        const fence = l.match(/^\s*```/);
        if (fence) {
            flush();
            const body = [];
            for (i++; i < lines.length && !/^\s*```/.test(lines[i]); i++)
                body.push(lines[i]);
            out.push({ t: 'code', text: body.join('\n') });
            continue;
        }
        const h = l.match(/^(#{1,6})\s+(.*)$/);
        if (h) {
            flush();
            out.push({ t: 'h', level: h[1].length, text: h[2].trim() });
            continue;
        }
        if (/^\s*\|.*\|\s*$/.test(l)) {
            flush();
            const rows = [];
            for (; i < lines.length && /^\s*\|.*\|\s*$/.test(lines[i]); i++) {
                const cells = lines[i].trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim());
                if (!cells.every((c) => /^:?-{2,}:?$/.test(c)))
                    rows.push(cells);
            }
            i--;
            out.push({ t: 'table', rows });
            continue;
        }
        const li = l.match(/^\s*([-*+]|(\d+)[.)])\s+(.*)$/);
        if (li) {
            flush();
            out.push({ t: 'li', ordered: !!li[2], n: li[2] ? Number(li[2]) : 0, text: li[3].trim() });
            continue;
        }
        if (!l.trim())
            flush();
        else
            para.push(l.trim());
    }
    flush();
    return out;
}
/** Split "**bold** rest" into runs. */
export function runs(text) {
    const out = [];
    const re = /\*\*([^*]+)\*\*/g;
    let last = 0;
    for (let m; (m = re.exec(text));) {
        if (m.index > last)
            out.push({ text: text.slice(last, m.index), bold: false });
        out.push({ text: m[1], bold: true });
        last = m.index + m[0].length;
    }
    if (last < text.length)
        out.push({ text: text.slice(last), bold: false });
    return out.length ? out : [{ text: '', bold: false }];
}
const xml = (s) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '');
// ---------------- DOCX ----------------
export function makeDocx(title, markdown) {
    const blocks = parseBlocks(markdown);
    const r = (text, bold = false, mono = false) => `<w:r><w:rPr>${bold ? '<w:b/>' : ''}${mono ? '<w:rFonts w:ascii="Consolas" w:hAnsi="Consolas" w:cs="Consolas"/><w:sz w:val="20"/>' : ''}</w:rPr><w:t xml:space="preserve">${xml(text)}</w:t></w:r>`;
    const para = (inner, style, extra = '') => `<w:p><w:pPr>${style ? `<w:pStyle w:val="${style}"/>` : ''}${extra}</w:pPr>${inner}</w:p>`;
    const body = [];
    if (title)
        body.push(para(r(title), 'Title'));
    for (const b of blocks) {
        if (b.t === 'h')
            body.push(para(runs(b.text).map((x) => r(x.text, x.bold)).join(''), `Heading${Math.min(b.level, 3)}`));
        else if (b.t === 'p')
            body.push(para(runs(b.text).map((x) => r(x.text, x.bold)).join('')));
        else if (b.t === 'li')
            body.push(para(r(b.ordered ? `${b.n}. ` : '• ') + runs(b.text).map((x) => r(x.text, x.bold)).join(''), undefined, '<w:ind w:left="360"/>'));
        else if (b.t === 'code')
            for (const line of b.text.split('\n'))
                body.push(para(r(line, false, true), undefined, '<w:spacing w:after="0"/><w:shd w:val="clear" w:color="auto" w:fill="F2F2F2"/>'));
        else if (b.t === 'table') {
            const cols = Math.max(...b.rows.map((x) => x.length));
            const rowsXml = b.rows
                .map((row, ri) => `<w:tr>${Array.from({ length: cols }, (_, ci) => `<w:tc><w:tcPr><w:tcW w:w="${Math.floor(9000 / cols)}" w:type="dxa"/></w:tcPr>${para(r(row[ci] ?? '', ri === 0))}</w:tc>`).join('')}</w:tr>`)
                .join('');
            body.push(`<w:tbl><w:tblPr><w:tblStyle w:val="TableGrid"/><w:tblW w:w="0" w:type="auto"/><w:tblBorders>${['top', 'left', 'bottom', 'right', 'insideH', 'insideV'].map((s) => `<w:${s} w:val="single" w:sz="4" w:space="0" w:color="999999"/>`).join('')}</w:tblBorders></w:tblPr>${rowsXml}</w:tbl>`, para(''));
        }
    }
    const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
    const doc = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document ${W}><w:body>${body.join('')}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1134" w:right="1134" w:bottom="1134" w:left="1134" w:header="708" w:footer="708" w:gutter="0"/></w:sectPr></w:body></w:document>`;
    const style = (id, name, size, bold = true) => `<w:style w:type="paragraph" w:styleId="${id}"><w:name w:val="${name}"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:pPr><w:keepNext/><w:spacing w:before="240" w:after="120"/></w:pPr><w:rPr>${bold ? '<w:b/>' : ''}<w:sz w:val="${size}"/></w:rPr></w:style>`;
    const styles = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:styles ${W}><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:cs="Calibri" w:eastAsia="Calibri"/><w:sz w:val="22"/><w:lang w:val="ru-RU"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="120" w:line="276" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style>${style('Title', 'Title', 40)}${style('Heading1', 'heading 1', 32)}${style('Heading2', 'heading 2', 28)}${style('Heading3', 'heading 3', 24)}<w:style w:type="table" w:styleId="TableGrid"><w:name w:val="Table Grid"/></w:style></w:styles>`;
    return zip([
        { name: '[Content_Types].xml', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/></Types>` },
        { name: '_rels/.rels', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/></Relationships>` },
        { name: 'word/_rels/document.xml.rels', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>` },
        { name: 'word/document.xml', data: doc },
        { name: 'word/styles.xml', data: styles },
        { name: 'docProps/core.xml', data: core(title) },
    ]);
}
function core(title) {
    const now = new Date().toISOString().replace(/\.\d+Z$/, 'Z');
    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>${xml(title)}</dc:title><dc:creator>Kovrelon Studio</dc:creator><dcterms:created xsi:type="dcterms:W3CDTF">${now}</dcterms:created></cp:coreProperties>`;
}
// ---------------- XLSX ----------------
function colName(i) {
    let s = '';
    for (i++; i > 0; i = Math.floor((i - 1) / 26))
        s = String.fromCharCode(65 + ((i - 1) % 26)) + s;
    return s;
}
/** Sheets of rows; numeric strings become numbers, strings starting with "=" become formulas. */
export function makeXlsx(sheets) {
    if (!sheets.length)
        sheets = [{ name: 'Лист1', rows: [] }];
    const names = new Set();
    const safe = sheets.map((s, i) => {
        let n = (s.name || `Лист${i + 1}`).replace(/[\\/?*[\]:]/g, ' ').slice(0, 31).trim() || `Лист${i + 1}`;
        while (names.has(n.toLowerCase()))
            n = `${n.slice(0, 28)}_${i + 1}`;
        names.add(n.toLowerCase());
        return { ...s, name: n };
    });
    const sheetXml = (rows) => {
        const data = rows
            .map((row, ri) => {
            const cells = row
                .map((v, ci) => {
                const ref = `${colName(ci)}${ri + 1}`;
                const style = ri === 0 ? ' s="1"' : '';
                if (v === null || v === undefined || v === '')
                    return '';
                if (typeof v === 'boolean')
                    return `<c r="${ref}" t="b"${style}><v>${v ? 1 : 0}</v></c>`;
                if (typeof v === 'number' || (typeof v === 'string' && /^-?\d+(\.\d+)?([eE][-+]?\d+)?$/.test(v.trim()) && v.trim().length < 16))
                    return `<c r="${ref}"${style}><v>${Number(v)}</v></c>`;
                if (typeof v === 'string' && v.startsWith('=') && v.length > 1)
                    return `<c r="${ref}"${style}><f>${xml(v.slice(1))}</f></c>`;
                return `<c r="${ref}" t="inlineStr"${style}><is><t xml:space="preserve">${xml(String(v))}</t></is></c>`;
            })
                .join('');
            return `<row r="${ri + 1}">${cells}</row>`;
        })
            .join('');
        const widths = rows[0] ? `<cols>${rows[0].map((_, ci) => `<col min="${ci + 1}" max="${ci + 1}" width="${Math.min(60, Math.max(10, ...rows.slice(0, 200).map((r) => String(r[ci] ?? '').length + 2)))}" customWidth="1"/>`).join('')}</cols>` : '';
        return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetViews><sheetView workbookViewId="0">${rows.length > 1 ? '<pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/>' : ''}</sheetView></sheetViews>${widths}<sheetData>${data}</sheetData></worksheet>`;
    };
    const R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
    return zip([
        {
            name: '[Content_Types].xml',
            data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${safe.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/></Types>`,
        },
        { name: '_rels/.rels', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${R}/officeDocument" Target="xl/workbook.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/></Relationships>` },
        { name: 'xl/workbook.xml', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="${R}"><sheets>${safe.map((s, i) => `<sheet name="${xml(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>` },
        { name: 'xl/_rels/workbook.xml.rels', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${safe.map((_, i) => `<Relationship Id="rId${i + 1}" Type="${R}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}<Relationship Id="rId${safe.length + 1}" Type="${R}/styles" Target="styles.xml"/></Relationships>` },
        { name: 'xl/styles.xml', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/></cellXfs></styleSheet>` },
        ...safe.map((s, i) => ({ name: `xl/worksheets/sheet${i + 1}.xml`, data: sheetXml(s.rows) })),
        { name: 'docProps/core.xml', data: core(safe[0].name) },
    ]);
}
/** CSV/TSV or a Markdown table → rows. */
export function parseTable(text) {
    const t = text.trim();
    if (/^\|/.test(t))
        return parseBlocks(t).find((b) => b.t === 'table')?.rows ?? [];
    const sep = t.split('\n')[0].includes('\t') ? '\t' : t.split('\n')[0].includes(';') && !t.split('\n')[0].includes(',') ? ';' : ',';
    const rows = [];
    let row = [];
    let cell = '';
    let q = false;
    for (let i = 0; i < t.length; i++) {
        const c = t[i];
        if (q) {
            if (c === '"' && t[i + 1] === '"')
                (cell += '"'), i++;
            else if (c === '"')
                q = false;
            else
                cell += c;
        }
        else if (c === '"' && !cell)
            q = true;
        else if (c === sep)
            row.push(cell), (cell = '');
        else if (c === '\n' || c === '\r') {
            if (c === '\r' && t[i + 1] === '\n')
                i++;
            row.push(cell), rows.push(row), (row = []), (cell = '');
        }
        else
            cell += c;
    }
    row.push(cell);
    rows.push(row);
    return rows;
}
// ---------------- PDF ----------------
const FONT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../assets/fonts');
export function makePdf(title, markdown) {
    return new Promise((resolve, reject) => {
        const doc = new PDFDocument({ size: 'A4', margin: 56, info: { Title: title || 'Документ', Creator: 'Kovrelon Studio' } });
        const chunks = [];
        doc.on('data', (c) => chunks.push(c));
        doc.on('end', () => resolve(Buffer.concat(chunks)));
        doc.on('error', reject);
        // DejaVu covers Latin, Cyrillic (RU/UK) and Greek.
        doc.registerFont('body', path.join(FONT_DIR, 'DejaVuSans.ttf'));
        doc.registerFont('bold', path.join(FONT_DIR, 'DejaVuSans-Bold.ttf'));
        doc.registerFont('mono', path.join(FONT_DIR, 'DejaVuSansMono.ttf'));
        const width = doc.page.width - 112;
        const rich = (text, size, opts = {}) => {
            const rs = runs(text);
            rs.forEach((x, i) => doc.font(x.bold ? 'bold' : 'body').fontSize(size).text(x.text, { ...opts, continued: i < rs.length - 1 }));
        };
        if (title)
            doc.font('bold').fontSize(20).text(title).moveDown(0.6);
        for (const b of parseBlocks(markdown)) {
            if (b.t === 'h')
                doc.moveDown(0.4).font('bold').fontSize([0, 17, 15, 13, 12, 11, 11][b.level]).text(b.text).moveDown(0.3);
            else if (b.t === 'p')
                rich(b.text, 11, { align: 'left', lineGap: 2 }), doc.moveDown(0.5);
            else if (b.t === 'li')
                rich(`${b.ordered ? `${b.n}.` : '•'} ${b.text}`, 11, { indent: 14, lineGap: 1 }), doc.moveDown(0.15);
            else if (b.t === 'code') {
                doc.moveDown(0.2);
                const y = doc.y;
                const h = doc.font('mono').fontSize(9).heightOfString(b.text, { width: width - 12 }) + 10;
                if (y + h < doc.page.height - 56)
                    doc.rect(56, y - 2, width, h).fill('#F2F2F2').fillColor('#000');
                doc.font('mono').fontSize(9).text(b.text, 62, y + 3, { width: width - 12 });
                doc.x = 56;
                doc.moveDown(0.6);
            }
            else if (b.t === 'table') {
                const cols = Math.max(...b.rows.map((r) => r.length));
                const cw = width / cols;
                for (const [ri, row] of b.rows.entries()) {
                    const font = ri === 0 ? 'bold' : 'body';
                    const hgt = Math.max(...Array.from({ length: cols }, (_, ci) => doc.font(font).fontSize(9.5).heightOfString(row[ci] ?? '', { width: cw - 8 }))) + 6;
                    if (doc.y + hgt > doc.page.height - 56)
                        doc.addPage();
                    const y = doc.y;
                    for (let ci = 0; ci < cols; ci++) {
                        doc.rect(56 + ci * cw, y, cw, hgt).lineWidth(0.5).stroke('#999999');
                        doc.font(font).fontSize(9.5).fillColor('#000').text(row[ci] ?? '', 60 + ci * cw, y + 3, { width: cw - 8 });
                    }
                    doc.x = 56;
                    doc.y = y + hgt;
                }
                doc.moveDown(0.6);
            }
        }
        doc.end();
    });
}
//# sourceMappingURL=docgen.js.map