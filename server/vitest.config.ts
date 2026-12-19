import { defineConfig } from 'vitest/config';
import fs from 'node:fs';
import path from 'node:path';

// Windows TEMP normally lives inside AppData, which is intentionally denied as a workspace.
const temp = path.resolve('node_modules/.cache/nexus-test');
if (process.platform === 'win32') fs.mkdirSync(temp, { recursive: true });
export default defineConfig({ test: { env: process.platform === 'win32' ? { TEMP: temp, TMP: temp } : {}, testTimeout: 20_000, hookTimeout: 20_000, pool: 'forks' } });
