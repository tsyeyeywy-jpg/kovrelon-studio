import { z } from 'zod';

export const ListedModelSchema = z.object({
  id: z.string().min(1).max(200),
  label: z.string().max(200).optional(),
});

export const AiProviderSchema = z.object({
  id: z.string().regex(/^[a-z0-9-]{1,40}$/),
  spec: z.string().regex(/^[a-z0-9-]{1,40}$/),
  name: z.string().min(1).max(80),
  enabled: z.boolean().default(false),
  baseUrl: z.string().max(500).default(''),
  envVar: z.string().max(80).default(''),
  manualModel: z.string().max(200).default(''),
  priceInPerM: z.number().min(0).max(100_000).nullable().default(null),
  priceOutPerM: z.number().min(0).max(100_000).nullable().default(null),
  models: z.array(ListedModelSchema).max(500).default([]),
  listOk: z.boolean().default(false),
  testOk: z.boolean().default(false),
  lastError: z.string().max(500).nullable().default(null),
  checkedAt: z.number().nullable().default(null),
});

export const AiSettingsSchema = z.object({
  privacy: z.enum(['local_only', 'hybrid', 'cloud']).default('hybrid'),
  requestUsd: z.number().min(0).max(1_000_000).nullable().default(null),
  dailyUsd: z.number().min(0).max(1_000_000).nullable().default(null),
  spentUsd: z.number().min(0).default(0),
  spentDay: z.string().max(10).default(''),
  providers: z.array(AiProviderSchema).max(40).default([]),
});

export type AiProviderRow = z.infer<typeof AiProviderSchema>;
export type AiSettings = z.infer<typeof AiSettingsSchema>;

export function blankAi(): AiSettings {
  return AiSettingsSchema.parse({});
}
