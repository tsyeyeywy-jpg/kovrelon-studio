// Assemble desktop/bundle: the built server (with production dependencies only)
// and the built web UI. Nothing from data/, logs, .env files or dev caches is copied.
import { execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const desk = path.resolve(here, '..');
const root = path.resolve(desk, '..');
const out = path.join(desk, process.argv.includes('--studio') ? 'studio-pack' : '.', 'bundle');
const run = (cmd, cwd = root) => (console.log(`> ${cmd}`), execSync(cmd, { cwd, stdio: 'inherit' }));

// electron-builder deletes release/win-unpacked first. On Windows that fails with EBUSY
// when the previously built app is still running from it (or the tray icon is still
// there, or an Explorer window has the folder open). Check before the long build.
const unpacked = path.join(desk, 'release', 'win-unpacked');
if (!process.argv.includes('--studio') && fs.existsSync(unpacked)) {
  try {
    fs.rmSync(unpacked, { recursive: true, force: true, maxRetries: 5, retryDelay: 400 });
  } catch (e) {
    console.error(`\n Folder ${unpacked} busy (${e.code ?? e.message}).`);
    console.error('  Most likely, the previous build of Kovrelon Studio from this folder was launched.');
    console.error('  Close Kovrelon Studio (and tray icon: right click → Exit),');
    console.error('  close the Explorer windows with this folder and run the build again.\n');
    process.exit(1);
  }
}

if (!process.argv.includes('--no-build')) run('npm run build');
fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(path.join(out, 'server'), { recursive: true });

const copy = (from, to) => fs.cpSync(path.join(root, from), path.join(out, to), { recursive: true, filter: (src) => !/(\.map$|[\\/]\.env|[\\/]data[\\/]|\.log$)/.test(src) });
copy('server/dist', 'server/dist');
copy('server/assets', 'server/assets');
copy('web/dist', 'web/dist');
const nativeFile = 'native/target/release/kovrelon-studio.exe';
if (fs.existsSync(path.join(root, nativeFile))) copy(nativeFile, 'native/kovrelon-studio.exe');
else console.warn('Rust tools missing. Build native/Cargo.toml with cargo build --release for the full desktop edition.');
for (const f of ['LICENSE', 'NOTICE']) if (fs.existsSync(path.join(root, f))) fs.copyFileSync(path.join(root, f), path.join(out, f));
if (fs.existsSync(path.join(root, 'licenses', 'THIRD_PARTY.md'))) fs.copyFileSync(path.join(root, 'licenses', 'THIRD_PARTY.md'), path.join(out, 'THIRD_PARTY_LICENSES.md'));

const pkg = JSON.parse(fs.readFileSync(path.join(root, 'server', 'package.json'), 'utf8'));
const rootPkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
fs.writeFileSync(
  path.join(out, 'server', 'package.json'),
  JSON.stringify({ name: pkg.name, version: rootPkg.version, private: true, type: 'module', main: 'dist/index.js', dependencies: pkg.dependencies, overrides: rootPkg.overrides }, null, 2),
);
// Production dependencies only (all pure JavaScript; node:sqlite is built into Node/Electron).
run('npm install --omit=dev --omit=optional --ignore-scripts --no-audit --no-fund --package-lock=false', path.join(out, 'server'));

// Drop docs, tests and type files from node_modules to keep the bundle small.
const prune = (dir) => {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) {
      if (/^(test|tests|__tests__|docs?|example|examples|\.github)$/i.test(e.name)) fs.rmSync(p, { recursive: true, force: true });
      else prune(p);
    } else if (/(\.d\.ts|\.map|\.md|\.markdown)$/i.test(e.name) && !/^license/i.test(e.name)) fs.rmSync(p, { force: true });
  }
};
prune(path.join(out, 'server', 'node_modules'));

let bytes = 0;
let files = 0;
const walk = (d) => {
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, e.name);
    if (e.isDirectory()) walk(p);
    else (bytes += fs.statSync(p).size), files++;
  }
};
walk(out);
console.log(`bundle: ${files} files, ${(bytes / 1048576).toFixed(1)} MB → ${out}`);
