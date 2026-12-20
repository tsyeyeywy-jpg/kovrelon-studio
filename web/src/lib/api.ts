// Typed client for the Kovrelon server API. Every mutating request carries
// X-Kovrelon-Client, which the server requires as CSRF protection.

export type Capability = 'completion' | 'vision' | 'tools' | 'thinking' | 'embedding' | 'insert' | 'audio';
export interface ModelProfile {
  capabilities: Capability[];
  source: 'ollama' | 'inferred' | 'override';
  family?: string;
  architecture?: string;
  contextLength?: number;
  parameterCount?: number;
  thinkStyle: 'boolean' | 'levels' | 'none';
}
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
  defaults?: ConvOptions;
  loaded: null | { sizeInMemory: number; sizeVram: number; gpuPercent: number; expiresAt?: string; contextLength?: number };
}
export type Mode = 'chat' | 'plan' | 'code' | 'build' | 'review' | 'optimization' | 'vision' | 'media';
export type ToolGroupName = 'read' | 'write' | 'document' | 'command' | 'git';
export interface ModeInfo { id: Mode; available: boolean; since: string; label: string; description: string; groups: ToolGroupName[] }
export interface ConvOptions {
  temperature?: number;
  top_p?: number;
  top_k?: number;
  num_ctx?: number;
  num_predict?: number;
  repeat_penalty?: number;
  seed?: number;
  think?: boolean | 'low' | 'medium' | 'high';
  reasoning?: ReasoningLevel;
  keep_alive?: string | number;
  preset?: string;
  tools?: 'off' | 'ask' | 'auto';
  pipeline?: boolean;
  knowledge?: boolean;
  web?: boolean;
  /** 0.9 globe menu: research mode and level for this chat. */
  webMode?: 'off' | 'auto' | 'google' | 'deep' | 'docs';
  researchLevel?: 'quick' | 'standard' | 'deep' | 'maximum';
  /** Education helper for this chat. */
  education?: boolean;
  educationMode?: 'short' | 'lesson' | 'steps';
  /** Per-chat send policy. Omitted follows the AI providers setting. */
  privacy?: 'local_only' | 'hybrid' | 'cloud';
  /** Context Engine performance profile for this chat (omitted: the model's own, then Settings). */
  contextProfile?: ContextProfileId;
}
export type ContextProfileId = 'auto' | 'eco' | 'fast' | 'balanced' | 'deep' | 'long';
export interface ContextStep {
  ctx: number;
  available: boolean;
  reason: string;
  fit: 'gpu' | 'hybrid' | 'cpu' | 'unknown';
  kvBytes: number | null;
  computeBytes: number;
  numGpu: number | null;
  gpuShare: number | null;
  cpuBytes: number;
  crashAdjusted: boolean;
  soft?: boolean;
}
export interface ContextPlanResponse {
  model: string;
  profile: ContextProfileId;
  modelProfile: ContextProfileId;
  steps: ContextStep[];
  modelBytes: number | null;
  contextLength: number | null;
  geometry: { layers: number; kvHeads: number; keyDim: number; valueDim: number; slidingWindow: number | null; swaSource: string } | null;
  hw: { vramTotal: number | null; vramFree: number | null; ramTotal: number; ramFree: number; vramReclaimable: number };
  loaded: { contextLength?: number; sizeVram: number; size: number } | null;
  crashes: { ctx: number; numGpu: number | null }[];
  calibration: { factor: number; samples: number } | null;
  profiles: { id: ContextProfileId; label: string; description: string }[];
}
export interface ContextReport {
  conversationId: string;
  model: string;
  at: number;
  profile: ContextProfileId;
  requested: number | 'auto';
  planned: number;
  actual: number | null;
  numGpu: number | null;
  numBatch: number | null;
  fit: string;
  planReason: string;
  layers: number | null;
  estimate: { system: number; history: number; current: number; images: number; tools: number; total: number; reserve: number };
  promptTokens: number | null;
  evalTokens: number | null;
  tokensPerSecond: number | null;
  ttftMs: number | null;
  loadMs: number | null;
  calibration: number;
  tools: { mode: string; count: number; groups: string[] };
  memory: { vramTotal: number | null; vramFree: number | null; ramTotal: number; ramFree: number; kvBytes: number | null; modelVram: number | null; modelRam: number | null; gpuPercent: number | null };
  recoveries: number;
  autoContinues: number;
  compacted: boolean;
  notes: string[];
}
export interface RuntimeEvent { id: number; at: number; model: string; kind: string; numCtx: number | null; numGpu: number | null; detail: string | null }
export interface ContextEngineSettings {
  enabled: boolean;
  smartTools: boolean;
  kvCacheType: 'f16' | 'q8_0' | 'q4_0';
  flashAttention: 'on' | 'off' | 'unknown';
  vramReserveMb: number;
  ramReserveMb: number;
  maxRecoveries: number;
  defaultProfile: ContextProfileId;
  autoContinue: number;
  autoCompactPercent: number;
}
export type ReasoningLevel = 'off' | 'low' | 'medium' | 'high' | 'ultra' | 'max';
export interface ReasoningPlan {
  level: ReasoningLevel;
  think: boolean | string | undefined;
  control: 'levels' | 'boolean' | 'none';
  passes: 0 | 1 | 2;
  numPredict?: number;
  notes: string[];
  cost: 'lower' | 'normal' | 'higher' | 'much_higher';
}
export interface HardwarePreset {
  id: string;
  label: string;
  vramGb: number;
  recommendedCtx: number;
  models: string;
  note: string;
}
export interface ContextEstimate {
  ctx: number;
  kvBytes: number | null;
  totalBytes: number | null;
  fit: 'gpu' | 'tight' | 'spill' | 'unknown' | 'cpu';
  exceedsModel: boolean;
  note: string;
}
export interface VerifyFinding { severity: 'error' | 'warning' | 'info'; certainty: 'confirmed' | 'hypothesis'; line: number | null; message: string; source: string }
export interface VerifyReport {
  blocks: { index: number; language: string; lines: number; checks: { tool: string; status: 'passed' | 'failed' | 'unavailable' | 'skipped'; detail: string; durationMs?: number; output?: string }[]; findings: VerifyFinding[]; verdict: 'errors' | 'warnings' | 'clean' | 'unverified' }[];
  sdk: { found: boolean; source: string | null; version: string | null; headers: number };
  compiled: boolean;
  note: string;
}
export type MemoryKind = 'preference' | 'architecture' | 'decision' | 'issue' | 'summary' | 'file' | 'note' | 'education';
export interface Memory { id: string; kind: MemoryKind; scope: 'global' | 'project'; projectId: string | null; content: string; source: 'user' | 'model' | 'summary'; pinned: boolean; uses: number; createdAt: number; updatedAt: number }
export interface IndexSummary { files: number; lines: number; symbols: number; languages: { lang: string; files: number }[]; running: boolean; topDirs: { dir: string; files: number }[]; mostIncluded: { path: string; by: number }[]; external: { name: string; uses: number }[]; symbolKinds: { kind: string; count: number }[] }
export interface IndexStats { files: number; indexed: number; unchanged: number; removed: number; skipped: number; symbols: number; ms: number; truncated: boolean }
export interface SymbolHit extends Partial<ProjectPath> { path: string; name: string; kind: string; line: number; signature: string; projectId?: string; project?: string }
export interface SearchResult { files: (FileHit & { projectId: string; project: string })[]; messages: { id: string; conversationId: string; seq: number; role: string; title: string; snippet: string }[]; conversations: { id: string; title: string; model: string | null }[]; projects: { id: string; name: string; root: string }[]; symbols: SymbolHit[]; memories: { id: string; kind: MemoryKind; content: string }[] }
export interface BookmarkView { messageId: string; conversationId: string; note: string; at: number; title: string; role: string; snippet: string; seq: number }
export interface ModelPlan {
  preset: HardwarePreset;
  presets: HardwarePreset[];
  modelBytes: number | null;
  reasoning: ReasoningPlan[];
  context: ContextEstimate[];
  tradeoffs: string;
}
export interface ProjectRoot { id: string; path: string; name: string; enabled: boolean; order?: number }
export interface ProjectPath { rootId: string; rootName: string; relativePath: string; path: string }
export type FileHit = ProjectPath & { line: number; text: string };
export interface Project {
  roots: ProjectRoot[];
  analysis: string | null;
  id: string;
  name: string;
  root: string;
  settings: { contextLimit?: number; memory?: string; agent?: { mode?: AgentMode; byMode?: Partial<Record<AgentMode, Partial<AgentSettings>>> } } & Record<string, unknown>;
  createdAt: number;
  openedAt: number;
  exists: boolean;
}
export interface TreeEntry extends Partial<ProjectPath> {
  path: string;
  type: 'file' | 'dir';
  size?: number;
}
export interface FileData extends Partial<ProjectPath> {
  path: string;
  size: number;
  mtimeMs: number;
  sha256: string;
  content: string;
}
export type AgentMode = 'review'|'debug'|'performance'|'code_analysis' | 'perf_analysis' | 'patch_review' | 'log_analysis' | 'ask' | 'plan' | 'code' | 'build' | 'agent' | 'bypass';
export type ToolName = 'list_dir' | 'read_file' | 'search' | 'write_file' | 'edit_file' | 'delete_file' | 'run_command' | 'git_status' | 'git_diff';
export interface AgentSettings {
  roles?:{planner?:string;reviewer?:string;auto:boolean};
  criteria?:string;
  temperature?:number;
  webSearch?:boolean;
  mcpId?:string;
  maxErrors?:number;
  modelTimeoutMs?:number;
  reasoningTokens?:number;
  toolTimeoutMs?:number;
  policy?:'default'|'read_only'|'always_ask'|'custom'|'deny';
  openFiles?: string[];
  selected?: string[];
  contextLimit?: number;
  mode: AgentMode;
  model: string;
  maxSteps: number;
  maxMinutes: number;
  maxTokens: number;
  numCtx?: number;
  reasoning?: ReasoningLevel;
  memory: boolean;
  tools?: ToolName[];
  autoCheckpoints: boolean;
  review: 'each' | 'end';
  buildCommands: string[];
  routineApprovals: boolean;
  confirmBypass?: boolean;
}
export type RunStatus = 'no_progress'|'running' | 'paused' | 'awaiting_approval' | 'done' | 'stopped' | 'error' | 'limit';
export interface AgentEvent {
  seq: number;
  t: number;
  type:'phase'|'usage'|'task'| 'status' | 'step' | 'assistant' | 'tool_call' | 'tool_result' | 'approval' | 'decision' | 'note' | 'error';
  [k: string]: any;
}
export interface AgentChange extends Partial<ProjectPath> {
  path: string;
  op: 'create' | 'modify' | 'delete';
  beforeSha: string | null;
  afterSha: string | null;
  at: number;
  diff?: string | null;
  before?: string | null;
  after?: string | null;
}
export interface AgentRunInfo {
  id: string;
  projectId: string;
  task: string;
  settings: AgentSettings;
  status: RunStatus;
  events: AgentEvent[];
  pendingCallId: string | null;
  changes: AgentChange[];
  steps: number;
  tokens: number;
}
export interface Conversation {
  id: string;
  title: string;
  model: string | null;
  mode: Mode;
  systemPrompt: string | null;
  options: ConvOptions;
  folder: string | null;
  archived: boolean;
  pinned: boolean;
  createdAt: number;
  updatedAt: number;
  parentId?: string | null;
  forkedFromSeq?: number | null;
  snippet?: string;
  projectId?: string | null;
}
export interface Attachment {
  id: string;
  messageId: string | null;
  kind: string;
  mime: string;
  originalName: string | null;
  originalMime: string | null;
  size: number;
  width: number | null;
  height: number | null;
  sha256: string;
  createdAt: number;
  meta?: { format?: string; pages?: number; paged?: boolean; chars?: number; ocrPages?: number[]; warnings?: string[] } | null;
}
export interface DocPage {
  n: number;
  text: string;
}
export interface ExtractedDoc {
  format: string;
  pages: DocPage[];
  paged: boolean;
  chars: number;
  ocrPages: number[];
  warnings: string[];
  meta: Record<string, unknown>;
}
export interface MediaInfo {
  kind: 'video' | 'audio';
  duration: number;
  container: string;
  video?: { codec: string; width: number; height: number; containerFps: number | null; pixFmt?: string };
  audio?: { codec: string; sampleRate: number; channels: number };
  bitRate?: number;
  browserPlayable: boolean;
}
export interface MediaRow {
  id: string;
  kind: 'video' | 'audio';
  originalName: string;
  fileName: string;
  size: number;
  info: MediaInfo;
  createdAt: number;
}
export interface Segment {
  start: number;
  end: number;
  text: string;
}
export interface Job {
  id: string;
  kind: string;
  title: string;
  status: 'queued' | 'running' | 'done' | 'error' | 'cancelled';
  progress: number;
  message: string;
  result?: any;
  error?: string;
  createdAt: number;
  finishedAt?: number;
  ref?: string;
}
export interface MediaAnalysis {
  id: string;
  mediaId: string;
  model: string;
  params: Record<string, unknown>;
  observations: { t: number; text: string; frame?: string }[];
  report: string;
  createdAt: number;
}
export interface MediaDetail {
  media: MediaRow;
  hasPreview: boolean;
  hasAudio: boolean;
  transcript: Segment[] | null;
  analyses: MediaAnalysis[];
  jobs: Job[];
}
export interface AnalyzeParams {
  model: string;
  mode: 'quick' | 'balanced' | 'detailed' | 'interval' | 'manual';
  start?: number;
  end?: number;
  intervalSec?: number;
  frames?: number[];
  sceneDetect?: boolean;
  gameplay?: boolean;
  includeTranscript?: boolean;
  prompt?: string;
}
export interface Message {
  id: string;
  conversationId: string;
  seq: number;
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string;
  thinking: string | null;
  toolCalls: { function: { name: string; arguments: unknown } }[] | null;
  model: string | null;
  status: 'complete' | 'streaming' | 'stopped' | 'error' | 'interrupted';
  error: string | null;
  metrics: Record<string, number> | null;
  workflow?: { phase: 'draft' | 'review' | 'stage' | 'sources'; content: string; thinking?: string | null; metrics?: Record<string, number> | null; stage?: 'plan' | 'code' | 'review' | 'verify'; model?: string | null; status?: 'done' | 'skipped' | 'error'; sources?: WorkflowSource[]; research?: ResearchSummary }[] | null;
  steps?: MessageStep[] | null;
  artifacts?: Artifact[] | null;
  createdAt: number;
  attachments: Attachment[];
}
export type ToolStatus = 'running' | 'awaiting_approval' | 'rejected' | 'ok' | 'error' | 'invalid';
export interface ToolStep {
  kind: 'tool';
  callId: string;
  name: string;
  args: Record<string, unknown>;
  source: 'native' | 'text';
  risk?: 'safe' | 'routine' | 'elevated' | 'destructive' | 'external';
  reason?: string;
  status: ToolStatus;
  output?: string;
  ms?: number;
  approval?: { diff?: string; newFile?: boolean; command?: string };
  note?: string;
  artifacts?: Artifact[];
}
export type MessageStep = { kind: 'text'; content: string; thinking?: string | null } | ToolStep;
export type ArtifactKind = 'web' | 'code' | 'document' | 'spreadsheet' | 'image' | 'archive' | 'data' | 'text' | 'other';
export interface Artifact extends Partial<ProjectPath> {
  path: string;
  name: string;
  ext: string;
  size: number;
  mime: string;
  kind: ArtifactKind;
  op: 'create' | 'modify' | 'delete' | 'move';
  previewable: boolean;
}
export interface WsRef {
  rootId?: string;
  kind: 'chat' | 'project';
  id: string;
}
export interface FileVersion {
  id: string;
  path: string;
  sha256: string | null;
  size: number | null;
  exists: boolean;
  source: 'ai' | 'editor' | 'restore' | 'user';
  label: string | null;
  createdAt: number;
}
export interface ToolTest {
  model: string;
  digest: string;
  at: number;
  capabilityTools: boolean;
  native: boolean;
  textOnly: boolean;
  validArgs: boolean;
  fileCreated: boolean;
  contentOk: boolean;
  answered: boolean;
  verdict: 'reliable' | 'adapter' | 'partial' | 'failed' | 'unsupported';
  rounds: number;
  ms: number;
  error?: string;
  log: { name: string; status: string; source: string; output?: string }[];
}
export interface TermProcess {
  id: string;
  shell: 'powershell' | 'pwsh' | 'cmd' | 'sh';
  command: string;
  cwd: string;
  wsLabel: string;
  startedAt: number;
  endedAt: number | null;
  code: number | null;
  status: 'running' | 'exited' | 'killed' | 'failed';
  error?: string;
}
export interface Settings {
  ollamaUrl?: string;
  effectiveOllamaUrl: string;
  language: 'ru' | 'uk' | 'en';
  theme: 'dark' | 'light';
  accent: string;
  defaultModel: string | null;
  keepAlive: string | number;
  lowResourceMode: boolean;
  statusPollSeconds: number;
  ffmpegPath?: string;
  ffprobePath?: string;
  whisperPath?: string;
  whisperModel?: string;
  tesseractPath?: string;
  nvidiaSmiPath?: string;
  pauseBackground?: boolean;
  hardwarePreset?: 'rtx4050-6gb' | 'rtx3060-12gb' | 'gpu-16gb' | 'gpu-24gb' | 'cpu-only' | 'custom';
  customVramGb?: number;
  chatTools?: 'off' | 'ask' | 'auto';
  chatCommands?: boolean;
  toolMaxSteps?: number;
  toolNumCtx?: number;
  contextEngine?: ContextEngineSettings;
  githubClientId?: string;
  verifyIncludeDirs?: string[];
  routing?: { enabled: boolean; unloadOthers: boolean; models: Partial<Record<RouteTask, string>> };
  memory?: { enabled: boolean; inject: boolean; maxChars: number };
  backupEveryHours?: number;
  backupKeep?: number;
  network?: { github: boolean; modelLibrary: boolean; web?: boolean; webProvider?: 'duckduckgo' | 'wikipedia' | 'mdn' | 'mslearn'; updates?: boolean };
  themePreset?: ThemePreset;
  uiScale?: number;
  computerUse?: CuSettings;
  research?: { provider: SearchProviderId; googleCx: string; searxngUrl: string; fetchLimit?:number; evidenceBudget?:number; level: 'quick' | 'standard' | 'deep' | 'maximum'; deepLevel: 'deep' | 'maximum'; modelQueries: boolean; history: boolean };
  knowledge?: { model: string | null; topK: number };
  voice?: { ttsVoice: string; rate: number; autoSpeak: boolean; language: string; deviceId?: string; silenceMs?: number; maxSec?: number; sensitivity?: number; volume?: number; mode?: 'dictate' | 'talk' | 'command'; wake?: boolean };
  perfProfile?: 'balanced' | 'performance' | 'quiet';
  updateChannel?: 'stable' | 'beta';
  updateRepo?: string;
  bookmarks?: { messageId: string; conversationId: string; note: string; at: number }[];
}
export interface ProbeReport { model: string; digest: string; createdAt: number; results: { id: 'vision' | 'thinking' | 'tools'; status: 'pass' | 'fail' | 'skipped' | 'error'; detail: string; ms: number }[] }
export interface BackupInfo { name: string; bytes: number; createdAt: number; kind: 'auto' | 'manual' | 'pre-restore' }
export interface GhIssue { number: number; title: string; state: string; url: string; author: string; labels: string[]; comments: number; updatedAt: string }
export type RouteTask = 'general' | 'code' | 'plan' | 'review' | 'vision' | 'verify';
export type ThemePreset = 'nexus' | 'graphite' | 'midnight' | 'aurora' | 'paper';
export interface OllamaStatus {
  connected: boolean;
  url: string;
  version?: string;
  /** True when the server identifies itself as a mock (tests/demos). Never real measurements. */
  mock?: boolean;
  loaded?: { name: string; size: number; size_vram?: number; expires_at?: string; context_length?: number }[];
  error?: { kind: string; message: string; hint?: string };
}
export interface Preset {
  id: string;
  name: string;
  description: string;
  options: ConvOptions;
  custom?: boolean;
}

