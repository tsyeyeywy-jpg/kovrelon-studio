import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';

export const ConfigSchema = z.object({
  host: z.string().default('127.0.0.1'),
  port: z.number().int().min(1).max(65535).default(3210),
  ollamaUrl: z.string().url().default('http://127.0.0.1:11434'),
  dataDir: z.string(),
  webDir: z.string().optional(),
  /** Extra origins allowed to call the API (e.g. Vite dev server). */
  extraOrigins: z.array(z.string()).default([]),
  maxImageBytes: z.number().int().positive().default(20 * 1024 * 1024),
  maxImagesPerMessage: z.number().int().positive().default(8),
  requestTimeoutMs: z.number().int().positive().default(15_000),
  logLevel: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
});
export type AppConfig = z.infer<typeof ConfigSchema>;

/**
 * Resolution order: defaults < data/config.json < environment variables.
 * Only the file inside the data dir is read; nothing outside it is touched.
 */
export function loadConfig(overrides: Partial<AppConfig> = {}): AppConfig {
  const root = process.env.NEXUS_HOME ?? process.cwd();
  const dataDir = overrides.dataDir ?? process.env.NEXUS_DATA_DIR ?? path.join(root, 'data');
  let fileCfg: Record<string, unknown> = {};
  const cfgPath = path.join(dataDir, 'config.json');
  if (fs.existsSync(cfgPath)) {
    try {
      fileCfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
    } catch (e) {
      console.error(`[Kovrelon] config.json is not valid JSON, ignoring: ${(e as Error).message}`);
    }
  }
  const env: Record<string, unknown> = {};
  if (process.env.NEXUS_HOST) env.host = process.env.NEXUS_HOST;
  if (process.env.NEXUS_PORT) env.port = Number(process.env.NEXUS_PORT);
  if (process.env.OLLAMA_URL) env.ollamaUrl = process.env.OLLAMA_URL;
  if (process.env.NEXUS_WEB_DIR) env.webDir = process.env.NEXUS_WEB_DIR;
  if (process.env.NEXUS_LOG_LEVEL) env.logLevel = process.env.NEXUS_LOG_LEVEL;
  if (process.env.NEXUS_DEV_ORIGINS) env.extraOrigins = process.env.NEXUS_DEV_ORIGINS.split(',').map((s) => s.trim()).filter(Boolean);
  return ConfigSchema.parse({ ...fileCfg, ...env, ...overrides, dataDir });
}

export function isLoopbackHost(host: string): boolean {
  return host === '127.0.0.1' || host === 'localhost' || host === '::1';
}
