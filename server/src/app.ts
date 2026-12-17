import { z } from 'zod';
import { redact } from './lib/redact.js';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Fastify, { type FastifyInstance } from 'fastify';
import multipart from '@fastify/multipart';
import fastifyStatic from '@fastify/static';
import type { AppConfig } from './config.js';
import { openDb, type DB } from './db.js';
import { OllamaClient } from './ollama/client.js';
import { FileHistory } from './toolkit/history.js';
import { ApprovalHub, ChatWorkspaces } from './services/chatTools.js';
import { workspaceRoutes } from './routes/workspace.js';
import { terminalRoutes } from './routes/terminal.js';
import { skillRoutes } from './routes/skills.js';
import { TerminalService } from './services/terminal.js';
import { verifyRoutes } from './routes/verify.js';
import { intelRoutes } from './routes/intel.js';
import { MemoryRepo } from './services/memory.js';
import { ProjectIndexer } from './projects/indexer.js';
import { ChatComputer } from './cu/chatComputer.js';
import { BackupService, applyPendingRestore } from './services/backup.js';
import { backupRoutes } from './routes/backup.js';
import { storageRoutes } from './routes/storage.js';
import { cuRoutes } from './routes/cu.js';
import { CuManager } from './cu/manager.js';
import { WindowsHelper } from './cu/helper.js';
import type { CuHelper } from './cu/types.js';
import { registerSecurity } from './security.js';
import { ConversationRepo } from './services/conversations.js';
import { ModelService } from './services/models.js';
import { ChatService } from './services/chat.js';
import { SettingsService } from './services/settings.js';
import { StreamRegistry } from './services/streams.js';
import { apiRoutes, removeFiles } from './routes/api.js';
import { mediaRoutes } from './routes/media.js';
import { documentRoutes } from './routes/documents.js';
import { settingsIORoutes } from './routes/settingsIO.js';
import { projectRoutes } from './routes/projects.js';
import { ProjectRepo } from './projects/repo.js';
import { AgentManager } from './agent/runner.js';
import { agentRoutes } from './routes/agent.js';
import { gitRoutes } from './routes/git.js';
import { GitHubService, TokenStore } from './services/github.js';
import { MediaRepo } from './media/service.js';
import { JobQueue } from './services/jobs.js';
import { HardwareMonitor } from './services/monitor.js';
import { perfRoutes } from './routes/perf.js';
import { SummaryRepo } from './services/context.js';
import { KnowledgeBase } from './services/knowledge.js';
import { WebSearch, type WebProvider } from './services/web.js';
import { intelligenceRoutes } from './routes/intelligence.js';

export const VERSION = '0.8.0-beta';

export interface AppContext {
  cfg: AppConfig;
  db: DB;
  repo: ConversationRepo;
  models: ModelService;
  chat: ChatService;
  settings: SettingsService;
  streams: StreamRegistry;
  media: MediaRepo;
  jobs: JobQueue;
  projects: ProjectRepo;
  agent: AgentManager;
  github: GitHubService;
  monitor: HardwareMonitor;
  fileHistory: FileHistory;
  approvals: ApprovalHub;
  workspaces: ChatWorkspaces;
  terminal: TerminalService;
  cu: CuManager;
  memory: MemoryRepo;
  indexer: ProjectIndexer;
  backups: BackupService;
  computer: ChatComputer;
  summaries: SummaryRepo;
  kb: KnowledgeBase;
  web: WebSearch;
  client(): OllamaClient;
  resetClient(): void;
  version: string;
}