export class ApiError extends Error {
  constructor(public status: number, message: string, public kind?: string, public hint?: string) {
    super(message);
  }
}

export async function req<T>(method: string, path: string, body?: unknown, signal?: AbortSignal): Promise<T> {
  const headers: Record<string, string> = { 'x-nexus-client': '1' };
  let payload: BodyInit | undefined;
  if (body instanceof FormData) payload = body;
  else if (body !== undefined) {
    headers['content-type'] = 'application/json';
    payload = JSON.stringify(body);
  }
  const r = await fetch(path, { method, headers, body: payload, signal });
  const text = await r.text();
  let json: unknown = text;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    /* text */
  }
  if (!r.ok) {
    const j = (json ?? {}) as { error?: string; kind?: string; hint?: string };
    throw new ApiError(r.status, j.error ?? `HTTP ${r.status}`, j.kind, j.hint);
  }
  return json as T;
}


// ---------- Performance Lab ----------
export interface GpuSample { index: number; name: string; utilPct: number | null; memUtilPct: number | null; memUsedMiB: number | null; memTotalMiB: number | null; tempC: number | null; smClockMHz: number | null; memClockMHz: number | null; powerW: number | null; powerLimitW: number | null; fanPct: number | null; driver: string | null }
export interface MonitorSample { t: number; cpuPct: number | null; ramUsedGiB: number; ramTotalGiB: number; gpus: GpuSample[]; gpuError: string | null; ollama: { name: string; sizeGiB: number; vramGiB: number; gpuPct: number; contextLength?: number }[] | null }
export interface BenchRun { wallMs: number; ttftMs: number | null; loadMs: number; promptTokens: number; promptTps: number | null; genTokens: number; genTps: number | null; doneReason: string | null }
export interface BenchRecord {
  id: string; model: string; ollamaVersion: string | null; mock: boolean; createdAt: number;
  settings: { model: string; prompt: 'short' | 'code' | 'long'; numCtx: number; numPredict: number; runs: number; warmup: boolean };
  result: { runs: BenchRun[]; coldLoadMs: number | null; wasLoaded: boolean; median: { genTps: number | null; promptTps: number | null; ttftMs: number | null }; peak: { vramMiB: number | null; gpuUtilPct: number | null; tempC: number | null; powerW: number | null }; vramBeforeMiB: number | null; offload: { sizeGiB: number; vramGiB: number; gpuPct: number; contextLength?: number } | null; gpuName: string | null; think: string | boolean | null; notes: string[] };
}
export interface FrameStats { frames: number; durationS: number; avgFps: number; avgFrametimeMs: number; medianMs: number; p95Ms: number; p99Ms: number; p999Ms: number; minMs: number; maxMs: number; stdevMs: number; low1Fps: number; low01Fps: number; p99Fps: number; p999Fps: number; stutters: number; stuttersPerMin: number; stutterOptions: { factor: number; minExcessMs: number; window: number }; topStutters: { index: number; atS: number; ms: number; baselineMs: number }[] }
export interface PerfSession { id: string; name: string; notes: string; createdAt: number; stats: FrameStats; meta: { format: string; column: string | null; columns: string[]; unit: 'ms' | 's' | 'us'; unitDetected: boolean; dropped: number; notes: string[]; originalName: string; bytes: number } }
export interface HistBin { fromMs: number; toMs: number; count: number }
export interface PerfDetail extends PerfSession { envelope: [number, number, number][]; fps: [number, number][]; histogram: HistBin[] }
export type StutterOpts = Partial<FrameStats['stutterOptions']>;
export interface CompareItem { id: string; name: string; stats: FrameStats; vsBase: { key: string; base: number; other: number; deltaPct: number | null; better: boolean | null }[]; envelope: [number, number, number][]; fps: [number, number][]; histogram: HistBin[] }
const qs = (o: Record<string, unknown>) => Object.entries(o).filter(([, v]) => v !== undefined && v !== '' && v !== null).map(([k, v]) => `${k}=${encodeURIComponent(String(v))}`).join('&');

