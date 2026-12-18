import { z } from 'zod';
import { tools as mediaTools } from '../media/ffmpeg.js';
import { findWhisper } from '../media/transcribe.js';
import { which } from '../lib/proc.js';
import { ALL_TOOL_NAMES } from '../toolkit/registry.js';
import { builtinSkills, CustomSkillSchema, parseSkillFile, SKILL_TOOLS, hasFile } from '../services/skills.js';
export async function skillRoutes(app, ctx) {
    const { settings, projects, models, github } = ctx;
    app.get('/api/skills', async (req) => {
        const q = z.object({ projectId: z.string().uuid().optional() }).parse(req.query);
        const s = settings.get();
        const [list, mt, whisper, smi, gh, g] = await Promise.all([
            models.list().catch(() => []),
            mediaTools({ ffmpegPath: s.ffmpegPath, ffprobePath: s.ffprobePath }).catch(() => ({ ffmpeg: null, ffprobe: null })),
            findWhisper(s.whisperPath).catch(() => null),
            s.nvidiaSmiPath ? Promise.resolve(hasFile(s.nvidiaSmiPath) ? s.nvidiaSmiPath : null) : which('nvidia-smi'),
            github.status().catch(() => null),
            ctx.education.googleState().catch(() => ({ google: 'error', detail: 'Статус Google Classroom не прочитан' })),
        ]);
        const proj = q.projectId ? (projects.get(q.projectId)?.settings.skills ?? {}) : {};
        const enabled = { ...s.skills, ...proj };
        return {
            skills: builtinSkills({ models: list, ffmpeg: !!(mt.ffmpeg && mt.ffprobe), whisper: !!whisper, nvidiaSmi: !!smi, githubConfigured: !!gh?.configured, githubConnected: !!gh?.connected, education: g }, enabled),
            custom: s.customSkills.map((c) => ({ ...c, enabled: enabled[c.id] ?? true })),
            projectOverrides: proj,
            allTools: ALL_TOOL_NAMES,
            skillTools: SKILL_TOOLS,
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
            return { ok: true };
        }
        const sk = { ...settings.get().skills };
        if (b.enabled === null)
            delete sk[id];
        else
            sk[id] = b.enabled;
        settings.update({ skills: sk });
        return { ok: true };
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