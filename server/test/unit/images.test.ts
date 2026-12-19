import { describe, it, expect } from 'vitest';
import { sniffImage } from '../../src/lib/images.js';
import { redact } from '../../src/lib/redact.js';
import { tinyPng, tinyJpeg } from '../helpers/fixtures.js';

describe('image sniffing', () => {
  it('detects PNG with dimensions', () => expect(sniffImage(tinyPng())).toMatchObject({ format: 'png', width: 2, height: 3 }));
  it('detects JPEG with dimensions', () => expect(sniffImage(tinyJpeg())).toMatchObject({ format: 'jpeg', width: 16, height: 8 }));
  it('rejects a text file renamed to .png', () => expect(sniffImage(Buffer.from('this is not an image at all'))).toBeNull());
  it('detects WEBP / BMP / GIF headers', () => {
    const webp = Buffer.alloc(30);
    webp.write('RIFF', 0);
    webp.write('WEBP', 8);
    webp.write('VP8X', 12);
    webp.writeUIntLE(99, 24, 3);
    webp.writeUIntLE(49, 27, 3);
    expect(sniffImage(webp)).toMatchObject({ format: 'webp', width: 100, height: 50 });
    const gif = Buffer.from('GIF89a\x0a\x00\x05\x00\x00\x00\x00\x00', 'latin1');
    expect(sniffImage(gif)).toMatchObject({ format: 'gif', width: 10, height: 5 });
  });
});

describe('redaction', () => {
  it('removes GitHub tokens and credentials in URLs', () => {
    const s = redact('token=ghp_abcdefghijklmnopqrstuvwxyz0123 https://user:pass@github.com/x Authorization: Bearer abc');
    expect(s).not.toContain('ghp_abcdefghijklmnopqrstuvwxyz0123');
    expect(s).not.toContain('user:pass');
    expect(s).not.toMatch(/Bearer abc/);
  });
});
