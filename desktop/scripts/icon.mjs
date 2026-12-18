// Build build/icon.png (512) and build/icon.ico (16–256, PNG-compressed entries)
// from the Kovrelon logo SVG. Rendering uses headless Chrome via puppeteer-core if
// available (PUPPETEER_CORE=path, CHROME=path); the committed icons are reused otherwise.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const build = path.resolve(here, '..', 'build');
fs.mkdirSync(build, { recursive: true });

const svg = (size) => `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 32 32">
<defs><linearGradient id="b" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#a78bfa"/><stop offset="1" stop-color="#6d28d9"/></linearGradient><linearGradient id="h" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff" stop-opacity=".28"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></linearGradient></defs>
<rect x="1" y="1" width="30" height="30" rx="8" fill="url(#b)"/><rect x="1" y="1" width="30" height="15" rx="8" fill="url(#h)"/>
<path d="M9.5 9h3.2v5.7L18.1 9h3.9l-6.2 6.5L22.5 23h-4l-4.7-5.5-1.1 1.2V23H9.5z" fill="#fff"/><circle cx="24.6" cy="21.6" r="1.5" fill="#22d3ee"/>
</svg>`;

const pp = process.env.PUPPETEER_CORE;
const chrome = process.env.CHROME ?? '/usr/bin/google-chrome';
if (!pp || !fs.existsSync(chrome)) {
  console.log('PUPPETEER_CORE/CHROME not set: keeping existing build/icon.png and build/icon.ico');
  process.exit(0);
}
const { default: puppeteer } = await import(pathToFileURL(pp).href);
const browser = await puppeteer.launch({ executablePath: chrome, headless: true, args: ['--no-sandbox'] });
const page = await browser.newPage();
const render = async (size) => {
  await page.setViewport({ width: size, height: size, deviceScaleFactor: 1 });
  await page.setContent(`<html><body style="margin:0;background:transparent">${svg(size)}</body></html>`);
  return Buffer.from(await page.screenshot({ omitBackground: true, clip: { x: 0, y: 0, width: size, height: size } }));
};
fs.writeFileSync(path.join(build, 'icon.png'), await render(512));
fs.writeFileSync(path.join(build, 'icon.svg'), svg(512));
const sizes = [16, 24, 32, 48, 64, 128, 256];
const pngs = [];
for (const s of sizes) pngs.push(await render(s));
await browser.close();

// ICO container with PNG entries (supported since Windows Vista).
const header = Buffer.alloc(6);
header.writeUInt16LE(0, 0);
header.writeUInt16LE(1, 2);
header.writeUInt16LE(sizes.length, 4);
const dir = Buffer.alloc(16 * sizes.length);
let offset = 6 + dir.length;
sizes.forEach((s, i) => {
  const b = i * 16;
  dir.writeUInt8(s >= 256 ? 0 : s, b);
  dir.writeUInt8(s >= 256 ? 0 : s, b + 1);
  dir.writeUInt8(0, b + 2);
  dir.writeUInt8(0, b + 3);
  dir.writeUInt16LE(1, b + 4);
  dir.writeUInt16LE(32, b + 6);
  dir.writeUInt32LE(pngs[i].length, b + 8);
  dir.writeUInt32LE(offset, b + 12);
  offset += pngs[i].length;
});
fs.writeFileSync(path.join(build, 'icon.ico'), Buffer.concat([header, dir, ...pngs]));
console.log(`icon.png and icon.ico (${sizes.join(', ')}) written to ${build}`);