export type SkillStatus = 'ready' | 'needs_setup' | 'unavailable' | 'desktop_only';
export type SkillCapability = 'vision' | 'tools' | 'computerUse' | 'webSearch';
export interface SkillInfo { id: string; name: string; description: string; category: string; tools: string[]; requires: string[]; permissions: string[]; capabilities: SkillCapability[]; status: SkillStatus; detail: string; enabled: boolean; builtin: boolean; where: string; modelWarning: string | null }
export interface CustomSkill { id: string; name: string; description: string; instructions: string; tools: string[]; enabled?: boolean }
export interface SkillTestResult { id: string; skillId: string; ok: boolean; warning: string | null; timeline: { step: string; ok: boolean; detail: string }[] }
export interface SkillsResponse { skills: SkillInfo[]; custom: CustomSkill[]; projectOverrides: Record<string, boolean>; allTools: string[]; skillTools: Record<string, string[]>; currentModel?: { name: string; capabilities: string[] } | null }

export type CuMode = 'observe' | 'assist' | 'task';
export interface CuWindow { hwnd: string; title: string; pid: number; process: string; protected: boolean; minimized: boolean }
export interface CuLog { seq: number; t: number; kind: 'info' | 'snapshot' | 'model' | 'action' | 'result' | 'blocked' | 'approval' | 'decision' | 'error' | 'done'; text: string; risk?: 'routine' | 'sensitive' | 'blocked' }
export interface CuSession { id: string; mode: CuMode; model: string; task: string; windows: CuWindow[]; status: 'idle' | 'running' | 'paused' | 'awaiting_approval' | 'done' | 'stopped' | 'error'; startedAt: number; endedAt: number | null; steps: number; maxSteps: number; maxMinutes: number; pending: { id: string; action: Record<string, unknown>; window: string; reason: string } | null; error?: string; summary?: string }
export interface CuStatus { platform: string; available: { ok: boolean; reason?: string }; session: CuSession | null; log: CuLog[]; lastImage: { at: number; title: string } | null; chat?: CuChatStatus; enabled?: boolean }
export interface CuSettings { engine?:Partial<Record<"failures"|"stagnant"|"recoveries"|"strategies"|"retries"|"reasoningTokens"|"timeoutMs",number>>; enabled: boolean; confirm: 'observe' | 'assist' | 'task'; apps: string[]; maxActions: number; maxMinutes: number; retries: number; maxSide: number; imageFormat: 'png' | 'jpeg'; jpegQuality: number; lowMemory: boolean; visionModel: string | null; overlayColor: 'amber' | 'blue' | 'cyan' | 'violet' | 'green'; overlayThickness: number; overlayMotion: 'off' | 'soft' | 'strong' }
export const CU_DEFAULTS: CuSettings = { enabled: false, confirm: 'task', apps: [], maxActions: 25, maxMinutes: 10, retries: 2, maxSide: 1280, imageFormat: 'jpeg', jpegQuality: 70, lowMemory: false, visionModel: null, overlayColor: 'amber', overlayThickness: 3, overlayMotion: 'soft' };
export interface CuChatAction { t: number; tool: string; label: string; window: string | null; risk: string; verdict: 'changed' | 'unchanged' | 'closed' | 'failed' | 'blocked' | 'rejected' | 'info'; detail: string; ms: number; hash?: string }
export interface CuPoint {x:number;y:number}
export interface CuChatEntry {
  previewMime?:string;cursor?:CuPoint;aim?:CuPoint;highlight?:CuPoint & {width:number;height:number};
  motion?:{start:CuPoint;end:CuPoint;at:number;type:string;direction?:string};
  execution?:{startedAt?:number;phase?:string;goal:string;current_state:string;last_action:string;last_observation?:string;next_action:string;attempts:number;targetApplication?:string;repairCount?:number;recoveryCount:number;toolErrorCount:number;history:{at:number;state:string;tool:string;reason?:string;outcome?:string}[]};
 conversationId: string; windows: string[]; apps: string[]; screens: number[]; current: string | null; running: boolean; paused: false | 'pause' | 'user'; op: string | null; pending: { text: string; risk: string; reason: string } | null; startedAt: number | null; actions: number; history: CuChatAction[]; hasPreview: boolean; previewAt?: number | null; errors?: number; shots?: { at: number; hash: string; title: string }[]; dpi?: number | null; monitors?: number; previewFrame?:{x:number;y:number;width:number;height:number}|null; frame?: { x: number; y: number; width: number; height: number; dpi: number } | null; metrics: { snapshots: number; captureMsTotal: number; lastCaptureMs: number; bytesSent: number; lastBytes: number; imagesSent: number; imagesSkipped: number; visionDescriptions: number } }
export interface CuChatStatus { available: { ok: boolean; reason?: string }; active: boolean; chats: CuChatEntry[] }
export type SearchProviderId = 'google' | 'serpapi' | 'brave' | 'tavily' | 'searxng' | 'duckduckgo';
export interface ResearchInfo { local?:{running:boolean;backend:string;ms:number;detail:string}; enabled: boolean; provider: SearchProviderId; protection: string; providers: { id: SearchProviderId; name: string; engine: string; needs: string[]; pricing: string; limits: string; docs: string; warning?: string; hasKey: boolean | null; configured: boolean }[]; levels: Record<string, { label: string; seconds: number; requests: number; pages: number; rounds: number }> }

