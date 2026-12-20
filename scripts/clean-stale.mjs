// Moves source files left over from an older version (for example after unpacking
// a new release over an old folder) out of the build, so they cannot break
// TypeScript compilation.
//
// Only files named in scripts/removed-files.txt (files that an earlier release
// shipped and a later one deleted) are moved, to data/stale-backup/<time>/; they
// are never deleted. Any other file that is not in SOURCE_MANIFEST.txt, such as
// a file you added yourself, is only reported and left where it is.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { listSources, MANIFEST } from './source-files.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const readList = (f) => (fs.existsSync(f) ? fs.readFileSync(f, 'utf8').split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith('#')) : []);
const removed = new Set(readList(path.join(root, 'scripts', 'removed-files.txt')));
const present = listSources(root);
const stale = present.filter((f) => removed.has(f));

if (stale.length) {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const backup = path.join(root, 'data', 'stale-backup', stamp);
  for (const f of stale) {
    const to = path.join(backup, f);
    fs.mkdirSync(path.dirname(to), { recursive: true });
    fs.renameSync(path.join(root, f), to);
    console.log(`[clean-stale] moved file from old version: ${f}`);
  }
  console.log(`[clean-stale] ${stale.length} file(s) moved to ${path.relative(root, backup)}`);
} else console.log('[clean-stale] no files from older versions');

const mf = path.join(root, MANIFEST);
if (fs.existsSync(mf)) {
  const known = new Set(readList(mf));
  const extra = present.filter((f) => !known.has(f) && !removed.has(f));
  if (extra.length) {
    console.log(`[clean-stale] ${extra.length} file(s) not in ${MANIFEST} (yours or new files; I don’t touch them):`);
    for (const f of extra.slice(0, 20)) console.log(`  ${f}`);
    if (extra.length > 20) console.log(`  ...and more ${extra.length - 20}`);
  }
}
