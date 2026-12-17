// Build build/icon.png (512) and build/icon.ico (16–256, PNG-compressed entries)
// from the Nexus logo SVG. Rendering uses headless Chrome via puppeteer-core if
// available (PUPPETEER_CORE=path, CHROME=path); the committed icons are reused otherwise.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const build = path.resolve(here, '..', 'build');
fs.mkdirSync(build, { recursive: true });

const svg = (size) => `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 32 32">
<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#8B5CF6"/><stop offset="1" stop-color="#22D3EE"/></linearGradient></defs>
<rect x="0.5" y="0.5" width="31" height="31" rx="7" fill="#0B0D12"/>
<path d="M16 4.5 26 10.25v11.5L16 27.5 6 21.75v-11.5z" fill="none" stroke="url(#g)" stroke-width="2.4" stroke-linejoin="round"/>
<circle cx="16" cy="16" r="3.6" fill="url(#g)"/>
<path d="M16 12.4V8M19.1 17.8l3.9 2.3M12.9 17.8 9 20.1" stroke="url(#g)" stroke-width="1.9" stroke-linecap="round"/>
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