export interface GitHubAccount { login: string; name: string | null; avatar: string | null; scopes: string[]; method: 'device' | 'pat'; expiresAt: number | null; needsReauth: boolean; active: boolean }
export interface GitHubStatus { configured: boolean; clientIdSource: 'settings' | 'env' | null; connected: boolean; login?: string; scopes?: string[]; account: GitHubAccount | null; accounts: GitHubAccount[]; protection: 'dpapi' | 'file-key'; scopeInfo: Record<string, string> }
export interface DeviceFlow { id: string; userCode: string; verificationUri: string; expiresAt: number; interval: number; state: 'pending' | 'success' | 'denied' | 'expired' | 'cancelled' | 'error'; error?: string; login?: string; scopes?: string[] }


// ---- 0.8 (Phases 98–110)
export interface WorkflowSource { engine?:string;fetchedAt?:number;cached?:boolean; kind: 'kb' | 'web'; title: string; url?: string; ref?: string; snippet: string; fetched?: boolean; error?: string; n?: number; site?: string; published?: string; modified?: string; author?: string; quality?: { tier: number; kind: string; label: string }; outdated?: boolean; passages?: string[] }
export interface ResearchSummary { keyless?:boolean;evidence?:number;searxng?:boolean; provider: string; engine: string; mode: string; level: string; queries: string[]; requests: number; ms: number; domains: number; notes: string[]; check?: { cited: number[]; invalid: number[]; weak: { sentence: string; n: number }[]; unverifiedApis: string[]; uncited: number[] } }
export interface Checkpoint { id: string; label: string; conversationId: string | null; messageId: string | null; createdAt: number; rolledBackAt: number | null; files: { path: string; versionId: string; existedBefore: boolean }[] }
export interface TimelineEvent { at: number; messageId: string; kind: string; title: string; status: string; detail?: string; ms?: number; files?: string[]; model?: string | null }
export interface KbDoc { id: string; name: string; kind: string; source: string; bytes: number; chunks: number; embedModel: string; dims: number; createdAt: number }
export interface KbHit { docId: string; name: string; ref: string; page: number | null; text: string; score: number; via: 'embedding' | 'keywords' }
export interface PromptItem { id: string; title: string; category: string; body: string; builtin: boolean; createdAt: number; updatedAt: number }
export interface ArenaSide { model: string; text: string; metrics: Record<string, number>; memory: { size: number; sizeVram: number | null } | null; verify: { compiled: boolean; verdicts: string[]; note: string } | null }
export interface ArenaRun { id: string; prompt: string; result: { a?: ArenaSide; b?: ArenaSide; numCtx: number }; vote: string | null; createdAt: number }
export interface ArenaStat { model: string; runs: number; wins: number; losses: number; ties: number; avgTps: number | null; avgTtftMs: number | null }
export interface TuningInfo {
  measured: { gpu: { name: string; memUsedMiB: number | null; memTotalMiB: number | null; tempC: number | null; utilPct: number | null } | null; gpuError: string | null; ram: { total: number; free: number }; loaded: { name: string; size: number; sizeVram: number | null; contextLength: number | null }[] };
  profile: 'balanced' | 'performance' | 'quiet';
  profiles: Record<string, { label: string; keepAlive: string; lowResourceMode: boolean; pauseBackground: boolean; maxCtx: number }>;
  recommendations: { model: string; size: number; current: number | null; recommended: number | null; fit: string; note: string }[];
  warnings: string[];
  note: string;
}
export interface SkillManifest { id: string; name: string; version: string; author: string; description: string; instructions: string; permissions: string[]; unknownPermissions: string[]; minAppVersion: string | null; maxAppVersion: string | null; compatible: { ok: boolean; reason: string }; format: string; warnings: string[] }
export interface EduQuestion {
  id: string;
  kind: 'mc' | 'tf' | 'short' | 'math';
  prompt: string;
  choices?: { id: string; text: string }[];
  answer: string | boolean | number;
  tolerance?: number;
  image?: boolean;
}
export interface EduCourse {
  id: string; name: string; section: string | null; courseState: string; alternateLink: string | null; role: string; error: string | null;
  work: { id: string; title: string; description: string | null; state: string | null; due: string | null; alternateLink: string | null; maxPoints: number | null; workType: string | null; submission: { id: string; state: string; late: boolean | null; assignedGrade: number | null } | null }[];
  materials: { id: string; title: string; description: string | null; alternateLink: string | null; links: { title: string; url: string }[] }[];
  announcements: { id: string; text: string; creationTime: string | null; alternateLink: string | null }[];
}
export interface EduNote { id: string; subject: string; topic: string; mistake: string; createdAt: number; updatedAt: number }
export interface EduDraft { id: string; title: string; body: string; courseId: string | null; courseworkId: string | null; updatedAt: number }
export interface EduResearch { searched: boolean; reason?: string; provider?: string; engine?: string; queries?: string[]; notes?: string[]; sources?: { n: number; title: string; url: string; site: string; fetched: boolean; snippet: string }[] }
export interface EduStatus {
  config: { quiz: boolean; documents: boolean; injectMemory: boolean; mode: 'short' | 'lesson' | 'steps'; googleClientId: string };
  assistance: boolean;
  google: { google: 'not_configured' | 'not_connected' | 'connected' | 'error'; detail: string; configured: boolean; hasSecret: boolean; hasToken: boolean; grantedScope: string | null; expiresAt: number | null; protection: 'dpapi' | 'file-key'; scopes: string[] };
  classroom: { fetchedAt: number | null; ok: boolean; httpStatus: number | null; error: string | null; warnings: string[]; courses: EduCourse[] };
  research: { web: boolean; provider: string; configured: boolean };
  privacy: string;
  models: string[];
  vision: string[];
  voice: { uses: string; sttReady: boolean; ffmpeg: boolean; whisper: boolean };
  tesseract: boolean;
}
export interface ReleaseInfo { tag: string; name: string; prerelease: boolean; publishedAt: string; notes: string; url: string; assets: { id: number; name: string; size: number; digest: string | null }[] }
export interface ProviderModel { id: string; label?: string }
export interface ProviderRow {
  id: string;
  spec: string;
  name: string;
  enabled: boolean;
  baseUrl: string;
  envVar: string;
  manualModel: string;
  priceInPerM: number | null;
  priceOutPerM: number | null;
  models: ProviderModel[];
  listOk: boolean;
  testOk: boolean;
  lastError: string | null;
  checkedAt: number | null;
  group: 'local' | 'cloud' | 'custom';
  selfHost: boolean;
  tools: boolean;
  reasoning: 'openai' | 'anthropic' | 'gemini' | 'none';
  urlNote: string;
  keyOptional: boolean;
  hasKey: boolean;
  keySource: 'env' | 'store' | 'none';
  urlMissing: boolean;
  status: string;
}
export interface ProviderCatalogItem {
  id: string;
  name: string;
  group: 'local' | 'cloud' | 'custom';
  selfHost: boolean;
  defaultBaseUrl: string | null;
  urlNote: string;
  tools: boolean;
  reasoning: ProviderRow['reasoning'];
  keyOptional: boolean;
  added: boolean;
}
export interface ProviderBoard {
  privacy: 'local_only' | 'hybrid' | 'cloud';
  requestUsd: number | null;
  dailyUsd: number | null;
  spentUsd: number;
  spentDay: string;
  providers: ProviderRow[];
  catalog: ProviderCatalogItem[];
}
export interface ProviderMenu {
  privacy: ProviderBoard['privacy'];
  local: { providerId: string; name: string; ref: string; modelId: string; label?: string; tools: boolean }[];
  cloud: { providerId: string; name: string; ref: string; modelId: string; label?: string; tools: boolean }[];
}

