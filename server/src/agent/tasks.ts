import { z } from 'zod';
import { freemem } from 'node:os';
import type { ModelEntry } from '../services/models.js';
import type { Workspace } from '../projects/workspace.js';
import { signature } from './runtime.js';

export const roles = z
  .object({
    planner: z.string().min(1).max(200).optional(),
    reviewer: z.string().min(1).max(200).optional(),
    auto: z.boolean().default(false),
  })
  .strict();
export const proposal = z
  .object({
    steps: z
      .array(
        z
          .object({
            title: z.string().min(1).max(180),
            tool: z.string().max(80),
          })
          .strict(),
      )
      .min(1)
      .max(8),
  })
  .strict();
export type Step = { title: string; tool: string; after: number | null; result?: string };
export interface Snapshot {
  roots: string;
  files: Record<string, string | null>;
  plan: Step[];
  parent?: string;
  uncertain?: string;
  checks: [string, string[]][];
  facts?: { tool: string; status: string; summary: string }[];
}
export const rootsOf = (ws: Workspace) => signature(ws.roots.map((r) => [r.rootId, r.rootName, r.root]));
export async function verifySnapshot(ws: Workspace, s: Snapshot) {
  if (!s || s.roots !== rootsOf(ws)) throw Error('Нет актуального снимка рабочей области');
  if (s.uncertain) throw Error('Требуется ручная проверка действия ' + s.uncertain);
  for (const [key, expected] of Object.entries(s.files)) {
    const target = ws.target(key);
    if (((await target.ws.info(target.rel))?.sha256 ?? null) !== expected)
      throw Error('CONFLICT · Файл изменился после наблюдения · ' + key);
  }
  ws.check();
}

const GiB = 1024 ** 3;
export function chooseRoles(entries: ModelEntry[], preferred: string, settings: z.infer<typeof roles>, available = freemem()) {
  const candidates = entries.filter((m) => m.profile?.capabilities.includes('completion'));
  // Prefer a warm model and leave space for the KV cache. Disk size is a proxy, not measured VRAM.
  const fit = candidates.filter((m) => m.loaded || m.size <= Math.min(10 * GiB, available * 0.8));
  const pool = fit.length ? fit : candidates;
  if (!pool.length) throw Error('Нет доступной модели генерации');
  const score = (m: ModelEntry, executor: boolean) =>
    (m.loaded ? 3 : 0) +
    (executor && m.profile?.capabilities.includes('tools') ? 20 : 0) +
    Math.min(2, (m.profile?.contextLength ?? 0) / 16384) +
    ((executor || !fit.length ? -1 : 1) * m.size) / GiB;
  const best = (executor: boolean) => [...pool].sort((a, b) => score(b, executor) - score(a, executor))[0]!.name;
  const find = (name?: string) => candidates.find((m) => m.name === name)?.name;
  const executor = (!settings.auto && find(preferred)) || best(true);
  return {
    executor,
    planner: find(settings.planner) ?? (settings.auto ? best(false) : executor),
    reviewer: find(settings.reviewer) ?? (settings.auto ? best(false) : executor),
  };
}
