import { deflateSync, crc32 } from 'node:zlib';
/** Encode an RGB image as PNG. `pixel(x,y)` returns [r,g,b]. Used by tests and the smoke test. */
export function encodePng(w, h, pixel) {
    const chunk = (type, data) => {
        const len = Buffer.alloc(4);
        len.writeUInt32BE(data.length);
        const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
        const crc = Buffer.alloc(4);
        crc.writeUInt32BE(crc32(td) >>> 0);
        return Buffer.concat([len, td, crc]);
    };
    const ihdr = Buffer.alloc(13);
    ihdr.writeUInt32BE(w, 0);
    ihdr.writeUInt32BE(h, 4);
    ihdr[8] = 8;
    ihdr[9] = 2;
    const row = w * 3 + 1;
    const raw = Buffer.alloc(row * h);
    for (let y = 0; y < h; y++) {
        raw[y * row] = 0;
        for (let x = 0; x < w; x++) {
            const [r, g, b] = pixel(x, y);
            raw[y * row + 1 + x * 3] = r;
            raw[y * row + 2 + x * 3] = g;
            raw[y * row + 3 + x * 3] = b;
        }
    }
    return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
//# sourceMappingURL=png.js.map