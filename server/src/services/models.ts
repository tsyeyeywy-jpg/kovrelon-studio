import type { DB } from '../db.js';
import type { OllamaClient } from '../ollama/client.js';
import { profileFromShow, type ModelProfile } from '../ollama/capabilities.js';
import { KNOWN_CAPABILITIES, type Capability, type PsModel, type ShowResponse, type TagModel } from '../ollama/types.js';

export interface ModelEntry {
  name: string;
  size: number;
  digest: string;
  modifiedAt: string;
  family?: string;
  parameterSize?: string;
  quantization?: string;
  format?: string;
  profile: ModelProfile | null;
  profileError?: string;
  defaults: Record<string, unknown>;
  loaded: null | {
    sizeInMemory: number;
    sizeVram: number;
    /** Share of the model's memory placed in VRAM. This is placement, not GPU utilization. */
    gpuPercent: number;
    expiresAt?: string;
    contextLength?: number;
  };
}

export class ModelService {
  constructor(private db: DB, private getClient: () => OllamaClient) {}

  /** Default options for a model (applied under each conversation's own options). */
  getDefaults(model: string): Record<string, unknown> {
    const row = this.db.prepare('SELECT options FROM model_settings WHERE model = ?').get(model) as { options: string } | undefined;
    try {
      return row ? JSON.parse(row.options) : {};
    } catch {
      return {};
    }
  }
  setDefaults(model: string, options: Record<string, unknown> | null) {
    if (!options || !Object.keys(options).length) this.db.prepare('DELETE FROM model_settings WHERE model = ?').run(model);
    else
      this.db
        .prepare('INSERT INTO model_settings (model, options, updated_at) VALUES (?, ?, ?) ON CONFLICT(model) DO UPDATE SET options = excluded.options, updated_at = excluded.updated_at')
        .run(model, JSON.stringify(options), Date.now());
  }

  getOverride(model: string): Capability[] | null {
    const row = this.db.prepare('SELECT capabilities FROM model_overrides WHERE model = ?').get(model) as { capabilities: string } | undefined;
    if (!row) return null;
    try {
      const arr = JSON.parse(row.capabilities);
      return Array.isArray(arr) ? arr.filter((c) => (KNOWN_CAPABILITIES as string[]).includes(c)) : null;
    } catch {
      return null;
    }
  }

  setOverride(model: string, caps: Capability[] | null) {
    if (caps === null) this.db.prepare('DELETE FROM model_overrides WHERE model = ?').run(model);
    else
      this.db
        .prepare('INSERT INTO model_overrides (model, capabilities, updated_at) VALUES (?, ?, ?) ON CONFLICT(model) DO UPDATE SET capabilities = excluded.capabilities, updated_at = excluded.updated_at')
        .run(model, JSON.stringify(caps), Date.now());
  }

  /** /api/show, cached by digest so the list view doesn't hammer Ollama. */
  async show(model: string, digest?: string): Promise<ShowResponse> {
    if (digest) {
      const row = this.db.prepare('SELECT digest, show_json FROM model_cache WHERE model = ?').get(model) as { digest: string; show_json: string } | undefined;
      if (row && row.digest === digest) return JSON.parse(row.show_json);
    }
    const show = await this.getClient().show(model);
    // Drop the license text and big tensors list; keep what we need.
    const slim: ShowResponse = { ...show };
    delete (slim as Record<string, unknown>).license;
    delete (slim as Record<string, unknown>).tensors;
    if (digest)
      this.db
        .prepare('INSERT INTO model_cache (model, digest, show_json, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(model) DO UPDATE SET digest = excluded.digest, show_json = excluded.show_json, updated_at = excluded.updated_at')
        .run(model, digest, JSON.stringify(slim), Date.now());
    return slim;
  }

  async profile(model: string, digest?: string): Promise<ModelProfile> {
    if (!digest) {
      const tags = await this.getClient().tags();
      digest = tags.find((t) => t.name === model || t.model === model)?.digest;
    }
    const show = await this.show(model, digest);
    return profileFromShow(show, this.getOverride(model));
  }

  async list(): Promise<ModelEntry[]> {
    const client = this.getClient();
    const [tags, ps] = await Promise.all([client.tags(), client.ps().catch(() => [] as PsModel[])]);
    const byName = new Map(ps.map((p) => [p.name, p]));
    return Promise.all(tags.map((t) => this.entry(t, byName.get(t.name))));
  }

  private async entry(t: TagModel, p?: PsModel): Promise<ModelEntry> {
    let profile: ModelProfile | null = null;
    let profileError: string | undefined;
    try {
      profile = await this.profile(t.name, t.digest);
    } catch (e) {
      profileError = (e as Error).message;
    }
    return {
      name: t.name,
      size: t.size,
      digest: t.digest,
      modifiedAt: t.modified_at,
      family: t.details?.family,
      parameterSize: t.details?.parameter_size,
      quantization: t.details?.quantization_level,
      format: t.details?.format,
      profile,
      profileError,
      defaults: this.getDefaults(t.name),
      loaded: p
        ? {
            sizeInMemory: p.size,
            sizeVram: p.size_vram ?? 0,
            gpuPercent: p.size > 0 ? Math.round(((p.size_vram ?? 0) / p.size) * 100) : 0,
            expiresAt: p.expires_at,
            contextLength: p.context_length,
          }
        : null,
    };
  }
}
