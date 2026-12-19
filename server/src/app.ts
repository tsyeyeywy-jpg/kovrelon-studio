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
import { ResearchService } from './research/service.js';
import type { WorkflowStep } from './services/conversations.js';
import type { ResearchProgress } from './research/research.js';
import type { SearchProviderId } from './research/providers.js';
import { BackupService, applyPendingRestore } from './services/backup.js';
import { backupRoutes } from './routes/backup.js';
import { storageRoutes } from './routes/storage.js';
import { cuRoutes } from './routes/cu.js';
import { researchRoutes } from './routes/research.js';
import { CuManager } from './cu/manager.js';
import { WindowsHelper } from './cu/helper.js';
import type { CuHelper } from './cu/types.js';
import { McpHub } from './services/mcp.js';
import { Plugins } from './services/plugins.js';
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
import { educationRoutes } from './routes/education.js';
import { EducationService } from './education/service.js';
import { ProviderService } from './providers/service.js';
import { providerRoutes } from './routes/providers.js';
import { ContextEngine } from './context/engine.js';
import { contextRoutes } from './routes/context.js';

export const VERSION = '1.0.0-rc.3';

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
  research: ResearchService;
  summaries: SummaryRepo;
  kb: KnowledgeBase;
  web: WebSearch;
  education: EducationService;
  providers: ProviderService;
  contextEngine: ContextEngine;
  client(): OllamaClient;
  resetClient(): void;
  version: string;
}

