/**
 * Minimal, dependency-free image sniffing. We never trust the file extension
 * or client-supplied MIME type: format is detected from magic bytes.
 */
export type ImageFormat = 'png' | 'jpeg' | 'webp' | 'bmp' | 'gif';

export interface ImageInfo {
  format: ImageFormat;
  mime: string;
  width?: number;
  height?: number;
}

export function sniffImage(buf: Buffer): ImageInfo | null {
  if (buf.length < 12) return null;
  if (buf[0] === 0x89 && buf.toString('ascii', 1, 4) === 'PNG') {
    return { format: 'png', mime: 'image/png', width: buf.length >= 24 ? buf.readUInt32BE(16) : undefined, height: buf.length >= 24 ? buf.readUInt32BE(20) : undefined };
  }
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return { format: 'jpeg', mime: 'image/jpeg', ...jpegSize(buf) };
  }
  if (buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') {
    return { format: 'webp', mime: 'image/webp', ...webpSize(buf) };
  }
  if (buf[0] === 0x42 && buf[1] === 0x4d && buf.length >= 26) {
    return { format: 'bmp', mime: 'image/bmp', width: buf.readInt32LE(18), height: Math.abs(buf.readInt32LE(22)) };
  }
  if (buf.toString('ascii', 0, 3) === 'GIF') {
    return { format: 'gif', mime: 'image/gif', width: buf.readUInt16LE(6), height: buf.readUInt16LE(8) };
  }
  return null;
}

function jpegSize(buf: Buffer): { width?: number; height?: number } {
  let i = 2;
  while (i + 9 < buf.length) {
    if (buf[i] !== 0xff) {
      i++;
      continue;
    }
    const marker = buf[i + 1]!;
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      i += 2;
      continue;
    }
    const len = buf.readUInt16BE(i + 2);
    // SOF0..SOF15 except DHT(C4), JPG(C8), DAC(CC)
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      return { height: buf.readUInt16BE(i + 5), width: buf.readUInt16BE(i + 7) };
    }
    i += 2 + len;
  }
  return {};
}

function webpSize(buf: Buffer): { width?: number; height?: number } {
  const chunk = buf.toString('ascii', 12, 16);
  try {
    if (chunk === 'VP8X') return { width: 1 + buf.readUIntLE(24, 3), height: 1 + buf.readUIntLE(27, 3) };
    if (chunk === 'VP8 ') return { width: buf.readUInt16LE(26) & 0x3fff, height: buf.readUInt16LE(28) & 0x3fff };
    if (chunk === 'VP8L') {
      const b = buf.readUInt32LE(21);
      return { width: (b & 0x3fff) + 1, height: ((b >> 14) & 0x3fff) + 1 };
    }
  } catch {
    /* truncated */
  }
  return {};
}

/** Formats Ollama's image decoder accepts reliably. Others are converted in the browser before upload. */
export const OLLAMA_SAFE_FORMATS: ImageFormat[] = ['png', 'jpeg'];