export const api = {
  status: () => req<OllamaStatus>('GET', '/api/ollama/status'),
  contextPlan: (model: string, profile?: ContextProfileId, ctx?: number) => req<ContextPlanResponse>('GET', `/api/context/plan?model=${encodeURIComponent(model)}${profile ? `&profile=${profile}` : ''}${ctx ? `&ctx=${ctx}` : ''}`),
  contextReport: (id: string) => req<{ report: ContextReport | null }>('GET', `/api/context/report/${id}`),
  contextEvents: (model?: string) => req<{ events: RuntimeEvent[] }>('GET', `/api/context/events${model ? `?model=${encodeURIComponent(model)}` : ''}`),
  clearContextEvents: (model?: string) => req<{ ok: true }>('DELETE', `/api/context/events${model ? `?model=${encodeURIComponent(model)}` : ''}`),
  setContextProfile: (model: string, profile: ContextProfileId | null) => req<{ model: string }>('PUT', '/api/context/profile', { model, profile }),
  diagnostics: () => req<{ checks: { id: string; status: string; title: string; detail?: string; hint?: string }[]; endpoints: Record<string, string>; ollamaVersion: string | null }>('GET', '/api/diagnostics'),
  settings: () => req<Settings>('GET', '/api/settings'),
  providers: () => req<ProviderBoard>('GET', '/api/providers'),
  providerMenu: () => req<ProviderMenu>('GET', '/api/providers/menu'),
  addProvider: (spec: string, name?: string) => req<ProviderBoard>('POST', '/api/providers', { spec, name }),
  patchProvider: (id: string, patch: Partial<Pick<ProviderRow, 'name' | 'enabled' | 'baseUrl' | 'envVar' | 'manualModel' | 'priceInPerM' | 'priceOutPerM'>>) => req<ProviderBoard>('PATCH', `/api/providers/${id}`, patch),
  removeProvider: (id: string) => req<ProviderBoard>('DELETE', `/api/providers/${id}`),
  setProviderKey: (id: string, key: string) => req<ProviderBoard>('POST', `/api/providers/${id}/key`, { key }),
  testProvider: (id: string) => req<ProviderBoard>('POST', `/api/providers/${id}/test`, {}),
  refreshProviderModels: (id: string) => req<ProviderBoard>('POST', `/api/providers/${id}/models`, {}),
  providerPrefs: (patch: { privacy?: ProviderBoard['privacy']; requestUsd?: number | null; dailyUsd?: number | null }) => req<ProviderBoard>('PATCH', '/api/providers/prefs', patch),
  updateSettings: (p: Partial<Settings>) => req<Settings>('PATCH', '/api/settings', p),
  models: () => req<{ models: ModelEntry[]; toolTests: Record<string, ToolTest> }>('GET', '/api/models'),
  skills: (projectId?: string, model?: string) => req<SkillsResponse>('GET', `/api/skills?${[projectId ? `projectId=${projectId}` : '', model ? `model=${encodeURIComponent(model)}` : ''].filter(Boolean).join('&')}`),
  setSkill: (id: string, enabled: boolean | null, projectId?: string) => req('PUT', `/api/skills/${encodeURIComponent(id)}`, projectId ? { enabled, projectId } : { enabled }),
  testSkill: (id: string, body: { model?: string; projectId?: string } = {}) => req<SkillTestResult>('POST', `/api/skills/${encodeURIComponent(id)}/test`, body),
  skillRuns: (id: string) => req<{ runs: { id: string; status: string; timeline: { step: string; ok: boolean; detail: string }[]; createdAt: number }[] }>('GET', `/api/skills/${encodeURIComponent(id)}/runs`),
  saveCustomSkill: (s: Omit<CustomSkill, 'id' | 'enabled'> & { id?: string }) => req<CustomSkill>('POST', '/api/skills/custom', s),
  deleteCustomSkill: (id: string) => req('DELETE', `/api/skills/custom/${encodeURIComponent(id)}`, {}),
  importSkill: (text: string, fileName: string) => req<{ skill: { name: string; description: string; instructions: string }; ignoredTools: string[] }>('POST', '/api/skills/import', { text, fileName }),
  cuStatus: () => req<CuStatus>('GET', '/api/cu/status'),
  cuWindows: () => req<{ windows: CuWindow[] }>('GET', '/api/cu/windows'),
  cuStart: (b: { mode: CuMode; model: string; task: string; windows: string[]; maxSteps?: number; maxMinutes?: number }) => req<CuSession>('POST', '/api/cu/session', b),
  cuObserve: (question: string) => req<{ answer: string }>('POST', '/api/cu/observe', { question }),
  cuDecide: (id: string, approve: boolean, note?: string) => req('POST', '/api/cu/decide', { id, approve, note }),
  // ---- 0.8
  summary: (id: string) => req<{ summary: { upto: number; text: string; model: string; createdAt: number } | null }>('GET', `/api/conversations/${id}/summary`),
  clearSummary: (id: string) => req('DELETE', `/api/conversations/${id}/summary`, {}),
  timeline: (id: string) => req<{ events: TimelineEvent[]; summary: { tools: number; failed: number; files: string[] } }>('GET', `/api/conversations/${id}/timeline`),
  checkpoints: (w: WsRef) => req<{ checkpoints: Checkpoint[] }>('GET', `/api/ws/${w.kind}/${w.id}/checkpoints`),
  checkpointDiff: (w: WsRef, cid: string, path: string) => req<{ path: string; before: string | null; after: string | null; binary: boolean; diff: string }>('GET', `/api/ws/${w.kind}/${w.id}/checkpoints/${cid}/diff?path=${encodeURIComponent(path)}`),
  rollback: (w: WsRef, cid: string, path?: string) => req<{ restored: string[]; deleted: string[]; missing: string[] }>('POST', `/api/ws/${w.kind}/${w.id}/checkpoints/${cid}/rollback`, path ? { confirm: true, path } : { confirm: true }),
  kb: () => req<{ docs: KbDoc[]; models: string[]; model: string | null }>('GET', '/api/kb'),
  kbPassages: (id: string) => req<{ passages: { idx: number; page: number | null; text: string }[] }>('GET', `/api/kb/${id}/passages`),
  kbDelete: (id: string) => req('DELETE', `/api/kb/${id}`, {}),
  kbSearch: (q: string) => req<{ hits: KbHit[]; notes: string[] }>('POST', '/api/kb/search', { q }),
  kbFromWorkspace: (b: { kind: 'project' | 'chat'; id: string; path: string; model?: string }) => req<KbDoc>('POST', '/api/kb/from-workspace', b),
  kbUpload: async (file: File, model?: string): Promise<KbDoc> => {
    const fd = new FormData();
    if (model) fd.append('model', model);
    fd.append('file', file);
    const r = await fetch('/api/kb/upload', { method: 'POST', headers: { 'x-nexus-client': '1' }, body: fd });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new ApiError(r.status, j.error ?? `HTTP ${r.status}`);
    return j as KbDoc;
  },
  webProviders: () => req<{ providers: Record<string, string>; enabled: boolean; provider: string }>('GET', '/api/web/providers'),
  webSearch: (q: string, provider?: string) => req<{ results: { title: string; url: string; snippet: string }[] }>('POST', '/api/web/search', provider ? { q, provider } : { q }),
  prompts: () => req<{ prompts: PromptItem[] }>('GET', '/api/prompts'),
  savePrompt: (p: { id?: string; title: string; category: string; body: string }) => (p.id ? req<PromptItem>('PUT', `/api/prompts/${p.id}`, { title: p.title, category: p.category, body: p.body }) : req<PromptItem>('POST', '/api/prompts', p)),
  deletePrompt: (id: string) => req('DELETE', `/api/prompts/${id}`, {}),
  exportPrompts: () => req<{ format: string; version: number; items: { title: string; category: string; body: string }[] }>('GET', '/api/prompts/export'),
  importPrompts: (j: unknown) => req<{ added: number; skipped: number }>('POST', '/api/prompts/import', j),
  arena: () => req<{ runs: ArenaRun[]; stats: ArenaStat[] }>('GET', '/api/arena'),
  arenaVote: (id: string, vote: 'a' | 'b' | 'tie' | 'both_bad') => req('POST', `/api/arena/${id}/vote`, { vote }),
  arenaDelete: (id: string) => req('DELETE', `/api/arena/${id}`, {}),
  tuning: () => req<TuningInfo>('GET', '/api/tuning'),
  tuningApply: (b: { profile?: string; model?: string; numCtx?: number }) => req('POST', '/api/tuning/apply', b),
  tuningUnload: () => req<{ unloaded: string[] }>('POST', '/api/tuning/unload', {}),
  voiceStatus: () => req<{ stt: { ready: boolean; ffmpeg: boolean; whisper: boolean; model: boolean } }>('GET', '/api/voice/status'),
  voiceTranscribe: async (audio: Blob): Promise<{ text: string }> => {
    const fd = new FormData();
    fd.append('audio', audio, 'voice.webm');
    const r = await fetch('/api/voice/transcribe', { method: 'POST', headers: { 'x-nexus-client': '1' }, body: fd });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new ApiError(r.status, j.error ?? `HTTP ${r.status}`);
    return j as { text: string };
  },
  reviewSkill: (text: string, fileName: string) => req<SkillManifest>('POST', '/api/skills/review', { text, fileName }),
  installSkill: (text: string, fileName: string, grant: string[]) => req('POST', '/api/skills/install', { approve: true, text, fileName, grant }),
  updatesCheck: () => req<{ current: string; channel: string; repo: string; latest: ReleaseInfo | null; newer: boolean; checkedAt: number }>('GET', '/api/updates/check'),
  updatesDownload: (tag: string, asset: string) => req<{ path: string; bytes: number; sha256: string; verified: boolean; backup: string; notes: string }>('POST', '/api/updates/download', { confirm: true, tag, asset }),
  cuCheck: () => req<{ ok: boolean; ms: number; windows: number; screens?: number; reason?: string }>('POST', '/api/cu/check', {}),
  cuRevoke: (conversationId?: string) => req<CuChatStatus>('POST', '/api/cu/revoke', conversationId ? { conversationId } : {}),
  cuStop: () => req<{ stopped: boolean }>('POST', '/api/cu/stop', {}),
  cuChatPause: (conversationId: string, who: 'pause' | 'user' = 'pause') => req<CuChatStatus>('POST', '/api/cu/chat/pause', { conversationId, who }),
  cuChatResume: (conversationId: string) => req<CuChatStatus>('POST', '/api/cu/chat/resume', { conversationId }),
  cuChatHistoryClear: (conversationId?: string) => req<CuChatStatus>('POST', '/api/cu/chat/history/clear', conversationId ? { conversationId } : {}),
  cuChatWindows: () => req<{ windows: { title: string; process: string; protected: boolean }[] }>('GET', '/api/cu/chat/windows'),
  researchInfo: () => req<ResearchInfo>('GET', '/api/research/info'),
  researchKey: (provider: SearchProviderId, key: string) => req<ResearchInfo>('POST', '/api/research/key', { provider, key }),
  researchTest: (q?: string) => req<{ provider: string; engine: string; ms: number; results: { title: string; url: string; snippet: string; date?: string }[] }>('POST', '/api/research/test', q ? { q } : {}),
  researchGoogleUrl: (q: string) => req<{ url: string }>('POST', '/api/research/google-url', { q }),
  researchHistory: () => req<{ items: { id: string; at: number; query: string; provider: string; mode: string; level: string; sources: number }[] }>('GET', '/api/research/history'),
  researchHistoryClear: () => req<{ deleted: number }>('POST', '/api/research/history/clear', {}),
  researchExport: (messageId: string, format: 'md' | 'html' | 'txt' | 'docx' | 'pdf') => req<{ name: string; file: string; bytes: number; url: string }>('POST', '/api/research/export', { messageId, format }),
  cuPause: () => req('POST', '/api/cu/pause', {}),
  cuResume: () => req('POST', '/api/cu/resume', {}),
  modelStorage: () => req<{ platform: string; dir: string; source: 'env' | 'default'; defaultDir: string; userValue: string | null; exists: boolean; usage: { bytes: number; files: number; truncated: boolean } | null; freeBytes: number | null; canChange: boolean; note: string }>('GET', '/api/models/storage'),
  setModelStorage: (path: string) => req<{ ok: boolean; userValue: string | null; next: string }>('POST', '/api/models/storage', { path, confirm: true }),
  probe: (n: string) => req<{ report: ProbeReport | null }>('GET', `/api/models/${encodeURIComponent(n)}/probe`),
  runProbe: (n: string) => req<{ report: ProbeReport }>('POST', `/api/models/${encodeURIComponent(n)}/probe`, {}),
  toolTest: (n: string) => req<ToolTest>('POST', `/api/models/${encodeURIComponent(n)}/tooltest`, {}),
  decide: (streamId: string, callId: string, approve: boolean, note?: string) => req('POST', `/api/streams/${streamId}/decide`, { callId, approve, note }),
  wsInfo: (w: WsRef) => req<{ root: string; name: string; roots: Pick<ProjectRoot, "id" | "name">[]; previewBase: string }>('GET', `/api/ws/${w.kind}/${w.id}/info`),
  wsTree: (w: WsRef, path = '.', depth = 2) => req<{ entries: TreeEntry[] }>('GET', `/api/ws/${w.kind}/${w.id}/tree?path=${encodeURIComponent(path)}&depth=${depth}`),
  wsText: (w: WsRef, path: string) => req<FileData>('GET', `/api/ws/${w.kind}/${w.id}/text?path=${encodeURIComponent(path)}`),
  wsStat: (w: WsRef, path: string) => req<Artifact>('GET', `/api/ws/${w.kind}/${w.id}/stat?path=${encodeURIComponent(path)}`),
  wsSave: (w: WsRef, path: string, content: string, overwrite = false) => req<Artifact>('POST', `/api/ws/${w.kind}/${w.id}/file`, { path, content, overwrite }),
  wsReveal: (w: WsRef, path: string) => req('POST', `/api/ws/${w.kind}/${w.id}/reveal`, { path }),
  wsHistory: (w: WsRef, path: string) => req<{ versions: FileVersion[] }>('GET', `/api/ws/${w.kind}/${w.id}/history?path=${encodeURIComponent(path)}`),
  wsHistoryFiles: (w: WsRef) => req<{ files: { path: string; versions: number; lastAt: number }[] }>('GET', `/api/ws/${w.kind}/${w.id}/history`),
  wsVersion: (w: WsRef, vid: string) => req<{ path: string; exists: boolean; binary: boolean; content: string | null }>('GET', `/api/ws/${w.kind}/${w.id}/history/${vid}`),
  wsRestore: (w: WsRef, vid: string) => req<{ path: string; deleted: boolean }>('POST', `/api/ws/${w.kind}/${w.id}/history/${vid}/restore`, {}),
  createProject: (parent: string, name: string, template: 'empty' | 'web' | 'cpp' | 'python' | 'node') => req<Project>('POST', '/api/projects/create', { parent, name, template }),
  termShells: () => req<{ shells: TermProcess['shell'][]; platform: string; pty: boolean }>('GET', '/api/terminal/shells'),
  termList: () => req<{ processes: TermProcess[] }>('GET', '/api/terminal'),
  termRun: (w: WsRef, shell: TermProcess['shell'], command: string) => req<TermProcess>('POST', '/api/terminal', { kind: w.kind, id: w.id, rootId: w.rootId, shell, command }),
  termInput: (id: string, text: string) => req('POST', `/api/terminal/${id}/input`, { text }),
  termStop: (id: string) => req('POST', `/api/terminal/${id}/stop`, {}),
  termRemove: (id: string) => req('DELETE', `/api/terminal/${id}`),
  showModel: (n: string) => req<{ show: Record<string, unknown>; profile: ModelProfile; override: Capability[] | null }>('GET', `/api/models/${encodeURIComponent(n)}/show`),
  setCaps: (n: string, capabilities: Capability[] | null) => req<{ profile: ModelProfile }>('PUT', `/api/models/${encodeURIComponent(n)}/capabilities`, { capabilities }),
  unload: (n: string) => req('POST', `/api/models/${encodeURIComponent(n)}/unload`, {}),
  load: (n: string) => req<{ loadMs: number }>('POST', `/api/models/${encodeURIComponent(n)}/load`, {}),
  deleteModel: (n: string) => req('DELETE', `/api/models/${encodeURIComponent(n)}`, { confirm: n }),
  presets: () => req<{ presets: Preset[] }>('GET', '/api/presets'),
  savePreset: (name: string, description: string, options: ConvOptions) => req<Preset>('POST', '/api/presets', { name, description, options }),
  deletePreset: (id: string) => req('DELETE', `/api/presets/${id}`, {}),
  setModelDefaults: (n: string, options: ConvOptions | null) => req<{ defaults: ConvOptions }>('PUT', `/api/models/${encodeURIComponent(n)}/defaults`, { options }),
  modes: () => req<{ modes: ModeInfo[] }>('GET', '/api/modes'),
  conversations: (q?: { q?: string; archived?: boolean; projectId?: string }) => {
    const p = new URLSearchParams();
    if (q?.projectId) p.set('projectId', q.projectId);
    if (q?.q) p.set('q', q.q);
    if (q?.archived) p.set('archived', '1');
    return req<{ conversations: Conversation[]; folders: string[] }>('GET', `/api/conversations?${p}`);
  },
  createConversation: (b: Partial<Conversation>) => req<Conversation>('POST', '/api/conversations', b),
  conversation: (id: string) => req<{ conversation: Conversation; messages: Message[] }>('GET', `/api/conversations/${id}`),
  updateConversation: (id: string, p: Partial<Conversation>) => req<Conversation>('PATCH', `/api/conversations/${id}`, p),
  deleteConversation: (id: string) => req('DELETE', `/api/conversations/${id}`),
  addMessage: (id: string, content: string, attachmentIds: string[]) => req<Message>('POST', `/api/conversations/${id}/messages`, { content, attachmentIds }),
  fork: (id: string, uptoSeq: number) => req<{ conversation: Conversation; messages: Message[] }>('POST', `/api/conversations/${id}/fork`, { uptoSeq }),
  editMessage: (id: string, content: string) => req<Message>('PATCH', `/api/messages/${id}`, { content }),
  verifyMessage: (messageId: string) => req<VerifyReport>('POST', '/api/verify', { messageId }),
  verifyCapabilities: () => req<{ tools: Record<string, string | null>; sdk: { source: string; version: string | null; headers: string[]; interfaces: number; identifiers: number } | null; searched: string[] }>('GET', '/api/verify/capabilities'),
  memories: (projectId?: string | null, q?: string) => req<{ memories: Memory[]; settings: { enabled: boolean; inject: boolean; maxChars: number } }>('GET', `/api/memories?${new URLSearchParams({ ...(projectId !== undefined ? { projectId: projectId ?? '' } : {}), ...(q ? { q } : {}) })}`),
  addMemory: (m: { kind: MemoryKind; content: string; projectId?: string | null; pinned?: boolean }) => req<Memory>('POST', '/api/memories', m),
  updateMemory: (id: string, p: Partial<Pick<Memory, 'kind' | 'content' | 'pinned'>>) => req<Memory>('PATCH', `/api/memories/${id}`, p),
  deleteMemory: (id: string) => req('DELETE', `/api/memories/${id}`),
  clearMemories: (projectId?: string | null) => req<{ deleted: number }>('POST', '/api/memories/clear', { projectId: projectId ?? null, confirm: true }),
  rememberConversation: (id: string) => req<Memory>('POST', `/api/conversations/${id}/remember`, {}),
  projectIndex: (id: string) => req<IndexSummary>('GET', `/api/projects/${id}/index`),
  reindexProject: (id: string) => req<{ stats: IndexStats; summary: IndexSummary }>('POST', `/api/projects/${id}/index`, {}),
  clearProjectIndex: (id: string) => req('DELETE', `/api/projects/${id}/index`),
  projectSymbols: (id: string, q: string) => req<{ symbols: SymbolHit[] }>('GET', `/api/projects/${id}/symbols?q=${encodeURIComponent(q)}`),
  fileSymbols: (id: string, path: string) => req<{ symbols: SymbolHit[] }>('GET', `/api/projects/${id}/symbols?path=${encodeURIComponent(path)}`),
  projectDeps: (id: string, path: string) => req<{ imports: { target: string; resolved: string | null }[]; importedBy: string[] }>('GET', `/api/projects/${id}/deps?path=${encodeURIComponent(path)}`),
  search: (q: string, signal?: AbortSignal) => req<SearchResult>('GET', `/api/search?q=${encodeURIComponent(q)}`, undefined, signal),
  backups: () => req<{ enabled: boolean; dir: string; backups: BackupInfo[]; restorePending: boolean; everyHours: number; keep: number }>('GET', '/api/backups'),
  createBackup: () => req<BackupInfo>('POST', '/api/backups', {}),
  deleteBackup: (name: string) => req('DELETE', `/api/backups/${encodeURIComponent(name)}`),
  restoreBackup: (name: string) => req<{ pending: string }>('POST', `/api/backups/${encodeURIComponent(name)}/restore`, { confirm: true }),
  cancelRestore: () => req('DELETE', '/api/backups-restore'),
  githubIssues: (projectId: string, state: 'open' | 'closed' | 'all' = 'open') => req<{ repo: { owner: string; repo: string }; issues: GhIssue[] }>('GET', `/api/projects/${projectId}/github/issues?state=${state}`),
  githubIssue: (projectId: string, n: number) => req<Omit<GhIssue, 'comments'> & { body: string; comments: { id: number; author: string; body: string; createdAt: string }[] }>('GET', `/api/projects/${projectId}/github/issues/${n}`),
  createGithubIssue: (projectId: string, b: { title: string; body: string; labels?: string[] }) => req<{ number: number; url: string }>('POST', `/api/projects/${projectId}/github/issues`, { ...b, confirm: true }),
  bookmarks: () => req<{ bookmarks: BookmarkView[] }>('GET', '/api/bookmarks'),
  addBookmark: (messageId: string, note = '') => req<Settings['bookmarks']>('PUT', `/api/bookmarks/${messageId}`, { note }),
  removeBookmark: (messageId: string) => req<Settings['bookmarks']>('DELETE', `/api/bookmarks/${messageId}`),
  stopStream: (id: string) => req('POST', `/api/streams/${id}/stop`, {}),
  upload: (file: Blob, name: string, originalMime: string) => {
    const fd = new FormData();
    fd.append('originalMime', originalMime);
    fd.append('file', file, name);
    return req<Attachment>('POST', '/api/uploads', fd);
  },
  images: () => req<{ images: (Attachment & { conversationId: string; conversationTitle: string })[] }>('GET', '/api/uploads'),
  deleteUpload: (id: string) => req('DELETE', `/api/uploads/${id}`),
  modelPlan: (n: string, ctx?: number) => req<ModelPlan>('GET', `/api/models/${encodeURIComponent(n)}/plan${ctx ? `?ctx=${ctx}` : ''}`),
  exportSettings: () => req<Record<string, unknown>>('GET', '/api/settings/export'),
  importSettings: (data: unknown) => req<{ ok: boolean; applied: string[] }>('POST', '/api/settings/import', { data }),
  resetSettings: (scope: 'app' | 'models' | 'all') => req<Settings>('POST', '/api/settings/reset', { scope }),
  projects: () => req<{ projects: Project[] }>('GET', '/api/projects'),
  addRoot: (id: string, path: string) => req<Project>('POST', `/api/projects/${id}/roots`, { path }),
  addRoots: (id: string, paths: string[]) => req<Project>('POST', `/api/projects/${id}/roots`, { paths }),
  toggleRoot: (id: string, rootId: string, enabled: boolean) => req<Project>('PATCH', `/api/projects/${id}/roots/${rootId}`, { enabled }),
  removeRoot: (id: string, rootId: string) => req<Project>('DELETE', `/api/projects/${id}/roots/${rootId}`),
  analyzeWorkspace: (id: string) => req<Job>('POST', `/api/projects/${id}/analyze`, {}),
  activeFile: (id: string, path: string | null) => req('PUT', `/api/projects/${id}/active`, { path }),
  addProject: (path: string) => req<Project>('POST', '/api/projects', { path }),
  updateProject: (id: string, p: { name?: string; settings?: Project['settings'] }) => req<Project>('PATCH', `/api/projects/${id}`, p),
  openProject: (id: string) => req<Project>('POST', `/api/projects/${id}/open`, {}),
  removeProject: (id: string) => req('DELETE', `/api/projects/${id}`, {}),
  tree: (id: string, path = '.', depth = 1) => req<{ entries: TreeEntry[] }>('GET', `/api/projects/${id}/tree?path=${encodeURIComponent(path)}&depth=${depth}`),
  readFile: (id: string, path: string) => req<FileData>('GET', `/api/projects/${id}/file?path=${encodeURIComponent(path)}`),
  writeFile: (id: string, path: string, content: string, expectedSha256: string | null) => req<Omit<FileData, 'content'>>('PUT', `/api/projects/${id}/file`, { path, content, expectedSha256 }),
  searchProject: (id: string, q: string, glob?: string) => req<{ hits: FileHit[] }>('GET', `/api/projects/${id}/search?q=${encodeURIComponent(q)}${glob ? `&glob=${encodeURIComponent(glob)}` : ''}`),
  browse: (path?: string) => req<{ path: string; parent: string | null; dirs: { name: string; path: string }[] }>('GET', `/api/fs/browse${path ? `?path=${encodeURIComponent(path)}` : ''}`),
  startAgent: (projectId: string, task: string, settings: AgentSettings) => req<{ id: string; status: RunStatus }>('POST', '/api/agent/runs', { projectId, task, settings }),
  restartAgent:(id:string)=>req<{id:string;status:RunStatus}>('POST','/api/agent/runs/'+id+'/restart',{}),
  agentServers:()=>req<{id:string;online:boolean;enabled:boolean;allow:string[]}[]>('GET','/api/mcp'),
  agentRuns: (projectId: string) => req<{ runs: { id: string; mode: AgentMode; task: string; status: RunStatus; createdAt: number; changed: number }[] }>('GET', `/api/agent/runs?projectId=${projectId}`),
  agentRun: (id: string) => req<AgentRunInfo>('GET', `/api/agent/runs/${id}`),
  agentDecide: (id: string, callId: string, approve: boolean, note?: string,session=false) => req('POST', `/api/agent/runs/${id}/approve`, { callId, approve, note, session }),
  agentControl: (id: string, action: 'pause' | 'resume' | 'stop') => req<{ status: RunStatus }>('POST', `/api/agent/runs/${id}/${action}`, {}),
  agentChanges: (id: string) => req<{ changes: AgentChange[] }>('GET', `/api/agent/runs/${id}/changes`),
  agentRollback: (id: string, paths?: string[], force = false) => req<{ restored: string[]; skipped: { path: string; reason: string }[] }>('POST', `/api/agent/runs/${id}/rollback`, { paths, force }),
  gitStatus: (id: string) => req<{ repo: boolean; branch: string | null; upstream: string | null; ahead: number; behind: number; detached: boolean; files: { path: string; index: string; worktree: string; orig?: string }[]; remotes: { name: string; url: string }[] }>('GET', `/api/projects/${id}/git/status`),
  gitDiff: (id: string, path?: string, staged = false) => req<{ diff: string }>('GET', `/api/projects/${id}/git/diff?staged=${staged ? 1 : 0}${path ? `&path=${encodeURIComponent(path)}` : ''}`),
  gitLog: (id: string) => req<{ commits: { hash: string; short: string; author: string; date: string; subject: string }[] }>('GET', `/api/projects/${id}/git/log`),
  gitBranches: (id: string) => req<{ branches: { name: string; current: boolean; upstream: string | null }[] }>('GET', `/api/projects/${id}/git/branches`),
  gitStage: (id: string, paths: string[], un = false) => req('POST', `/api/projects/${id}/git/${un ? 'unstage' : 'stage'}`, { paths }),
  gitCommit: (id: string, message: string) => req<{ commit: { short: string; subject: string } }>('POST', `/api/projects/${id}/git/commit`, { message }),
  gitBranch: (id: string, name: string) => req('POST', `/api/projects/${id}/git/branch`, { name, checkout: true }),
  gitSwitch: (id: string, name: string) => req('POST', `/api/projects/${id}/git/switch`, { name }),
  gitPush: (id: string, remote: string, branch: string, setUpstream: boolean) => req<{ output: string }>('POST', `/api/projects/${id}/git/push`, { remote, branch, setUpstream, confirm: true }),
  githubStatus: () => req<GitHubStatus>('GET', '/api/github/status'),
  githubDeviceStart: (privateRepos: boolean) => req<DeviceFlow>('POST', '/api/github/device', { privateRepos }),
  githubDeviceStatus: (id: string) => req<DeviceFlow>('GET', `/api/github/device/${id}`),
  githubDeviceCancel: (id: string) => req('DELETE', `/api/github/device/${id}`),
  githubActivate: (login: string) => req<GitHubStatus>('POST', `/api/github/accounts/${encodeURIComponent(login)}/activate`, {}),
  githubRemove: (login: string) => req<GitHubStatus>('DELETE', `/api/github/accounts/${encodeURIComponent(login)}`, {}),
  githubRepos: () => req<{ repos: { fullName: string; owner: string; name: string; private: boolean; description: string | null; defaultBranch: string; updatedAt: string; url: string }[]; hint: { kind: string; text: string; url: string | null } | null }>('GET', '/api/github/repos'),
  githubClone: (owner: string, repo: string, parent: string) => req<{ project: Project; output: string }>('POST', '/api/github/clone', { owner, repo, parent, confirm: true }),
  githubConnect: (token: string) => req<{ connected: boolean; login?: string }>('POST', '/api/github/token', { token }),
  githubDisconnect: () => req('DELETE', '/api/github/token', {}),
  githubPulls: (id: string) => req<{ repo: { owner: string; repo: string }; pulls: { number: number; title: string; url: string; head: string; base: string; draft: boolean }[] }>('GET', `/api/projects/${id}/github/pulls`),
  githubCreatePull: (id: string, pr: { title: string; body: string; head: string; base: string; draft: boolean; remote: string }) => req<{ number: number; url: string }>('POST', `/api/projects/${id}/github/pulls`, { ...pr, confirm: true }),
  monitorSnapshot: () => req<{ gpus: GpuSample[]; gpuError: string | null; suggestion: { preset: string; reason: string }; loaded: unknown[] | null }>('GET', '/api/monitor/snapshot'),
  benchList: () => req<BenchRecord[]>('GET', '/api/bench'),
  benchStart: (b: Partial<BenchRecord['settings']> & { model: string }) => req<{ job: Job; paused: boolean }>('POST', '/api/bench', b),
  benchDelete: (id: string) => req('DELETE', `/api/bench/${id}`, {}),
  perfSessions: () => req<PerfSession[]>('GET', '/api/perf/sessions'),
  perfSession: (id: string, so: StutterOpts = {}) => req<PerfDetail>('GET', `/api/perf/sessions/${id}?${qs(so)}`),
  perfUpload: (file: Blob, name: string, o: { unit?: string; column?: string; name?: string }) => {
    const fd = new FormData();
    fd.append('file', file, name);
    return req<PerfSession>('POST', `/api/perf/sessions?${qs(o)}`, fd);
  },
  perfUpdate: (id: string, p: { name?: string; notes?: string }) => req('PATCH', `/api/perf/sessions/${id}`, p),
  perfDelete: (id: string) => req('DELETE', `/api/perf/sessions/${id}`, {}),
  perfCompare: (ids: string[], so: StutterOpts = {}) => req<{ baseId: string; items: CompareItem[] }>('GET', `/api/perf/compare?${qs({ ids: ids.join(','), ...so })}`),
  uploadDocument: (file: Blob, name: string) => {
    const fd = new FormData();
    fd.append('file', file, name);
    return req<Attachment>('POST', '/api/documents', fd);
  },
  document: (id: string) => req<{ attachment: Attachment; document: ExtractedDoc }>('GET', `/api/documents/${id}`),
  searchDocument: (id: string, q: string) => req<{ hits: { ref: string; page: number; score: number; text: string }[] }>('GET', `/api/documents/${id}/search?q=${encodeURIComponent(q)}`),
  // media
  mediaTools: () => req<{ ffmpeg: string | null; ffprobe: string | null; whisper: string | null; whisperModel: string | null }>('GET', '/api/media/tools'),
  mediaList: () => req<{ media: MediaRow[] }>('GET', '/api/media'),
  media: (id: string) => req<MediaDetail>('GET', `/api/media/${id}`),
  deleteMedia: (id: string) => req('DELETE', `/api/media/${id}`, {}),
  waveform: (id: string) => req<{ peaks: number[]; duration: number }>('GET', `/api/media/${id}/waveform`),
  makePreview: (id: string) => req<Job>('POST', `/api/media/${id}/preview`, {}),
  extractAudio: (id: string) => req<Job>('POST', `/api/media/${id}/audio`, {}),
  clip: (id: string, start: number, end: number) => req<Job>('POST', `/api/media/${id}/clip`, { start, end }),
  analyze: (id: string, p: AnalyzeParams) => req<Job>('POST', `/api/media/${id}/analyze`, p),
  transcribe: (id: string, language = 'auto') => req<Job>('POST', `/api/media/${id}/transcribe`, { language }),
  saveTranscript: (id: string, segments: Segment[]) => req('PUT', `/api/media/${id}/transcript`, { segments }),
  jobs: () => req<{ jobs: Job[]; paused: boolean }>('GET', '/api/jobs'),
  job: (id: string) => req<Job>('GET', `/api/jobs/${id}`),
  cancelJob: (id: string) => req('POST', `/api/jobs/${id}/cancel`, {}),
  educationStatus: () => req<EduStatus>('GET', '/api/education/status'),
  educationConfig: (p: Partial<EduStatus['config']>) => req<EduStatus['config']>('PATCH', '/api/education/config', p),
  educationSecret: (secret: string) => req<{ hasSecret: boolean }>('POST', '/api/education/google/secret', { secret }),
  educationGoogleStart: () => req<{ id: string; url: string; redirectUri: string; scopes: string[] }>('POST', '/api/education/google/start', {}),
  educationFlow: (id: string) => req<{ id: string; status: 'pending' | 'success' | 'error' | 'expired' | 'cancelled'; error?: string }>('GET', `/api/education/google/flow/${id}`),
  educationGoogleCancel: (id: string) => req('DELETE', `/api/education/google/flow/${id}`),
  educationGoogleDisconnect: () => req('DELETE', '/api/education/google', {}),
  educationRefresh: () => req<EduStatus['classroom']>('POST', '/api/education/classroom/refresh', {}),
  educationNotes: () => req<{ notes: EduNote[] }>('GET', '/api/education/notes'),
  educationAddNote: (n: { subject: string; topic: string; mistake: string }) => req('POST', '/api/education/notes', n),
  educationDeleteNote: (id: string) => req('DELETE', `/api/education/notes/${id}`),
  educationDrafts: () => req<{ drafts: EduDraft[] }>('GET', '/api/education/drafts'),
  educationSaveDraft: (d: { id?: string; title: string; body: string; courseId?: string | null; courseworkId?: string | null }) => req<EduDraft>('POST', '/api/education/drafts', d),
  educationDeleteDraft: (id: string) => req('DELETE', `/api/education/drafts/${id}`),
  educationResearch: (query: string) => req<EduResearch>('POST', '/api/education/research', { query }),
  educationQuizGenerate: (b: { model: string; topic: string; count: number; includeImages: boolean }) => req<{ questions: EduQuestion[]; warnings: string[]; model: string; vision: boolean }>('POST', '/api/education/quiz/generate', b),
  educationQuizGrade: (b: { questions: EduQuestion[]; answers: Record<string, string>; vision: boolean }) => req<{ items: { id: string; correct: boolean | null; given: string; expected: string; note?: string }[]; correct: number; graded: number }>('POST', '/api/education/quiz/grade', b),
  educationQuizExplain: (b: { model: string; prompt: string; given: string; expected: string }) => req<{ explanation: string }>('POST', '/api/education/quiz/explain', b),
  educationExtract: (file: File) => {
    const fd = new FormData();
    fd.append('file', file, file.name);
    return req<{ format: string; readable: boolean; text: string; warnings: string[] }>('POST', '/api/education/extract', fd);
  },
  educationGenerate: async (b: { title: string; markdown: string; format: 'pdf' | 'docx' | 'xlsx' | 'pptx' }) => {
    const r = await fetch('/api/education/generate', { method: 'POST', headers: { 'content-type': 'application/json', 'x-nexus-client': '1' }, body: JSON.stringify(b) });
    if (!r.ok) {
      const t = await r.text();
      let msg = t;
      try { msg = JSON.parse(t).error ?? t; } catch { /* keep text */ }
      throw new ApiError(r.status, msg);
    }
    const cd = r.headers.get('content-disposition') ?? '';
    const star = /filename\*=UTF-8''([^;]+)/.exec(cd)?.[1];
    return { blob: await r.blob(), name: star ? decodeURIComponent(star) : `study-notes.${b.format}` };
  },
};

