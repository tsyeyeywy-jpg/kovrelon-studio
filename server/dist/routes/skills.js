import { z } from 'zod';
import { tools as mediaTools } from '../media/ffmpeg.js';
import { findWhisper } from '../media/transcribe.js';
import { which } from '../lib/proc.js';
import { ALL_TOOL_NAMES } from '../toolkit/registry.js';
import { builtinSkills, CustomSkillSchema, parseSkillFile, SKILL_TOOLS, hasFile, modelCapabilityWarning } from '../services/skills.js';
import { newId } from '../lib/ids.js';
function storedSkills(ctx, projectId) {
    const rows = ctx.db.prepare('SELECT skill_id, enabled FROM skill_settings WHERE project_id = ?').all(projectId ?? '');
    return Object.fromEntries(rows.map((r) => [r.skill_id, !!r.enabled]));
}
function saveSkillSetting(ctx, skillId, enabled, projectId) {
    const scope = projectId ?? '';
    if (enabled === null)
        ctx.db.prepare('DELETE FROM skill_settings WHERE skill_id = ? AND project_id = ?').run(skillId, scope);
    else
        ctx.db.prepare('INSERT INTO skill_settings (skill_id, project_id, enabled, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(skill_id, project_id) DO UPDATE SET enabled = excluded.enabled, updated_at = excluded.updated_at').run(skillId, scope, Number(enabled), Date.now());
}
export async function skillRoutes(app, ctx) {
    const { settings, projects, models, github } = ctx;
    app.get('/api/skills', async (req) => {
        const q = z.object({ projectId: z.string().uuid().optional(), model: z.string().max(200).optional() }).parse(req.query);
        const s = settings.get();
        const [list, mt, whisper, smi, gh, g] = await Promise.all([
            models.list().catch(() => []),
            mediaTools({ ffmpegPath: s.ffmpegPath, ffprobePath: s.ffprobePath }).catch(() => ({ ffmpeg: null, ffprobe: null })),
            findWhisper(s.whisperPath).catch(() => null),
            s.nvidiaSmiPath ? Promise.resolve(hasFile(s.nvidiaSmiPath) ? s.nvidiaSmiPath : null) : which('nvidia-smi'),
            github.status().catch(() => null),
            ctx.education.googleState().catch(() => ({ google: 'error', detail: 'Статус Google Classroom не прочитан' })),
        ]);
        const proj = { ...(q.projectId ? (projects.get(q.projectId)?.settings.skills ?? {}) : {}), ...storedSkills(ctx, q.projectId) };
        const enabled = { ...s.skills, ...storedSkills(ctx), ...proj };
        const current = q.model ? list.find((m) => m.name === q.model) : list[0];
        const currentModel = current ? { name: current.name, capabilities: current.profile?.capabilities ?? [] } : null;
        return {
            skills: builtinSkills({ models: list, ffmpeg: !!(mt.ffmpeg && mt.ffprobe), whisper: !!whisper, nvidiaSmi: !!smi, githubConfigured: !!gh?.configured, githubConnected: !!gh?.connected, education: g }, enabled, currentModel),
            custom: s.customSkills.map((c) => ({ ...c, enabled: enabled[c.id] ?? true })),
            projectOverrides: proj,
            allTools: ALL_TOOL_NAMES,
            skillTools: SKILL_TOOLS,
            currentModel,
        };
    });
    /** Switch a skill globally, or for one project. */
    app.put('/api/skills/:id', async (req, reply) => {
        const id = z.string().max(60).parse(req.params.id);
        const b = z.object({ enabled: z.boolean().nullable(), projectId: z.string().uuid().optional() }).strict().parse(req.body);
        if (b.projectId) {
            const p = projects.get(b.projectId);
            if (!p)
                return reply.code(404).send({ error: 'Проект не найден' });
            const sk = { ...(p.settings.skills ?? {}) };
            if (b.enabled === null)
                delete sk[id];
            else
                sk[id] = b.enabled;
            projects.update(p.id, { settings: { ...p.settings, skills: sk } });
            saveSkillSetting(ctx, id, b.enabled, b.projectId);
            return { ok: true };
        }
        const sk = { ...settings.get().skills };
        if (b.enabled === null)
            delete sk[id];
        else
            sk[id] = b.enabled;
        settings.update({ skills: sk });
        saveSkillSetting(ctx, id, b.enabled);
        return { ok: true };
    });
    /** Dry-run: checks model, tools and permissions. Does not call the model, open windows or change files. */
    app.post('/api/skills/:id/test', async (req, reply) => {
        const id = z.string().max(60).parse(req.params.id);
        const b = z.object({ model: z.string().max(200).optional(), projectId: z.string().uuid().optional() }).strict().parse(req.body ?? {});
        const s = settings.get();
        const list = await models.list().catch(() => []);
        const enabled = { ...s.skills, ...storedSkills(ctx), ...(b.projectId ? storedSkills(ctx, b.projectId) : {}) };
        const skill = builtinSkills({ models: list, ffmpeg: false, whisper: false, nvidiaSmi: false, githubConfigured: false, githubConnected: false }, enabled).find((x) => x.id === id)
            ?? (s.customSkills.find((c) => c.id === id) ? { id, name: s.customSkills.find((c) => c.id === id).name, tools: s.customSkills.find((c) => c.id === id).tools, capabilities: ['tools'], requires: ['tools'], enabled: enabled[id] ?? true, status: 'ready', permissions: ['Подтверждения агента остаются'] } : null);
        if (!skill)
            return reply.code(404).send({ error: 'Навык не найден' });
        const model = (b.model ? list.find((m) => m.name === b.model) : list[0]) ?? null;
        const caps = model?.profile?.capabilities ?? [];
        const warning = modelCapabilityWarning({ capabilities: skill.capabilities, requires: skill.requires }, model ? { name: model.name, capabilities: caps } : null);
        const missingTools = skill.tools.filter((t) => !ALL_TOOL_NAMES.includes(t));
        const timeline = [
            { step: 'Навык включён', ok: skill.enabled !== false, detail: skill.enabled === false ? 'Навык выключен' : 'Навык включён' },
            { step: 'Модель и возможности', ok: !warning, detail: warning ?? (model ? `Модель ${model.name}: ${(caps.join(', ') || 'возможности не указаны')}` : 'Нет установленной модели') },
            { step: 'Инструменты', ok: missingTools.length === 0, detail: skill.tools.length ? skill.tools.join(', ') : 'Навык не добавляет инструменты' },
            { step: 'Права и подтверждения', ok: true, detail: 'Проверка без побочных действий: файлы не меняются, окна не открываются, вход не выполняется.' },
        ];
        const runId = newId();
        ctx.db.prepare('INSERT INTO skill_runs (id, skill_id, project_id, conversation_id, status, timeline, created_at, finished_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(runId, id, b.projectId ?? null, null, timeline.every((x) => x.ok) ? 'ok' : 'warn', JSON.stringify(timeline), Date.now(), Date.now());
        return { id: runId, skillId: id, ok: timeline.every((x) => x.ok), timeline, warning };
    });
    app.get('/api/skills/:id/runs', async (req) => {
        const id = z.string().max(60).parse(req.params.id);
        const rows = ctx.db.prepare('SELECT id, status, timeline, created_at FROM skill_runs WHERE skill_id = ? ORDER BY created_at DESC LIMIT 8').all(id);
        return { runs: rows.map((r) => ({ id: r.id, status: r.status, timeline: JSON.parse(r.timeline), createdAt: r.created_at })) };
    });
    /** Create or update a custom instruction skill. Its tools are what the user ticked, limited to existing tools. */
    app.post('/api/skills/custom', async (req, reply) => {
        const b = CustomSkillSchema.extend({ id: z.string().regex(/^custom-[a-z0-9-]{1,40}$/).optional() }).strict().parse(req.body);
        const bad = b.tools.filter((t) => !ALL_TOOL_NAMES.includes(t));
        if (bad.length)
            return reply.code(400).send({ error: `Неизвестные инструменты: ${bad.join(', ')}` });
        const id = b.id ?? `custom-${Date.now().toString(36)}`;
        const list = settings.get().customSkills.filter((c) => c.id !== id);
        const skill = { ...b, id };
        settings.update({ customSkills: [...list, skill] });
        return skill;
    });
    app.delete('/api/skills/custom/:id', async (req) => {
        const id = req.params.id;
        settings.update({ customSkills: settings.get().customSkills.filter((c) => c.id !== id) });
        return { ok: true };
    });
    /** Parse a skill file for review. Nothing is saved, and any tools/permissions the file lists are reported as ignored. */
    app.post('/api/skills/import', async (req, reply) => {
        const b = z.object({ text: z.string().min(1).max(64_000), fileName: z.string().max(200).default('skill') }).strict().parse(req.body);
        try {
            return parseSkillFile(b.text, b.fileName.replace(/\.(json|md|txt)$/i, ''));
        }
        catch (e) {
            return reply.code(400).send({ error: `Не удалось прочитать файл навыка: ${e.message}` });
        }
    });
}
//# sourceMappingURL=skills.js.map