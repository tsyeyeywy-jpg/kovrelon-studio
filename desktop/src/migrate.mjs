import fs from 'node:fs';
import path from 'node:path';

function assertStopped(dataDir) {
  let pid;
  try {
    pid = Number(fs.readFileSync(path.join(dataDir, 'nexus.pid'), 'utf8').trim());
  } catch (error) {
    if (error.code === 'ENOENT') return;
    throw error;
  }
  if (!Number.isSafeInteger(pid) || pid < 1) throw new Error('Failed to check the PID of the old server.');
  try {
    process.kill(pid, 0);
  } catch (error) {
    if (error.code === 'ESRCH') return;
    throw error;
  }
  throw new Error('Close the old version, including the tray icon, and try again.');
}

export function migrateProfile(from, to) {
  const source = path.join(from, 'data');
  const target = path.join(to, 'data');
  if (path.resolve(from) === path.resolve(to) || !fs.existsSync(from) ||
      fs.existsSync(path.join(target, 'nexus.db')) ||
      fs.existsSync(path.join(to, 'MIGRATED_FROM_NEXUS_AI_STUDIO.txt'))) return false;
  assertStopped(source);
  fs.mkdirSync(to, { recursive: true });
  const skip = new Set(['data', 'Cache', 'Code Cache', 'GPUCache', 'DawnCache', 'DawnGraphiteCache', 'blob_storage', 'Crashpad', 'Service Worker']);
  for (const name of fs.readdirSync(from)) {
    if (skip.has(name)) continue;
    fs.cpSync(path.join(from, name), path.join(to, name), { recursive: true, force: false });
  }
  if (fs.existsSync(source)) {
    // Publish the database and its WAL together, after the entire copy succeeds.
    if (fs.existsSync(target) && fs.readdirSync(target).length) {
      throw new Error('The destination folder already contains files. An empty folder is required for transfer ' + target);
    }
    const stage = fs.mkdtempSync(path.join(to, 'migration-'));
    try {
      fs.cpSync(source, stage, {
        recursive: true,
        filter: file => !['nexus.pid', 'shutdown.token'].includes(path.relative(source, file)),
      });
      assertStopped(source);
      if (fs.existsSync(target)) fs.rmdirSync(target);
      fs.renameSync(stage, target);
    } catch (error) {
      fs.rmSync(stage, { recursive: true, force: true });
      throw error;
    }
  }
  fs.writeFileSync(path.join(to, 'MIGRATED_FROM_NEXUS_AI_STUDIO.txt'), 'Copied from ' + from + ' ' + new Date().toISOString() + '\r\n');
  return true;
}
