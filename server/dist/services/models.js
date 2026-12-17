import { profileFromShow } from '../ollama/capabilities.js';
import { KNOWN_CAPABILITIES } from '../ollama/types.js';
export class ModelService {
    db;
    getClient;
    constructor(db, getClient) {
        this.db = db;
        this.getClient = getClient;
    }
    /** Default options for a model (applied under each conversation's own options). */
    getDefaults(model) {
        const row = this.db.prepare('SELECT options FROM model_settings WHERE model = ?').get(model);
        try {
            return row ? JSON.parse(row.options) : {};
        }
        catch {
            return {};
        }
    }
    setDefaults(model, options) {
        if (!options || !Object.keys(options).length)
            this.db.prepare('DELETE FROM model_settings WHERE model = ?').run(model);
        else
            this.db
                .prepare('INSERT INTO model_settings (model, options, updated_at) VALUES (?, ?, ?) ON CONFLICT(model) DO UPDATE SET options = excluded.options, updated_at = excluded.updated_at')
                .run(model, JSON.stringify(options), Date.now());
    }
    getOverride(model) {
        const row = this.db.prepare('SELECT capabilities FROM model_overrides WHERE model = ?').get(model);
        if (!row)
            return null;
        try {
            const arr = JSON.parse(row.capabilities);
            return Array.isArray(arr) ? arr.filter((c) => KNOWN_CAPABILITIES.includes(c)) : null;
        }
        catch {
            return null;
        }
    }
    setOverride(model, caps) {
        if (caps === null)
            this.db.prepare('DELETE FROM model_overrides WHERE model = ?').run(model);
        else
            this.db
                .prepare('INSERT INTO model_overrides (model, capabilities, updated_at) VALUES (?, ?, ?) ON CONFLICT(model) DO UPDATE SET capabilities = excluded.capabilities, updated_at = excluded.updated_at')
                .run(model, JSON.stringify(caps), Date.now());
    }
    /** /api/show, cached by digest so the list view doesn't hammer Ollama. */
    async show(model, digest) {
        if (digest) {
            const row = this.db.prepare('SELECT digest, show_json FROM model_cache WHERE model = ?').get(model);
            if (row && row.digest === digest)
                return JSON.parse(row.show_json);
        }
        const show = await this.getClient().show(model);
        // Drop the license text and big tensors list; keep what we need.
        const slim = { ...show };
        delete slim.license;
        delete slim.tensors;
        if (digest)
            this.db
                .prepare('INSERT INTO model_cache (model, digest, show_json, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(model) DO UPDATE SET digest = excluded.digest, show_json = excluded.show_json, updated_at = excluded.updated_at')
                .run(model, digest, JSON.stringify(slim), Date.now());
        return slim;
    }
    async profile(model, digest) {
        if (!digest) {
            const tags = await this.getClient().tags();
            digest = tags.find((t) => t.name === model || t.model === model)?.digest;
        }
        const show = await this.show(model, digest);
        return profileFromShow(show, this.getOverride(model));
    }
    async list() {
        const client = this.getClient();
        const [tags, ps] = await Promise.all([client.tags(), client.ps().catch(() => [])]);
        const byName = new Map(ps.map((p) => [p.name, p]));
        return Promise.all(tags.map((t) => this.entry(t, byName.get(t.name))));
    }
    async entry(t, p) {
        let profile = null;
        let profileError;
        try {
            profile = await this.profile(t.name, t.digest);
        }
        catch (e) {
            profileError = e.message;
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
//# sourceMappingURL=models.js.map