import zlib from 'node:zlib';
function dosTime(d) {
    const time = (d.getHours() << 11) | (d.getMinutes() << 5) | Math.floor(d.getSeconds() / 2);
    const date = ((Math.max(1980, d.getFullYear()) - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
    return { time, date };
}
export function zip(entries) {
    const parts = [];
    const central = [];
    let offset = 0;
    const seen = new Set();
    for (const e of entries) {
        const name = e.name.replace(/\\/g, '/').replace(/^\/+/, '');
        if (!name || name.split('/').includes('..'))
            throw new Error(`Недопустимое имя в архиве: ${e.name}`);
        if (seen.has(name))
            continue;
        seen.add(name);
        const raw = typeof e.data === 'string' ? Buffer.from(e.data, 'utf8') : e.data;
        const crc = zlib.crc32(raw) >>> 0;
        const deflated = e.store ? null : zlib.deflateRawSync(raw, { level: 6 });
        const useStore = !deflated || deflated.length >= raw.length;
        const body = useStore ? raw : deflated;
        const method = useStore ? 0 : 8;
        const { time, date } = dosTime(e.mtime ?? new Date());
        const nameBuf = Buffer.from(name, 'utf8');
        const local = Buffer.alloc(30);
        local.writeUInt32LE(0x04034b50, 0);
        local.writeUInt16LE(20, 4);
        local.writeUInt16LE(0x0800, 6); // UTF-8 names
        local.writeUInt16LE(method, 8);
        local.writeUInt16LE(time, 10);
        local.writeUInt16LE(date, 12);
        local.writeUInt32LE(crc, 14);
        local.writeUInt32LE(body.length, 18);
        local.writeUInt32LE(raw.length, 22);
        local.writeUInt16LE(nameBuf.length, 26);
        local.writeUInt16LE(0, 28);
        parts.push(local, nameBuf, body);
        const cen = Buffer.alloc(46);
        cen.writeUInt32LE(0x02014b50, 0);
        cen.writeUInt16LE(20, 4);
        cen.writeUInt16LE(20, 6);
        cen.writeUInt16LE(0x0800, 8);
        cen.writeUInt16LE(method, 10);
        cen.writeUInt16LE(time, 12);
        cen.writeUInt16LE(date, 14);
        cen.writeUInt32LE(crc, 16);
        cen.writeUInt32LE(body.length, 20);
        cen.writeUInt32LE(raw.length, 24);
        cen.writeUInt16LE(nameBuf.length, 28);
        cen.writeUInt32LE(offset, 42);
        central.push(cen, nameBuf);
        offset += local.length + nameBuf.length + body.length;
        if (offset > 0xffffffff)
            throw new Error('Архив больше 4 ГБ не поддерживается');
    }
    const cenBuf = Buffer.concat(central);
    const end = Buffer.alloc(22);
    end.writeUInt32LE(0x06054b50, 0);
    end.writeUInt16LE(seen.size, 8);
    end.writeUInt16LE(seen.size, 10);
    end.writeUInt32LE(cenBuf.length, 12);
    end.writeUInt32LE(offset, 16);
    return Buffer.concat([...parts, cenBuf, end]);
}
/**
 * Read ZIP entries (store or deflate). Enough for PPTX/DOCX packages this app writes
 * and for typical Office files. ZIP64 is rejected instead of being misread.
 */
export function readZip(buf) {
    if (buf.length < 22)
        throw new Error('Не ZIP-архив');
    let eocd = -1;
    const scan = Math.max(0, buf.length - 22 - 0xffff);
    for (let i = buf.length - 22; i >= scan; i--) {
        if (buf.readUInt32LE(i) === 0x06054b50) {
            eocd = i;
            break;
        }
    }
    if (eocd < 0)
        throw new Error('Не ZIP-архив');
    const count = buf.readUInt16LE(eocd + 10);
    if (count === 0xffff)
        throw new Error('ZIP64 не поддерживается');
    let p = buf.readUInt32LE(eocd + 16);
    const out = new Map();
    for (let i = 0; i < count; i++) {
        if (p + 46 > buf.length || buf.readUInt32LE(p) !== 0x02014b50)
            throw new Error('Повреждённый каталог ZIP');
        const method = buf.readUInt16LE(p + 10);
        const compSize = buf.readUInt32LE(p + 20);
        const nameLen = buf.readUInt16LE(p + 28);
        const extraLen = buf.readUInt16LE(p + 30);
        const commentLen = buf.readUInt16LE(p + 32);
        const localOff = buf.readUInt32LE(p + 42);
        const name = buf.subarray(p + 46, p + 46 + nameLen).toString('utf8');
        p += 46 + nameLen + extraLen + commentLen;
        if (!name || name.endsWith('/'))
            continue;
        if (compSize === 0xffffffff || localOff === 0xffffffff)
            throw new Error('ZIP64 не поддерживается');
        if (localOff + 30 > buf.length || buf.readUInt32LE(localOff) !== 0x04034b50)
            throw new Error('Повреждённый локальный заголовок ZIP');
        const ln = buf.readUInt16LE(localOff + 26);
        const lx = buf.readUInt16LE(localOff + 28);
        const dataOff = localOff + 30 + ln + lx;
        if (dataOff + compSize > buf.length)
            throw new Error('Обрезанный ZIP');
        const comp = buf.subarray(dataOff, dataOff + compSize);
        const raw = method === 0 ? Buffer.from(comp) : method === 8 ? zlib.inflateRawSync(comp) : null;
        if (!raw)
            throw new Error(`Метод сжатия ZIP ${method} не поддерживается`);
        out.set(name, raw);
    }
    return out;
}
/** Read the names in a ZIP (central directory). Used by tests and the preview of .zip artifacts. */
export function zipNames(buf) {
    let eocd = -1;
    for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65_557); i--)
        if (buf.readUInt32LE(i) === 0x06054b50)
            (eocd = i), (i = -1);
    if (eocd < 0)
        throw new Error('Не ZIP-архив');
    const count = buf.readUInt16LE(eocd + 10);
    let p = buf.readUInt32LE(eocd + 16);
    const out = [];
    for (let i = 0; i < count; i++) {
        if (buf.readUInt32LE(p) !== 0x02014b50)
            throw new Error('Повреждённый каталог ZIP');
        const n = buf.readUInt16LE(p + 28);
        const x = buf.readUInt16LE(p + 30);
        const c = buf.readUInt16LE(p + 32);
        out.push(buf.subarray(p + 46, p + 46 + n).toString('utf8'));
        p += 46 + n + x + c;
    }
    return out;
}
//# sourceMappingURL=zip.js.map