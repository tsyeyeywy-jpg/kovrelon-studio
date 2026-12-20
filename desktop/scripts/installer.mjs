// Builds release/KovrelonStudio-Setup.exe from release/win-unpacked with NSIS
// (installer/nexus.nsi). Works on Windows and on Linux/macOS (no Wine needed:
// the uninstaller is written at install time). NSIS comes from the same pinned,
// checksum-verified download electron-builder uses; MAKENSIS overrides it.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const desk = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const release = process.argv.includes('--reliability') ? 'release-reliability' : process.argv.includes('--search-fix') ? 'release-search-fix' : process.argv.includes('--search') ? 'release-search' : process.argv.includes('--agent') ? 'release-agent' : process.argv.includes('--cu6') ? 'release-cu6' : process.argv.includes('--studio') ? 'release-studio' : 'release';
const src = path.join(desk, release, 'win-unpacked');
if (!fs.existsSync(path.join(src, 'Kovrelon Studio.exe'))) {
  console.error('[installer] no release/win-unpacked - first: electron-builder --win --x64 --dir');
  process.exit(1);
}
const version = JSON.parse(fs.readFileSync(path.join(desk, 'package.json'), 'utf8')).version;
const vernum = version.split(/[.-]/).slice(0, 3).map((n) => Number(n) || 0).join('.');

async function makensis() {
  if (process.env.MAKENSIS) return { exe: process.env.MAKENSIS, dir: null };
  const { getBinFromUrl } = require('app-builder-lib/out/binDownload');
  const dir = await getBinFromUrl('nsis-3.0.4.1', 'nsis-3.0.4.1.7z', '9877df902530f96357d13a7a31ae2b9df67f48b11ffc9a1700a7c961574ec5fa');
  const exe = process.platform === 'win32' ? path.join(dir, 'Bin', 'makensis.exe') : process.platform === 'darwin' ? path.join(dir, 'mac', 'makensis') : path.join(dir, 'linux', 'makensis');
  return { exe, dir };
}

const { exe, dir } = await makensis();
const out = path.join(desk, release, 'KovrelonStudio-Setup.exe');
const def = (k, v) => `-D${k}=${v}`;
// Remove only files shipped by this build. Leave unrelated files in the selected folder.
const uninstallList = path.join(desk, release, 'uninstall-files.nsh');
const entries = fs.readdirSync(src, { recursive: true }).sort().reverse();
const commands = entries.map(relative => {
  const command = fs.statSync(path.join(src, relative)).isDirectory() ? 'RMDir' : 'Delete';
  const name = relative.replaceAll('/', '\\').replaceAll('$', () => '$$');
  return command + ' "$INSTDIR\\' + name + '"';
});
fs.writeFileSync(uninstallList, '\uFEFF' + commands.join('\r\n') + '\r\n');
const args = [
  '-V2',
  ...(process.argv.includes('--fast') ? ['-DSTUDIO_FAST'] : []),
  '-INPUTCHARSET', 'UTF8',
  def('VERSION', version), def('VERNUM', vernum),
  def('UNINSTALL_LIST', uninstallList),
  def('SRCDIR', src), def('OUTFILE', out),
  def('ICON', path.join(desk, 'build', 'icon.ico')),
  def('LICENSEFILE', path.join(desk, '..', 'LICENSE')),
  path.join(desk, 'installer', 'nexus.nsi'),
];
console.log(`[installer] makensis ${exe}`);
execFileSync(exe, args, { stdio: 'inherit', env: dir ? { ...process.env, NSISDIR: dir } : process.env });
console.log(`[installer] done: ${out} (${(fs.statSync(out).size / 1048576).toFixed(1)} MB, without digital signature)`);
