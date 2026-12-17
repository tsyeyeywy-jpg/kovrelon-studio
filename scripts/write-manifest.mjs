// Release step: records every source file of this version in SOURCE_MANIFEST.txt.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { listSources, MANIFEST } from './source-files.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const version = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version;
const files = listSources(root);
fs.writeFileSync(path.join(root, MANIFEST), `# Nexus AI Studio ${version} — source files of this release (used by scripts/clean-stale.mjs)\n${files.join('\n')}\n`);
console.log(`${MANIFEST}: ${files.length} files`);
