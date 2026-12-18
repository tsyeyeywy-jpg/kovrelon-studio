import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';

const dir = path.resolve('data', 'backups');
fs.mkdirSync(dir, { recursive: true });
const now = new Date();
const stamp = now.toLocaleDateString('sv-SE').replaceAll('-', '') + '-' +
  now.toTimeString().slice(0, 8).replaceAll(':', '');
const file = path.join(dir, 'nexus-manual-' + stamp + '.db');
const db = new DatabaseSync(path.resolve('data', 'nexus.db'), { readOnly: true });
try {
  db.prepare('VACUUM INTO ?').run(file);
  console.log('Резервная копия создана', file);
} finally {
  db.close();
}