export const frameUrl = (id: string, t: number, w = 320) => `/api/media/${id}/frame?t=${t.toFixed(2)}&w=${w}`;
export const streamUrl = (id: string, preview = false) => `/api/media/${id}/stream${preview ? '?preview=1' : ''}`;

/** Upload a media file with progress (XHR, because fetch has no upload progress). */
export function uploadMedia(file: File, onProgress: (p: number) => void, signal?: AbortSignal): Promise<MediaRow> {
  return new Promise((resolve, reject) => {
    const x = new XMLHttpRequest();
    x.open('POST', '/api/media');
    x.setRequestHeader('x-nexus-client', '1');
    x.upload.onprogress = (e) => e.lengthComputable && onProgress(e.loaded / e.total);
    x.onload = () => {
      let j: any = null;
      try {
        j = JSON.parse(x.responseText);
      } catch {
        /* */
      }
      if (x.status >= 200 && x.status < 300) resolve(j);
      else reject(new ApiError(x.status, j?.error ?? `HTTP ${x.status}`));
    };
    x.onerror = () => reject(new ApiError(0, 'Network unavailable'));
    x.onabort = () => reject(new ApiError(0, 'Download canceled'));
    signal?.addEventListener('abort', () => x.abort());
    const fd = new FormData();
    fd.append('file', file, file.name);
    x.send(fd);
  });
}

