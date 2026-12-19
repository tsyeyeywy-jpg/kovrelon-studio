// Shared list of the source folders whose contents are fixed by a release.
import fs from 'node:fs';
import path from 'node:path';

export const SOURCE_DIRS = ['server/src', 'server/test', 'web/src', 'web/test', 'desktop/src', 'desktop/scripts', 'native/src'];
export const MANIFEST = 'SOURCE_MANIFEST.txt';

export function listSources(root) {
  const out = [];
  const walk = (rel) => {
    const abs = path.join(root, rel);
    if (!fs.existsSync(abs)) return;
    for (const e of fs.readdirSync(abs, { withFileTypes: true })) {
      const r = `${rel}/${e.name}`;
      if (e.isDirectory()) {
        if (e.name !== 'node_modules') walk(r);
      } else if (e.isFile()) out.push(r);
    }
  };
  for (const d of SOURCE_DIRS) walk(d);
  return out.sort();
}
