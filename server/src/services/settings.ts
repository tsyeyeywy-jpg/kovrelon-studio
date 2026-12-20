import { z } from 'zod';
import type { DB } from '../db.js';
import { AiSettingsSchema } from '../providers/config.js';
import { CustomSkillSchema } from './skills.js';

export const ROUTE_TASKS = ['general', 'code', 'plan', 'review', 'vision', 'verify'] as const;
export const RoutingSchema = z.object({
  enabled: z.boolean().default(false),
  /** Unload the previously routed model before another one is used (saves VRAM). */
  unloadOthers: z.boolean().default(true),
  models: z.partialRecord(z.enum(ROUTE_TASKS), z.string().max(200)).default({}),
});

export const SettingsSchema = z.object({
  ollamaUrl: z.string().url().optional(),
  language: z.enum(['ru', 'uk', 'en']).default('en'),
  theme: z.enum(['dark', 'light']).default('dark'),
  accent: z.string().regex(/^#[0-9a-fA-F]{6}$/).default('#8b5cf6'),
  defaultModel: z.string().nullable().default(null),
  keepAlive: z.union([z.string().regex(/^-?\d+(\.\d+)?[smh]?$/), z.number()]).default('5m'),
  lowResourceMode: z.boolean().default(false),
  statusPollSeconds: z.number().int().min(0).max(600).default(10),
  ffmpegPath: z.string().max(500).optional(),
  ffprobePath: z.string().max(500).optional(),
  whisperPath: z.string().max(500).optional(),
  whisperModel: z.string().max(500).optional(),
  tesseractPath: z.string().max(500).optional(),
  nvidiaSmiPath: z.string().max(500).optional(),
  /** Public Client ID of the GitHub OAuth App used for "Sign in with GitHub" (device flow). Not a secret. */
  githubClientId: z.string().max(100).regex(/^[A-Za-z0-9._-]*$/).optional(),
  /** Pause background media/indexing jobs (e.g. while gaming). */
  pauseBackground: z.boolean().default(false),
  /** Hardware preset used for context/memory guidance (see services/hardware.ts). */
  hardwarePreset: z.enum(['rtx4050-6gb', 'rtx3060-12gb', 'gpu-16gb', 'gpu-24gb', 'cpu-only', 'custom']).default('rtx3060-12gb'),
  customVramGb: z.number().min(0).max(256).default(8),
  /** Tool calling in chat, per conversation default: 'auto' applies routine edits in the chat's own folder; projects default to 'ask'. */
  chatTools: z.enum(['off', 'ask', 'auto']).default('auto'),
  /** Offer run_command to models in project chats (every command is still shown and approved). */
  chatCommands: z.boolean().default(true),
  /** Max model↔tool rounds per answer. */
  toolMaxSteps: z.number().int().min(1).max(100).default(25),
  /**
   * Context Engine (1.0): adaptive num_ctx, VRAM/RAM placement, smart tool selection, crash recovery.
   * kvCacheType / flashAttention describe the Ollama server's own environment (OLLAMA_KV_CACHE_TYPE,
   * OLLAMA_FLASH_ATTENTION) for the memory estimate; Kovrelon never changes them.
   */
  contextEngine: z
    .object({
      enabled: z.boolean().default(true),
      smartTools: z.boolean().default(true),
      kvCacheType: z.enum(['f16', 'q8_0', 'q4_0']).default('f16'),
      flashAttention: z.enum(['on', 'off', 'unknown']).default('unknown'),
      vramReserveMb: z.number().int().min(256).max(8192).default(1024),
      ramReserveMb: z.number().int().min(512).max(32768).default(3072),
      maxRecoveries: z.number().int().min(0).max(3).default(2),
      defaultProfile: z.enum(['auto', 'eco', 'fast', 'balanced', 'deep', 'long']).default('auto'),
      /** Continue an answer that stopped on the token limit (done_reason "length"), up to N times. 0 = off. */
      autoContinue: z.number().int().min(0).max(5).default(3),
      /** When the history fills this share of the context, the older part is summarised proactively. */
      autoCompactPercent: z.number().int().min(50).max(95).default(80),
    })
    .default({ enabled: true, smartTools: true, kvCacheType: 'f16', flashAttention: 'unknown', vramReserveMb: 1024, ramReserveMb: 3072, maxRecoveries: 2, defaultProfile: 'auto', autoContinue: 3, autoCompactPercent: 80 }),
  /** Context window used when tools are on and the chat has no num_ctx (tool definitions and results need room). */
  toolNumCtx: z.number().int().min(2048).max(1_048_576).default(8192),
  /** Built-in skills switched on/off globally (a project can override in its settings.skills). */
  skills: z.record(z.string(), z.boolean()).default({}),
  customSkills: z.array(CustomSkillSchema).max(30).default([]),
  /** Extra include folders with DirectX/Windows SDK headers for code verification. */
  verifyIncludeDirs: z.array(z.string().min(1).max(500)).max(10).default([]),
  /** Optional per-task model routing (Phase 71). Empty = use the chat's model. */
  routing: RoutingSchema.default({ enabled: false, unloadOthers: true, models: {} }),
  /** Local long-term memory (Phase 74). */
  memory: z.object({ enabled: z.boolean().default(true), inject: z.boolean().default(true), maxChars: z.number().int().min(200).max(20000).default(3000) }).default({ enabled: true, inject: true, maxChars: 3000 }),
  /** Automatic SQLite backups (Phase 84). 0 = off. */
  backupEveryHours: z.number().int().min(0).max(24 * 30).default(24),
  backupKeep: z.number().int().min(1).max(60).default(7),
  /** Optional external connections (Phase 85). Ollama on localhost is always allowed. */
  network: z
    .object({
      github: z.boolean().default(true),
      modelLibrary: z.boolean().default(true),
      /** Phase 104: web search / official docs. Off until the user turns it on. */
      web: z.boolean().default(false),
      webProvider: z.enum(['duckduckgo', 'wikipedia', 'mdn', 'mslearn']).default('duckduckgo'),
      /** Phase 110: check GitHub Releases for updates. */
      updates: z.boolean().default(false),
    })
    .default({ github: true, modelLibrary: true, web: false, webProvider: 'duckduckgo', updates: false }),
  /** Phase 103: local knowledge base. */
  knowledge: z.object({ model: z.string().max(200).nullable().default(null), topK: z.number().int().min(1).max(20).default(6) }).default({ model: null, topK: 6 }),
  /** Phase 105: voice mode (speech recognition runs locally through whisper.cpp; speech output uses the OS voices). */
  voice: z.object({
    ttsVoice: z.string().max(200).default(''),
    rate: z.number().min(0.5).max(2).default(1),
    autoSpeak: z.boolean().default(false),
    language: z.string().max(10).default('en'),
    /** Empty string: the browser default input. */
    deviceId: z.string().max(200).default(''),
    silenceMs: z.number().int().min(400).max(8000).default(1400),
    maxSec: z.number().int().min(5).max(120).default(30),
    /** RMS threshold 0–1 for end-of-speech. */
    sensitivity: z.number().min(0.005).max(0.4).default(0.03),
    volume: z.number().min(0).max(1).default(1),
    mode: z.enum(['dictate', 'talk', 'command']).default('dictate'),
    /** Off until the user turns it on. Listening happens only while the voice panel is open. */
    wake: z.boolean().default(false),
  }).default({ ttsVoice: '', rate: 1, autoSpeak: false, language: 'en', deviceId: '', silenceMs: 1400, maxSec: 30, sensitivity: 0.03, volume: 1, mode: 'dictate', wake: false }),
  /** Phase 106: resource profile. */
  perfProfile: z.enum(['balanced', 'performance', 'quiet']).default('balanced'),
  /** Phase 110: release channel. */
  updateChannel: z.enum(['stable', 'beta']).default('beta'),
  updateRepo: z.string().regex(/^[\w.-]+\/[\w.-]+$/).max(140).default('tsyeyeywy-jpg/kovrelon-studio'),
  /** UI theme customisation (Phase 72). */
  themePreset: z.enum(['nexus', 'graphite', 'midnight', 'aurora', 'paper']).default('nexus'),
  uiScale: z.number().min(0.75).max(2).default(1),
  /** Computer Use in chat: off until the user turns it on. confirm 'assist' asks for every action. */
  /**
   * Web research (0.9, Phases 132–143). Off until network.web is on. API keys are NOT here: they are
   * kept encrypted in data/secrets (DPAPI on Windows) and never returned to the UI.
   */
  research: z
    .object({
      provider: z.enum(['google', 'serpapi', 'brave', 'tavily', 'searxng', 'duckduckgo']).default('searxng'),
      googleCx: z.string().max(200).default(''),
      searxngUrl: z.string().max(500).default('http://127.0.0.1:11888'),
      fetchLimit: z.number().int().min(1000).max(40000).default(12000),
      evidenceBudget:z.number().int().min(256).max(8000).default(2000),
      /** Level for Google Search / Technical Documentation; Deep Research uses `deepLevel`, Automatic uses `quick`. */
      level: z.enum(['quick', 'standard', 'deep', 'maximum']).default('standard'),
      deepLevel: z.enum(['deep', 'maximum']).default('deep'),
      /** Let the chat model write search queries (only the question text is used). */
      modelQueries: z.boolean().default(true),
      /** Keep a local history of search queries (deletable). */
      history: z.boolean().default(true),
    })
    .default({ provider: 'searxng', googleCx: '', searxngUrl: 'http://127.0.0.1:11888', fetchLimit:12000,evidenceBudget:2000, level: 'standard', deepLevel: 'deep', modelQueries: true, history: true }),
  /**
   * Computer Use (0.9). `enabled: false` is the "Disabled" mode of the composer menu; `confirm` is
   * observe (read-only), assist (every action confirmed) or task (only significant side effects confirmed).
   */
  computerUse: z
    .object({
      enabled: z.boolean().default(false),
      confirm: z.enum(['observe', 'assist', 'task']).default('task'),
      /** Approved applications (process names, e.g. notepad.exe). Empty: the user approves each window in the chat. */
      apps: z.array(z.string().trim().toLowerCase().min(1).max(80)).max(50).default([]),
      /** Per answer limits: actions, wall-clock minutes, identical failed attempts before the action is refused. */
      maxActions: z.number().int().min(1).max(200).default(25),
      maxMinutes: z.number().int().min(1).max(120).default(10),
      retries: z.number().int().min(0).max(5).default(2),
      engine: z.object({failures:z.int().min(1).max(5),stagnant:z.int().min(1).max(10),recoveries:z.int().min(1).max(5),strategies:z.int().min(1).max(3),reasoningTokens:z.int().min(64).max(4096),timeoutMs:z.int().min(1000).max(600000),retries:z.int().min(0).max(4)}).partial().optional(),
      /** Screenshot: long side in px, format, JPEG quality. Low-memory mode lowers all three. */
      maxSide: z.number().int().min(480).max(2560).default(1280),
      imageFormat: z.enum(['png', 'jpeg']).default('jpeg'),
      jpegQuality: z.number().int().min(30).max(95).default(70),
      lowMemory: z.boolean().default(false),
      /** Optional vision model that describes screenshots for a primary model without vision. */
      visionModel: z.string().max(200).nullable().default(null),
      /** Desktop overlay drawn outside the Kovrelon window while a chat session is actually running. */
      overlayColor: z.enum(['amber', 'blue', 'cyan', 'violet', 'green']).default('amber'),
      overlayThickness: z.number().int().min(1).max(8).default(3),
      overlayMotion: z.enum(['off', 'soft', 'strong']).default('soft'),
    })
    .default({ enabled: false, confirm: 'task', apps: [], maxActions: 25, maxMinutes: 10, retries: 2, maxSide: 1280, imageFormat: 'jpeg', jpegQuality: 70, lowMemory: false, visionModel: null, overlayColor: 'amber', overlayThickness: 3, overlayMotion: 'soft' }),
  bookmarks: z.array(z.object({ messageId: z.string().max(64), conversationId: z.string().max(64), note: z.string().max(200).default(''), at: z.number() })).max(500).default([]),
  /** Cloud and self-hosted model providers. API keys are not stored in this object. */
  ai: AiSettingsSchema.default({ privacy: 'hybrid', requestUsd: null, dailyUsd: null, spentUsd: 0, spentDay: '', providers: [] }),
});
export type Settings = z.infer<typeof SettingsSchema>;

const NESTED_SETTINGS = ['computerUse', 'research', 'routing', 'network', 'memory', 'knowledge', 'voice', 'ai', 'contextEngine'] as const;

/**
 * Zod fills defaults for every missing nested field. A PATCH that sends only
 * `computerUse.overlayColor` must not reset apps, limits or other groups.
 * `raw` is the request body before those defaults were applied; only its keys are copied.
 */
export function mergeSettingsPatch(current: Settings, parsed: Partial<Settings>, raw?: Record<string, unknown> | null): Record<string, unknown> {
  const next: Record<string, unknown> = { ...current, ...parsed };
  if (!raw) return next;
  for (const key of NESTED_SETTINGS) {
    const rawValue = raw[key];
    const parsedValue = (parsed as Record<string, unknown>)[key];
    const curValue = (current as unknown as Record<string, unknown>)[key];
    if (!rawValue || typeof rawValue !== 'object' || Array.isArray(rawValue)) continue;
    if (!parsedValue || typeof parsedValue !== 'object' || Array.isArray(parsedValue)) continue;
    if (!curValue || typeof curValue !== 'object' || Array.isArray(curValue)) continue;
    const base: Record<string, unknown> = { ...(curValue as Record<string, unknown>) };
    for (const k of Object.keys(rawValue)) {
      if (Object.prototype.hasOwnProperty.call(parsedValue, k)) base[k] = (parsedValue as Record<string, unknown>)[k];
    }
    if(key==='computerUse' && base.engine && typeof base.engine==='object'){
      base.engine={...current.computerUse.engine,...base.engine};
    }
    next[key] = base;
  }
  return next;
}

export class SettingsService {
  constructor(private db: DB) {}
  get(): Settings {
    const rows = this.db.prepare('SELECT key, value FROM settings').all() as { key: string; value: string }[];
    const obj: Record<string, unknown> = {};
    for (const r of rows) {
      try {
        obj[r.key] = JSON.parse(r.value);
      } catch {
        /* skip corrupt row */
      }
    }
    const parsed = SettingsSchema.safeParse(obj);
    return parsed.success ? parsed.data : SettingsSchema.parse({});
  }
  update(patch: Partial<Settings>, raw?: Record<string, unknown> | null): Settings {
    const merged = SettingsSchema.parse(mergeSettingsPatch(this.get(), patch, raw));
    const stmt = this.db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value');
    for (const [k, v] of Object.entries(merged)) stmt.run(k, JSON.stringify(v));
    return merged;
  }
}
