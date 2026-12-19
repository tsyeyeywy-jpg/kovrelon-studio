import type { ReasoningLevel } from '../ollama/reasoning.js';
import type { ProviderSpec } from './catalog.js';

export type PrivacyMode = 'local_only' | 'hybrid' | 'cloud';

export const REASONING_UNAVAILABLE = 'этот провайдер не принимает уровень рассуждения';

/** Verified parameter values only. Unmapped levels are omitted, not guessed. */
const OPENAI_EFFORT: Partial<Record<ReasoningLevel, string>> = {
  off: 'none',
  low: 'low',
  medium: 'medium',
  high: 'high',
  max: 'max',
};
const ANTHROPIC_EFFORT: Partial<Record<ReasoningLevel, string>> = {
  low: 'low',
  medium: 'medium',
  high: 'high',
  max: 'max',
};
const GEMINI_LEVEL: Partial<Record<ReasoningLevel, string>> = {
  low: 'LOW',
  medium: 'MEDIUM',
  high: 'HIGH',
};

export function reasoningField(kind: ProviderSpec['reasoning'], level: ReasoningLevel | undefined): { body?: Record<string, unknown>; note?: string } {
  if (!level) return {};
  const table = kind === 'openai' ? OPENAI_EFFORT : kind === 'anthropic' ? ANTHROPIC_EFFORT : kind === 'gemini' ? GEMINI_LEVEL : null;
  const value = table?.[level];
  if (!table || !value) return { note: REASONING_UNAVAILABLE };
  if (kind === 'openai') return { body: { reasoning: { effort: value } } };
  if (kind === 'anthropic') return { body: { output_config: { effort: value } } };
  return { body: { generationConfig: { thinkingConfig: { thinkingLevel: value } } } };
}

/**
 * Cloud sends are allowed only when the user picked that model and privacy permits it.
 * Self-hosted OpenAI-compatible servers stay available in local_only. No fallback is decided here.
 */
export function maySend(privacy: PrivacyMode, spec: Pick<ProviderSpec, 'selfHost' | 'name'>): { ok: true } | { ok: false; message: string } {
  if (spec.selfHost || privacy === 'cloud' || privacy === 'hybrid') return { ok: true };
  return {
    ok: false,
    message: `Режим «только локально» блокирует отправку в ${spec.name}. Этот провайдер не Ollama и не свой сервер. Смените режим чата на «гибрид» или «облако», либо выберите локальную модель.`,
  };
}

export interface PriceOverride {
  inPerM: number | null;
  outPerM: number | null;
}

export interface BudgetCaps {
  requestUsd: number | null;
  dailyUsd: number | null;
  spentUsd: number;
  spentDay: string;
}

/** Rough input size. Not a provider token count and not an account balance. */
export function estimateInputTokens(chars: number): number {
  return Math.max(1, Math.ceil(chars / 4));
}

export function estimateUsd(tokens: number, perMillion: number | null): number | null {
  if (perMillion == null) return null;
  return (tokens / 1_000_000) * perMillion;
}

export function todayKey(now = new Date()): string {
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

/**
 * Refuse before the HTTP call when a ceiling is set. Prices are only the numbers the user typed.
 * Output tokens are not invented: the preflight uses the input estimate and the input price.
 */
export function budgetAllows(caps: BudgetCaps, prices: PriceOverride, inputChars: number, now = new Date()): { ok: true; estimate: number | null } | { ok: false; message: string } {
  const day = todayKey(now);
  const spent = caps.spentDay === day ? caps.spentUsd : 0;
  const hasCap = caps.requestUsd != null || caps.dailyUsd != null;
  if (!hasCap) return { ok: true, estimate: null };
  if (prices.inPerM == null && prices.outPerM == null) {
    return { ok: false, message: 'Лимит расходов задан, но цена этой модели не введена. Облачный вызов не отправлен: Kovrelon не подставляет чужой прайс и не знает баланс аккаунта.' };
  }
  if (prices.inPerM == null) {
    return { ok: false, message: 'Лимит расходов задан, а цена введена только за исходящие токены. До ответа провайдера их число неизвестно, поэтому вызов не отправлен.' };
  }
  const estimate = estimateUsd(estimateInputTokens(inputChars), prices.inPerM)!;
  if (caps.requestUsd != null && estimate > caps.requestUsd) {
    return { ok: false, message: `Оценка входа ${estimate.toFixed(4)} USD выше лимита запроса ${caps.requestUsd} USD. Облачный вызов не отправлен. Это оценка по введённой цене и длине текста, не счёт провайдера.` };
  }
  if (caps.dailyUsd != null && spent + estimate > caps.dailyUsd) {
    return { ok: false, message: `Оценка входа ${estimate.toFixed(4)} USD вместе с уже учтёнными ${spent.toFixed(4)} USD превышает дневной лимит ${caps.dailyUsd} USD. Облачный вызов не отправлен.` };
  }
  return { ok: true, estimate };
}

export function addSpend(caps: BudgetCaps, amount: number, now = new Date()): BudgetCaps {
  const day = todayKey(now);
  const spent = caps.spentDay === day ? caps.spentUsd : 0;
  return { ...caps, spentDay: day, spentUsd: Math.round((spent + amount) * 1_000_000) / 1_000_000 };
}

export interface MenuModel {
  id: string;
  label?: string;
}
export interface MenuProvider {
  id: string;
  spec: string;
  name: string;
  group: ProviderGroupLike;
  selfHost: boolean;
  enabled: boolean;
  testOk: boolean;
  listOk: boolean;
  models: MenuModel[];
  manualModel: string;
  tools: boolean;
}
type ProviderGroupLike = 'local' | 'cloud' | 'custom';

export interface MenuEntry {
  providerId: string;
  name: string;
  ref: string;
  modelId: string;
  label?: string;
  tools: boolean;
}

/** Cloud (and any non-Ollama) rows the picker may show. A provider with no model id is absent. */
export function menuModels(rows: MenuProvider[]): { local: MenuEntry[]; cloud: MenuEntry[] } {
  const local: MenuEntry[] = [];
  const cloud: MenuEntry[] = [];
  for (const row of rows) {
    if (!row.enabled || (!row.testOk && !row.listOk)) continue;
    const models: MenuModel[] = row.listOk && row.models.length ? row.models : !row.listOk && row.testOk && row.manualModel.trim() ? [{ id: row.manualModel.trim() }] : [];
    if (!models.length) continue;
    const bucket = row.group === 'cloud' && !row.selfHost ? cloud : local;
    for (const m of models) {
      bucket.push({ providerId: row.id, name: row.name, ref: providerRef(row.id, m.id), modelId: m.id, ...(m.label ? { label: m.label } : {}), tools: row.tools });
    }
  }
  return { local, cloud };
}

export function providerRef(providerId: string, modelId: string): string {
  return `prov:${providerId}:${modelId}`;
}

export function parseProviderRef(name: string): { providerId: string; modelId: string } | null {
  const m = /^prov:([a-z0-9-]+):(.+)$/.exec(name);
  if (!m?.[1] || !m[2]) return null;
  return { providerId: m[1], modelId: m[2] };
}

/** Drop a stored secret if it leaked into an error string. */
export function scrub(text: string, secrets: string[]): string {
  let out = text;
  for (const s of secrets) {
    const t = s.trim();
    if (t.length >= 8) out = out.split(t).join('***');
  }
  return out;
}

export function publicProvider<T extends object>(row: T): T {
  const copy = { ...row } as Record<string, unknown>;
  delete copy.key;
  delete copy.apiKey;
  delete copy.secret;
  return copy as T;
}