export async function buildApp(cfg: AppConfig, opts: { dbFile?: string; logger?: boolean | object; cuHelper?: CuHelper; webBases?: Partial<Record<WebProvider | 'fetch', string>> } = {}): Promise<{ app: FastifyInstance; ctx: AppContext }> {
  fs.mkdirSync(path.join(cfg.dataDir, 'logs'), { recursive: true });
  const app = Fastify({
    logger:
      opts.logger ??
      (cfg.logLevel === 'silent'
        ? false
        : {
            level: cfg.logLevel,
            file: path.join(cfg.dataDir, 'logs', 'nexus.log'),
            redact: ['req.headers.authorization', 'req.headers.cookie', 'req.headers["x-api-key"]'],
          }),
    bodyLimit: 2 * 1024 * 1024,
    // Long generations must not be cut by the server.
    requestTimeout: 0,
  });

  const restoredFrom = applyPendingRestore(cfg.dataDir, opts.dbFile);
  const db = openDb(cfg.dataDir, opts.dbFile);
  if (restoredFrom) app.log.info({ savedAs: restoredFrom }, 'database restored from backup; previous database kept');
  const settings = new SettingsService(db);
  let client: OllamaClient | null = null;
  const getClient = () => (client ??= new OllamaClient({ baseUrl: settings.get().ollamaUrl ?? cfg.ollamaUrl, timeoutMs: cfg.requestTimeoutMs }));
  const repo = new ConversationRepo(db);
  const models = new ModelService(db, getClient);
  const streams = new StreamRegistry();
  const uploadsDir = path.join(cfg.dataDir, 'uploads');
  const media = new MediaRepo(db, path.join(cfg.dataDir, 'media'));
  const jobs = new JobQueue();
  jobs.setPaused(settings.get().pauseBackground);
  const projects = new ProjectRepo(db);
  const fileHistory = new FileHistory(db);
  const approvals = new ApprovalHub();
  const workspaces = new ChatWorkspaces(path.join(cfg.dataDir, 'files'), projects, () => settings.get());
  const memory = new MemoryRepo(db);
  const indexer = new ProjectIndexer(db);
  const backups = new BackupService(db, cfg.dataDir, { everyHours: () => settings.get().backupEveryHours, keep: () => settings.get().backupKeep, dbFile: opts.dbFile });
  const cuHelper = opts.cuHelper ?? new WindowsHelper();
  const computer = new ChatComputer(cuHelper);
  const summaries = new SummaryRepo(db);
  const kb = new KnowledgeBase(db, getClient);
  const web = new WebSearch({ enabled: () => settings.get().network.web, bases: opts.webBases });
  /** Phases 103–104: knowledge-base passages and web results for chats where the user switched them on. */
  const extraContext = async (conv: { options: { knowledge?: boolean; web?: boolean } }, query: string, budget: number, signal: AbortSignal) => {
    const notes: string[] = [];
    const parts: string[] = [];
    const sources: { kind: 'kb' | 'web'; title: string; url?: string; ref?: string; snippet: string; fetched?: boolean; error?: string }[] = [];
    const st = settings.get();
    if (conv.options.knowledge) {
      if (!kb.list().length) notes.push('База знаний пуста: добавьте документы на странице «База знаний».');
      else {
        const installed = (await models.list().catch(() => [])).map((m) => m.name);
        const r = await kb.search(query, st.knowledge.topK, installed, signal);
        notes.push(...r.notes);
        const b = KnowledgeBase.block(r.hits, conv.options.web ? Math.floor(budget / 2) : budget);
        if (b.text) parts.push(b.text);
        for (const h of b.used) sources.push({ kind: 'kb', title: h.name, ref: h.ref, snippet: h.text.slice(0, 280) });
        notes.push(b.used.length ? `База знаний: добавлено фрагментов — ${b.used.length} (${[...new Set(b.used.map((h) => h.name))].slice(0, 3).join(', ')}).` : 'База знаний: подходящих фрагментов не найдено.');
      }
    }
    if (conv.options.web) {
      if (!st.network.web) notes.push('Веб-поиск включён для чата, но выключен в Настройках → Сеть — поиск не выполнялся.');
      else {
        try {
          const r = await web.research(query, st.network.webProvider, conv.options.knowledge ? Math.floor(budget / 2) : budget, signal);
          if (r.text) parts.push(r.text);
          for (const x of r.sources) sources.push({ kind: 'web', title: x.title, url: x.url, snippet: x.snippet.slice(0, 280), fetched: x.fetched, error: x.error });
          notes.push(`Веб-поиск (${st.network.webProvider}): результатов — ${r.sources.length}, прочитано страниц — ${r.sources.filter((x) => x.fetched).length}.`);
        } catch (e) {
          if (signal.aborted) throw e;
          notes.push(`Веб-поиск не удался: ${(e as Error).message}`);
        }
      }
    }
    return { text: parts.join('\n\n'), notes, sources };
  };
  const chat = new ChatService(repo, models, getClient, streams, uploadsDir, () => settings.get().keepAlive, { workspaces, approvals, history: fileHistory, settings: () => settings.get(), projectSkills: (id) => projects.get(id)?.settings.skills, memory, indexer, computer, summaries, extraContext });
  const agent = new AgentManager({ db, client: getClient, models, projects, history: fileHistory, memory: (id) => (projects.get(id)?.settings.memory as string | undefined) ?? null });
  const github = new GitHubService(new TokenStore(cfg.dataDir), { clientId: () => settings.get().githubClientId, avatarDir: path.join(cfg.dataDir, 'cache', 'avatars'), online: () => settings.get().network.github });
  const monitor = new HardwareMonitor({ smiPath: () => settings.get().nvidiaSmiPath, client: getClient });
  const ctx: AppContext = { cfg, db, repo, models, chat, settings, streams, media, jobs, projects, agent, github, monitor, fileHistory, approvals, workspaces, terminal: new TerminalService(), cu: new CuManager(cuHelper, { client: () => getClient(), models: () => models.list(), numCtx: () => settings.get().toolNumCtx }), memory, indexer, backups, computer, summaries, kb, web, client: getClient, resetClient: () => (client = null), version: VERSION };

  // Recover messages left 'streaming' by a crash or forced shutdown.
  db.prepare("UPDATE messages SET status = CASE WHEN content = '' THEN 'error' ELSE 'interrupted' END, error = COALESCE(error, 'Server stopped during generation') WHERE status = 'streaming'").run();

  registerSecurity(app, cfg);
  // Routes without their own try/catch: validation errors are the client's fault (400), never a 500.
  app.setErrorHandler((err: Error & { statusCode?: number }, req, reply) => {
    if (err instanceof z.ZodError) return reply.code(400).send({ error: 'Validation failed', issues: err.issues });
    if (err.statusCode && err.statusCode >= 400 && err.statusCode < 500) return reply.code(err.statusCode).send({ error: err.message });
    req.log.error({ err }, 'unhandled');
    return reply.code(500).send({ error: redact(err.message ?? 'Internal error') });
  });
  await app.register(multipart, { limits: { fileSize: cfg.maxImageBytes, files: 1, fields: 4, fieldSize: 1024 } });
  await apiRoutes(app, ctx);
  await mediaRoutes(app, ctx);
  await documentRoutes(app, ctx);
  await settingsIORoutes(app, ctx);
  await projectRoutes(app, ctx);
  await agentRoutes(app, ctx);
  await gitRoutes(app, ctx);
  await perfRoutes(app, ctx);
  await workspaceRoutes(app, ctx);
  await terminalRoutes(app, ctx);
  await skillRoutes(app, ctx);
  await cuRoutes(app, ctx);
  await verifyRoutes(app, ctx);
  await intelRoutes(app, ctx);
  await backupRoutes(app, ctx);
  await storageRoutes(app, ctx);
  await intelligenceRoutes(app, ctx);
  ctx.backups.start();

  const webDir = cfg.webDir ?? path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../web/dist');
  if (fs.existsSync(path.join(webDir, 'index.html'))) {
    await app.register(fastifyStatic, { root: webDir, wildcard: false, index: ['index.html'] });
    app.setNotFoundHandler((req, reply) => {
      if (req.url.startsWith('/api/')) return reply.code(404).send({ error: 'Not found' });
      return reply.sendFile('index.html');
    });
  } else {
    app.get('/', async () => ({ message: 'Nexus AI Studio API is running. Web UI not built: run `npm run build`.' }));
  }

  // Periodic cleanup of abandoned uploads (not attached to any message after 24h).
  const cleanup = setInterval(async () => {
    const stale = repo.staleAttachments(24 * 3600 * 1000);
    for (const a of stale) repo.deleteAttachment(a.id);
    await removeFiles(uploadsDir, stale.map((a) => a.fileName));
  }, 3600 * 1000);
  cleanup.unref();

  app.addHook('onClose', async () => {
    clearInterval(cleanup);
    ctx.backups.stop();
    streams.stopAll();
    agent.stopAll();
    monitor.stopAll();
    github.stopAll();
    ctx.terminal.stopAll();
    ctx.cu.stop('Сервер Nexus останавливается');
    jobs.cancelAll();
    db.close();
  });
  return { app, ctx };
}