export async function buildApp(cfg: AppConfig, opts: { dbFile?: string; logger?: boolean | object; cuHelper?: CuHelper; researchBases?: Partial<Record<SearchProviderId, string>>; webBases?: Partial<Record<WebProvider | 'fetch', string>> } = {}): Promise<{ app: FastifyInstance; ctx: AppContext }> {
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
  const computer = new ChatComputer(cuHelper, { logFile: path.join(cfg.dataDir,"logs","computer.jsonl") });
  const summaries = new SummaryRepo(db);
  const kb = new KnowledgeBase(db, getClient);
  const web = new WebSearch({ enabled: () => settings.get().network.web, bases: opts.webBases });
  /** Phases 103–104: knowledge-base passages and web results for chats where the user switched them on. */
  const research = new ResearchService({ db, settings: () => settings.get(), secrets: new TokenStore(cfg.dataDir), exportsDir: path.join(cfg.dataDir, 'exports'), bases: opts.researchBases, allowLocal: !!opts.researchBases });
  const extraContext = async (conv: { id?: string; options: { knowledge?: boolean; web?: boolean; webMode?: string; researchLevel?: string } }, query: string, budget: number, signal: AbortSignal, hooks?: { progress(p: ResearchProgress): void; llm(prompt: string, signal: AbortSignal): Promise<string> }) => {
    const notes: string[] = [];
    const parts: string[] = [];
    const sources: NonNullable<WorkflowStep['sources']> = [];
    const st = settings.get();
    const plan = conv.options.webMode||conv.options.web?research.plan(conv, query):null;
    const localOnly=plan&&!('skip' in plan)&&(await research.effectiveProvider()).provider==='searxng';
    if (conv.options.knowledge && !localOnly) {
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
    // 0.9: verified research (Phases 132–143) replaces the 0.8 single-provider lookup.
    let researchInfo: WorkflowStep['research'];
    if (plan && 'skip' in plan){
      notes.push(plan.skip);
      if(!st.network.web&&conv.options.webMode!=='auto'&&(await research.effectiveProvider()).provider==='searxng'){
        parts.length=0;sources.length=0;
        researchInfo={keyless:true,provider:'searxng',engine:'SearXNG (local)',mode:conv.options.webMode??'auto',level:st.research.level,queries:[],requests:0,ms:0,domains:0,notes:[plan.skip]};
      }
    }
    else if (plan) {
      try {
        const r = await research.run(query, plan.mode, plan.level, signal, hooks?.progress ?? (() => {}), hooks?.llm, conv.id,budget);
        if(r.keyless){parts.length=0;sources.length=0}
        const text = r.text.length > budget ? `${r.text.slice(0, budget)}\n… [фрагменты обрезаны под контекст модели]\n</research_sources>` : r.text;
        if (text) parts.push(text);
        for (const x of r.sources) sources.push({ kind: 'web', engine:x.engine,fetchedAt:x.fetchedAt,cached:x.cached,n: x.n, title: x.title, url: x.url, site: x.site, published: x.published, modified: x.modified, author: x.author, quality: x.quality, outdated: x.outdated, passages: x.passages, snippet: (x.passages[0] ?? x.snippet).slice(0, 400), fetched: x.fetched, error: x.error });
        researchInfo = { keyless:r.keyless,evidence:r.evidence,searxng:r.searxng,provider: r.provider, engine: r.engine, mode: r.mode, level: r.level, queries: r.queries, requests: r.requests, ms: r.ms, domains: r.domains, notes: r.notes };
        notes.push(`Поиск (${r.engine}): запросов ${r.queries.length}, прочитано страниц ${r.sources.filter((x) => x.fetched).length} с ${r.domains} сайтов, ${(r.ms / 1000).toFixed(1)} с.`);
        hooks?.progress({ stage: 'answer', label: 'Готовлю ответ' });
      } catch (e) {
        if (signal.aborted) throw e;
        if((await research.effectiveProvider()).provider==='searxng'){
          parts.length=0;sources.length=0;
          researchInfo={keyless:true,provider:'searxng',engine:research.local.status.backend,mode:plan.mode,level:plan.level,queries:[],requests:0,ms:0,domains:0,notes:['BLOCKED: search failed']};
        }
        notes.push(`Веб-поиск не удался: ${(e as Error).message}`);
      }
    }
    return { text: parts.join('\n\n'), notes, sources, research: researchInfo };
  };
  const education = new EducationService({ dataDir: cfg.dataDir, settings: () => settings.get(), memory, research, secrets: new TokenStore(cfg.dataDir) });
  const providers = new ProviderService(settings, new TokenStore(cfg.dataDir));
  const contextEngine = new ContextEngine(db, { client: () => getClient(), models, settings: () => settings.get().contextEngine, smiPath: () => settings.get().nvidiaSmiPath });
  const mcp=new McpHub(cfg.dataDir);
  const plugins=new Plugins(cfg.dataDir);
  const loaded=await Promise.allSettled([mcp.init(),plugins.init()]);
  const chat = new ChatService(repo, models, getClient, streams, uploadsDir, () => settings.get().keepAlive, {
    contextEngine,
    extensions:(kind,key)=>kind==='mcp'?mcp.tools(key):plugins.tools(key),
    workspaces, approvals, history: fileHistory, settings: () => settings.get(), projectSkills: (id) => projects.get(id)?.settings.skills, memory, indexer, computer, summaries, extraContext,
    educationBlock: (conv) => {
      const proj = conv.projectId ? ((projects.get(conv.projectId)?.settings.skills ?? {}) as Record<string, boolean>) : {};
      const enabled = (proj.education ?? settings.get().skills.education) !== false;
      return education.promptFor({ enabled, education: conv.options.education, educationMode: conv.options.educationMode });
    },
  }, providers);
  const agent = new AgentManager({ web:()=>research.local.tools(),mcp:key=>mcp.tools(key), coding:()=>settings.get().skills["coding-agent"]===true,db, contextEngine, client: getClient, models, projects, history: fileHistory, memory: (id) => (projects.get(id)?.settings.memory as string | undefined) ?? null });
  const github = new GitHubService(new TokenStore(cfg.dataDir), { clientId: () => settings.get().githubClientId, avatarDir: path.join(cfg.dataDir, 'cache', 'avatars'), online: () => settings.get().network.github });
  const monitor = new HardwareMonitor({ smiPath: () => settings.get().nvidiaSmiPath, client: getClient });
  const ctx: AppContext = { cfg, db, repo, models, chat, settings, streams, media, jobs, projects, agent, github, monitor, fileHistory, approvals, workspaces, terminal: new TerminalService(), cu: new CuManager(cuHelper, { contextEngine, client: () => getClient(), models: () => models.list(), numCtx: () => settings.get().toolNumCtx }), memory, indexer, backups, computer, research, summaries, kb, web, education, providers, contextEngine, client: getClient, resetClient: () => (client = null), version: VERSION };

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
  for(const [index,manager] of [mcp,plugins].entries()){
    const url=index===0?'/api/mcp':'/api/plugins';
    app.route({method:['GET','POST'],url,bodyLimit:128*1024,handler:async(req,reply)=>{
      if(!['127.0.0.1','::1','::ffff:127.0.0.1'].includes(req.ip))return reply.code(403).send({error:'Только локальный клиент'});
      if(loaded[index]?.status==='rejected')return reply.code(503).send({error:'Хранилище недоступно. Проверьте локальные данные.'});
      try{return req.method==='GET'?manager.list():await manager.manage(req.body)}
      catch(e){return reply.code(400).send({error:index===0?'Проверьте конфигурацию, разрешения и журнал MCP':e instanceof z.ZodError?'Недопустимый манифест':(e as Error).message.slice(0,200)})}
    }});
  }
  computer.legacyActive=()=>ctx.cu.isActive();
  app.addHook('onClose',async()=>research.local.close());
  app.addHook('onClose',async()=>mcp.close());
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
  await researchRoutes(app, ctx);
  await providerRoutes(app, ctx);
  await contextRoutes(app, ctx);
  await verifyRoutes(app, ctx);
  await intelRoutes(app, ctx);
  await backupRoutes(app, ctx);
  await storageRoutes(app, ctx);
  await intelligenceRoutes(app, ctx);
  await educationRoutes(app, ctx);
  ctx.backups.start();

  const webDir = cfg.webDir ?? path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../web/dist');
  if (fs.existsSync(path.join(webDir, 'index.html'))) {
    await app.register(fastifyStatic, { root: webDir, wildcard: false, index: ['index.html'] });
    app.setNotFoundHandler((req, reply) => {
      if (req.url.startsWith('/api/')) return reply.code(404).send({ error: 'Not found' });
      return reply.sendFile('index.html');
    });
  } else {
    app.get('/', async () => ({ message: 'Kovrelon Studio API is running. Web UI not built: run `npm run build`.' }));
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
    const drained=agent.stopAll();
    monitor.stopAll();
    github.stopAll();
    education.auth.stopAll();
    ctx.terminal.stopAll();
    ctx.cu.stop('Сервер Kovrelon останавливается');
    jobs.cancelAll();
    await drained;
    db.close();
  });
  return { app, ctx };
}