export const uploadUrl = (id: string) => `/api/uploads/${id}`;

/** GET SSE stream (EventSource). Returns a close function. */
export function subscribe(path: string, onEvent: (data: any) => void, onError?: () => void, event = 'event'): () => void {
  const es = new EventSource(path);
  es.addEventListener(event, (e) => onEvent(JSON.parse((e as MessageEvent).data)));
  es.onerror = () => onError?.();
  return () => es.close();
}

/** POST that returns Server-Sent Events. Calls onEvent per event; abort via signal. */
export async function postSse(path: string, body: unknown, onEvent: (event: string, data: any) => void, signal?: AbortSignal): Promise<void> {
  const r = await fetch(path, { method: 'POST', headers: { 'content-type': 'application/json', 'x-nexus-client': '1' }, body: JSON.stringify(body), signal });
  if (!r.ok || !r.body) {
    const t = await r.text().catch(() => '');
    let msg = t;
    try {
      msg = JSON.parse(t).error ?? t;
    } catch {
      /* */
    }
    throw new ApiError(r.status, msg || `HTTP ${r.status}`);
  }
  const reader = r.body.getReader();
  const dec = new TextDecoder();
  let buf = '';
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let i: number;
    while ((i = buf.indexOf('\n\n')) >= 0) {
      const block = buf.slice(0, i);
      buf = buf.slice(i + 2);
      let ev = 'message';
      const data: string[] = [];
      for (const line of block.split('\n')) {
        if (line.startsWith('event: ')) ev = line.slice(7);
        else if (line.startsWith('data: ')) data.push(line.slice(6));
      }
      if (data.length) onEvent(ev, JSON.parse(data.join('\n')));
    }
  }
}

export const wsRaw = (w: WsRef, path: string, download = false) => `/api/ws/${w.kind}/${w.id}/raw?path=${encodeURIComponent(path)}${download ? '&download=1' : ''}`;
export const wsZip = (w: WsRef, path = '.') => `/api/ws/${w.kind}/${w.id}/zip?path=${encodeURIComponent(path)}`;
/** The workspace a conversation's tools work in. */
export const wsOfConversation = (c: Pick<Conversation, 'id' | 'projectId'>): WsRef => (c.projectId ? { kind: 'project', id: c.projectId } : { kind: 'chat', id: c.id });
