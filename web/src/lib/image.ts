// Browser-side image normalization: Ollama decodes PNG and JPEG reliably, so
// WEBP/BMP/GIF/AVIF are re-encoded to PNG locally before upload. Nothing leaves the PC.

export const ACCEPTED = ['image/png', 'image/jpeg', 'image/webp', 'image/bmp', 'image/gif', 'image/avif'];

export async function normalizeImage(file: Blob, name: string): Promise<{ blob: Blob; name: string; originalMime: string }> {
  const originalMime = file.type || 'application/octet-stream';
  if (originalMime === 'image/png' || originalMime === 'image/jpeg') return { blob: file, name, originalMime };
  const bmp = await createImageBitmap(file);
  const canvas = document.createElement('canvas');
  canvas.width = bmp.width;
  canvas.height = bmp.height;
  canvas.getContext('2d')!.drawImage(bmp, 0, 0);
  bmp.close();
  const blob = await new Promise<Blob>((res, rej) => canvas.toBlob((b) => (b ? res(b) : rej(new Error('encode failed'))), 'image/png'));
  return { blob, name: name.replace(/\.[^.]+$/, '') + '.png', originalMime };
}

/** Crop a region (in natural pixel coords) of an image URL into a PNG blob. */
export async function cropImage(url: string, r: { x: number; y: number; w: number; h: number }): Promise<Blob> {
  const img = await new Promise<HTMLImageElement>((res, rej) => {
    const i = new Image();
    i.onload = () => res(i);
    i.onerror = rej;
    i.src = url;
  });
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(r.w));
  c.height = Math.max(1, Math.round(r.h));
  c.getContext('2d')!.drawImage(img, r.x, r.y, r.w, r.h, 0, 0, c.width, c.height);
  return new Promise((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error('crop failed'))), 'image/png'));
}
